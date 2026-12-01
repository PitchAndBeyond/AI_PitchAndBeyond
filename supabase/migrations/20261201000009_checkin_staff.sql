-- Payments & check-in stage, part 4: door staff and check-in.
-- event_staff is now granted for ONE event, with an expiry (default: end of the day after the event), and
-- requires an MFA session like every privileged role. Door staff never read tables directly: they use the
-- staff_* / check_in_ticket functions, which return attendee name and ticket type only (never email).

alter table public.user_roles
  add column event_id uuid references public.events(id) on delete cascade,
  add column expires_at timestamptz;
alter table public.user_roles drop constraint user_roles_user_id_role_city_id_key;
create unique index user_roles_unique_grant on public.user_roles
  (user_id, role, coalesce(city_id, '00000000-0000-0000-0000-000000000000'), coalesce(event_id, '00000000-0000-0000-0000-000000000000'));
alter table public.user_roles add constraint event_staff_needs_event check (role <> 'event_staff' or event_id is not null);

-- City managers manage their city's records. Door staff no longer count as managers.
create or replace function public.manages_city(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.has_mfa() and exists (select 1 from public.user_roles
    where user_id = auth.uid() and role = 'city_manager' and city_id = c))
$$;

-- May this session check people in at this event? Admins, that city's managers, or unexpired door staff for it.
create or replace function public.staffs_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_mfa() and (
    public.manages_city((select city_id from public.events where id = p_event))
    or exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'event_staff'
               and event_id = p_event and (expires_at is null or expires_at > now())))
$$;

-- Events this person can open on the check-in page.
create or replace function public.my_checkin_events()
returns table (id uuid, slug text, label text, starts_at timestamptz, timezone text, status text)
language sql stable security definer set search_path = public as $$
  select e.id, e.slug, e.event_type || ': ' || e.theme, e.starts_at, e.timezone, e.status
  from public.events e
  where e.status <> 'cancelled' and public.staffs_event(e.id)
    and (e.starts_at is null or e.starts_at > now() - interval '2 days')
    and (exists (select 1 from public.tickets t where t.event_id = e.id) or e.starts_at is not null
         or not public.is_admin())
  order by e.starts_at nulls last, e.planned_month
$$;

-- Atomic check-in. Three outcomes: ok (green), already (yellow), invalid (red, with reason).
create or replace function public.check_in_ticket(p_event uuid, p_token text default null, p_ticket uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t record; other text; done timestamptz;
begin
  if not public.staffs_event(p_event) then raise exception 'Not authorized for this event' using errcode = '42501'; end if;
  if p_ticket is not null then select * into t from public.tickets where id = p_ticket;
  else select * into t from public.tickets where char_length(coalesce(p_token, '')) >= 32 and token = trim(p_token); end if;
  if not found then return jsonb_build_object('result', 'invalid', 'reason', 'not_found'); end if;
  if t.event_id <> p_event then
    select e.event_type || ': ' || e.theme || ' (' || coalesce(trim(to_char(e.starts_at at time zone e.timezone, 'FMMonth FMDD')),
           trim(to_char(e.planned_month, 'FMMonth YYYY'))) || ')' into other from public.events e where e.id = t.event_id;
    return jsonb_build_object('result', 'invalid', 'reason', 'wrong_event', 'other_event', other,
      'attendee_name', t.attendee_name, 'ticket_kind', public.ticket_kind_label(t.kind));
  end if;
  if t.status <> 'valid' then
    return jsonb_build_object('result', 'invalid', 'reason', t.status, 'attendee_name', t.attendee_name,
      'ticket_kind', public.ticket_kind_label(t.kind));
  end if;
  update public.tickets set checked_in_at = now(), checked_in_by = auth.uid()
  where id = t.id and checked_in_at is null and status = 'valid' returning checked_in_at into done;
  if done is not null then
    return jsonb_build_object('result', 'ok', 'attendee_name', t.attendee_name, 'ticket_kind', public.ticket_kind_label(t.kind),
      'checked_in_at', done);
  end if;
  select checked_in_at into done from public.tickets where id = t.id;
  return jsonb_build_object('result', 'already', 'attendee_name', t.attendee_name,
    'ticket_kind', public.ticket_kind_label(t.kind), 'checked_in_at', done);
end $$;

-- Manual search by name or email. Email is matched but never returned.
create or replace function public.staff_search(p_event uuid, p_query text)
returns table (ticket_id uuid, attendee_name text, ticket_kind text, status text, checked_in_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_query, '')));
begin
  if not public.staffs_event(p_event) then raise exception 'Not authorized for this event' using errcode = '42501'; end if;
  if char_length(q) < 2 then return; end if;
  return query
    select t.id, t.attendee_name, public.ticket_kind_label(t.kind), t.status, t.checked_in_at
    from public.tickets t
    where t.event_id = p_event and (lower(t.attendee_name) like '%' || q || '%' or t.email::text like '%' || q || '%')
    order by t.attendee_name limit 25;
