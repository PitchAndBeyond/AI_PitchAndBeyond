-- Payments & check-in stage, part 3: presenter payments.
-- Approving a startup holds one seat until the payment deadline and emails a link to presenter-pay.html?p=TOKEN.
-- That page creates a fresh Stripe Checkout session per click (Stripe sessions live 24h at most; deadlines are days).

alter table public.startup_applications
  add column payment_deadline timestamptz,
  add column payment_token text unique check (payment_token is null or char_length(payment_token) >= 32),
  add column payment_reminder_sent_at timestamptz;
alter table public.startup_applications drop constraint startup_applications_status_check;
alter table public.startup_applications add constraint startup_applications_status_check check (status in
  ('submitted','under_review','waitlisted','approved','payment_pending','payment_expired','confirmed','rejected','withdrawn'));

-- Leaving payment_pending any other way than paying releases the held seat.
create or replace function public.release_presenter_hold() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'payment_pending' and new.status not in ('payment_pending','confirmed') then
    update public.ticket_reservations set status = case when new.status = 'payment_expired' then 'expired' else 'released' end
    where startup_application_id = new.id and kind = 'presenter' and status in ('held','awaiting_payment');
  end if;
  return new;
end $$;
create trigger startup_applications_release_hold after update of status on public.startup_applications
  for each row execute function public.release_presenter_hold();

