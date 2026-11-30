-- AI Pitch & Beyond — Stage 1 core schema
-- Conventions: UUID PKs, timestamptz, money in integer cents, RLS on every table.
create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------- helpers ----------
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- cities ----------
create table public.cities (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  state text,
  timezone text not null default 'America/New_York',
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- profiles (private account data) ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  first_name text check (char_length(first_name) <= 80),
  last_name text check (char_length(last_name) <= 80),
  email citext not null,
  city text check (char_length(city) <= 120),
  professional_title text check (char_length(professional_title) <= 120),
  company text check (char_length(company) <= 120),
  industry text check (char_length(industry) <= 80),
  linkedin_url text check (linkedin_url is null or linkedin_url ~ '^https://([a-z]+\.)?linkedin\.com/'),
  interests text[] not null default '{}',
  avatar_path text,
  status text not null default 'active' check (status in ('active','suspended','deletion_requested')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

-- Auto-create profile on signup
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, new.email, new.raw_user_meta_data->>'first_name', new.raw_user_meta_data->>'last_name')
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- roles ----------
create table public.roles (
  key text primary key,
  label text not null,
  is_privileged boolean not null default false
);
insert into public.roles (key,label,is_privileged) values
  ('user','Standard user',false),('startup_applicant','Startup applicant',false),
  ('investor','Approved investor',true),('event_staff','Event staff',true),
  ('city_manager','City manager',true),('admin','Administrator',true),('super_admin','Super administrator',true);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null references public.roles(key),
  city_id uuid references public.cities(id) on delete cascade, -- scoping for city_manager / event_staff
  granted_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (user_id, role, city_id)
);
create index on public.user_roles (user_id);

create or replace function public.has_role(r text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = r)
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role in ('admin','super_admin'))
$$;
create or replace function public.manages_city(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from public.user_roles
    where user_id = auth.uid() and role in ('city_manager','event_staff') and city_id = c)
$$;
revoke all on function public.has_role(text), public.is_admin(), public.manages_city(uuid) from public;
grant execute on function public.has_role(text), public.is_admin(), public.manages_city(uuid) to authenticated, anon;

-- ---------- events ----------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities(id),
  slug text unique not null check (slug ~ '^[a-z0-9-]+$'),
  event_type text not null check (event_type in ('AI Pitch Night','Beyond Connections')),
  theme text not null,
  description text,
  planned_month date not null check (extract(day from planned_month) = 1), -- always the 1st; no fake dates
  starts_at timestamptz,          -- null until confirmed
  ends_at timestamptz,
  timezone text not null default 'America/New_York',
  time_label text default '6:00–9:00 PM',
  venue_name text, venue_address text,  -- null = TBD
  venue_commercial_ok boolean not null default false, -- admin confirmed venue permits paid events
  expected_attendance int check (expected_attendance >= 0),
  startup_slots text,
  capacity int check (capacity > 0),
  status text not null default 'planned'
    check (status in ('planned','coming_soon','registration_open','sold_out','completed','cancelled')),
  registration_status text not null default 'waitlist' check (registration_status in ('closed','waitlist','open')),
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Ticket sales can only open once date, venue and venue permission are confirmed.
  constraint open_requires_confirmed check (
    registration_status <> 'open' or (starts_at is not null and venue_name is not null and venue_commercial_ok and capacity is not null)
  ),
  constraint ends_after_starts check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create index on public.events (city_id, planned_month);
create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();

create table public.event_agenda_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  position int not null,
  time_label text not null,
  title text not null,
  unique (event_id, position)
);

create table public.ticket_types (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('general','presenter','investor','sponsor_guest','complimentary')),
  price_cents int not null check (price_cents >= 0),
  planned_standard_cents int check (planned_standard_cents >= 0), -- display only, never charged automatically
  currency text not null default 'usd',
  capacity int check (capacity >= 0),
  requires_approval boolean not null default false, -- presenters/investors
  sales_start timestamptz, sales_end timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, name)
);
create trigger ticket_types_touch before update on public.ticket_types for each row execute function public.touch_updated_at();

-- ---------- waitlist ----------
create table public.event_waitlist (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  email citext not null check (char_length(email) <= 254),
  category text not null check (category in ('attendee','founder','investor','professional')),
  interests text check (char_length(interests) <= 300),
  marketing_consent boolean not null default false,
  notified_at timestamptz,
  converted_registration_id uuid,
  created_at timestamptz not null default now(),
  unique (event_id, email)
);
create index on public.event_waitlist (event_id, created_at);

-- ---------- consent ----------
create table public.consent_records (
  id uuid primary key default gen_random_uuid(),
  email citext not null,
  user_id uuid references auth.users(id) on delete set null,
  consent_type text not null check (consent_type in ('marketing','media','terms','presenter_terms')),
  granted boolean not null,
  source text not null,
  created_at timestamptz not null default now()
);
create index on public.consent_records (email, consent_type, created_at desc);

-- ---------- settings ----------
create table public.platform_settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

-- ---------- audit + rate limiting ----------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_logs (created_at desc);

create table public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 1,
  primary key (bucket, window_start)
);
-- Returns true if allowed. Called only by Edge Functions (service role).
create or replace function public.rate_limit_hit(p_bucket text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); n int;
begin
  insert into public.rate_limits(bucket, window_start) values (p_bucket, w)
  on conflict (bucket, window_start) do update set hits = rate_limits.hits + 1
  returning hits into n;
  return n <= p_max;
