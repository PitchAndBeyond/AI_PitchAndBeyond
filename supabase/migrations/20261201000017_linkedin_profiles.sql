-- Beyond Network profiles: professional headline, LinkedIn profile photo, headline search.
--
-- "Continue with LinkedIn" itself is Supabase Auth's LinkedIn (OIDC) provider: Supabase creates/links the account and
-- stores what LinkedIn returned in auth.identities (written only by Supabase Auth, never by the browser).
-- Sign In with LinkedIn (OpenID Connect) returns name, email, email verification and picture. It does NOT return the
-- headline or the public profile URL, so the headline is a short optional field members paste themselves, and the
-- LinkedIn profile link stays required.
--
-- The photo is never stored or accepted from the browser: it is read live from the member's LinkedIn identity
-- (auth.identities.identity_data->>'picture', refreshed by Supabase at every LinkedIn sign-in), only from LinkedIn's
-- image host, and only while the member keeps "show my LinkedIn photo" on. Disconnecting LinkedIn removes it at once.
-- auth.users.raw_user_meta_data is NOT used for the photo: members can write their own user metadata.

-- ---------- 1. Columns ----------
alter table public.member_profiles add column headline text check (char_length(headline) <= 160);
alter table public.member_profiles add column show_photo boolean not null default true;

-- ---------- 2. Helpers (internal) ----------
-- Single line, no control characters, collapsed spaces, at most 160 characters. Empty = no headline.
-- Stored as text and escaped wherever it is displayed (like the note).
create or replace function public.vip_clean_headline(p_headline text) returns text
language plpgsql immutable as $$
declare h text := trim(regexp_replace(regexp_replace(coalesce(p_headline, ''), '[[:cntrl:]]', ' ', 'g'), '\s+', ' ', 'g'));
begin
  if h = '' then return null; end if;
  if char_length(h) > 160 then raise exception 'Keep your headline to 160 characters or fewer.' using errcode = '22023'; end if;
  return h;
end $$;

-- Name suggestion from LinkedIn (only a prefill the member can change): same cleaning as vip_clean_name, null if unusable.
create or replace function public.vip_clean_name_or_null(p_name text) returns text
language plpgsql immutable as $$
begin
  return public.vip_clean_name(p_name);
exception when others then return null;
end $$;

