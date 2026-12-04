-- Phase A (production readiness), from the December 2026 audit:
--   1. Email delivery within free-tier limits: quota-aware claiming, priority for ticket/payment emails, deferral
--      (Resend quota errors no longer burn attempts), worker heartbeat, admin outbox view with retry/cancel.
--   2. Operations health: one admin-only summary (email, scheduled jobs, webhooks, payments, usage vs. limits) and an
--      hourly alert job that emails the configured address once per distinct set of problems per day.
--   3. Correctness: past events are completed automatically; a persistent "refunds owed" list; retention clean-up.
--   4. Payments integrity: Stripe disputes and VIP invoice refunds are recorded; deleted members are recognised.
--   5. Privacy: door staff search by name only; member photos only for listed members; no Boston default city on
--      records that aren't tied to a city; masked email in checkout_status; outbox payloads (ticket links) hidden.
-- Nothing here sends email or touches Stripe by itself. Scheduled jobs are added in supabase/scheduled-jobs.sql.

-- ---------- 1. Settings (private) ----------
-- usage_limits: the plan limits warnings are measured against (free tiers by default; an admin updates them if a
-- plan changes; nothing here upgrades anything). ops_alerts: who gets operational alert emails.
insert into public.platform_settings (key, value, is_public) values
  ('usage_limits', jsonb_build_object('email_daily', 100, 'email_monthly', 3000, 'db_mb', 500, 'storage_mb', 1024,
                                      'auth_users', 50000, 'edge_calls_monthly', 500000), false),
  ('ops_alerts', jsonb_build_object('email', '', 'enabled', true), false)
on conflict (key) do nothing;

create or replace function public.usage_limit(p_key text, p_default int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>p_key)::int from public.platform_settings where key = 'usage_limits'), p_default)
$$;

-- ---------- 2. Email delivery ----------
-- send_generation: bumped when an admin retries a failed email, so Resend's 24-hour idempotency cache (keyed on
-- dedupe_key) doesn't replay the earlier failure. The worker sends Idempotency-Key = dedupe_key[:rN].
alter table public.email_outbox add column send_generation int not null default 0 check (send_generation between 0 and 50);

-- Payloads can contain ticket and payment links (bearer tokens): admins read the delivery log without them.
revoke select on public.email_outbox from anon, authenticated;
grant select (id, dedupe_key, to_email, template, category, status, attempts, max_attempts, next_attempt_at, locked_at,
              last_error, provider_message_id, sent_at, created_at, updated_at, send_generation)
  on public.email_outbox to authenticated;

create or replace function public.email_priority(p_template text) returns int
language sql immutable as $$
  select case when p_template in ('ticket_confirmation','complimentary_ticket','ticket_cancelled','late_payment_refund',
    'presenter_payment_link','presenter_payment_reminder','event_reminder','vip_payment_failed','ops_alert') then 0 else 1 end
$$;

-- Emails the plan still allows today/this month (UTC, as Resend counts). In-flight ('sending') rows count too.
create or replace function public.email_quota_remaining() returns int
language plpgsql stable security definer set search_path = public as $$
declare
  day0 timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  mon0 timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  d int; m int;
begin
  select count(*) filter (where (status = 'sent' and sent_at >= day0) or status = 'sending'),
         count(*) filter (where (status = 'sent' and sent_at >= mon0) or status = 'sending')
    into d, m from public.email_outbox where status in ('sent','sending') and coalesce(sent_at, now()) >= mon0;
  return greatest(0, least(public.usage_limit('email_daily', 100) - d, public.usage_limit('email_monthly', 3000) - m));
end $$;

-- Same contract as before, plus: never claims more than the remaining quota (emails simply wait as 'pending', with
-- no attempt used), and ticket/payment emails go first.
create or replace function public.claim_emails(p_limit int default 20)
returns setof public.email_outbox language plpgsql security definer set search_path = public as $$
declare n int := least(greatest(1, least(p_limit, 100)), public.email_quota_remaining());
begin
  if n <= 0 then return; end if;
  return query
  update public.email_outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1
  where o.id in (
    select id from public.email_outbox
    where ((status = 'pending' and next_attempt_at <= now())
        or (status = 'sending' and locked_at < now() - interval '10 minutes'))
      and attempts < max_attempts
    order by public.email_priority(template), next_attempt_at
    limit n
    for update skip locked)
  returning o.*;
end $$;

-- Resend quota or rate limit reached: put the email back without using up an attempt.
create or replace function public.mark_email_deferred(p_id uuid, p_until timestamptz, p_error text)
returns void language sql security definer set search_path = public as $$
  update public.email_outbox set status = 'pending', attempts = greatest(attempts - 1, 0), locked_at = null,
         next_attempt_at = greatest(coalesce(p_until, now() + interval '1 minute'), now()), last_error = left(p_error, 1000)
  where id = p_id and status = 'sending';
