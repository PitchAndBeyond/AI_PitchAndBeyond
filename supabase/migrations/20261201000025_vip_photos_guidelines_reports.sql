-- Beyond Network: optional uploaded profile photo, community guidelines, duplicate-LinkedIn guard, member reports and
-- simple admin moderation (warn / suspend / reinstate / resolve / dismiss), tighter directory rate limits.
-- Nothing here suspends anyone automatically; every moderation action is an admin decision (MFA, audited).

-- ---------- 1. Columns ----------
-- Uploaded photo (for members who don't connect LinkedIn): object name in the PRIVATE bucket "member-photos",
-- stored under the member's public_id (never the auth user id).
alter table public.member_profiles add column photo_path text
  check (photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9-]{1,60}\.(jpg|png|webp)$');
alter table public.vip_memberships add column guidelines_accepted_at timestamptz;
alter table public.vip_memberships add column warned_at timestamptz;
alter table public.vip_memberships add column warning_note text check (char_length(warning_note) <= 500);

-- ---------- 2. One membership per LinkedIn profile ----------
-- Links are already normalised to https://www.linkedin.com/in/<handle>/ by vip_clean_linkedin().
create or replace function public.vip_unique_linkedin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.member_profiles where linkedin_url = new.linkedin_url and user_id <> new.user_id) then
    raise exception 'This LinkedIn profile is already used by another member. If it''s yours, sign in to that account or contact us.'
      using errcode = '23505';
  end if;
  return new;
end $$;
create trigger member_profiles_unique_linkedin before insert or update of linkedin_url on public.member_profiles
  for each row execute function public.vip_unique_linkedin();
-- Also a unique index, when the existing data allows it (never fails the deployment because of old duplicates).
do $$ begin
  if not exists (select linkedin_url from public.member_profiles group by linkedin_url having count(*) > 1) then
    create unique index member_profiles_linkedin_unique on public.member_profiles (linkedin_url);
  else
    raise notice 'Duplicate LinkedIn URLs exist; the trigger blocks new duplicates. Review them in Admin → VIP Club.';
  end if;
end $$;

-- ---------- 3. Uploaded photos: private bucket, members-only reads ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('member-photos', 'member-photos', false, 1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- The signed-in member's public_id (folder they may write to).
create or replace function public.my_member_folder() returns text
language sql stable security definer set search_path = public as $$
  select public_id::text from public.member_profiles where user_id = auth.uid()
$$;
create policy member_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'member-photos' and (storage.foldername(name))[1] = public.my_member_folder());
create policy member_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'member-photos' and ((storage.foldername(name))[1] = public.my_member_folder() or public.is_admin()));
-- Reading (signed URLs): the owner, admins, and members who may browse the directory. (Storage policies run with the
-- caller's rights, so the check is a small definer function that only reports the caller's own status.)
create or replace function public.can_view_member_photos() returns boolean
language sql stable security definer set search_path = public as $$
  select public.vip_listed(auth.uid()) or public.is_admin()
$$;
create policy member_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'member-photos' and ((storage.foldername(name))[1] = public.my_member_folder() or public.can_view_member_photos()));

-- Set (or clear, with null) the member's uploaded photo. The file must already be in their own folder.
create or replace function public.vip_set_photo(p_path text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); folder text := public.my_member_folder(); old text;
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if folder is null then raise exception 'Join the VIP Club first.' using errcode = 'P0002'; end if;
  if not public.rate_limit_hit('photo:' || uid, 20, 3600) then raise exception 'Too many photo changes. Try again later.' using errcode = '54000'; end if;
  if p_path is not null and (split_part(p_path, '/', 1) <> folder
       or not exists (select 1 from storage.objects where bucket_id = 'member-photos' and name = p_path)) then
    raise exception 'Upload the photo first.' using errcode = '22023'; end if;
  select photo_path into old from public.member_profiles where user_id = uid;
  update public.member_profiles set photo_path = p_path where user_id = uid;
  return jsonb_build_object('ok', true, 'previous', old);
end $$;

-- ---------- 4. Community guidelines ----------
create or replace function public.vip_accept_guidelines() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  update public.vip_memberships set guidelines_accepted_at = coalesce(guidelines_accepted_at, now()) where user_id = uid;
  if not found then raise exception 'Join the VIP Club first.' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Extra dashboard/network state (kept separate from my_vip so its shape stays unchanged).