end $$;
revoke all on function public.rate_limit_hit(text,int,int) from public, anon, authenticated;

-- ---------- privilege-escalation guard ----------
-- Only super_admins may grant admin/super_admin; admins may grant other roles. Users never self-assign.
create or replace function public.guard_role_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return coalesce(new, old); end if; -- service role / migrations
  if not public.is_admin() then raise exception 'Not authorized to change roles'; end if;
  if coalesce(new.role, old.role) in ('admin','super_admin') and not public.has_role('super_admin') then
    raise exception 'Only super administrators can manage administrator roles';
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), tg_op, 'user_roles', coalesce(new.user_id, old.user_id)::text,
          jsonb_build_object('role', coalesce(new.role, old.role)));
  return coalesce(new, old);
end $$;
create trigger user_roles_guard before insert or update or delete on public.user_roles
  for each row execute function public.guard_role_change();

-- ---------- Row Level Security ----------
alter table public.cities enable row level security;
alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.user_roles enable row level security;
alter table public.events enable row level security;
alter table public.event_agenda_items enable row level security;
alter table public.ticket_types enable row level security;
alter table public.event_waitlist enable row level security;
alter table public.consent_records enable row level security;
alter table public.platform_settings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.rate_limits enable row level security; -- no policies: service role only

create policy cities_read on public.cities for select using (true);
create policy cities_admin on public.cities for all using (public.is_admin()) with check (public.is_admin());

create policy profiles_self_read on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy profiles_self_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid() and status = 'active');
create policy profiles_admin_update on public.profiles for update using (public.is_admin());

create policy roles_read on public.roles for select using (true);
create policy user_roles_self_read on public.user_roles for select using (user_id = auth.uid() or public.is_admin());
create policy user_roles_admin_write on public.user_roles for all using (public.is_admin()) with check (public.is_admin());

create policy events_public_read on public.events for select using (is_published or public.manages_city(city_id));
create policy events_manage on public.events for all using (public.manages_city(city_id)) with check (public.manages_city(city_id));
create policy agenda_read on public.event_agenda_items for select using (
  exists (select 1 from public.events e where e.id = event_id and (e.is_published or public.manages_city(e.city_id))));
create policy agenda_manage on public.event_agenda_items for all using (
  exists (select 1 from public.events e where e.id = event_id and public.manages_city(e.city_id)));
create policy tt_read on public.ticket_types for select using (
  exists (select 1 from public.events e where e.id = event_id and (e.is_published or public.manages_city(e.city_id))));
create policy tt_manage on public.ticket_types for all using (
  exists (select 1 from public.events e where e.id = event_id and public.manages_city(e.city_id)));

-- Waitlist: inserts happen via Edge Function (service role). Users see their own; managers see their city.
create policy wl_self_read on public.event_waitlist for select using (
  user_id = auth.uid() or exists (select 1 from public.events e where e.id = event_id and public.manages_city(e.city_id)));

create policy consent_self_read on public.consent_records for select using (user_id = auth.uid() or public.is_admin());
create policy settings_public_read on public.platform_settings for select using (is_public or public.is_admin());
create policy settings_admin_write on public.platform_settings for all using (public.is_admin()) with check (public.is_admin());
create policy audit_admin_read on public.audit_logs for select using (public.is_admin());

-- ---------- public read views (what the website uses) ----------
create view public.public_events with (security_invoker = true) as
select e.id, e.slug, e.event_type, e.theme, e.description, e.planned_month, e.starts_at, e.ends_at, e.timezone,
       e.time_label, e.venue_name, e.expected_attendance, e.startup_slots, e.status, e.registration_status,
       c.name || coalesce(', ' || c.state, '') as city_name, c.slug as city_slug,
       coalesce((select jsonb_agg(jsonb_build_object('name',t.name,'kind',t.kind,'price_cents',t.price_cents,
                 'planned_standard_cents',t.planned_standard_cents,'currency',t.currency) order by t.price_cents)
                 from public.ticket_types t where t.event_id = e.id and t.is_active and t.kind in ('general','presenter')), '[]') as ticket_types
from public.events e join public.cities c on c.id = e.city_id
where e.is_published;

create view public.public_settings with (security_invoker = true) as
select key, value from public.platform_settings where is_public;

grant select on public.public_events, public.public_settings to anon, authenticated;

-- ---------- first super administrator (run once in SQL editor, as project owner) ----------
-- select public.bootstrap_super_admin('you@example.com');
create or replace function public.bootstrap_super_admin(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if exists (select 1 from public.user_roles where role = 'super_admin') then
    raise exception 'A super administrator already exists. Grant further admins from the admin dashboard.';
  end if;
  select id into uid from auth.users where email = p_email and email_confirmed_at is not null;
  if uid is null then raise exception 'No verified account with that email. Sign up and verify first.'; end if;
  insert into public.user_roles(user_id, role) values (uid, 'super_admin');
  insert into public.audit_logs(action, entity, entity_id) values ('bootstrap_super_admin','user_roles',uid::text);
  return 'Super administrator created for ' || p_email;
end $$;
revoke all on function public.bootstrap_super_admin(text) from public, anon, authenticated;
