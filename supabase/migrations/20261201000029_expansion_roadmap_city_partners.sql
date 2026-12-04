-- 2027 National Expansion Roadmap + City Partner applications.
-- Reuses existing infrastructure:
--   * cities                → roadmap cities (public read already allowed; admins write via audited functions)
--   * platform_settings     → roadmap visibility (public) and the partner-notification address (private)
--   * partner_inquiries     → city partner applications (partnership_interest = 'city_partner'), same Edge Function
--   * admin_set_status()    → recruitment statuses, allow-list + audit log
--   * email_outbox          → applicant confirmation + admin notification (dedupe keys)
-- Roadmap cities are TARGETS: is_active (operating city) is never changed here, no events are created and no ticket
-- sales are opened. Approving an application never grants a role: city managers are still granted separately in
-- user_roles by a super administrator, scoped to one city.

-- ---------- 1. Roadmap fields on cities ----------
alter table public.cities
  add column roadmap_quarter smallint check (roadmap_quarter between 1 and 4),
  add column public_status text check (public_status in ('founding','planned','launching_soon','active')),
  add column roadmap_position int not null default 100 check (roadmap_position between 0 and 9999),
  add column launch_date date,                                   -- confirmed launch date, shown only when set
  add column show_on_roadmap boolean not null default false,
  -- Map position. The roadmap map is the contiguous United States, so markers are limited to it.
  add column latitude numeric(8,5) check (latitude between 24 and 50),
  add column longitude numeric(8,5) check (longitude between -125 and -66);
alter table public.cities add constraint roadmap_city_complete check (not show_on_roadmap or
  (roadmap_quarter is not null and public_status is not null and latitude is not null and longitude is not null));

insert into public.cities (slug, name, state, timezone, is_active) values
  ('new-york','New York','New York','America/New_York',false),
  ('washington-dc','Washington DC','District of Columbia','America/New_York',false),
  ('chicago','Chicago','Illinois','America/Chicago',false),
  ('miami','Miami','Florida','America/New_York',false),
  ('austin','Austin','Texas','America/Chicago',false),
  ('dallas','Dallas','Texas','America/Chicago',false),
  ('seattle','Seattle','Washington','America/Los_Angeles',false),
  ('los-angeles','Los Angeles','California','America/Los_Angeles',false),
  ('san-francisco','San Francisco','California','America/Los_Angeles',false)
on conflict (slug) do nothing;

-- Only fills cities that have no roadmap data yet, so later admin edits are never overwritten.
with r(slug, q, st, pos, lat, lon) as (values
  ('boston',1,'founding',10,42.36010,-71.05890),
  ('new-york',2,'planned',20,40.71280,-74.00600),
  ('washington-dc',2,'planned',30,38.90720,-77.03690),
  ('chicago',3,'planned',40,41.87810,-87.62980),
  ('miami',3,'planned',50,25.76170,-80.19180),
  ('austin',3,'planned',60,30.26720,-97.74310),
  ('dallas',4,'planned',70,32.77670,-96.79700),
  ('seattle',4,'planned',80,47.60620,-122.33210),
  ('los-angeles',4,'planned',90,34.05220,-118.24370),
  ('san-francisco',4,'planned',100,37.77490,-122.41940))
update public.cities c set roadmap_quarter = r.q, public_status = r.st, roadmap_position = r.pos,
  latitude = r.lat, longitude = r.lon, show_on_roadmap = true
from r where c.slug = r.slug and c.roadmap_quarter is null;

insert into public.platform_settings (key, value, is_public) values
  ('roadmap', '{"visible":true,"target":"December 2027"}', true),
  ('partner_notify_email', '""', false)     -- private: where new City Partner applications are announced
on conflict (key) do nothing;

-- ---------- 2. City partner applications on partner_inquiries ----------
alter table public.partner_inquiries drop constraint partner_inquiries_partnership_interest_check;
alter table public.partner_inquiries add constraint partner_inquiries_partnership_interest_check check (partnership_interest in
  ('founding_venue','event_sponsor','monthly','quarterly','strategic','city_partner'));
alter table public.partner_inquiries alter column company drop not null;
alter table public.partner_inquiries
  add column linkedin_url text check (linkedin_url is null or (linkedin_url ~ '^https://([a-z]+\.)?linkedin\.com/' and char_length(linkedin_url) <= 500)),
  add column preferred_city_id uuid references public.cities(id),
  add column other_city text check (char_length(other_city) <= 120),
  add column professional_role text check (char_length(professional_role) <= 160),
  add column experience text check (char_length(experience) <= 2000),
  add column events_experience text check (char_length(events_experience) <= 2000),
  add column community_experience text check (char_length(community_experience) <= 2000),
  add column marketing_experience text check (char_length(marketing_experience) <= 2000),
  add column motivation text check (char_length(motivation) <= 2000),
  add column weekly_availability text check (weekly_availability in ('under_5','5_10','10_20','20_plus'));
