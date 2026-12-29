-- Welcome email for a newly assigned European Managing Partner (owner request after migration 39).
-- admin_assign_partner() is unchanged apart from queuing one 'partner_assigned' email (dedupe key per assignment).
-- The email never states an end date: the payload carries only the name and the start date.

alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed','vip_member_warning',
   'city_partner_application_received','city_partner_application_admin',
   'ops_alert',
   'contact_message_received','team_new_submission',
   'affiliate_activated','affiliate_commission_earned','affiliate_commissions_available','affiliate_payout_recorded',
   'affiliate_status_changed',
   'partner_cost_pending','partner_cost_decided',
   'partner_assigned'));

create or replace function public.admin_assign_partner(p_user uuid, p_starts date, p_ends date default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare aid uuid; who jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then raise exception 'Account not found' using errcode = '22023'; end if;
  if not public.vip_has_access(p_user) then raise exception 'Only current VIP members can be assigned as partners' using errcode = '22023'; end if;
  if p_starts is null then raise exception 'Choose a start date' using errcode = '22023'; end if;
  if p_ends is not null and p_ends < p_starts then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if exists (select 1 from public.partner_assignments where user_id = p_user and role_key = 'european_partner' and revoked_at is null) then
    raise exception 'This member already has a partner assignment. Change its dates instead.' using errcode = '23505';
  end if;
  insert into public.partner_assignments (user_id, role_key, starts_on, ends_on, granted_by)
  values (p_user, 'european_partner', p_starts, p_ends, auth.uid()) returning id into aid;
  insert into public.partner_permissions (assignment_id, updated_by) values (aid, auth.uid());
  perform public.partner_audit('partner_assigned', 'partner_assignments', aid::text, aid, null, public.partner_assignment_row(aid));
  -- Welcome email: name and start date only (never the end date).
  who := public.partner_person(p_user);
  if coalesce(who->>'email', '') <> '' then
    perform public.enqueue_email('partner_assigned:' || aid, who->>'email', 'partner_assigned',
      jsonb_build_object('name', who->>'name', 'starts_on', p_starts));
  end if;
  return aid;
end $$;
