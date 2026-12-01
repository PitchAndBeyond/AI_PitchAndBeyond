-- Payments & check-in stage, part 2: Stripe webhook bookkeeping. All functions are service-role only and
-- idempotent; the stripe-webhook Edge Function calls them after verifying Stripe's signature.
-- Only these functions confirm a ticket. The success-page redirect never does.

-- ---------- webhook event log: duplicates ignored, failures retried ----------
create table public.stripe_webhook_events (
  id text primary key check (id ~ '^evt_'),
  type text not null,
  livemode boolean not null default false,
  attempts int not null default 1,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  last_error text
);
alter table public.stripe_webhook_events enable row level security;
create policy swe_admin_read on public.stripe_webhook_events for select using (public.is_admin());
revoke insert, update, delete on public.stripe_webhook_events from anon, authenticated;

-- true = process it now; false = already processed (duplicate delivery).
-- An event is only marked processed after it succeeds, so Stripe's automatic retries also cover
-- out-of-order delivery (we answer non-2xx until the prerequisite exists).
create or replace function public.webhook_begin(p_id text, p_type text, p_livemode boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
declare done timestamptz;
begin
  insert into public.stripe_webhook_events(id, type, livemode) values (p_id, p_type, p_livemode)
  on conflict (id) do update set attempts = stripe_webhook_events.attempts + 1
  returning processed_at into done;
  return done is null;
end $$;
create or replace function public.webhook_finish(p_id text, p_error text default null) returns void
language sql security definer set search_path = public as $$
  update public.stripe_webhook_events
  set processed_at = case when p_error is null then now() end, last_error = left(p_error, 1000)
  where id = p_id;
$$;

-- ---------- confirm a paid Checkout session ----------
-- Returns {result: confirmed | already | already_refunded | refund_required | unknown, ticket_id?, payment_id?, reason?}
create or replace function public.confirm_checkout(
  p_session text, p_payment_intent text, p_charge text, p_amount_total int, p_discount int, p_fee int,
  p_currency text, p_email text, p_name text, p_livemode boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay record; e record; r record; tt record; app record; tid uuid; on_time boolean; seats_ok boolean;
        nm text := left(nullif(trim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), ''), 120);
begin
  select * into pay from public.payments where stripe_session_id = p_session for update;
  if not found then return jsonb_build_object('result', 'unknown'); end if;
  select id into tid from public.tickets where payment_id = pay.id;
  if tid is not null then return jsonb_build_object('result', 'already', 'ticket_id', tid, 'payment_id', pay.id); end if;
  if pay.status in ('refund_pending','refunded','partially_refunded') then
    return jsonb_build_object('result', 'already_refunded', 'payment_id', pay.id); end if;

  update public.payments set stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id),
    stripe_charge_id = coalesce(p_charge, stripe_charge_id), amount_total_cents = p_amount_total,
    discount_cents = p_discount, fee_cents = p_fee, currency = coalesce(lower(p_currency), currency),
    email = coalesce(lower(p_email), email), livemode = p_livemode
  where id = pay.id;

  select * into e from public.events where id = pay.event_id for update;      -- same lock as reserve_ticket()
  select * into r from public.ticket_reservations where id = pay.reservation_id for update;
  select * into tt from public.ticket_types where id = pay.ticket_type_id;

  -- Always assigned (all-null when this isn't a presenter payment).
  select * into app from public.startup_applications where id = pay.startup_application_id for update;
  if pay.kind = 'presenter' then
    if app.status = 'confirmed' or exists (select 1 from public.tickets where startup_application_id = app.id and kind = 'presenter' and status = 'valid') then
      update public.payments set status = 'refund_pending' where id = pay.id;
      return jsonb_build_object('result', 'refund_required', 'payment_id', pay.id, 'reason', 'already_paid');
    end if;
  end if;

  on_time := r.status = 'awaiting_payment' or (r.status = 'held' and r.expires_at > now());
  if e.status = 'cancelled' then
    seats_ok := false;
  elsif on_time then
    seats_ok := true;
  else
    -- Late payment: the hold lapsed. Confirm only if a seat is still free right now.
    seats_ok := (e.capacity is null or public.seats_taken(e.id) < e.capacity)
            and (tt.capacity is null or public.seats_taken(e.id, tt.id) < tt.capacity);
  end if;

  if not seats_ok then
    update public.payments set status = 'refund_pending' where id = pay.id;
    update public.ticket_reservations set status = 'expired' where id = r.id and status in ('held','awaiting_payment');
    return jsonb_build_object('result', 'refund_required', 'payment_id', pay.id,
      'reason', case when e.status = 'cancelled' then 'event_cancelled' else 'sold_out' end);
  end if;

  insert into public.tickets(event_id, ticket_type_id, kind, source, attendee_name, email, payment_id, reservation_id, startup_application_id)
  values (e.id, tt.id, case when pay.kind = 'presenter' then 'presenter' else 'general' end,
          case when pay.kind = 'presenter' then 'presenter' else 'paid' end,
          coalesce(nm, app.founder_name, 'Guest'), coalesce(lower(p_email), pay.email, app.email),
          pay.id, case when r.status = 'converted' then null else r.id end, pay.startup_application_id)
  returning id into tid;
  update public.ticket_reservations set status = 'converted' where id = r.id;
  update public.payments set status = 'paid', paid_at = now() where id = pay.id;
  if pay.kind = 'presenter' then
    update public.startup_applications set status = 'confirmed', status_changed_at = now() where id = app.id;
    insert into public.audit_logs(action, entity, entity_id, details)
    values ('presenter_paid', 'startup_applications', app.id::text, jsonb_build_object('payment_id', pay.id, 'from', app.status));
  end if;
  perform public.enqueue_email('ticket:' || tid, (select email from public.tickets where id = tid), 'ticket_confirmation',
    public.ticket_email_payload(tid));
  return jsonb_build_object('result', 'confirmed', 'ticket_id', tid, 'payment_id', pay.id, 'late', not on_time);
end $$;

-- Async payment methods: checkout completed but money not yet received. Keep the seat while it settles,
-- unless the hold already lapsed and the seat is gone (then the eventual success goes through the late path).
create or replace function public.mark_checkout_processing(p_session text, p_payment_intent text, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay record; e record; r record;
begin
  select * into pay from public.payments where stripe_session_id = p_session for update;
  if not found then return jsonb_build_object('result', 'unknown'); end if;
  if pay.status <> 'pending' then return jsonb_build_object('result', 'already'); end if;
  update public.payments set status = 'processing', stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id),
    email = coalesce(lower(p_email), email) where id = pay.id;
  select * into e from public.events where id = pay.event_id for update;
  select * into r from public.ticket_reservations where id = pay.reservation_id for update;
  if r.status = 'held' and (r.expires_at > now() or e.capacity is null or public.seats_taken(e.id) < e.capacity) then
    update public.ticket_reservations set status = 'awaiting_payment' where id = r.id;
    return jsonb_build_object('result', 'holding');
  end if;
  return jsonb_build_object('result', 'not_holding');
end $$;

-- Session expired or async payment failed: release the ticket hold (presenter holds last until their deadline).
create or replace function public.fail_checkout(p_session text, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay record;
begin
  if p_status not in ('failed','expired') then raise exception 'bad status'; end if;
  select * into pay from public.payments where stripe_session_id = p_session for update;
  if not found then return jsonb_build_object('result', 'unknown'); end if;
  if pay.status not in ('pending','processing') then return jsonb_build_object('result', 'already'); end if;
  update public.payments set status = p_status where id = pay.id;
  if pay.kind = 'ticket' then
    update public.ticket_reservations set status = 'released' where id = pay.reservation_id and status in ('held','awaiting_payment');
  else
    update public.ticket_reservations set status = 'held' where id = pay.reservation_id and status = 'awaiting_payment';
  end if;
  return jsonb_build_object('result', 'recorded');
end $$;

-- After the webhook refunded a late payment (or a duplicate presenter payment): tell the buyer once.
create or replace function public.record_auto_refund(p_session text, p_refund_id text) returns void
language plpgsql security definer set search_path = public as $$
declare pay record;
begin
  select * into pay from public.payments where stripe_session_id = p_session for update;
  if not found or pay.status not in ('refund_pending','refunded') then return; end if;
  if coalesce(pay.amount_total_cents, 0) = 0 then update public.payments set status = 'refunded' where id = pay.id; end if;
  insert into public.audit_logs(action, entity, entity_id, details)
  values ('auto_refund', 'payments', pay.id::text, jsonb_build_object('refund', p_refund_id, 'amount_cents', pay.amount_total_cents));
  if pay.email is not null then
    perform public.enqueue_email('late_refund:' || pay.id, pay.email, 'late_payment_refund',
      public.event_email_details(pay.event_id) || jsonb_build_object('amount_cents', coalesce(pay.amount_total_cents, 0),
        'currency', pay.currency, 'presenter', pay.kind = 'presenter'));
  end if;
end $$;

-- charge.refunded (dashboard refunds and our auto-refunds). Full refund cancels the ticket and emails once.
create or replace function public.record_refund(p_payment_intent text, p_charge text, p_amount_refunded int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay record; t record; full_refund boolean;
begin
  select * into pay from public.payments where stripe_payment_intent_id = p_payment_intent for update;
  if not found then return jsonb_build_object('result', 'unknown'); end if;
  full_refund := p_amount_refunded >= coalesce(pay.amount_total_cents, pay.list_price_cents);
  update public.payments set refunded_cents = greatest(refunded_cents, p_amount_refunded),
    stripe_charge_id = coalesce(stripe_charge_id, p_charge),
    status = case when full_refund then 'refunded' else 'partially_refunded' end
  where id = pay.id;
  if not full_refund then return jsonb_build_object('result', 'partial'); end if;
  select * into t from public.tickets where payment_id = pay.id for update;
  if found and t.status = 'valid' then
    update public.tickets set status = 'refunded', cancelled_at = now(), cancel_reason = 'refunded' where id = t.id;
    insert into public.audit_logs(action, entity, entity_id, details)
    values ('ticket_refunded', 'tickets', t.id::text, jsonb_build_object('payment_id', pay.id, 'amount_cents', p_amount_refunded));
    perform public.enqueue_email('refund:' || t.id, t.email, 'ticket_cancelled',
      public.ticket_email_payload(t.id) || jsonb_build_object('reason', 'refunded', 'amount_cents', p_amount_refunded, 'currency', pay.currency));
    return jsonb_build_object('result', 'ticket_cancelled', 'ticket_id', t.id);
  end if;
  return jsonb_build_object('result', 'recorded');
end $$;

-- Scheduled (pg_cron, every 5 minutes): mark lapsed checkout holds as expired. Counting already ignores
-- lapsed holds by time, so this is bookkeeping and keeps the reservations table readable.
create or replace function public.release_expired_reservations() returns int
language sql security definer set search_path = public as $$
  with u as (update public.ticket_reservations set status = 'expired'
             where kind = 'ticket' and status = 'held' and expires_at <= now() returning 1)
  select count(*)::int from u;
$$;

revoke all on function public.webhook_begin(text,text,boolean), public.webhook_finish(text,text),
  public.confirm_checkout(text,text,text,int,int,int,text,text,text,boolean), public.mark_checkout_processing(text,text,text),
  public.fail_checkout(text,text), public.record_auto_refund(text,text), public.record_refund(text,text,int),
  public.release_expired_reservations() from public, anon, authenticated;
grant execute on function public.webhook_begin(text,text,boolean), public.webhook_finish(text,text),
  public.confirm_checkout(text,text,text,int,int,int,text,text,text,boolean), public.mark_checkout_processing(text,text,text),
  public.fail_checkout(text,text), public.record_auto_refund(text,text), public.record_refund(text,text,int),
  public.release_expired_reservations() to service_role;
