-- LinkedIn photo: read the photo from the LinkedIn identity whichever key Supabase Auth stores it under.
-- LinkedIn's OpenID Connect claim is "picture"; Supabase Auth also writes "avatar_url" for social providers. Reading both
-- (still only https://media.licdn.com URLs, still only from auth.identities, never from user-editable metadata) avoids a
-- silent "no photo" if the stored key differs from the claim name.
create or replace function public.vip_linkedin_picture(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when char_length(u) <= 1000 and u ~ '^https://media\.licdn\.com/[A-Za-z0-9/._~%=&?+:,-]+$' then u end
  from (select coalesce(nullif(i->>'picture', ''), nullif(i->>'avatar_url', '')) u
        from (select public.vip_linkedin_identity(p_user) i) y) x
$$;

-- Admin: how complete member profiles are in THIS database (to verify the real data flow after configuring LinkedIn).
-- Counts only; no personal data.
create or replace function public.admin_vip_profile_health() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'profiles', count(*),
    'with_headline', count(*) filter (where p.headline is not null),
    'linkedin_connected', count(*) filter (where public.vip_linkedin_identity(p.user_id) is not null),
    'linkedin_photo', count(*) filter (where public.vip_linkedin_picture(p.user_id) is not null),
    'uploaded_photo', count(*) filter (where p.photo_path is not null),
    'shown_with_photo', count(*) filter (where p.photo_path is not null or public.vip_member_photo(p.user_id, p.show_photo) is not null),
    'guidelines_accepted', count(*) filter (where m.guidelines_accepted_at is not null),
    'listed', count(*) filter (where public.vip_listed(p.user_id)))
  from public.member_profiles p left join public.vip_memberships m on m.user_id = p.user_id);
end $$;
revoke all on function public.admin_vip_profile_health() from public, anon;
grant execute on function public.admin_vip_profile_health() to authenticated;
