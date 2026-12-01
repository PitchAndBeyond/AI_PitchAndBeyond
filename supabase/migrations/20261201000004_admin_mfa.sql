-- Require MFA (Supabase Auth assurance level aal2) for every privileged permission.
-- A password-only session of an admin or city manager is treated like a standard user by RLS and by
-- admin_set_status(). has_role() is unchanged so the sign-in page can tell an admin they must finish MFA.

create or replace function public.has_mfa() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_mfa() and exists (select 1 from public.user_roles
    where user_id = auth.uid() and role in ('admin','super_admin'))
$$;

create or replace function public.manages_city(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.has_mfa() and exists (select 1 from public.user_roles
    where user_id = auth.uid() and role in ('city_manager','event_staff') and city_id = c))
$$;

revoke all on function public.has_mfa() from public;
grant execute on function public.has_mfa() to anon, authenticated;