create or replace function public.my_vip_extras() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'guidelines_accepted', m.guidelines_accepted_at is not null,
    'warned_at', m.warned_at, 'warning_note', m.warning_note,
    'photo_path', p.photo_path, 'public_id', p.public_id)
  from public.vip_memberships m left join public.member_profiles p on p.user_id = m.user_id
  where m.user_id = auth.uid()
$$;

-- ---------- 5. Directory: guidelines gate, uploaded photo, tighter limits (120/hour and 400/day per member) ----------
create or replace function public.directory_guard(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_uid is null or not public.vip_has_access(p_uid) then
    raise exception 'The Beyond Network is for active VIP members.' using errcode = '42501'; end if;
  if not public.vip_listed(p_uid) then
    raise exception 'Complete your networking profile and turn on directory visibility to browse the network.' using errcode = '42501'; end if;
  if not exists (select 1 from public.vip_memberships where user_id = p_uid and guidelines_accepted_at is not null) then
    raise exception 'Accept the community guidelines to continue.' using errcode = 'P0001', hint = 'guidelines'; end if;
  if not public.rate_limit_hit('directory:' || p_uid, 120, 3600) or not public.rate_limit_hit('directory-day:' || p_uid, 400, 86400) then
    raise exception 'Too many directory requests. Try again later.' using errcode = '54000'; end if;
end $$;

create or replace function public.directory_search(p_query text default null, p_seeking text[] default null,
  p_offering text[] default null, p_page int default 1, p_page_size int default 12) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q text := lower(trim(coalesce(p_query, ''))); size int := least(greatest(coalesce(p_page_size, 12), 1), 24);
        pg int := least(greatest(coalesce(p_page, 1), 1), 500); total int; rows jsonb; pat text;
begin
  perform public.directory_guard(uid);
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
                     'photo_url', case when e.photo_path is null then public.vip_member_photo(e.user_id, e.show_photo) end,
                     'photo_path', e.photo_path, 'linkedin_url', e.linkedin_url,
                     'seeking', e.seeking, 'offering', e.offering, 'is_me', e.user_id = uid) order by lower(e.full_name), e.public_id)
                   from (select * from eligible order by lower(full_name), public_id offset (pg - 1) * size limit size) e), '[]')
  into total, rows;
  return jsonb_build_object('total', total, 'page', pg, 'page_size', size, 'members', rows);
end $$;

