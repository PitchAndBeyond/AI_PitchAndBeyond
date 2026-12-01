-- VIP subscriptions (Stripe, test mode) + membership emails + reminders + account deletion support.
-- Every function here is SERVICE ROLE ONLY: called by the signed Stripe webhook or by Edge Functions that have
-- already verified the signed-in user. Members can never set their own subscription state.

-- What vip-checkout needs to start a subscription Checkout for this user (or why it can't).
create or replace function public.vip_checkout_context(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m record; u record; p record; until timestamptz := public.vip_complimentary_until();
begin
  select * into m from public.vip_memberships where user_id = p_user;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_member'); end if;
  if public.vip_access(p_user) = 'suspended' then return jsonb_build_object('ok', false, 'reason', 'suspended'); end if;
  if public.vip_access(p_user) = 'unverified' then return jsonb_build_object('ok', false, 'reason', 'unverified'); end if;
  if m.subscription_status in ('active','trialing','past_due','incomplete') and not coalesce(m.cancel_at_period_end, false) then
    return jsonb_build_object('ok', false, 'reason', 'already_subscribed'); end if;
  select email into u from auth.users where id = p_user;
  select full_name into p from public.member_profiles where user_id = p_user;
  return jsonb_build_object('ok', true, 'email', u.email, 'name', p.full_name, 'customer_id', m.stripe_customer_id,
    'price_cents', public.vip_price_cents(), 'currency', 'usd',
    -- During the complimentary period the first charge waits until it ends (Stripe needs ≥ 48 h of trial).
    'trial_end', case when until > now() + interval '49 hours' then until end,
    'complimentary_until', until);
end $$;

create or replace function public.vip_set_customer(p_user uuid, p_customer text) returns void
language sql security definer set search_path = public as $$
  update public.vip_memberships set stripe_customer_id = coalesce(stripe_customer_id, p_customer) where user_id = p_user;
$$;

create or replace function public.vip_email_payload(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', coalesce(p.full_name, 'there'),
    'complimentary_until', to_char(public.vip_complimentary_until() at time zone 'America/New_York', 'FMMonth FMDD, YYYY'),
    'price_cents', public.vip_price_cents(), 'dashboard_path', '/dashboard.html',
    'period_end', to_char(m.current_period_end at time zone 'America/New_York', 'FMMonth FMDD, YYYY'))
  from public.vip_memberships m left join public.member_profiles p on p.user_id = m.user_id where m.user_id = p_user
$$;

-- Apply a verified customer.subscription.* (or checkout.session.completed) event. Idempotent and out-of-order safe.
-- Returns {result: applied|stale|unknown_member|duplicate, ...}. 'duplicate' = a second live subscription: the
-- webhook cancels the newer one so a member is never billed twice.
create or replace function public.vip_apply_subscription(p_user uuid, p_customer text, p_subscription text, p_status text,
  p_period_end timestamptz, p_cancel_at_period_end boolean, p_event_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m record; email text; live constant text[] := array['active','trialing','past_due','incomplete'];
begin
  select * into m from public.vip_memberships
  where user_id = p_user or (p_user is null and (stripe_subscription_id = p_subscription or stripe_customer_id = p_customer))
  order by (user_id = p_user) desc nulls last limit 1 for update;
  if not found then return jsonb_build_object('result', 'unknown_member'); end if;
  if m.stripe_subscription_id is not null and m.stripe_subscription_id <> p_subscription
     and m.subscription_status = any(live) and not coalesce(m.cancel_at_period_end, false) and p_status = any(live) then
    return jsonb_build_object('result', 'duplicate', 'keep', m.stripe_subscription_id);
  end if;
  if m.stripe_updated_at is not null and p_event_at < m.stripe_updated_at and m.stripe_subscription_id = p_subscription then
    return jsonb_build_object('result', 'stale');
  end if;
  update public.vip_memberships set stripe_customer_id = coalesce(stripe_customer_id, p_customer),
    stripe_subscription_id = p_subscription, subscription_status = p_status, current_period_end = p_period_end,
    cancel_at_period_end = coalesce(p_cancel_at_period_end, false), stripe_updated_at = p_event_at
  where id = m.id;
  select u.email into email from auth.users u where u.id = m.user_id;
  if p_status in ('active','trialing') and coalesce(m.subscription_status, '') not in ('active','trialing') then
    perform public.enqueue_email('vip_sub_confirmed:' || p_subscription, email, 'vip_subscription_confirmed',
      public.vip_email_payload(m.user_id) || jsonb_build_object('trialing', p_status = 'trialing'));
  end if;
  if coalesce(p_cancel_at_period_end, false) and not coalesce(m.cancel_at_period_end, false) and p_status <> 'canceled' then
    perform public.enqueue_email('vip_cancel:' || p_subscription, email, 'vip_cancellation_confirmed',
      public.vip_email_payload(m.user_id) || jsonb_build_object('ends', 'period_end'));
  end if;
  if p_status = 'canceled' and coalesce(m.subscription_status, '') <> 'canceled' then
    perform public.enqueue_email('vip_cancel:' || p_subscription, email, 'vip_cancellation_confirmed',
      public.vip_email_payload(m.user_id) || jsonb_build_object('ends', 'now', 'access', public.vip_access(m.user_id)));
  end if;
  insert into public.audit_logs(action, entity, entity_id, details)
  values ('vip_subscription', 'vip_memberships', m.user_id::text,
          jsonb_build_object('from', m.subscription_status, 'to', p_status, 'cancel_at_period_end', p_cancel_at_period_end));
  return jsonb_build_object('result', 'applied', 'user_id', m.user_id, 'access', public.vip_access(m.user_id));
end $$;

-- invoice.paid / invoice.payment_failed → revenue records; failed payments email the member once per invoice.
create or replace function public.vip_record_invoice(p_invoice text, p_subscription text, p_customer text, p_amount_paid int,
  p_currency text, p_status text, p_period_start timestamptz, p_period_end timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if p_status not in ('paid','failed') then raise exception 'bad status'; end if;
  select user_id into uid from public.vip_memberships where stripe_subscription_id = p_subscription or stripe_customer_id = p_customer
  order by (stripe_subscription_id = p_subscription) desc limit 1;
  if uid is null then return jsonb_build_object('result', 'unknown_member'); end if;
  insert into public.membership_invoices(user_id, stripe_invoice_id, stripe_subscription_id, amount_paid_cents, currency, status, period_start, period_end)
  values (uid, p_invoice, p_subscription, case when p_status = 'paid' then greatest(coalesce(p_amount_paid, 0), 0) else 0 end,
          lower(coalesce(p_currency, 'usd')), p_status, p_period_start, p_period_end)
  on conflict (stripe_invoice_id) do update set status = case when membership_invoices.status = 'paid' then 'paid' else excluded.status end,
    amount_paid_cents = greatest(membership_invoices.amount_paid_cents, excluded.amount_paid_cents);
  if p_status = 'failed' then
    perform public.enqueue_email('vip_payfail:' || p_invoice, (select email from auth.users where id = uid), 'vip_payment_failed',
      public.vip_email_payload(uid));
  end if;
  return jsonb_build_object('result', 'recorded', 'user_id', uid);
end $$;

-- Scheduled (pg_cron, hourly). Access never depends on this job; it only sends emails.
-- Reminders ~30, 7 and 1 days before the complimentary period ends (only the most relevant one if a member joins
-- late), to members who still have complimentary access, no subscription, and haven't turned reminders off.
-- After the end date: one "membership expired" notice to members who didn't subscribe (within 14 days).
create or replace function public.vip_membership_jobs() returns jsonb
language plpgsql security definer set search_path = public as $$
declare until timestamptz := public.vip_complimentary_until(); r record; n_rem int := 0; n_exp int := 0; days_left numeric; bucket int;
        tag text := to_char(public.vip_complimentary_until() at time zone 'America/New_York', 'YYYY-MM-DD');
begin
  days_left := extract(epoch from (until - now())) / 86400;
  bucket := case when days_left <= 0 then null when days_left <= 1 then 1 when days_left <= 7 then 7 when days_left <= 30 then 30 end;
  if bucket is not null then
    for r in select m.user_id, u.email from public.vip_memberships m join auth.users u on u.id = m.user_id
             join public.member_profiles p on p.user_id = m.user_id
             where p.email_reminders and public.vip_access(m.user_id) = 'complimentary' loop
      if public.enqueue_email('vip_promo:' || bucket || ':' || r.user_id || ':' || tag, r.email, 'vip_promo_reminder',
           public.vip_email_payload(r.user_id) || jsonb_build_object('days_left', bucket)) then n_rem := n_rem + 1; end if;
    end loop;
  end if;
  if now() >= until and now() < until + interval '14 days' then
    for r in select m.user_id, u.email from public.vip_memberships m join auth.users u on u.id = m.user_id
             where public.vip_access(m.user_id) = 'expired' loop
      if public.enqueue_email('vip_expired:' || r.user_id || ':' || tag, r.email, 'vip_membership_expired',
           public.vip_email_payload(r.user_id)) then n_exp := n_exp + 1; end if;
    end loop;
  end if;
  return jsonb_build_object('reminders', n_rem, 'expired_notices', n_exp, 'bucket', bucket);
end $$;

-- Account deletion (delete-account Edge Function, after verifying the user's own session).
create or replace function public.account_deletion_context(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_admin', exists (select 1 from public.user_roles where user_id = p_user and role in ('admin','super_admin')),
    'subscription_id', (select stripe_subscription_id from public.vip_memberships where user_id = p_user
                         and subscription_status in ('active','trialing','past_due','incomplete','unpaid')))
$$;
create or replace function public.record_account_deletion(p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_logs(action, entity, entity_id, details)
  values ('account_deleted', 'auth.users', p_user::text, jsonb_build_object('by', 'self'));
$$;

revoke all on function public.vip_checkout_context(uuid), public.vip_set_customer(uuid,text), public.vip_email_payload(uuid),
  public.vip_apply_subscription(uuid,text,text,text,timestamptz,boolean,timestamptz),
  public.vip_record_invoice(text,text,text,int,text,text,timestamptz,timestamptz), public.vip_membership_jobs(),
  public.account_deletion_context(uuid), public.record_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.vip_checkout_context(uuid), public.vip_set_customer(uuid,text), public.vip_email_payload(uuid),
  public.vip_apply_subscription(uuid,text,text,text,timestamptz,boolean,timestamptz),
  public.vip_record_invoice(text,text,text,int,text,text,timestamptz,timestamptz), public.vip_membership_jobs(),
  public.account_deletion_context(uuid), public.record_account_deletion(uuid) to service_role;
