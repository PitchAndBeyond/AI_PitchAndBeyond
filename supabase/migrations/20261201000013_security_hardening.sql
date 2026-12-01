-- Pre-deployment security review.
-- 1. Profiles: suspended users can't update their profile at all, and administrator-controlled fields (id, email,
--    status, created_at) are protected by a trigger as well as by the column grants from migration 05.
-- 2. Role changes: an ordinary admin can't touch an existing admin/super_admin grant (including by UPDATE-ing it to
--    another role), grants can't be moved to another user, and the last super admin can't be removed.
-- 3. Events, ticket types (prices) and agendas: only MFA admins may write. City managers keep read access to their
--    city; door staff have no direct access (they use the check-in functions only).
-- 4. Explicit EXECUTE for the service role on rate_limit_hit (Edge Functions), instead of relying on defaults.
-- 5. The sign-up trigger tolerates accounts without an email (it must never block Supabase Auth).

-- ---------- 1. profiles ----------
drop policy profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles for update
  using (id = auth.uid() and status = 'active')
  with check (id = auth.uid() and status = 'active');
drop policy profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles for update
  using (public.is_admin()) with check (public.is_admin());

create or replace function public.protect_profile_admin_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;   -- service role / migrations / MFA admins
  if new.id is distinct from old.id or new.email is distinct from old.email
     or new.status is distinct from old.status or new.created_at is distinct from old.created_at then
    raise exception 'Only administrators can change account status or email' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_protect_admin_fields before update on public.profiles
  for each row execute function public.protect_profile_admin_fields();

-- ---------- 2. role-change guard ----------
create or replace function public.guard_role_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare privileged text[] := array['admin','super_admin'];
begin
  if auth.uid() is null then return coalesce(new, old); end if;   -- service role / migrations / SQL editor
  if not public.is_admin() then raise exception 'Not authorized to change roles' using errcode = '42501'; end if;
  -- Touching an existing admin grant (UPDATE or DELETE), or creating one (INSERT or UPDATE), needs a super admin.
  if (tg_op in ('UPDATE','DELETE') and old.role = any(privileged))
     or (tg_op in ('INSERT','UPDATE') and new.role = any(privileged)) then
    if not public.has_role('super_admin') then
      raise exception 'Only super administrators can manage administrator roles' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A role can''t be moved to another person. Remove it and grant a new one.' using errcode = '42501';
  end if;
  if old.role = 'super_admin' and (tg_op = 'DELETE' or new.role <> 'super_admin')
     and not exists (select 1 from public.user_roles where role = 'super_admin' and id <> old.id) then
    raise exception 'The last super administrator can''t be removed' using errcode = '42501';
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), tg_op, 'user_roles', coalesce(new.user_id, old.user_id)::text,
          jsonb_build_object('role', coalesce(new.role, old.role),
                             'old_role', case when tg_op <> 'INSERT' then old.role end,
                             'new_role', case when tg_op <> 'DELETE' then new.role end,
                             'event_id', coalesce(new.event_id, old.event_id)));
  return coalesce(new, old);
end $$;

-- ---------- 3. event / pricing / agenda writes: admins only ----------
drop policy events_manage on public.events;
create policy events_manage on public.events for all using (public.is_admin()) with check (public.is_admin());
drop policy agenda_manage on public.event_agenda_items;
create policy agenda_manage on public.event_agenda_items for all using (public.is_admin()) with check (public.is_admin());
drop policy tt_manage on public.ticket_types;
create policy tt_manage on public.ticket_types for all using (public.is_admin()) with check (public.is_admin());
-- (events_public_read / agenda_read / tt_read still let city managers read their city's unpublished events.)

-- ---------- 4. service role ----------
grant execute on function public.rate_limit_hit(text, int, int) to service_role;

-- ---------- 5. sign-up trigger ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, coalesce(new.email, ''), left(new.raw_user_meta_data->>'first_name', 80), left(new.raw_user_meta_data->>'last_name', 80))
  on conflict (id) do nothing;
  return new;
end $$;

revoke all on function public.protect_profile_admin_fields() from public, anon, authenticated;