create or replace function public.directory_suggestions(p_limit int default 6) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); me record; lim int := least(greatest(coalesce(p_limit, 6), 1), 12); my_wants text[];
begin
  perform public.directory_guard(uid);
  select * into me from public.member_profiles where user_id = uid;
  select coalesce(array_agg(distinct x), '{}') into my_wants
    from public.network_categories c, unnest(c.matches) x where c.kind = 'seeking' and c.is_active and c.key = any(me.seeking);
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.public_id, 'full_name', s.full_name, 'headline', s.headline,
             'photo_url', case when s.photo_path is null then public.vip_member_photo(s.user_id, s.show_photo) end,
             'photo_path', s.photo_path, 'linkedin_url', s.linkedin_url,
             'seeking', s.seeking, 'offering', s.offering, 'score', s.score,
             'they_offer', s.they_offer, 'they_want', s.they_want) order by s.score desc, lower(s.full_name), s.public_id)
    from (
      select p.user_id, p.public_id, p.full_name, p.headline, p.show_photo, p.photo_path, p.linkedin_url, p.seeking, p.offering,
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

-- ---------- 6. Member reports (confidential: admins only) ----------
create table public.member_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  reported_id uuid references auth.users(id) on delete set null,
  reason text not null check (reason in ('spam','harassment','fake','other')),
  details text check (char_length(details) <= 500),
  status text not null default 'open' check (status in ('open','warned','suspended','reinstated','resolved','dismissed')),
  admin_note text check (char_length(admin_note) <= 500),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index member_reports_status on public.member_reports (status, created_at desc);
alter table public.member_reports enable row level security;
create policy member_reports_admin_read on public.member_reports for select using (public.is_admin());
revoke insert, update, delete on public.member_reports from anon, authenticated;

-- A member who can browse the directory reports another listed member (by public id). One open report per pair.
create or replace function public.report_member(p_member uuid, p_reason text, p_details text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); target uuid;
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
  values (uid, target, p_reason, nullif(left(trim(regexp_replace(coalesce(p_details, ''), '[[:cntrl:]]', ' ', 'g')), 500), ''));
  return jsonb_build_object('ok', true);
end $$;

-- Admin list (reporter and reported member, open reports first).
create or replace function public.admin_member_reports(p_status text default null)
returns table (id uuid, created_at timestamptz, reason text, details text, status text, admin_note text, handled_at timestamptz,
               reported_id uuid, reported_name text, reported_email text, reported_linkedin text, reported_access text,
               reported_open_reports bigint, reporter_name text, reporter_email text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select r.id, r.created_at, r.reason, r.details, r.status, r.admin_note, r.handled_at,
           r.reported_id, rp.full_name, ru.email::text, rp.linkedin_url,
           case when r.reported_id is null then 'deleted' else public.vip_access(r.reported_id) end,
           (select count(*) from public.member_reports o where o.reported_id = r.reported_id and o.status = 'open'),
           sp.full_name, su.email::text
    from public.member_reports r
    left join public.member_profiles rp on rp.user_id = r.reported_id left join auth.users ru on ru.id = r.reported_id
    left join public.member_profiles sp on sp.user_id = r.reporter_id left join auth.users su on su.id = r.reporter_id
    where p_status is null or p_status = '' or r.status = p_status
    order by (r.status = 'open') desc, r.created_at desc;
end $$;

-- Admin decision on a report. warn: dashboard notice + email; suspend/reinstate: membership access; resolve/dismiss.
create or replace function public.admin_handle_report(p_report uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; note text := nullif(left(trim(coalesce(p_note, '')), 500), ''); st text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into r from public.member_reports where id = p_report for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if p_action not in ('warn','suspend','reinstate','resolve','dismiss') then raise exception 'Choose an action.' using errcode = '22023'; end if;
  if p_action in ('warn','suspend','reinstate') and r.reported_id is null then raise exception 'That member''s account no longer exists.' using errcode = 'P0002'; end if;
  if p_action = 'warn' then
    if note is null then raise exception 'Write the warning the member will see.' using errcode = '22023'; end if;
    update public.vip_memberships set warned_at = now(), warning_note = note where user_id = r.reported_id;
    perform public.enqueue_email('vip_warning:' || r.id, (select email from auth.users where id = r.reported_id), 'vip_member_warning',
      jsonb_build_object('name', (select full_name from public.member_profiles where user_id = r.reported_id), 'note', note));
    st := 'warned';
  elsif p_action = 'suspend' then
    perform public.admin_vip_set_suspended(r.reported_id, true, coalesce(note, 'Community guidelines'));  st := 'suspended';
  elsif p_action = 'reinstate' then
    perform public.admin_vip_set_suspended(r.reported_id, false, null);  st := 'reinstated';
  else st := case p_action when 'resolve' then 'resolved' else 'dismissed' end;
  end if;
  update public.member_reports set status = st, admin_note = coalesce(note, admin_note), handled_by = auth.uid(), handled_at = now()
  where id = p_report;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'report_' || p_action, 'member_reports', p_report::text, jsonb_build_object('note', note, 'reported', r.reported_id));
  return jsonb_build_object('ok', true, 'status', st);
end $$;

-- ---------- 7. Warning email template ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed','vip_member_warning'));

-- ---------- 8. Privileges ----------
revoke all on function public.vip_unique_linkedin(), public.my_member_folder(), public.directory_guard(uuid) from public, anon, authenticated;
revoke all on function public.can_view_member_photos() from public, anon;
grant execute on function public.my_member_folder(), public.can_view_member_photos() to authenticated;   -- used inside storage policies (caller's own status only)
revoke all on function public.vip_set_photo(text), public.vip_accept_guidelines(), public.my_vip_extras(), public.report_member(uuid,text,text),
  public.admin_member_reports(text), public.admin_handle_report(uuid,text,text) from public, anon;
grant execute on function public.vip_set_photo(text), public.vip_accept_guidelines(), public.my_vip_extras(), public.report_member(uuid,text,text),
  public.admin_member_reports(text), public.admin_handle_report(uuid,text,text) to authenticated;