end $$;

-- Live counter for the check-in page.
create or replace function public.staff_counts(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.staffs_event(p_event) then raise exception 'Not authorized for this event' using errcode = '42501'; end if;
  return (select jsonb_build_object('checked_in', count(*) filter (where checked_in_at is not null), 'sold', count(*))
          from public.tickets where event_id = p_event and status = 'valid');
end $$;

-- ---------- door staff management (admin only, audited) ----------
create or replace function public.default_staff_expiry(p_event uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when e.starts_at is not null
    then (((e.starts_at at time zone e.timezone)::date + 2)::timestamp) at time zone e.timezone
    else ((e.planned_month + interval '1 month' + interval '1 day')::timestamp) at time zone e.timezone end
  from public.events e where e.id = p_event
$$;

create or replace function public.admin_grant_event_staff(p_email text, p_event uuid, p_expires timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; e record; exp timestamptz; rid uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'No account with that email yet. Send an invitation first.' using errcode = 'P0002'; end if;
  exp := coalesce(p_expires, public.default_staff_expiry(p_event));
  if exp <= now() then raise exception 'The access expiry must be in the future.' using errcode = '22023'; end if;
  select id into rid from public.user_roles where user_id = uid and role = 'event_staff' and event_id = p_event;
  if rid is null then
    insert into public.user_roles(user_id, role, city_id, event_id, expires_at, granted_by)
    values (uid, 'event_staff', e.city_id, e.id, exp, auth.uid()) returning id into rid;
  else
    update public.user_roles set expires_at = exp where id = rid;
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'grant_event_staff', 'user_roles', uid::text, jsonb_build_object('event_id', e.id, 'expires_at', exp));
  return jsonb_build_object('role_id', rid, 'expires_at', exp);
end $$;

create or replace function public.admin_revoke_event_staff(p_role uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into r from public.user_roles where id = p_role and role = 'event_staff';
  if not found then raise exception 'Door staff access not found' using errcode = 'P0002'; end if;
  delete from public.user_roles where id = p_role;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'revoke_event_staff', 'user_roles', r.user_id::text, jsonb_build_object('event_id', r.event_id));
end $$;

create or replace function public.admin_list_event_staff(p_event uuid)
returns table (role_id uuid, email text, expires_at timestamptz, granted_at timestamptz, active boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query select r.id, u.email::text, r.expires_at, r.created_at, (r.expires_at is null or r.expires_at > now())
    from public.user_roles r join auth.users u on u.id = r.user_id
    where r.role = 'event_staff' and r.event_id = p_event order by u.email;
end $$;

-- Used by the admin-invite-staff Edge Function (service role) to decide whether to send an invitation.
create or replace function public.auth_user_exists(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.users where lower(email) = lower(trim(p_email)))
$$;

revoke all on function public.staffs_event(uuid), public.my_checkin_events(), public.check_in_ticket(uuid,text,uuid),
  public.staff_search(uuid,text), public.staff_counts(uuid), public.admin_grant_event_staff(text,uuid,timestamptz),
  public.admin_revoke_event_staff(uuid), public.admin_list_event_staff(uuid), public.default_staff_expiry(uuid),
  public.auth_user_exists(text) from public, anon;
grant execute on function public.staffs_event(uuid), public.my_checkin_events(), public.check_in_ticket(uuid,text,uuid),
  public.staff_search(uuid,text), public.staff_counts(uuid), public.admin_grant_event_staff(text,uuid,timestamptz),
  public.admin_revoke_event_staff(uuid), public.admin_list_event_staff(uuid) to authenticated;
revoke all on function public.auth_user_exists(text) from authenticated;
grant execute on function public.auth_user_exists(text), public.default_staff_expiry(uuid) to service_role;