$$;

-- The worker reports every run (after its secret check), including configuration problems, so the admin page can say
-- "RESEND_API_KEY is not set" instead of leaving emails silently pending.
create or replace function public.email_worker_heartbeat(p_result jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.platform_settings (key, value, is_public)
  values ('email_worker', coalesce(p_result, '{}') || jsonb_build_object('at', now()), false)
  on conflict (key) do update set value = excluded.value, updated_at = now();
$$;

-- Admin delivery log: paged, searchable, no payloads.
create or replace function public.admin_email_outbox(p_status text default null, p_search text default null,
  p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(trim(coalesce(p_search, '')), '');
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status is not null and p_status not in ('pending','sending','sent','failed','cancelled','attention') then
    raise exception 'Unknown status filter' using errcode = '22023'; end if;
  q := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return (with f as (
      select o.* from public.email_outbox o
      where (p_status is null or (p_status = 'attention' and (o.status = 'failed'
                or (o.status = 'pending' and o.next_attempt_at < now() - interval '15 minutes')))
             or o.status = p_status)
        and (q is null or o.to_email::text ilike q or o.template ilike q or o.dedupe_key ilike q))
    select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'to_email', to_email, 'template', template, 'status', status,
        'attempts', attempts, 'max_attempts', max_attempts, 'next_attempt_at', next_attempt_at, 'last_error', last_error,
        'sent_at', sent_at, 'created_at', created_at, 'scrubbed', payload ? '_scrubbed') order by created_at desc)
      from (select * from f order by created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)
            offset greatest(coalesce(p_offset, 0), 0)) page), '[]'::jsonb)));
end $$;

-- Retry (failed/cancelled → pending, fresh attempts) or cancel (pending/failed → cancelled). Sent emails are never
-- touched, and emails whose payload was removed by retention can't be retried.
create or replace function public.admin_email_action(p_action text, p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_action not in ('retry','cancel') then raise exception 'Unknown action' using errcode = '22023'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 or cardinality(p_ids) > 500 then
    raise exception 'Choose between 1 and 500 emails' using errcode = '22023'; end if;
  if p_action = 'retry' then
    update public.email_outbox set status = 'pending', attempts = 0, next_attempt_at = now(), locked_at = null,
           send_generation = least(send_generation + 1, 50), last_error = 'Retry requested by an administrator'
    where id = any(p_ids) and status in ('failed','cancelled') and not payload ? '_scrubbed';
  else
    update public.email_outbox set status = 'cancelled', locked_at = null, last_error = 'Cancelled by an administrator'
    where id = any(p_ids) and status in ('pending','failed');
  end if;
  get diagnostics n = row_count;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'email_' || p_action, 'email_outbox', null, jsonb_build_object('requested', cardinality(p_ids), 'changed', n));
  return n;
end $$;

-- ---------- 3. Operational alert template ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed','vip_member_warning',
   'city_partner_application_received','city_partner_application_admin',
   'ops_alert'));