-- The member's LinkedIn identity (written by Supabase Auth), or null when LinkedIn isn't connected.
create or replace function public.vip_linkedin_identity(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select i.identity_data from auth.identities i
  where i.user_id = p_user and i.provider = 'linkedin_oidc'
  order by i.created_at desc nulls last limit 1
$$;

-- LinkedIn photo URL from the identity, only if it is an https URL on LinkedIn's image host.
create or replace function public.vip_linkedin_picture(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when char_length(u) <= 1000 and u ~ '^https://media\.licdn\.com/[A-Za-z0-9/._~%=&?+:,-]+$' then u end
  from (select public.vip_linkedin_identity(p_user)->>'picture' u) x
$$;

-- Photo shown to other members: only when connected, valid and the member allows it.
create or replace function public.vip_member_photo(p_user uuid, p_show boolean) returns text
language sql stable security definer set search_path = public as $$
  select case when coalesce(p_show, false) then public.vip_linkedin_picture(p_user) end
$$;

-- ---------- 3. Join / update with headline (+ photo preference) ----------
-- New signatures replace the old ones (PostgREST calls by argument name; the new arguments have defaults, so
-- calls without them keep working). NULL headline/photo arguments mean "keep what's saved"; '' clears the headline.
drop function public.vip_join(text, text, text[], text[], text, boolean);
create function public.vip_join(p_full_name text, p_linkedin text, p_seeking text[], p_offering text[],
  p_note text default null, p_consent boolean default false, p_headline text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); created timestamptz; existed boolean;
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not coalesce(p_consent, false) then
    raise exception 'Agree to show your networking profile to other VIP members to join.' using errcode = '22023'; end if;
  if (select status from public.profiles where id = uid) = 'suspended' then
    raise exception 'This account is suspended.' using errcode = '42501'; end if;
  select exists (select 1 from public.vip_memberships where user_id = uid) into existed;
  insert into public.member_profiles(user_id, full_name, headline, linkedin_url, seeking, offering, note, directory_consent, consent_at)
  values (uid, public.vip_clean_name(p_full_name), public.vip_clean_headline(p_headline), public.vip_clean_linkedin(p_linkedin),
          public.vip_clean_tags('seeking', p_seeking), public.vip_clean_tags('offering', p_offering),
          nullif(left(trim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', ' ', 'g')), 280), ''), true, now())
  on conflict (user_id) do update set full_name = excluded.full_name, linkedin_url = excluded.linkedin_url,
    headline = case when p_headline is null then member_profiles.headline else excluded.headline end,
    seeking = excluded.seeking, offering = excluded.offering, note = excluded.note,
    directory_consent = true, consent_at = coalesce(member_profiles.consent_at, now());
  -- Registered = when the account was created (an email verified a day later still counts as before the deadline).
  select created_at into created from auth.users where id = uid;
  insert into public.vip_memberships(user_id, joined_at) values (uid, least(coalesce(created, now()), now()))
  on conflict (user_id) do nothing;
  update public.profiles set linkedin_url = coalesce(linkedin_url, public.vip_clean_linkedin(p_linkedin)),
    first_name = coalesce(first_name, split_part(public.vip_clean_name(p_full_name), ' ', 1))
  where id = uid;
  if not existed then
    perform public.enqueue_email('vip_welcome:' || uid, (select email from auth.users where id = uid), 'vip_welcome',
      jsonb_build_object('name', public.vip_clean_name(p_full_name), 'access', public.vip_access(uid),
        'complimentary_until', to_char(public.vip_complimentary_until() at time zone 'America/New_York', 'FMMonth FMDD, YYYY'),
        'price_cents', public.vip_price_cents()));
  end if;
  return jsonb_build_object('ok', true, 'access', public.vip_access(uid), 'new', not existed);
end $$;

drop function public.vip_update_profile(text, text, text[], text[], text, boolean, boolean);
create function public.vip_update_profile(p_full_name text, p_linkedin text, p_seeking text[], p_offering text[],
  p_note text, p_consent boolean, p_email_reminders boolean default true, p_headline text default null,
  p_show_photo boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.member_profiles where user_id = uid) then
    raise exception 'Join the VIP Club first.' using errcode = 'P0002'; end if;
  update public.member_profiles set full_name = public.vip_clean_name(p_full_name), linkedin_url = public.vip_clean_linkedin(p_linkedin),
    headline = case when p_headline is null then headline else public.vip_clean_headline(p_headline) end,
    show_photo = coalesce(p_show_photo, show_photo),
    seeking = public.vip_clean_tags('seeking', p_seeking), offering = public.vip_clean_tags('offering', p_offering),
    note = nullif(left(trim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', ' ', 'g')), 280), ''),
    directory_consent = coalesce(p_consent, false),
    consent_at = case when coalesce(p_consent, false) then coalesce(consent_at, now()) else null end,
    email_reminders = coalesce(p_email_reminders, true)
  where user_id = uid;
  return jsonb_build_object('ok', true, 'listed', public.vip_listed(uid));
end $$;

-- ---------- 4. Dashboard data: headline, photo preference, LinkedIn connection, LinkedIn name as prefill ----------
create or replace function public.my_vip() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); m record; p record; pr record; li jsonb;
begin
  if uid is null then return null; end if;
  select * into m from public.vip_memberships where user_id = uid;
  select * into p from public.member_profiles where user_id = uid;
  select first_name, last_name, linkedin_url into pr from public.profiles where id = uid;
  li := public.vip_linkedin_identity(uid);
  return jsonb_build_object(
    'access', public.vip_access(uid), 'listed', public.vip_listed(uid),
    'complimentary_until', public.vip_complimentary_until(), 'price_cents', public.vip_price_cents(),
    'joined_at', m.joined_at, 'subscription_status', m.subscription_status, 'current_period_end', m.current_period_end,
    'cancel_at_period_end', coalesce(m.cancel_at_period_end, false), 'has_customer', m.stripe_customer_id is not null,
    'suspended_reason', m.suspended_reason,
    'profile', case when p.user_id is null then null else jsonb_build_object('full_name', p.full_name, 'headline', p.headline,
      'linkedin_url', p.linkedin_url, 'seeking', p.seeking, 'offering', p.offering, 'note', p.note,
      'directory_consent', p.directory_consent, 'email_reminders', p.email_reminders, 'hidden_by_admin', p.hidden_by_admin,
      'show_photo', p.show_photo) end,
    'linkedin', jsonb_build_object('connected', li is not null, 'photo_url', public.vip_linkedin_picture(uid)),
    'prefill', jsonb_build_object('full_name', coalesce(
        nullif(trim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''),
        nullif(public.vip_clean_name_or_null(li->>'name'), ''),
        nullif(public.vip_clean_name_or_null(li->>'full_name'), ''),
        nullif(public.vip_clean_name_or_null(trim(coalesce(li->>'given_name', '') || ' ' || coalesce(li->>'family_name', ''))), '')),
      'linkedin_url', pr.linkedin_url));
end $$;

-- ---------- 5. Directory: headline under the name, photo, headline search ----------
create or replace function public.directory_search(p_query text default null, p_seeking text[] default null,
  p_offering text[] default null, p_page int default 1, p_page_size int default 12) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q text := lower(trim(coalesce(p_query, ''))); size int := least(greatest(coalesce(p_page_size, 12), 1), 24);
        pg int := least(greatest(coalesce(p_page, 1), 1), 500); total int; rows jsonb; pat text;
begin
  if uid is null or not public.vip_has_access(uid) then
    raise exception 'The Beyond Network is for active VIP members.' using errcode = '42501'; end if;
  if not public.vip_listed(uid) then
    raise exception 'Complete your networking profile and turn on directory visibility to browse the network.' using errcode = '42501'; end if;
  if not public.rate_limit_hit('directory:' || uid, 240, 3600) then
    raise exception 'Too many directory requests. Try again later.' using errcode = '54000'; end if;
  pat := '%' || replace(replace(replace(left(q, 100), '\', ''), '%', ''), '_', '') || '%';
  with eligible as (
    select p.* from public.member_profiles p
    where p.directory_consent and not p.hidden_by_admin and cardinality(p.seeking) > 0 and cardinality(p.offering) > 0
      and public.vip_has_access(p.user_id)
      and (q = '' or lower(p.full_name) like pat or lower(coalesce(p.headline, '')) like pat)
      and (p_seeking is null or cardinality(p_seeking) = 0 or p.seeking && p_seeking)
      and (p_offering is null or cardinality(p_offering) = 0 or p.offering && p_offering))
  select (select count(*) from eligible),
         coalesce((select jsonb_agg(jsonb_build_object('id', e.public_id, 'full_name', e.full_name, 'headline', e.headline,
                     'photo_url', public.vip_member_photo(e.user_id, e.show_photo), 'linkedin_url', e.linkedin_url,
                     'seeking', e.seeking, 'offering', e.offering, 'note', e.note, 'is_me', e.user_id = uid) order by lower(e.full_name), e.public_id)
                   from (select * from eligible order by lower(full_name), public_id offset (pg - 1) * size limit size) e), '[]')
  into total, rows;
  return jsonb_build_object('total', total, 'page', pg, 'page_size', size, 'members', rows);
end $$;

create or replace function public.directory_suggestions(p_limit int default 6) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); me record; lim int := least(greatest(coalesce(p_limit, 6), 1), 12); my_wants text[];
begin
  if uid is null or not public.vip_listed(uid) then
    raise exception 'The Beyond Network is for active VIP members with a visible profile.' using errcode = '42501'; end if;
  if not public.rate_limit_hit('directory:' || uid, 240, 3600) then
    raise exception 'Too many directory requests. Try again later.' using errcode = '54000'; end if;
  select * into me from public.member_profiles where user_id = uid;
  select coalesce(array_agg(distinct x), '{}') into my_wants
    from public.network_categories c, unnest(c.matches) x where c.kind = 'seeking' and c.is_active and c.key = any(me.seeking);
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.public_id, 'full_name', s.full_name, 'headline', s.headline,
             'photo_url', public.vip_member_photo(s.user_id, s.show_photo), 'linkedin_url', s.linkedin_url,
             'seeking', s.seeking, 'offering', s.offering, 'note', s.note, 'score', s.score,
             'they_offer', s.they_offer, 'they_want', s.they_want) order by s.score desc, lower(s.full_name), s.public_id)
    from (
      select p.user_id, p.public_id, p.full_name, p.headline, p.show_photo, p.linkedin_url, p.seeking, p.offering, p.note,
             x.they_offer, x.they_want, cardinality(x.they_offer) + cardinality(x.they_want) score
      from public.member_profiles p
      cross join lateral (select
          array(select unnest(p.offering) intersect select unnest(my_wants)) they_offer,
          array(select unnest(me.offering) intersect select y from public.network_categories c2, unnest(c2.matches) y
                where c2.kind = 'seeking' and c2.is_active and c2.key = any(p.seeking)) they_want) x
      where p.user_id <> uid and p.directory_consent and not p.hidden_by_admin
        and cardinality(p.seeking) > 0 and cardinality(p.offering) > 0
        and cardinality(x.they_offer) + cardinality(x.they_want) > 0
        and public.vip_has_access(p.user_id)
      order by score desc, lower(p.full_name), p.public_id
      limit lim) s), '[]');
end $$;

-- ---------- 6. Admin member list: headline + whether LinkedIn is connected (for moderation) ----------
drop function public.admin_vip_members(text, text);
create function public.admin_vip_members(p_query text default null, p_access text default null)
returns table (user_id uuid, full_name text, email text, linkedin_url text, access text, listed boolean, joined_at timestamptz,
               subscription_status text, current_period_end timestamptz, seeking text[], offering text[], note text,
               directory_consent boolean, hidden_by_admin boolean, suspended_reason text, headline text, linkedin_connected boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select m.user_id, p.full_name, u.email::text, p.linkedin_url, public.vip_access(m.user_id), public.vip_listed(m.user_id),
           m.joined_at, m.subscription_status, m.current_period_end, p.seeking, p.offering, p.note,
           coalesce(p.directory_consent, false), coalesce(p.hidden_by_admin, false), m.suspended_reason,
           p.headline, public.vip_linkedin_identity(m.user_id) is not null
    from public.vip_memberships m join auth.users u on u.id = m.user_id
    left join public.member_profiles p on p.user_id = m.user_id
    where (p_query is null or p_query = '' or lower(coalesce(p.full_name, '') || ' ' || coalesce(p.headline, '') || ' ' || u.email)
             like '%' || lower(trim(p_query)) || '%')
      and (p_access is null or p_access = '' or public.vip_access(m.user_id) = p_access)
    order by m.joined_at desc;
end $$;

-- ---------- 7. Privileges ----------
-- Internal helpers: nobody calls them directly (the definer functions above do).
revoke all on function public.vip_clean_headline(text), public.vip_linkedin_identity(uuid), public.vip_linkedin_picture(uuid),
  public.vip_member_photo(uuid, boolean), public.vip_clean_name_or_null(text) from public, anon, authenticated;
revoke all on function public.vip_join(text,text,text[],text[],text,boolean,text),
  public.vip_update_profile(text,text,text[],text[],text,boolean,boolean,text,boolean),
  public.admin_vip_members(text,text) from public, anon;
grant execute on function public.vip_join(text,text,text[],text[],text,boolean,text),
  public.vip_update_profile(text,text,text[],text[],text,boolean,boolean,text,boolean),
  public.admin_vip_members(text,text) to authenticated;