-- Sponsor inquiries still need a company; city partner applications need their essentials.
alter table public.partner_inquiries add constraint partner_inquiry_shape check (case when partnership_interest = 'city_partner'
  then linkedin_url is not null and professional_role is not null and motivation is not null and weekly_availability is not null
       and (preferred_city_id is not null or other_city is not null)
  else company is not null end);

-- Recruitment statuses (city partners) are separate from sponsor-inquiry statuses.
alter table public.partner_inquiries drop constraint partner_inquiries_status_check;
alter table public.partner_inquiries add constraint partner_inquiries_status_check check (case when partnership_interest = 'city_partner'
  then status in ('new','under_review','interview','approved','declined')
  else status in ('new','in_conversation','confirmed','declined') end);

-- One open application per person and city (a declined applicant may apply again later).
create unique index partner_inquiries_city_partner_once on public.partner_inquiries
  (email, coalesce(preferred_city_id, '00000000-0000-0000-0000-000000000000'), lower(coalesce(other_city, '')))
  where partnership_interest = 'city_partner' and status in ('new','under_review','interview');
create index on public.partner_inquiries (partnership_interest, preferred_city_id, status, created_at desc);

-- City partner applications are HQ recruitment: administrators only (city managers keep reading sponsor inquiries).
drop policy pi_manage_read on public.partner_inquiries;
create policy pi_manage_read on public.partner_inquiries for select
  using (public.manages_city(city_id) and (partnership_interest <> 'city_partner' or public.is_admin()));