-- ---------- 4. Payments integrity ----------
-- Disputes (chargebacks) for tickets, presenter fees and VIP invoices. Recorded by the signed webhook only.
create table public.payment_disputes (
  id uuid primary key default gen_random_uuid(),
  stripe_dispute_id text not null unique check (stripe_dispute_id ~ '^(dp|du)_'),
  stripe_charge_id text,
  stripe_payment_intent_id text,
  payment_id uuid references public.payments(id) on delete set null,
  membership_invoice_id uuid references public.membership_invoices(id) on delete set null,
  amount_cents int not null default 0 check (amount_cents >= 0),
  currency text not null default 'usd',
  reason text,
  status text not null check (char_length(status) between 1 and 40),
  livemode boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger payment_disputes_touch before update on public.payment_disputes for each row execute function public.touch_updated_at();
alter table public.payment_disputes enable row level security;
create policy pd_admin_read on public.payment_disputes for select using (public.is_admin());
revoke insert, update, delete on public.payment_disputes from anon, authenticated;

alter table public.membership_invoices add column refunded_cents int not null default 0 check (refunded_cents >= 0);

-- Idempotent: the same dispute id is updated in place (status changes arrive as later events).
create or replace function public.record_dispute(p_dispute text, p_charge text, p_payment_intent text, p_amount int,
  p_currency text, p_reason text, p_status text, p_livemode boolean, p_invoice text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay uuid; inv uuid; fresh boolean;
begin
  select id into pay from public.payments where p_payment_intent is not null and stripe_payment_intent_id = p_payment_intent;
  select id into inv from public.membership_invoices where p_invoice is not null and stripe_invoice_id = p_invoice;
  insert into public.payment_disputes (stripe_dispute_id, stripe_charge_id, stripe_payment_intent_id, payment_id,
    membership_invoice_id, amount_cents, currency, reason, status, livemode, closed_at)
  values (p_dispute, p_charge, p_payment_intent, pay, inv, greatest(coalesce(p_amount, 0), 0), coalesce(p_currency, 'usd'),
          left(p_reason, 100), left(coalesce(p_status, 'unknown'), 40), coalesce(p_livemode, false),
          case when p_status in ('won','lost','warning_closed') then now() end)
  on conflict (stripe_dispute_id) do update set status = excluded.status, amount_cents = excluded.amount_cents,
    reason = coalesce(excluded.reason, payment_disputes.reason),
    payment_id = coalesce(payment_disputes.payment_id, excluded.payment_id),
    membership_invoice_id = coalesce(payment_disputes.membership_invoice_id, excluded.membership_invoice_id),
    closed_at = case when excluded.status in ('won','lost','warning_closed') then coalesce(payment_disputes.closed_at, now()) end
  returning (xmax = 0) into fresh;
  insert into public.audit_logs(action, entity, entity_id, details)
  values (case when fresh then 'dispute_opened' else 'dispute_updated' end, 'payment_disputes', p_dispute,
          jsonb_build_object('status', p_status, 'amount_cents', p_amount, 'payment_id', pay, 'invoice_id', inv));
  return jsonb_build_object('result', case when fresh then 'recorded' else 'updated' end,
                            'linked', case when pay is not null then 'payment' when inv is not null then 'vip_invoice' else 'none' end);
end $$;

-- VIP invoice refunds (charge.refunded on a subscription invoice). Cumulative amount, so replays are harmless.
create or replace function public.vip_record_invoice_refund(p_invoice text, p_amount_refunded int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.membership_invoices set refunded_cents = least(greatest(refunded_cents, coalesce(p_amount_refunded, 0)), amount_paid_cents)
  where stripe_invoice_id = p_invoice;
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('result', 'unknown'); end if;
  insert into public.audit_logs(action, entity, entity_id, details)
  values ('vip_invoice_refunded', 'membership_invoices', p_invoice, jsonb_build_object('refunded_cents', p_amount_refunded));
  return jsonb_build_object('result', 'recorded');
end $$;

-- A member who deleted their account: their membership rows are gone, so late subscription/invoice events have
-- nothing to apply. The webhook acknowledges them instead of failing (and Stripe retrying) for three days.
create or replace function public.vip_user_deleted(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user is not null and not exists (select 1 from auth.users where id = p_user)
$$;

-- VIP revenue now net of recorded refunds.
create or replace function public.admin_vip_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'by_access', (select coalesce(jsonb_object_agg(a, n), '{}') from (select public.vip_access(user_id) a, count(*) n
                   from public.vip_memberships group by 1) s),
    'listed', (select count(*) from public.vip_memberships m where public.vip_listed(m.user_id)),
    'growth', (select coalesce(jsonb_agg(jsonb_build_object('month', mon, 'joined', n) order by mon), '[]') from (
                 select to_char(date_trunc('month', joined_at at time zone 'America/New_York'), 'YYYY-MM') mon, count(*) n
                 from public.vip_memberships group by 1) g),
    'revenue', (select jsonb_build_object(
                  'collected_cents', coalesce(sum(amount_paid_cents - refunded_cents) filter (where status = 'paid'), 0),
                  'refunded_cents', coalesce(sum(refunded_cents), 0),
                  'paid_invoices', count(*) filter (where status = 'paid'), 'failed_invoices', count(*) filter (where status = 'failed'))
                from public.membership_invoices),
    'offer', (select value from public.platform_settings where key = 'vip_offer'));
end $$;

-- ---------- 5. Refunds owed (cancelled events) ----------
-- Persistent version of the list admin_cancel_event returns once: every payment for a cancelled event that still
-- has money not refunded. It empties itself as Stripe's charge.refunded webhooks are recorded.
create or replace function public.admin_refunds_due(p_event uuid default null)
returns table (event_id uuid, event_theme text, payment_id uuid, kind text, attendee_name text, email text,
               amount_due_cents int, stripe_payment_intent_id text, payment_status text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select e.id, e.theme, p.id, p.kind, t.attendee_name, coalesce(t.email, p.email)::text,
           p.amount_total_cents - p.refunded_cents, p.stripe_payment_intent_id, p.status
    from public.payments p join public.events e on e.id = p.event_id
    left join public.tickets t on t.payment_id = p.id
    where e.status = 'cancelled' and (p_event is null or e.id = p_event)
      and p.status in ('paid','partially_refunded') and coalesce(p.amount_total_cents, 0) - p.refunded_cents > 0
    order by e.planned_month, t.attendee_name;
end $$;

-- ---------- 6. Event completion and retention (scheduled) ----------
-- Past events with a confirmed date become 'completed' and stop selling. Events without a confirmed date are left
-- alone (Operations health lists them instead). Idempotent; one audit row per event.
create or replace function public.complete_past_events() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with done as (
    update public.events set status = 'completed', registration_status = 'closed'
    where status in ('planned','coming_soon','registration_open','sold_out') and starts_at is not null
      and coalesce(ends_at, starts_at + interval '4 hours') < now() - interval '6 hours'
    returning id, theme)
  insert into public.audit_logs(action, entity, entity_id, details)
  select 'event_completed_auto', 'events', id::text, jsonb_build_object('theme', theme) from done;
  get diagnostics n = row_count;
  return n;
end $$;

-- Keeps the free-tier database small and limits how long personal data and ticket links are kept.
create or replace function public.purge_operational_data() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int := 0;
begin
  delete from public.rate_limits where window_start < now() - interval '2 days';
  get diagnostics a = row_count;
  delete from public.stripe_webhook_events where processed_at < now() - interval '180 days';
  get diagnostics b = row_count;
  update public.email_outbox set payload = jsonb_build_object('_scrubbed', true)
  -- updated_at is touched on every write, so age is measured from creation or the last send.
  where not payload ? '_scrubbed'
    and ((status in ('sent','cancelled') and greatest(created_at, coalesce(sent_at, created_at)) < now() - interval '30 days')
      or (status = 'failed' and greatest(created_at, coalesce(sent_at, created_at)) < now() - interval '90 days'));
  get diagnostics c = row_count;
  if to_regclass('cron.job_run_details') is not null then
    begin
      execute 'delete from cron.job_run_details where end_time < now() - interval ''14 days''';
      get diagnostics d = row_count;
    exception when others then d := -1; end;
  end if;
  return jsonb_build_object('rate_limits', a, 'webhook_events', b, 'email_payloads_scrubbed', c, 'cron_history', d);
end $$;

-- ---------- 7. Operations health ----------
-- Scheduled jobs: compared with the list supabase/scheduled-jobs.sql creates. pg_cron/pg_net may be missing (not
-- enabled yet) or unreadable: that is reported, never an error.
create or replace function public.ops_cron_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  expected text[] := array['send-emails','release-reservations','presenter-payments','event-reminders','vip-membership',
                           'ops-health-check','complete-events','retention'];
  jobs jsonb; net jsonb := null;
begin
  if to_regclass('cron.job') is null or to_regclass('cron.job_run_details') is null then
    return jsonb_build_object('available', false, 'jobs', '[]'::jsonb, 'expected', to_jsonb(expected));
  end if;
  begin
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'scheduled', j.jobid is not null, 'schedule', j.schedule,
        'active', j.active, 'last_status', r.status, 'last_message', left(r.return_message, 300), 'last_start', r.start_time,
        'last_end', r.end_time, 'failures_24h', coalesce(c.f, 0), 'runs_24h', coalesce(c.n, 0)) order by x.i), '[]'::jsonb)
      from unnest($1) with ordinality as x(name, i)
      left join cron.job j on j.jobname = x.name
      left join lateral (select d.status, d.return_message, d.start_time, d.end_time from cron.job_run_details d
                         where d.jobid = j.jobid order by d.start_time desc limit 1) r on true
      left join lateral (select count(*) n, count(*) filter (where d.status = 'failed') f from cron.job_run_details d
                         where d.jobid = j.jobid and d.start_time > now() - interval '24 hours') c on true $q$
      into jobs using expected;
  exception when others then
    return jsonb_build_object('available', false, 'error', 'Scheduled job history is not readable: ' || left(sqlerrm, 200),
                              'jobs', '[]'::jsonb, 'expected', to_jsonb(expected));
  end;
  -- pg_net keeps recent HTTP responses (the email job is the only HTTP call): shows e.g. 401/500 from send-emails.
  if to_regclass('net._http_response') is not null then
    begin
      execute $q$ select jsonb_build_object('last_status', (select status_code from net._http_response order by created desc limit 1),
          'last_error', (select left(error_msg, 300) from net._http_response order by created desc limit 1),
          'last_at', (select max(created) from net._http_response),
          'non_2xx_24h', (select count(*) from net._http_response where created > now() - interval '24 hours'
                          and (status_code is null or status_code not between 200 and 299))) $q$ into net;
    exception when others then net := null; end;
  end if;
  return jsonb_build_object('available', true, 'jobs', jobs, 'expected', to_jsonb(expected), 'http', net);
end $$;

-- Everything the Operations page and the alert job need, from real tables only. Internal (service role); admins use
-- admin_ops_health().
create or replace function public.ops_health() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  day0 timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  mon0 timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  em jsonb; wh jsonb; pay jsonb; ev jsonb; us jsonb; cr jsonb; worker jsonb; issues jsonb := '[]'::jsonb;
  lim_d int := public.usage_limit('email_daily', 100); lim_m int := public.usage_limit('email_monthly', 3000);
  lim_db int := public.usage_limit('db_mb', 500); lim_st int := public.usage_limit('storage_mb', 1024);
  lim_au int := public.usage_limit('auth_users', 50000);
  db_bytes bigint := pg_database_size(current_database()); st_bytes bigint := 0; users int;
begin
  select jsonb_build_object(
      'pending', count(*) filter (where status = 'pending'),
      'overdue', count(*) filter (where status = 'pending' and next_attempt_at < now() - interval '15 minutes'),
      'sending', count(*) filter (where status = 'sending'),
      'failed', count(*) filter (where status = 'failed'),
      'failed_7d', count(*) filter (where status = 'failed' and updated_at > now() - interval '7 days'),
      'sent_today', count(*) filter (where status = 'sent' and sent_at >= day0),
      'sent_month', count(*) filter (where status = 'sent' and sent_at >= mon0),
      'limit_daily', lim_d, 'limit_monthly', lim_m,
      'oldest_overdue', min(next_attempt_at) filter (where status = 'pending' and next_attempt_at < now() - interval '15 minutes'))
    into em from public.email_outbox;
  select value into worker from public.platform_settings where key = 'email_worker';
  em := em || jsonb_build_object('worker', worker);

  select jsonb_build_object(
      'last_received', max(received_at),
      'received_7d', count(*) filter (where received_at > now() - interval '7 days'),
      'failing', count(*) filter (where processed_at is null and last_error is not null),
      'waiting', count(*) filter (where processed_at is null and last_error is null and received_at < now() - interval '10 minutes'),
      'livemode', count(*) filter (where livemode),
      'recent_failures', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'type', type, 'attempts', attempts,
          'received_at', received_at, 'error', left(last_error, 300)) order by received_at desc)
        from (select * from public.stripe_webhook_events where processed_at is null and last_error is not null
              order by received_at desc limit 20) f), '[]'::jsonb))
    into wh from public.stripe_webhook_events;

  select jsonb_build_object(
      'paid_7d', (select count(*) from public.payments where status in ('paid','partially_refunded') and paid_at > now() - interval '7 days'),
      'failed_7d', (select count(*) from public.payments where status = 'failed' and updated_at > now() - interval '7 days'),
      'expired_7d', (select count(*) from public.payments where status = 'expired' and updated_at > now() - interval '7 days'),
      'processing', (select count(*) from public.payments where status = 'processing'),
      'refund_pending', (select count(*) from public.payments where status = 'refund_pending'),
      'livemode', (select count(*) from public.payments where livemode),
      'missing_fee', (select count(*) from public.payments where status in ('paid','partially_refunded') and fee_cents is null),
      'refunds_owed', (select count(*) from public.payments p join public.events e on e.id = p.event_id
                       where e.status = 'cancelled' and p.status in ('paid','partially_refunded')
                         and coalesce(p.amount_total_cents, 0) - p.refunded_cents > 0),
      'refunds_owed_cents', (select coalesce(sum(coalesce(p.amount_total_cents, 0) - p.refunded_cents), 0) from public.payments p
                             join public.events e on e.id = p.event_id
                             where e.status = 'cancelled' and p.status in ('paid','partially_refunded')),
      'disputes_open', (select count(*) from public.payment_disputes where status not in ('won','lost','warning_closed')),
      'vip_failed_30d', (select count(*) from public.membership_invoices where status = 'failed' and created_at > now() - interval '30 days'))
    into pay;

  select jsonb_build_object(
      'undated_past', (select count(*) from public.events where status not in ('completed','cancelled') and starts_at is null
                       and planned_month < date_trunc('month', now())::date),
      'completed', (select count(*) from public.events where status = 'completed'),
      'upcoming_dated', (select count(*) from public.events where status not in ('completed','cancelled') and starts_at > now()))
    into ev;

  if to_regclass('storage.objects') is not null then
    begin execute 'select coalesce(sum((metadata->>''size'')::bigint), 0) from storage.objects' into st_bytes;
    exception when others then st_bytes := null; end;
  end if;
  select count(*) into users from auth.users;
  us := jsonb_build_object('db_bytes', db_bytes, 'db_limit_mb', lim_db, 'storage_bytes', st_bytes, 'storage_limit_mb', lim_st,
                           'auth_users', users, 'auth_limit', lim_au,
                           'edge_calls_limit', public.usage_limit('edge_calls_monthly', 500000));
  cr := public.ops_cron_status();

  -- Issues: error = needs action now; warning = look soon.
  if (em->>'overdue')::int > 0 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'email_stalled', 'level', 'error',
      'text', format('%s email(s) have been waiting more than 15 minutes: the email job is not running or not configured.', em->>'overdue'))); end if;
  if worker is not null and (worker->>'ok')::boolean is false and (worker->>'at')::timestamptz > now() - interval '1 hour' then
    issues := issues || jsonb_build_array(jsonb_build_object('code', 'email_worker_error', 'level', 'error',
      'text', 'Email worker: ' || coalesce(worker->>'error', 'reported a problem'))); end if;
  if (em->>'failed_7d')::int > 0 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'email_failed', 'level', 'warning',
      'text', format('%s email(s) failed in the last 7 days.', em->>'failed_7d'))); end if;
  if (em->>'sent_today')::int >= lim_d or (em->>'sent_month')::int >= lim_m then
    issues := issues || jsonb_build_array(jsonb_build_object('code', 'email_quota_reached', 'level', 'error',
      'text', 'The email sending limit is reached; further emails wait until it resets.'));
  elsif (em->>'sent_today')::int >= lim_d * 0.8 or (em->>'sent_month')::int >= lim_m * 0.8 then
    issues := issues || jsonb_build_array(jsonb_build_object('code', 'email_quota_near', 'level', 'warning',
      'text', 'Email sending is above 80% of the daily or monthly limit.')); end if;
  if (wh->>'failing')::int > 0 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'webhook_failing', 'level', 'error',
      'text', format('%s Stripe event(s) failed to process (Stripe retries them).', wh->>'failing'))); end if;
  if (pay->>'disputes_open')::int > 0 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'dispute_open', 'level', 'error',
      'text', format('%s payment dispute(s) need a response in Stripe.', pay->>'disputes_open'))); end if;
  if (pay->>'refunds_owed')::int > 0 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'refunds_owed', 'level', 'warning',
      'text', format('%s payment(s) for cancelled events are not refunded yet.', pay->>'refunds_owed'))); end if;
  if (pay->>'livemode')::int > 0 or (wh->>'livemode')::int > 0 then issues := issues || jsonb_build_array(jsonb_build_object(
      'code', 'livemode_seen', 'level', 'warning', 'text', 'Live-mode Stripe activity was recorded although payments are in test mode.')); end if;
  if not (cr->>'available')::boolean then issues := issues || jsonb_build_array(jsonb_build_object('code', 'cron_unavailable', 'level', 'warning',
      'text', coalesce(cr->>'error', 'Scheduled jobs (pg_cron) are not enabled yet.')));
  else
    if exists (select 1 from jsonb_array_elements(cr->'jobs') j where not (j->>'scheduled')::boolean) then
      issues := issues || jsonb_build_array(jsonb_build_object('code', 'cron_missing', 'level', 'error', 'text', 'Scheduled job(s) missing: ' ||
        (select string_agg(j->>'name', ', ') from jsonb_array_elements(cr->'jobs') j where not (j->>'scheduled')::boolean))); end if;
    if exists (select 1 from jsonb_array_elements(cr->'jobs') j where (j->>'failures_24h')::int > 0) then
      issues := issues || jsonb_build_array(jsonb_build_object('code', 'cron_failing', 'level', 'error', 'text', 'Scheduled job(s) failing: ' ||
        (select string_agg(j->>'name', ', ') from jsonb_array_elements(cr->'jobs') j where (j->>'failures_24h')::int > 0))); end if;
  end if;
  if db_bytes >= lim_db * 1048576.0 * 0.8 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'usage_db',
      'level', case when db_bytes >= lim_db * 1048576.0 then 'error' else 'warning' end,
      'text', format('Database size is %s MB of %s MB.', round(db_bytes / 1048576.0), lim_db))); end if;
  if st_bytes is not null and st_bytes >= lim_st * 1048576.0 * 0.8 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'usage_storage',
      'level', case when st_bytes >= lim_st * 1048576.0 then 'error' else 'warning' end,
      'text', format('File storage is %s MB of %s MB.', round(st_bytes / 1048576.0), lim_st))); end if;
  if users >= lim_au * 0.8 then issues := issues || jsonb_build_array(jsonb_build_object('code', 'usage_auth', 'level', 'warning',
      'text', format('%s accounts against a limit of %s monthly active users.', users, lim_au))); end if;

  return jsonb_build_object('checked_at', now(), 'email', em, 'webhooks', wh, 'payments', pay, 'events', ev,
                            'usage', us, 'cron', cr, 'issues', issues);
