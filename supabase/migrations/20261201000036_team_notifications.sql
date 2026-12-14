-- Email notifications for the team, and a confirmation for contact-form senders (email audit, December 2026).
--
-- 1. Setting `team_notify_email` (private): one address that hears about new pitch applications, investor
--    registrations, partner inquiries, contact messages and member reports. Empty = no notifications (the
--    submission is still saved and shown in Admin). Set only by admins through admin_set_team_notify_email().
--    City Partner applications keep their own address (partner_notify_email).
-- 2. Templates `contact_message_received` (to the sender) and `team_new_submission` (to the team address).
--    Team emails carry a short summary and a link to Admin; contact details and message text stay in the dashboard.
-- 3. report_member() also queues a team notification (reason only; never the reporter's identity or details).

-- ---------- 1. Setting ----------
insert into public.platform_settings (key, value, is_public)
values ('team_notify_email', '""', false)
on conflict (key) do nothing;

create or replace function public.admin_set_team_notify_email(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if e <> '' and (e !~ '^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$' or char_length(e) > 254) then
    raise exception 'Enter a valid email address, or leave it empty.' using errcode = '22023'; end if;
  insert into public.platform_settings(key, value, is_public, updated_by, updated_at)
  values ('team_notify_email', to_jsonb(e), false, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, is_public = false, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'team_notify_email', 'platform_settings', 'team_notify_email', jsonb_build_object('set', e <> ''));
end $$;

create or replace function public.admin_team_notify_email() returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then (select value #>> '{}' from public.platform_settings where key = 'team_notify_email') end
$$;

-- Internal: queue a team notification if an address is set. Not callable from the API.
create or replace function public.queue_team_notification(p_dedupe_key text, p_payload jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare e text := (select value #>> '{}' from public.platform_settings where key = 'team_notify_email');
begin
  if coalesce(trim(e), '') = '' then return false; end if;
  return public.enqueue_email(p_dedupe_key, e, 'team_new_submission', p_payload);
end $$;

-- ---------- 2. Templates ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed','vip_member_warning',
   'city_partner_application_received','city_partner_application_admin',
   'ops_alert',
   'contact_message_received','team_new_submission'));

-- ---------- 3. Member reports notify the team ----------
-- Same as migration 25, plus the notification after a new (non-duplicate) report.
create or replace function public.report_member(p_member uuid, p_reason text, p_details text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); target uuid; rid uuid;
begin
  if uid is null or not public.vip_listed(uid) then raise exception 'Only VIP members can report members.' using errcode = '42501'; end if;
  if p_reason not in ('spam','harassment','fake','other') then raise exception 'Choose a reason.' using errcode = '22023'; end if;
  select user_id into target from public.member_profiles where public_id = p_member;
  if target is null then raise exception 'Member not found.' using errcode = 'P0002'; end if;
  if target = uid then raise exception 'You can''t report yourself.' using errcode = '22023'; end if;
  if not public.rate_limit_hit('report:' || uid, 10, 86400) then raise exception 'Too many reports today. Contact us instead.' using errcode = '54000'; end if;
  if exists (select 1 from public.member_reports where reporter_id = uid and reported_id = target and status = 'open') then
    return jsonb_build_object('ok', true, 'duplicate', true); end if;
  insert into public.member_reports(reporter_id, reported_id, reason, details)
  values (uid, target, p_reason, nullif(left(trim(regexp_replace(coalesce(p_details, ''), '[[:cntrl:]]', ' ', 'g')), 500), ''))
  returning id into rid;
  perform public.queue_team_notification('team_report:' || rid,
    jsonb_build_object('kind', 'member_report', 'reason', p_reason));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- 4. Privileges ----------
revoke all on function public.admin_set_team_notify_email(text), public.admin_team_notify_email() from public, anon;
grant execute on function public.admin_set_team_notify_email(text), public.admin_team_notify_email() to authenticated;
revoke all on function public.queue_team_notification(text, jsonb) from public, anon, authenticated;
grant execute on function public.queue_team_notification(text, jsonb) to service_role;