-- ---------- 3. Private administrative notes ----------
create table public.partner_inquiry_notes (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references public.partner_inquiries(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  note text not null check (char_length(note) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index on public.partner_inquiry_notes (inquiry_id, created_at);
alter table public.partner_inquiry_notes enable row level security;
create policy pin_admin_read on public.partner_inquiry_notes for select using (public.is_admin());
-- no write policies: notes are added only through admin_add_partner_note()

create or replace function public.admin_add_partner_note(p_inquiry uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text := trim(coalesce(p_note, '')); r public.partner_inquiry_notes;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(t) not between 1 and 2000 then raise exception 'Write a note of up to 2,000 characters.' using errcode = '22023'; end if;
  if not exists (select 1 from public.partner_inquiries where id = p_inquiry) then
    raise exception 'Application not found' using errcode = 'P0002'; end if;
  insert into public.partner_inquiry_notes(inquiry_id, author_id, note) values (p_inquiry, auth.uid(), t) returning * into r;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'partner_note', 'partner_inquiries', p_inquiry::text, jsonb_build_object('note_id', r.id));
  return jsonb_build_object('id', r.id, 'note', r.note, 'created_at', r.created_at);
end $$;

-- ---------- 4. admin_set_status: city partner recruitment statuses ----------
-- Same function as migration 2, except partner_inquiries now has two status sets, chosen by the row's type.
-- A status change never sends an email and never grants a role.
create or replace function public.admin_set_status(p_entity text, p_id uuid, p_status text, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  allowed text[];
  old_status text;
  kind text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_entity = 'partner_inquiries' then
    select partnership_interest into kind from public.partner_inquiries where id = p_id;
  end if;
  allowed := case p_entity
    when 'startup_applications' then array['submitted','under_review','waitlisted','approved','rejected','withdrawn']
    when 'investor_interests'   then array['submitted','needs_info','approved','rejected']
    when 'partner_inquiries'    then case when kind = 'city_partner'
                                     then array['new','under_review','interview','approved','declined']
                                     else array['new','in_conversation','confirmed','declined'] end
    when 'contact_messages'     then array['new','replied','closed']
    when 'vip_interest'         then array['new','invited','removed']
    when 'event_waitlist'       then array['waiting','notified','converted','removed']
  end;
  if allowed is null then raise exception 'Unknown record type' using errcode = '22023'; end if;
  if not (p_status = any(allowed)) then raise exception 'Status % is not allowed here', p_status using errcode = '22023'; end if;

  execute format('select status from public.%I where id = $1 for update', p_entity) into old_status using p_id;
  if old_status is null then raise exception 'Record not found' using errcode = 'P0002'; end if;
  if old_status = p_status then return p_status; end if;

  execute format('update public.%I set status = $1, status_changed_at = now() where id = $2', p_entity)
    using p_status, p_id;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'status_change', p_entity, p_id::text,
          jsonb_build_object('from', old_status, 'to', p_status, 'note', left(p_note, 500)));
  return p_status;
end $$;

-- ---------- 5. Roadmap management (admins + MFA, audited) ----------
create or replace function public.admin_save_roadmap_city(p_id uuid, p_name text, p_state text, p_latitude numeric,
  p_longitude numeric, p_quarter int, p_status text, p_position int, p_launch_date date, p_show boolean,
  p_confirm_active boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  n text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  st text := nullif(regexp_replace(trim(coalesce(p_state, '')), '\s+', ' ', 'g'), '');
  old public.cities; cid uuid; sl text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(n) not between 2 and 80 then raise exception 'Enter a city name (2–80 characters).' using errcode = '22023'; end if;
  if p_quarter is null or p_quarter not between 1 and 4 then raise exception 'Choose a target quarter (Q1–Q4).' using errcode = '22023'; end if;
  if p_status is null or p_status not in ('founding','planned','launching_soon','active') then
    raise exception 'Choose a public status.' using errcode = '22023'; end if;
  if p_latitude is null or p_longitude is null or p_latitude not between 24 and 50 or p_longitude not between -125 and -66 then
    raise exception 'Enter a latitude (24 to 50) and longitude (-125 to -66) in the contiguous United States.' using errcode = '22023'; end if;
  if p_id is not null then
    select * into old from public.cities where id = p_id for update;
    if not found then raise exception 'City not found' using errcode = 'P0002'; end if;
  end if;
  -- "Active" is shown only after an explicit confirmation; it does not open events or ticket sales.
  if p_status = 'active' and coalesce(old.public_status, '') <> 'active' and not coalesce(p_confirm_active, false) then
    raise exception 'Confirm that this city is really operating before showing it as Active.' using errcode = '22023'; end if;
  if p_id is null then
    sl := trim(both '-' from regexp_replace(lower(n), '[^a-z0-9]+', '-', 'g'));
    if sl = '' or exists (select 1 from public.cities where slug = sl) then
      raise exception 'A city with this name already exists.' using errcode = '23505'; end if;
    insert into public.cities(slug, name, state, is_active, roadmap_quarter, public_status, roadmap_position, launch_date,
                              show_on_roadmap, latitude, longitude)
    values (sl, n, st, false, p_quarter, p_status, coalesce(p_position, 100), p_launch_date, coalesce(p_show, true), p_latitude, p_longitude)
    returning id into cid;
  else
    update public.cities set name = n, state = coalesce(st, state), roadmap_quarter = p_quarter, public_status = p_status,
      roadmap_position = coalesce(p_position, roadmap_position), launch_date = p_launch_date,
      show_on_roadmap = coalesce(p_show, show_on_roadmap), latitude = p_latitude, longitude = p_longitude, updated_at = now()
    where id = p_id;
    cid := p_id;
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'roadmap_city', 'cities', cid::text, jsonb_build_object(
    'before', case when p_id is null then null else jsonb_build_object('name', old.name, 'quarter', old.roadmap_quarter,
      'status', old.public_status, 'show', old.show_on_roadmap, 'launch_date', old.launch_date) end,
    'after', jsonb_build_object('name', n, 'quarter', p_quarter, 'status', p_status, 'show', p_show, 'launch_date', p_launch_date)));
  return cid;
end $$;

create or replace function public.admin_set_roadmap_settings(p_visible boolean, p_target text) returns void
language plpgsql security definer set search_path = public as $$
declare t text := trim(coalesce(p_target, ''));
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(t) > 40 then raise exception 'Keep the target under 40 characters.' using errcode = '22023'; end if;
  insert into public.platform_settings(key, value, is_public, updated_by, updated_at)
  values ('roadmap', jsonb_build_object('visible', coalesce(p_visible, true), 'target', t), true, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'roadmap_settings', 'platform_settings', 'roadmap', jsonb_build_object('visible', p_visible, 'target', t));
end $$;

create or replace function public.admin_set_partner_notify_email(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if e <> '' and (e !~ '^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$' or char_length(e) > 254) then
    raise exception 'Enter a valid email address, or leave it empty.' using errcode = '22023'; end if;
  insert into public.platform_settings(key, value, is_public, updated_by, updated_at)
  values ('partner_notify_email', to_jsonb(e), false, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, is_public = false, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'partner_notify_email', 'platform_settings', 'partner_notify_email', jsonb_build_object('set', e <> ''));
end $$;

-- Admin-only: the private notification address (not readable through public_settings).
create or replace function public.admin_partner_notify_email() returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then (select value #>> '{}' from public.platform_settings where key = 'partner_notify_email') end
$$;

-- ---------- 6. A city manager role always names its city ----------
-- (NOT VALID: checked for new and changed rows; existing rows are left as they are.)
alter table public.user_roles add constraint city_manager_needs_city check (role <> 'city_manager' or city_id is not null) not valid;

-- ---------- 7. Email templates ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed','vip_member_warning',
   'city_partner_application_received','city_partner_application_admin'));

-- ---------- 8. Privileges ----------
revoke all on function public.admin_add_partner_note(uuid,text), public.admin_save_roadmap_city(uuid,text,text,numeric,numeric,int,text,int,date,boolean,boolean),
  public.admin_set_roadmap_settings(boolean,text), public.admin_set_partner_notify_email(text), public.admin_partner_notify_email()
  from public, anon;
grant execute on function public.admin_add_partner_note(uuid,text), public.admin_save_roadmap_city(uuid,text,text,numeric,numeric,int,text,int,date,boolean,boolean),
  public.admin_set_roadmap_settings(boolean,text), public.admin_set_partner_notify_email(text), public.admin_partner_notify_email()
  to authenticated;