end $$;

create or replace function public.admin_ops_health() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return public.ops_health() || jsonb_build_object('settings', jsonb_build_object(
    'alerts', (select value from public.platform_settings where key = 'ops_alerts'),
    'limits', (select value from public.platform_settings where key = 'usage_limits')));
end $$;

create or replace function public.admin_set_ops_settings(p_alert_email text, p_alerts_enabled boolean, p_limits jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare email text := lower(trim(coalesce(p_alert_email, ''))); lim jsonb := '{}'; k text; v int;
  bounds constant jsonb := '{"email_daily":[1,10000000],"email_monthly":[1,100000000],"db_mb":[1,10000000],
                             "storage_mb":[1,100000000],"auth_users":[1,100000000],"edge_calls_monthly":[1,1000000000]}';
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if email <> '' and (email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(email) > 254) then
    raise exception 'Enter a valid email address for alerts, or leave it empty.' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(bounds) loop
    begin v := (p_limits->>k)::int; exception when others then v := null; end;
    if v is null or v < (bounds->k->>0)::int or v > (bounds->k->>1)::int then
      raise exception 'Limit "%" must be a whole number of at least 1.', k using errcode = '22023'; end if;
    lim := lim || jsonb_build_object(k, v);
  end loop;
  update public.platform_settings set value = jsonb_build_object('email', email, 'enabled', coalesce(p_alerts_enabled, true)),
         updated_by = auth.uid(), updated_at = now() where key = 'ops_alerts';
  update public.platform_settings set value = lim, updated_by = auth.uid(), updated_at = now() where key = 'usage_limits';
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'ops_settings', 'platform_settings', 'ops_alerts,usage_limits',
          jsonb_build_object('alerts_enabled', coalesce(p_alerts_enabled, true), 'alert_email_set', email <> '', 'limits', lim));
  return jsonb_build_object('alerts', jsonb_build_object('email', email, 'enabled', coalesce(p_alerts_enabled, true)), 'limits', lim);
