-- Launch stage: public form tables (startup applications, investor interest, partner inquiries,
-- contact messages, VIP founding list), waitlist status, and a server-side status-change function.
-- Inserts happen only through Edge Functions (service role). No insert/update/delete policies exist,
-- so anon and signed-in users cannot write these tables directly.

-- Default city for rows that don't name one (Boston at launch).
create or replace function public.default_city_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.cities where slug = 'boston'
$$;

create or replace function public.is_https_url(u text) returns boolean
language sql immutable as $$ select u ~ '^https://[^\s/$.?#][^\s]*$' and char_length(u) <= 500 $$;

-- ---------- startup applications (spec §16) ----------
create table public.startup_applications (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null default public.default_city_id() references public.cities(id),
  event_id uuid references public.events(id) on delete set null,     -- preferred event; null = any
  user_id uuid references auth.users(id) on delete set null,
  founder_name text not null check (char_length(founder_name) between 1 and 120),
  email citext not null check (char_length(email) <= 254),
  startup_name text not null check (char_length(startup_name) between 1 and 120),
  website_url text check (website_url is null or public.is_https_url(website_url)),
  linkedin_url text check (linkedin_url is null or linkedin_url ~ '^https://([a-z]+\.)?linkedin\.com/'),
  industry text not null check (char_length(industry) between 1 and 80),
  stage text not null check (stage in ('idea','prototype','mvp','early_revenue','growth')),
  company_location text not null check (char_length(company_location) between 1 and 120),
  short_description text not null check (char_length(short_description) between 1 and 280),
  problem text not null check (char_length(problem) between 1 and 1500),
  ai_application text not null check (char_length(ai_application) between 1 and 1500),
  demo_available text not null check (demo_available in ('yes','no','not_sure')),
  looking_for text[] not null default '{}'
    check (looking_for <@ array['feedback','customers','investors','partners','talent','mentors','media']),
  pitch_deck_url text check (pitch_deck_url is null or public.is_https_url(pitch_deck_url)),
  presenter_terms_accepted_at timestamptz not null,                   -- required to apply
  media_consent boolean not null default false,                        -- optional, never a condition
  status text not null default 'submitted' check (status in
    ('submitted','under_review','waitlisted','approved','payment_pending','confirmed','rejected','withdrawn')),
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One application per founder email + startup + event (null event treated as one bucket).
create unique index startup_applications_dedupe on public.startup_applications
  (email, lower(startup_name), coalesce(event_id, '00000000-0000-0000-0000-000000000000'));
create index on public.startup_applications (city_id, status, created_at desc);
create trigger startup_applications_touch before update on public.startup_applications
  for each row execute function public.touch_updated_at();

-- ---------- investor interest (spec §17; no accreditation claims) ----------
create table public.investor_interests (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null default public.default_city_id() references public.cities(id),
  event_id uuid references public.events(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  email citext not null check (char_length(email) <= 254),
  organization text not null check (char_length(organization) between 1 and 160),
  linkedin_url text check (linkedin_url is null or linkedin_url ~ '^https://([a-z]+\.)?linkedin\.com/'),
  category text not null check (category in ('angel','venture_capital','corporate','accelerator','other')),
  investment_interests text check (char_length(investment_interests) <= 500),
  preferred_stages text[] not null default '{}'
    check (preferred_stages <@ array['idea','prototype','mvp','early_revenue','growth']),
  complimentary_admission boolean not null default false,            -- set by admins only
  status text not null default 'submitted' check (status in ('submitted','needs_info','approved','rejected')),
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index investor_interests_dedupe on public.investor_interests
  (email, coalesce(event_id, '00000000-0000-0000-0000-000000000000'));
create index on public.investor_interests (city_id, status, created_at desc);
create trigger investor_interests_touch before update on public.investor_interests
  for each row execute function public.touch_updated_at();

-- ---------- partnership inquiries (spec §24) ----------
create table public.partner_inquiries (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null default public.default_city_id() references public.cities(id),
  name text not null check (char_length(name) between 1 and 120),
  company text not null check (char_length(company) between 1 and 160),
  email citext not null check (char_length(email) <= 254),
  partnership_interest text not null check (partnership_interest in
    ('founding_venue','event_sponsor','monthly','quarterly','strategic')),
  city text check (char_length(city) <= 120),
  contributions text[] not null default '{}'
    check (contributions <@ array['cash','venue','equipment','refreshments','marketing','other']),
  proposed_contribution text check (char_length(proposed_contribution) <= 1000),
  message text check (char_length(message) <= 3000),
  status text not null default 'new' check (status in ('new','in_conversation','confirmed','declined')),
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.partner_inquiries (city_id, status, created_at desc);
create trigger partner_inquiries_touch before update on public.partner_inquiries
  for each row execute function public.touch_updated_at();

-- ---------- contact messages ----------
create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null default public.default_city_id() references public.cities(id),
  name text not null check (char_length(name) between 1 and 120),
  email citext not null check (char_length(email) <= 254),
  topic text not null check (topic in
    ('general','events','pitching','investors','vip','partnerships','media','accessibility','privacy','other')),
  message text not null check (char_length(message) between 1 and 3000),
  status text not null default 'new' check (status in ('new','replied','closed')),
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.contact_messages (city_id, status, created_at desc);
create trigger contact_messages_touch before update on public.contact_messages
  for each row execute function public.touch_updated_at();

-- ---------- VIP Club founding member list (interest only; no trial logic) ----------
create table public.vip_interest (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null default public.default_city_id() references public.cities(id),
  name text not null check (char_length(name) between 1 and 120),
  email citext not null check (char_length(email) <= 254),
  linkedin_url text check (linkedin_url is null or linkedin_url ~ '^https://([a-z]+\.)?linkedin\.com/'),
  professional_title text check (char_length(professional_title) <= 120),
  interests text check (char_length(interests) <= 300),
  marketing_consent boolean not null default false,
  status text not null default 'new' check (status in ('new','invited','removed')),
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (city_id, email)
);
create index on public.vip_interest (city_id, status, created_at desc);
create trigger vip_interest_touch before update on public.vip_interest
  for each row execute function public.touch_updated_at();

-- ---------- waitlist gets a status so admins can track it ----------
alter table public.event_waitlist
  add column status text not null default 'waiting' check (status in ('waiting','notified','converted','removed')),
  add column status_changed_at timestamptz;

-- ---------- RLS: read = admins + managers of that city. No direct writes for anyone. ----------
alter table public.startup_applications enable row level security;
alter table public.investor_interests enable row level security;
alter table public.partner_inquiries enable row level security;
alter table public.contact_messages enable row level security;
alter table public.vip_interest enable row level security;

create policy sa_manage_read on public.startup_applications for select using (public.manages_city(city_id));
create policy ii_manage_read on public.investor_interests for select using (public.manages_city(city_id));
create policy pi_manage_read on public.partner_inquiries for select using (public.manages_city(city_id));
create policy cm_manage_read on public.contact_messages for select using (public.manages_city(city_id));
create policy vi_manage_read on public.vip_interest for select using (public.manages_city(city_id));

-- ---------- status changes: server-side allow-list + audit log ----------
-- Statuses an admin may set by hand at this stage. Payment statuses are reserved for the payments stage.
create or replace function public.admin_set_status(p_entity text, p_id uuid, p_status text, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  allowed text[];
  old_status text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  allowed := case p_entity
    when 'startup_applications' then array['submitted','under_review','waitlisted','approved','rejected','withdrawn']
    when 'investor_interests'   then array['submitted','needs_info','approved','rejected']
    when 'partner_inquiries'    then array['new','in_conversation','confirmed','declined']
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
revoke all on function public.admin_set_status(text, uuid, text, text) from public, anon;
grant execute on function public.admin_set_status(text, uuid, text, text) to authenticated;