create or replace function public.presenter_email_payload(p_app uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.event_email_details(a.event_id) || jsonb_build_object(
    'name', a.founder_name, 'startup_name', a.startup_name,
    'price_cents', r.price_cents, 'currency', r.currency,
    'deadline', trim(to_char(a.payment_deadline at time zone e.timezone, 'FMDay, FMMonth FMDD, YYYY "at" FMHH12:MI AM')) || ' (Boston time)',
    'pay_path', '/presenter-pay.html?p=' || a.payment_token)
  from public.startup_applications a join public.events e on e.id = a.event_id
  left join public.ticket_reservations r on r.startup_application_id = a.id and r.kind = 'presenter' and r.status in ('held','awaiting_payment')
  where a.id = p_app
$$;

-- Admin: approve a startup for an event, hold a seat, email the payment link.
create or replace function public.admin_approve_presenter(p_app uuid, p_event uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; e record; tt record; days int := greatest(public.setting_int('presenter_payment_deadline_days', 5), 1);
        deadline timestamptz; rid uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into a from public.startup_applications where id = p_app for update;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  if a.status not in ('submitted','under_review','waitlisted','approved','payment_expired') then
    raise exception 'This application is %; it can''t be approved for payment again.', replace(a.status, '_', ' ') using errcode = '22023';
  end if;
  select * into e from public.events where id = p_event for update;
  if not found or e.event_type <> 'AI Pitch Night' or e.status in ('cancelled','completed') then
    raise exception 'Choose an upcoming AI Pitch Night.' using errcode = '22023'; end if;
  select * into tt from public.ticket_types where event_id = e.id and kind = 'presenter' and is_active order by price_cents limit 1;
  if not found then raise exception 'This event has no presenter ticket type yet. Add one with its price first.' using errcode = '22023'; end if;
  if (e.capacity is not null and public.seats_taken(e.id) >= e.capacity)
     or (tt.capacity is not null and public.seats_taken(e.id, tt.id) >= tt.capacity) then
    raise exception 'No seats left for another presenter at this event.' using errcode = '22023'; end if;
  deadline := now() + make_interval(days => days);
  if e.starts_at is not null then deadline := least(deadline, e.starts_at - interval '1 day'); end if;
  if deadline < now() + interval '12 hours' then raise exception 'The event is too soon to send a payment link.' using errcode = '22023'; end if;

  insert into public.ticket_reservations(event_id, ticket_type_id, kind, startup_application_id, price_cents, currency, expires_at)
  values (e.id, tt.id, 'presenter', a.id, tt.price_cents, tt.currency, deadline) returning id into rid;
  update public.startup_applications set status = 'payment_pending', status_changed_at = now(), event_id = e.id,
    payment_deadline = deadline, payment_token = public.new_ticket_token(), payment_reminder_sent_at = null
  where id = a.id;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'presenter_approved', 'startup_applications', a.id::text,
          jsonb_build_object('from', a.status, 'event_id', e.id, 'deadline', deadline, 'price_cents', tt.price_cents));
  perform public.enqueue_email('presenter_link:' || rid, a.email, 'presenter_payment_link', public.presenter_email_payload(a.id));
  return jsonb_build_object('ok', true, 'deadline', deadline, 'price_cents', tt.price_cents);
end $$;

-- presenter-pay.html: what the founder sees (no email returned).
create or replace function public.get_presenter_payment(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('startup_name', a.startup_name, 'founder_name', a.founder_name,
    'status', case when a.status = 'confirmed' then 'paid'
                   when a.status = 'payment_pending' and a.payment_deadline > now() then 'payable'
                   when a.status in ('payment_pending','payment_expired') then 'expired'
                   else 'not_available' end,
    'deadline', a.payment_deadline,
    'price_cents', (select price_cents from public.ticket_types where event_id = a.event_id and kind = 'presenter' and is_active order by price_cents limit 1),
    'currency', 'usd') || public.event_email_details(a.event_id)
  from public.startup_applications a
  where char_length(coalesce(p_token, '')) >= 32 and a.payment_token = p_token
$$;

-- presenter-checkout Edge Function (service role): everything needed to create a Checkout session.
create or replace function public.begin_presenter_checkout(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; r record;
begin
  select * into a from public.startup_applications where char_length(coalesce(p_token, '')) >= 32 and payment_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if a.status = 'confirmed' then return jsonb_build_object('ok', false, 'reason', 'paid'); end if;
  if a.status <> 'payment_pending' or a.payment_deadline <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  select * into r from public.ticket_reservations
    where startup_application_id = a.id and kind = 'presenter' and status in ('held','awaiting_payment');
  if not found then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  return jsonb_build_object('ok', true, 'reservation_id', r.id, 'price_cents', r.price_cents, 'currency', r.currency,
    'email', a.email, 'founder_name', a.founder_name, 'startup_name', a.startup_name, 'deadline', a.payment_deadline,
    'application_id', a.id) || public.event_email_details(a.event_id);
end $$;

-- Scheduled (pg_cron, hourly): one reminder before the deadline; after it, release the seat for admin review.
create or replace function public.presenter_payment_jobs() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; hrs int := greatest(public.setting_int('presenter_reminder_hours', 48), 1); n_rem int := 0; n_exp int := 0;
begin
  for a in select * from public.startup_applications where status = 'payment_pending' and payment_reminder_sent_at is null
             and payment_deadline > now() and payment_deadline <= now() + make_interval(hours => hrs) for update skip locked loop
    perform public.enqueue_email('presenter_reminder:' || a.id || ':' || a.payment_token, a.email, 'presenter_payment_reminder',
      public.presenter_email_payload(a.id));
    update public.startup_applications set payment_reminder_sent_at = now() where id = a.id;
    n_rem := n_rem + 1;
  end loop;
  for a in select * from public.startup_applications where status = 'payment_pending' and payment_deadline <= now() for update skip locked loop
    update public.startup_applications set status = 'payment_expired', status_changed_at = now() where id = a.id;
    insert into public.audit_logs(action, entity, entity_id, details)
    values ('presenter_payment_expired', 'startup_applications', a.id::text, jsonb_build_object('deadline', a.payment_deadline));
    n_exp := n_exp + 1;
  end loop;
  return jsonb_build_object('reminders', n_rem, 'expired', n_exp);
end $$;

revoke all on function public.presenter_email_payload(uuid), public.begin_presenter_checkout(text),
  public.presenter_payment_jobs(), public.release_presenter_hold() from public, anon, authenticated;
grant execute on function public.presenter_email_payload(uuid), public.begin_presenter_checkout(text),
  public.presenter_payment_jobs() to service_role;
revoke all on function public.admin_approve_presenter(uuid, uuid) from public, anon;
grant execute on function public.admin_approve_presenter(uuid, uuid) to authenticated;
grant execute on function public.get_presenter_payment(text) to anon, authenticated;