end $$;

-- Hourly (scheduled): one alert email per distinct set of problems per UTC day, to the configured address only.
create or replace function public.ops_alert_job() returns jsonb
language plpgsql security definer set search_path = public as $$
declare h jsonb := public.ops_health(); cfg jsonb; codes text; queued boolean := false;
begin
  select value into cfg from public.platform_settings where key = 'ops_alerts';
  select string_agg(i->>'code', ',' order by i->>'code') into codes from jsonb_array_elements(h->'issues') i;
  if codes is not null and coalesce((cfg->>'enabled')::boolean, true) and coalesce(cfg->>'email', '') <> '' then
    queued := public.enqueue_email('ops_alert:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD') || ':' || md5(codes),
      cfg->>'email', 'ops_alert', jsonb_build_object('issues', h->'issues', 'checked_at', h->'checked_at'));
  end if;
  return jsonb_build_object('issues', coalesce(jsonb_array_length(h->'issues'), 0), 'queued', queued);
end $$;

-- ---------- 8. Privacy fixes ----------
-- 8a. Door staff search by attendee name only (emails are neither returned nor matchable); LIKE wildcards escaped.
create or replace function public.staff_search(p_event uuid, p_query text)
returns table (ticket_id uuid, attendee_name text, ticket_kind text, status text, checked_in_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_query, '')));
begin
  if not public.staffs_event(p_event) then raise exception 'Not authorized for this event' using errcode = '42501'; end if;
  if char_length(q) < 2 then return; end if;
  q := '%' || replace(replace(replace(left(q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select t.id, t.attendee_name, public.ticket_kind_label(t.kind), t.status, t.checked_in_at
    from public.tickets t
    where t.event_id = p_event and lower(t.attendee_name) like q
    order by t.attendee_name limit 25;
end $$;

-- 8b. Member photos: a member who may browse the directory sees photos only of members who are listed and show their
-- photo (not hidden, suspended, out of the directory or with the photo switched off). Owners and admins as before.
create or replace function public.member_photo_visible(p_folder text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_profiles p where p.public_id::text = p_folder and p.show_photo
                 and public.vip_listed(p.user_id))
$$;
drop policy member_photos_select on storage.objects;
create policy member_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'member-photos' and ((storage.foldername(name))[1] = public.my_member_folder() or public.is_admin()
         or (public.can_view_member_photos() and public.member_photo_visible((storage.foldername(name))[1]))));

-- 8c. Records that aren't tied to a city are no longer filed under Boston (a Boston city manager could read every
-- contact message, VIP-interest sign-up and sponsor inquiry nationwide). No city = admins only (manages_city(null)
-- is false for managers). Applications for an event take that event's city.
alter table public.contact_messages alter column city_id drop not null, alter column city_id drop default;
alter table public.vip_interest alter column city_id drop not null, alter column city_id drop default;
alter table public.partner_inquiries alter column city_id drop not null, alter column city_id drop default;
alter table public.startup_applications alter column city_id drop not null, alter column city_id drop default;
alter table public.investor_interests alter column city_id drop not null, alter column city_id drop default;
update public.contact_messages set city_id = null;
-- The VIP list was unique per (city, email); with no city it is unique per email (only Boston existed, so no clashes).
alter table public.vip_interest drop constraint vip_interest_city_id_email_key;
create unique index vip_interest_email_once on public.vip_interest (email);
update public.vip_interest set city_id = null;
update public.partner_inquiries set city_id = case when partnership_interest = 'city_partner' then preferred_city_id end;
update public.startup_applications a set city_id = e.city_id from public.events e where e.id = a.event_id;
update public.startup_applications set city_id = null where event_id is null;
update public.investor_interests a set city_id = e.city_id from public.events e where e.id = a.event_id;
update public.investor_interests set city_id = null where event_id is null;

create or replace function public.city_from_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.event_id is not null then new.city_id := (select city_id from public.events where id = new.event_id);
  else new.city_id := null; end if;
  return new;
end $$;
create trigger startup_applications_city before insert or update of event_id on public.startup_applications
  for each row execute function public.city_from_event();
create trigger investor_interests_city before insert or update of event_id on public.investor_interests
  for each row execute function public.city_from_event();
create or replace function public.partner_inquiry_city() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.city_id := case when new.partnership_interest = 'city_partner' then new.preferred_city_id end;
  return new;
end $$;
create trigger partner_inquiries_city before insert or update of partnership_interest, preferred_city_id on public.partner_inquiries
  for each row execute function public.partner_inquiry_city();
create or replace function public.no_city() returns trigger
language plpgsql security definer set search_path = public as $$ begin new.city_id := null; return new; end $$;
create trigger contact_messages_city before insert on public.contact_messages for each row execute function public.no_city();
create trigger vip_interest_city before insert on public.vip_interest for each row execute function public.no_city();

-- 8d. The checkout success page shows a masked email only (the session id travels in the URL).
create or replace function public.mask_email(p text) returns text
language sql immutable as $$
  select case when p is null or position('@' in p) < 2 then null
              else left(p, 1) || '•••' || substr(p, position('@' in p)) end
$$;
create or replace function public.checkout_status(p_session text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object(
      'status', case when t.id is not null and t.status = 'valid' then 'confirmed'
                     when p.status in ('refund_pending','refunded') then 'refunded'
                     when p.status = 'processing' then 'processing'
                     when p.status in ('failed','expired') then 'failed'
                     else 'pending' end,
      'email', public.mask_email(p.email::text))
    from public.payments p left join public.tickets t on t.payment_id = p.id
    where char_length(coalesce(p_session, '')) >= 10 and p.stripe_session_id = p_session),
    jsonb_build_object('status', 'unknown'))
$$;

-- 8e. default_staff_expiry revealed unpublished event dates to any signed-in user; it's only used inside
-- admin_grant_event_staff.
revoke execute on function public.default_staff_expiry(uuid) from public, anon, authenticated;

-- ---------- 9. Privileges ----------
revoke all on function public.usage_limit(text,int), public.email_quota_remaining(), public.mark_email_deferred(uuid,timestamptz,text),
  public.email_worker_heartbeat(jsonb), public.record_dispute(text,text,text,int,text,text,text,boolean,text),
  public.vip_record_invoice_refund(text,int), public.vip_user_deleted(uuid), public.complete_past_events(),
  public.purge_operational_data(), public.ops_cron_status(), public.ops_health(), public.ops_alert_job(),
  public.city_from_event(), public.partner_inquiry_city(), public.no_city()
  from public, anon, authenticated;
grant execute on function public.usage_limit(text,int), public.email_quota_remaining(), public.mark_email_deferred(uuid,timestamptz,text),
  public.email_worker_heartbeat(jsonb), public.record_dispute(text,text,text,int,text,text,text,boolean,text),
  public.vip_record_invoice_refund(text,int), public.vip_user_deleted(uuid), public.complete_past_events(),
  public.purge_operational_data(), public.ops_cron_status(), public.ops_health(), public.ops_alert_job()
  to service_role;
revoke all on function public.admin_email_outbox(text,text,int,int), public.admin_email_action(text,uuid[]),
  public.admin_refunds_due(uuid), public.admin_ops_health(), public.admin_set_ops_settings(text,boolean,jsonb)
  from public, anon;
grant execute on function public.admin_email_outbox(text,text,int,int), public.admin_email_action(text,uuid[]),
  public.admin_refunds_due(uuid), public.admin_ops_health(), public.admin_set_ops_settings(text,boolean,jsonb)
  to authenticated;
-- Used inside the storage policy (runs with the caller's rights); reveals only whether a folder is a visible member's.
revoke all on function public.member_photo_visible(text) from public, anon;
grant execute on function public.member_photo_visible(text) to authenticated;
