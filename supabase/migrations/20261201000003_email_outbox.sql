-- Email outbox: Edge Functions enqueue, the send-emails worker claims, sends via Resend, and marks the result.
-- Duplicate prevention: unique dedupe_key per logical email + Resend Idempotency-Key = dedupe_key.
-- Retries: exponential backoff (1, 2, 4, 8 … minutes) up to max_attempts, then 'failed'.
create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text not null unique check (char_length(dedupe_key) between 1 and 200),
  to_email citext not null check (char_length(to_email) <= 254),
  template text not null check (template in
    ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received')),
  category text not null default 'transactional' check (category in ('transactional','marketing')),
  payload jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','cancelled')),
  attempts int not null default 0 check (attempts >= 0),
  max_attempts int not null default 6 check (max_attempts between 1 and 20),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_outbox_due on public.email_outbox (next_attempt_at) where status in ('pending','sending');
create trigger email_outbox_touch before update on public.email_outbox for each row execute function public.touch_updated_at();

alter table public.email_outbox enable row level security;
-- Admins can see the delivery log. Nobody writes through the API; only the functions below (service role).
create policy outbox_admin_read on public.email_outbox for select using (public.is_admin());

-- Enqueue once per dedupe_key. Returns true if newly queued, false if it already existed.
create or replace function public.enqueue_email(p_dedupe_key text, p_to text, p_template text, p_payload jsonb default '{}')
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.email_outbox(dedupe_key, to_email, template, payload)
  values (p_dedupe_key, p_to, p_template, coalesce(p_payload, '{}'))
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Claim due emails. SKIP LOCKED means two overlapping workers never take the same row.
-- A row stuck in 'sending' for 10+ minutes (worker crashed) is reclaimed; Resend's idempotency key
-- (the dedupe_key, honoured for 24h) stops that retry from producing a second email.
create or replace function public.claim_emails(p_limit int default 20)
returns setof public.email_outbox language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.email_outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1
  where o.id in (
    select id from public.email_outbox
    where ((status = 'pending' and next_attempt_at <= now())
        or (status = 'sending' and locked_at < now() - interval '10 minutes'))
      and attempts < max_attempts
    order by next_attempt_at
    limit greatest(1, least(p_limit, 100))
    for update skip locked)
  returning o.*;
end $$;

create or replace function public.mark_email_sent(p_id uuid, p_provider_id text)
returns void language sql security definer set search_path = public as $$
  update public.email_outbox set status = 'sent', sent_at = now(), locked_at = null,
         provider_message_id = left(p_provider_id, 200), last_error = null
  where id = p_id and status = 'sending';
$$;

-- p_permanent = true for errors a retry can't fix (e.g. invalid address): stop immediately.
create or replace function public.mark_email_failed(p_id uuid, p_error text, p_permanent boolean default false)
returns void language sql security definer set search_path = public as $$
  update public.email_outbox set
    status = case when p_permanent or attempts >= max_attempts then 'failed' else 'pending' end,
    next_attempt_at = now() + make_interval(mins => power(2, greatest(attempts - 1, 0))::int),
    locked_at = null, last_error = left(p_error, 1000)
  where id = p_id and status = 'sending';
$$;

-- Clean-up: also stop claiming rows that ran out of attempts while 'sending'.
create or replace function public.fail_exhausted_emails()
returns int language sql security definer set search_path = public as $$
  with u as (update public.email_outbox set status = 'failed', locked_at = null,
               last_error = coalesce(last_error, 'Stopped after maximum attempts')
             where status = 'sending' and locked_at < now() - interval '10 minutes' and attempts >= max_attempts
             returning 1)
  select count(*)::int from u;
$$;

revoke all on function public.enqueue_email(text,text,text,jsonb), public.claim_emails(int),
  public.mark_email_sent(uuid,text), public.mark_email_failed(uuid,text,boolean), public.fail_exhausted_emails()
  from public, anon, authenticated;
grant execute on function public.enqueue_email(text,text,text,jsonb), public.claim_emails(int),
  public.mark_email_sent(uuid,text), public.mark_email_failed(uuid,text,boolean), public.fail_exhausted_emails()
  to service_role;
