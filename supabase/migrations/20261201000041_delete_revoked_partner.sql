-- Owner request: let admins remove revoked managing partners from Admin → Managing partners.
-- Only a REVOKED assignment can be deleted, and only when no money record points at it (costs, sponsorships,
-- payouts, settlements stay on their assignment: those foreign keys are ON DELETE RESTRICT and this function refuses
-- first with a clear message). Locations, single-event settings and data-group switches are removed with it
-- (ON DELETE CASCADE). The audit log keeps a snapshot (person, dates, locations, permissions) of what was deleted.
-- The member's account and VIP membership are never touched.

create or replace function public.admin_delete_managing_partner(p_assignment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a record; before jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into a from public.partner_assignments where id = p_assignment for update;
  if not found then raise exception 'Assignment not found' using errcode = '22023'; end if;
  if a.revoked_at is null then
    raise exception 'Revoke this partner''s access before deleting them.' using errcode = '22023';
  end if;
  if exists (select 1 from public.partner_costs where assignment_id = p_assignment)
     or exists (select 1 from public.partner_sponsorships where assignment_id = p_assignment)
     or exists (select 1 from public.partner_payouts where assignment_id = p_assignment)
     or exists (select 1 from public.partner_event_settlements where assignment_id = p_assignment) then
    raise exception 'This partner has costs, sponsorships or payouts on record, so they can''t be deleted. Revoked partners stay in the list for those records.'
      using errcode = '23503';
  end if;
  before := public.partner_assignment_row(p_assignment) || jsonb_build_object(
    'person', public.partner_person(a.user_id),
    'locations', coalesce((select jsonb_agg(c.name order by c.name) from public.partner_locations l
                             join public.cities c on c.id = l.city_id where l.assignment_id = p_assignment), '[]'),
    'overrides', coalesce((select jsonb_agg(jsonb_build_object('event_id', o.event_id, 'mode', o.mode))
                             from public.partner_event_overrides o where o.assignment_id = p_assignment), '[]'),
    'permissions', public.partner_perms(p_assignment));
  perform public.partner_audit('partner_deleted', 'partner_assignments', p_assignment::text, p_assignment, before, null);
  delete from public.partner_assignments where id = p_assignment;
end $$;

revoke all on function public.admin_delete_managing_partner(uuid) from public, anon;
grant execute on function public.admin_delete_managing_partner(uuid) to authenticated;
