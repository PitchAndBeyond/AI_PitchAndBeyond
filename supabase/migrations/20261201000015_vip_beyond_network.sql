-- VIP Club + Beyond Network (private member directory).
-- Membership model: complimentary for everyone until a fixed promotional date (default 2027-06-01, America/New_York),
-- then a monthly Stripe subscription (default $5). Access is COMPUTED on every request from the membership row, the
-- promotional date and the Stripe-verified subscription state, so it expires on time even if scheduled jobs fail.
-- Members never read other members' rows directly: the directory is served by SECURITY DEFINER functions that check
-- access, return only public networking fields, page results and rate-limit requests.

-- ---------- 1. Replace the 90-day trial configuration with the fixed promotional period ----------
insert into public.platform_settings (key, value, is_public) values ('vip_offer', '{}', true) on conflict (key) do nothing;
update public.platform_settings
set value = jsonb_build_object('complimentary_until', '2027-06-01', 'timezone', 'America/New_York',
                               'monthly_price_cents', coalesce((value->>'monthly_price_cents')::int, 500),
                               'currency', 'usd', 'enabled', true),
    is_public = true, updated_at = now()
where key = 'vip_offer';

-- Promotional end as an instant: midnight at the START of the configured date in the configured timezone.
create or replace function public.vip_complimentary_until() returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((value->>'complimentary_until')::date::timestamp) at time zone coalesce(value->>'timezone', 'America/New_York')
  from public.platform_settings where key = 'vip_offer'
$$;
create or replace function public.vip_price_cents() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((value->>'monthly_price_cents')::int, 500) from public.platform_settings where key = 'vip_offer'
$$;

-- ---------- 2. Networking categories (admin-managed tags) ----------
create table public.network_categories (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('seeking','offering')),
  key text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  label text not null check (char_length(label) between 2 and 60),
  position int not null default 100,
  is_active boolean not null default true,
  -- For 'seeking' categories: the 'offering' keys that satisfy it (used by Suggested Connections).
  matches text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (kind, key)
);
alter table public.network_categories enable row level security;
create policy nc_public_read on public.network_categories for select using (is_active or public.is_admin());
revoke insert, update, delete on public.network_categories from anon, authenticated;

insert into public.network_categories (kind, key, label, position) values
 ('seeking','investors','Investors',10), ('seeking','cofounders','Co-founders',20), ('seeking','business_partners','Business partners',30),
 ('seeking','mentors_advisors','Mentors and advisors',40), ('seeking','customers','Potential customers',50),
 ('seeking','startup_founders','Startup founders',60), ('seeking','ai_tech_experts','AI and technology experts',70),
 ('seeking','marketing_professionals','Marketing professionals',80), ('seeking','career_opportunities','Career opportunities',90),
 ('seeking','industry_experts','Industry experts',100), ('seeking','other','Other',999),
 ('offering','mentorship','Mentorship',10), ('offering','investment','Investment',20), ('offering','introductions','Professional introductions',30),
 ('offering','ai_technical','AI and technical expertise',40), ('offering','software_development','Software development',50),
 ('offering','product_development','Product development',60), ('offering','marketing_branding','Marketing and branding',70),
 ('offering','sales_bizdev','Sales and business development',80), ('offering','fundraising_guidance','Fundraising guidance',90),
 ('offering','financial_expertise','Financial expertise',100), ('offering','legal_expertise','Legal expertise',110),
 ('offering','operations','Operations and process optimization',120), ('offering','career_guidance','Career guidance',130),
 ('offering','industry_expertise','Industry expertise',140), ('offering','other','Other',999)
on conflict (kind, key) do nothing;

-- Which support satisfies which need (complementary matching; "other" never matches).
update public.network_categories c set matches = m.offers from (values
  ('investors', '{investment,fundraising_guidance}'::text[]),
  ('cofounders', '{ai_technical,software_development,product_development,sales_bizdev,marketing_branding}'),
  ('business_partners', '{sales_bizdev,introductions,operations,product_development}'),
  ('mentors_advisors', '{mentorship,career_guidance,fundraising_guidance,industry_expertise}'),
  ('customers', '{introductions,sales_bizdev}'),
  ('startup_founders', '{introductions}'),
  ('ai_tech_experts', '{ai_technical,software_development}'),
  ('marketing_professionals', '{marketing_branding}'),
  ('career_opportunities', '{career_guidance,introductions}'),
  ('industry_experts', '{industry_expertise,financial_expertise,legal_expertise}')) as m(key, offers)
where c.kind = 'seeking' and c.key = m.key;

-- ---------- 3. Memberships (one per account; all cities) ----------
create table public.vip_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  suspended_at timestamptz,                       -- admin: suspended / revoked access
  suspended_reason text check (char_length(suspended_reason) <= 300),
  -- Stripe (written ONLY by the signed webhook via service-role functions)
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  subscription_status text check (subscription_status in
    ('incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused')),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  stripe_updated_at timestamptz,                  -- Stripe event time of the last applied update (out-of-order guard)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger vip_memberships_touch before update on public.vip_memberships for each row execute function public.touch_updated_at();
alter table public.vip_memberships enable row level security;
create policy vm_self_read on public.vip_memberships for select using (user_id = auth.uid() or public.is_admin());
revoke insert, update, delete on public.vip_memberships from anon, authenticated;

-- Recurring payments (membership revenue), recorded from verified invoice webhooks.
create table public.membership_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  stripe_invoice_id text not null unique,
  stripe_subscription_id text,
  amount_paid_cents int not null default 0 check (amount_paid_cents >= 0),
  currency text not null default 'usd',
  status text not null check (status in ('paid','failed')),
  period_start timestamptz, period_end timestamptz,
  created_at timestamptz not null default now()
);
alter table public.membership_invoices enable row level security;
create policy mi_read on public.membership_invoices for select using (user_id = auth.uid() or public.is_admin());
revoke insert, update, delete on public.membership_invoices from anon, authenticated;

-- ---------- 4. Networking profiles (only what the directory needs) ----------
create table public.member_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  public_id uuid not null unique default gen_random_uuid(),   -- what other members see (never the auth id)
  full_name text not null check (char_length(full_name) between 2 and 120),
  linkedin_url text not null check (linkedin_url ~ '^https://(www\.)?linkedin\.com/in/[A-Za-z0-9_%-]{3,100}/?$'),
  seeking text[] not null default '{}',
  offering text[] not null default '{}',
  note text check (char_length(note) <= 280),
  directory_consent boolean not null default false,
  consent_at timestamptz,
  email_reminders boolean not null default true,              -- membership reminder emails (communication preference)
  hidden_by_admin boolean not null default false,             -- moderation
  moderation_note text check (char_length(moderation_note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger member_profiles_touch before update on public.member_profiles for each row execute function public.touch_updated_at();
create index member_profiles_seeking on public.member_profiles using gin (seeking);
create index member_profiles_offering on public.member_profiles using gin (offering);
alter table public.member_profiles enable row level security;
-- Own profile + admins only. Other members are reached ONLY through directory_search()/directory_suggestions().
create policy mp_self_read on public.member_profiles for select using (user_id = auth.uid() or public.is_admin());
revoke insert, update, delete on public.member_profiles from anon, authenticated;

-- ---------- 5. Exclusive networking events ----------
alter table public.events add column vip_exclusive boolean not null default false;

-- ---------- 6. Access (computed; no job needed to expire it) ----------
-- Returns: none | complimentary | active | canceling | past_due | expired | suspended | unverified
create or replace function public.vip_access_at(p_user uuid, p_at timestamptz) returns text
language plpgsql stable security definer set search_path = public as $$
declare m record; verified boolean;
begin
  select * into m from public.vip_memberships where user_id = p_user;
  if not found then return 'none'; end if;
  if m.suspended_at is not null or exists (select 1 from public.profiles where id = p_user and status = 'suspended') then
    return 'suspended'; end if;
  select email_confirmed_at is not null into verified from auth.users where id = p_user;
  if not coalesce(verified, false) then return 'unverified'; end if;
  if m.subscription_status in ('active','trialing') and (m.current_period_end is null or m.current_period_end > p_at - interval '1 day') then
    return case when m.cancel_at_period_end then 'canceling' else 'active' end;
  end if;
  -- Failed renewal: Stripe retries for a while; keep access for 7 days after the paid period, then expire.
  if m.subscription_status = 'past_due' and m.current_period_end > p_at - interval '7 days' then return 'past_due'; end if;
  if p_at < public.vip_complimentary_until() then return 'complimentary'; end if;
  return 'expired';
end $$;

create or replace function public.vip_access(p_user uuid) returns text
language sql stable security definer set search_path = public as $$ select public.vip_access_at(p_user, now()) $$;

create or replace function public.vip_has_access(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.vip_access(p_user) in ('complimentary','active','canceling','past_due')
$$;

-- Directory-eligible: has access, consented, complete, not hidden by a moderator.
create or replace function public.vip_listed(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_profiles p
                 where p.user_id = p_user and p.directory_consent and not p.hidden_by_admin
                   and cardinality(p.seeking) > 0 and cardinality(p.offering) > 0)
     and public.vip_has_access(p_user)
$$;

-- ---------- 7. Validation helpers ----------
create or replace function public.vip_clean_tags(p_kind text, p_tags text[]) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare out text[];
begin
  select coalesce(array_agg(distinct t order by t), '{}') into out from unnest(coalesce(p_tags, '{}')) t;
  if exists (select 1 from unnest(out) t where not exists (
       select 1 from public.network_categories c where c.kind = p_kind and c.key = t and c.is_active)) then
    raise exception 'Choose from the listed options.' using errcode = '22023';
  end if;
  if cardinality(out) = 0 then
    raise exception '%', case p_kind when 'seeking' then 'Choose at least one type of connection you''re looking for.'
                                     else 'Choose at least one type of support you can offer.' end using errcode = '22023';
  end if;
  if cardinality(out) > 12 then raise exception 'Choose up to 12 options.' using errcode = '22023'; end if;
  return out;
end $$;

-- Personal LinkedIn profile URL only (linkedin.com/in/...). Normalised to https://www.linkedin.com/in/<handle>/.
create or replace function public.vip_clean_linkedin(p_url text) returns text
language plpgsql immutable as $$
declare u text := lower(trim(coalesce(p_url, ''))); handle text;
begin
  u := regexp_replace(u, '[?#].*$', '');
  if u !~ '^(https?://)?([a-z]{2,3}\.)?(www\.)?linkedin\.com/in/[a-z0-9_%-]{3,100}/?$' then
    raise exception 'Enter your personal LinkedIn profile link, like https://www.linkedin.com/in/your-name' using errcode = '22023';
  end if;
  handle := substring(u from 'linkedin\.com/in/([a-z0-9_%-]{3,100})');
  return 'https://www.linkedin.com/in/' || handle || '/';
end $$;

create or replace function public.vip_clean_name(p_name text) returns text
language plpgsql immutable as $$
declare n text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  n := regexp_replace(n, '[[:cntrl:]<>]', '', 'g');
  if char_length(n) < 2 or char_length(n) > 120 then raise exception 'Enter your full name.' using errcode = '22023'; end if;
  return n;
end $$;

-- ---------- 8. Member functions ----------
-- Join (or update) the VIP Club with the signed-in account. Consent is required to join.
create or replace function public.vip_join(p_full_name text, p_linkedin text, p_seeking text[], p_offering text[],
  p_note text default null, p_consent boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); created timestamptz; existed boolean;
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not coalesce(p_consent, false) then
    raise exception 'Agree to show your networking profile to other VIP members to join.' using errcode = '22023'; end if;
  if (select status from public.profiles where id = uid) = 'suspended' then
    raise exception 'This account is suspended.' using errcode = '42501'; end if;
  select exists (select 1 from public.vip_memberships where user_id = uid) into existed;
  insert into public.member_profiles(user_id, full_name, linkedin_url, seeking, offering, note, directory_consent, consent_at)
  values (uid, public.vip_clean_name(p_full_name), public.vip_clean_linkedin(p_linkedin),
          public.vip_clean_tags('seeking', p_seeking), public.vip_clean_tags('offering', p_offering),
          nullif(left(trim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', ' ', 'g')), 280), ''), true, now())
  on conflict (user_id) do update set full_name = excluded.full_name, linkedin_url = excluded.linkedin_url,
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

-- Update own networking preferences / consent / reminders. Consent can be withdrawn at any time (profile hidden).
create or replace function public.vip_update_profile(p_full_name text, p_linkedin text, p_seeking text[], p_offering text[],
  p_note text, p_consent boolean, p_email_reminders boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.member_profiles where user_id = uid) then
    raise exception 'Join the VIP Club first.' using errcode = 'P0002'; end if;
  update public.member_profiles set full_name = public.vip_clean_name(p_full_name), linkedin_url = public.vip_clean_linkedin(p_linkedin),
    seeking = public.vip_clean_tags('seeking', p_seeking), offering = public.vip_clean_tags('offering', p_offering),
    note = nullif(left(trim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', ' ', 'g')), 280), ''),
    directory_consent = coalesce(p_consent, false),
    consent_at = case when coalesce(p_consent, false) then coalesce(consent_at, now()) else null end,
    email_reminders = coalesce(p_email_reminders, true)
  where user_id = uid;
  return jsonb_build_object('ok', true, 'listed', public.vip_listed(uid));
end $$;

-- Everything the personal dashboard needs about the signed-in member (no other members' data).
create or replace function public.my_vip() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); m record; p record; pr record;
begin
  if uid is null then return null; end if;
  select * into m from public.vip_memberships where user_id = uid;
  select * into p from public.member_profiles where user_id = uid;
  select first_name, last_name, linkedin_url into pr from public.profiles where id = uid;
  return jsonb_build_object(
    'access', public.vip_access(uid), 'listed', public.vip_listed(uid),
    'complimentary_until', public.vip_complimentary_until(), 'price_cents', public.vip_price_cents(),
    'joined_at', m.joined_at, 'subscription_status', m.subscription_status, 'current_period_end', m.current_period_end,
    'cancel_at_period_end', coalesce(m.cancel_at_period_end, false), 'has_customer', m.stripe_customer_id is not null,
    'suspended_reason', m.suspended_reason,
    'profile', case when p.user_id is null then null else jsonb_build_object('full_name', p.full_name, 'linkedin_url', p.linkedin_url,
      'seeking', p.seeking, 'offering', p.offering, 'note', p.note, 'directory_consent', p.directory_consent,
      'email_reminders', p.email_reminders, 'hidden_by_admin', p.hidden_by_admin) end,
    'prefill', jsonb_build_object('full_name', nullif(trim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''),
      'linkedin_url', pr.linkedin_url));
end $$;

-- ---------- 9. Directory (members only, paged, rate-limited, public fields only) ----------
create or replace function public.directory_search(p_query text default null, p_seeking text[] default null,
  p_offering text[] default null, p_page int default 1, p_page_size int default 12) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q text := lower(trim(coalesce(p_query, ''))); size int := least(greatest(coalesce(p_page_size, 12), 1), 24);
        pg int := least(greatest(coalesce(p_page, 1), 1), 500); total int; rows jsonb;
begin
  if uid is null or not public.vip_has_access(uid) then
    raise exception 'The Beyond Network is for active VIP members.' using errcode = '42501'; end if;
  if not public.vip_listed(uid) then
    raise exception 'Complete your networking profile and turn on directory visibility to browse the network.' using errcode = '42501'; end if;
  if not public.rate_limit_hit('directory:' || uid, 240, 3600) then
    raise exception 'Too many directory requests. Try again later.' using errcode = '54000'; end if;
  with eligible as (
    select p.* from public.member_profiles p
    where p.directory_consent and not p.hidden_by_admin and cardinality(p.seeking) > 0 and cardinality(p.offering) > 0
      and public.vip_has_access(p.user_id)
      and (q = '' or lower(p.full_name) like '%' || replace(replace(q, '%', ''), '_', '') || '%')
      and (p_seeking is null or cardinality(p_seeking) = 0 or p.seeking && p_seeking)
      and (p_offering is null or cardinality(p_offering) = 0 or p.offering && p_offering))
  select (select count(*) from eligible),
         coalesce((select jsonb_agg(jsonb_build_object('id', e.public_id, 'full_name', e.full_name, 'linkedin_url', e.linkedin_url,
                     'seeking', e.seeking, 'offering', e.offering, 'note', e.note, 'is_me', e.user_id = uid) order by lower(e.full_name), e.public_id)
                   from (select * from eligible order by lower(full_name), public_id offset (pg - 1) * size limit size) e), '[]')
  into total, rows;
  return jsonb_build_object('total', total, 'page', pg, 'page_size', size, 'members', rows);
end $$;

-- Suggested connections: complementary matching through network_categories.matches.
--   they_offer = support they offer that satisfies something I'm looking for
--   they_want  = support I offer that satisfies something they're looking for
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
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.public_id, 'full_name', s.full_name, 'linkedin_url', s.linkedin_url,
             'seeking', s.seeking, 'offering', s.offering, 'note', s.note, 'score', s.score,
             'they_offer', s.they_offer, 'they_want', s.they_want) order by s.score desc, lower(s.full_name), s.public_id)
    from (
      select p.public_id, p.full_name, p.linkedin_url, p.seeking, p.offering, p.note, x.they_offer, x.they_want,
             cardinality(x.they_offer) + cardinality(x.they_want) score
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

-- The member's own event tickets (by verified account email). Token returned only to its owner.
create or replace function public.my_tickets() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('ticket_kind', public.ticket_kind_label(t.kind), 'status', t.status,
           'event_label', e.event_type || ': ' || e.theme, 'starts_at', e.starts_at, 'planned_month', e.planned_month,
           'ticket_path', case when t.status = 'valid' then '/ticket.html?t=' || t.token end) order by e.planned_month), '[]')
  from public.tickets t join public.events e on e.id = t.event_id
  join auth.users u on u.id = auth.uid() and u.email_confirmed_at is not null and lower(u.email) = lower(t.email::text)
$$;

-- ---------- 10. Admin functions (MFA admins; audited) ----------
create or replace function public.admin_update_vip_offer(p_complimentary_until date, p_monthly_price_cents int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare before jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_complimentary_until is null or p_complimentary_until < date '2026-01-01' or p_complimentary_until > date '2030-12-31' then
    raise exception 'Choose a complimentary end date between 2026 and 2030.' using errcode = '22023'; end if;
  if p_monthly_price_cents is null or p_monthly_price_cents < 100 or p_monthly_price_cents > 10000 then
    raise exception 'The monthly price must be between $1 and $100.' using errcode = '22023'; end if;
  select value into before from public.platform_settings where key = 'vip_offer';
  update public.platform_settings set value = value || jsonb_build_object('complimentary_until', p_complimentary_until::text,
    'monthly_price_cents', p_monthly_price_cents), updated_by = auth.uid(), updated_at = now() where key = 'vip_offer';
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'vip_offer', 'platform_settings', 'vip_offer', jsonb_build_object('before', before,
          'after', (select value from public.platform_settings where key = 'vip_offer')));
  return (select value from public.platform_settings where key = 'vip_offer');
end $$;

create or replace function public.admin_vip_members(p_query text default null, p_access text default null)
returns table (user_id uuid, full_name text, email text, linkedin_url text, access text, listed boolean, joined_at timestamptz,
               subscription_status text, current_period_end timestamptz, seeking text[], offering text[], note text,
               directory_consent boolean, hidden_by_admin boolean, suspended_reason text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select m.user_id, p.full_name, u.email::text, p.linkedin_url, public.vip_access(m.user_id), public.vip_listed(m.user_id),
           m.joined_at, m.subscription_status, m.current_period_end, p.seeking, p.offering, p.note,
           coalesce(p.directory_consent, false), coalesce(p.hidden_by_admin, false), m.suspended_reason
    from public.vip_memberships m join auth.users u on u.id = m.user_id
    left join public.member_profiles p on p.user_id = m.user_id
    where (p_query is null or p_query = '' or lower(coalesce(p.full_name, '') || ' ' || u.email) like '%' || lower(trim(p_query)) || '%')
      and (p_access is null or p_access = '' or public.vip_access(m.user_id) = p_access)
    order by m.joined_at desc;
end $$;

create or replace function public.admin_vip_set_suspended(p_user uuid, p_suspended boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.vip_memberships set suspended_at = case when p_suspended then now() end,
    suspended_reason = case when p_suspended then left(p_reason, 300) end where user_id = p_user;
  if not found then raise exception 'Member not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), case when p_suspended then 'vip_suspend' else 'vip_unsuspend' end, 'vip_memberships', p_user::text,
          jsonb_build_object('reason', left(p_reason, 300)));
end $$;

create or replace function public.admin_vip_moderate_profile(p_user uuid, p_hidden boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.member_profiles set hidden_by_admin = coalesce(p_hidden, false), moderation_note = left(p_note, 300) where user_id = p_user;
  if not found then raise exception 'Profile not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), case when p_hidden then 'vip_hide_profile' else 'vip_show_profile' end, 'member_profiles', p_user::text,
          jsonb_build_object('note', left(p_note, 300)));
end $$;

create or replace function public.admin_upsert_network_category(p_kind text, p_key text, p_label text, p_position int, p_active boolean,
  p_matches text[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_kind not in ('seeking','offering') then raise exception 'Choose a category type.' using errcode = '22023'; end if;
  if coalesce(p_key, '') !~ '^[a-z0-9_]{2,40}$' then raise exception 'The key must be 2–40 lowercase letters, numbers or underscores.' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_label, ''))) not between 2 and 60 then raise exception 'The label must be 2–60 characters.' using errcode = '22023'; end if;
  if p_matches is not null and (p_kind <> 'seeking' or exists (select 1 from unnest(p_matches) k where not exists (
       select 1 from public.network_categories o where o.kind = 'offering' and o.key = k))) then
    raise exception 'Matches must be existing support categories (for "looking for" categories only).' using errcode = '22023'; end if;
  insert into public.network_categories(kind, key, label, position, is_active, matches)
  values (p_kind, p_key, trim(p_label), coalesce(p_position, 100), coalesce(p_active, true), coalesce(p_matches, '{}'))
  on conflict (kind, key) do update set label = excluded.label, position = excluded.position, is_active = excluded.is_active,
    matches = coalesce(p_matches, network_categories.matches);
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'network_category', 'network_categories', p_kind || ':' || p_key,
          jsonb_build_object('label', trim(p_label), 'active', coalesce(p_active, true)));
end $$;

create or replace function public.admin_vip_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'by_access', (select coalesce(jsonb_object_agg(a, n), '{}') from (select public.vip_access(user_id) a, count(*) n
                   from public.vip_memberships group by 1) s),
    'listed', (select count(*) from public.vip_memberships m where public.vip_listed(m.user_id)),
    'growth', (select coalesce(jsonb_agg(jsonb_build_object('month', mon, 'joined', n) order by mon), '[]') from (
                 select to_char(date_trunc('month', joined_at at time zone 'America/New_York'), 'YYYY-MM') mon, count(*) n
                 from public.vip_memberships group by 1) g),
    'revenue', (select jsonb_build_object('collected_cents', coalesce(sum(amount_paid_cents) filter (where status = 'paid'), 0),
                  'paid_invoices', count(*) filter (where status = 'paid'), 'failed_invoices', count(*) filter (where status = 'failed'))
                from public.membership_invoices),
    'offer', (select value from public.platform_settings where key = 'vip_offer'));
end $$;

create or replace function public.admin_set_event_vip_exclusive(p_event uuid, p_exclusive boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.events set vip_exclusive = coalesce(p_exclusive, false) where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_vip_exclusive', 'events', p_event::text, jsonb_build_object('vip_exclusive', coalesce(p_exclusive, false)));
end $$;

-- Public view gets the exclusive flag (appended column; existing columns unchanged).
create or replace view public.public_events with (security_invoker = true) as
select e.id, e.slug, e.event_type, e.theme, e.description, e.planned_month, e.starts_at, e.ends_at, e.timezone,
       e.time_label, e.venue_name, e.expected_attendance, e.startup_slots, e.status, e.registration_status,
       c.name || coalesce(', ' || c.state, '') as city_name, c.slug as city_slug,
       coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'kind',t.kind,'price_cents',t.price_cents,
                 'planned_standard_cents',t.planned_standard_cents,'currency',t.currency,
                 'state', public.ticket_type_state(t.id)) order by t.price_cents)
                 from public.ticket_types t where t.event_id = e.id and t.is_active and t.kind in ('general','presenter')), '[]') as ticket_types,
       public.event_sales_state(e.id) as sales_state,
       e.venue_address,
       e.vip_exclusive
from public.events e join public.cities c on c.id = e.city_id
where e.is_published;
grant select on public.public_events to anon, authenticated;

-- ---------- 11. Email templates for membership ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed'));

-- ---------- 12. Privileges ----------
revoke all on function public.vip_access_at(uuid, timestamptz), public.vip_access(uuid), public.vip_has_access(uuid),
  public.vip_listed(uuid), public.vip_clean_tags(text, text[]), public.vip_clean_linkedin(text), public.vip_clean_name(text)
  from public, anon, authenticated;
grant execute on function public.vip_access(uuid), public.vip_has_access(uuid), public.vip_access_at(uuid, timestamptz) to service_role;
revoke all on function public.vip_join(text,text,text[],text[],text,boolean), public.vip_update_profile(text,text,text[],text[],text,boolean,boolean),
  public.my_vip(), public.directory_search(text,text[],text[],int,int), public.directory_suggestions(int), public.my_tickets(),
  public.admin_update_vip_offer(date,int), public.admin_vip_members(text,text), public.admin_vip_set_suspended(uuid,boolean,text),
  public.admin_vip_moderate_profile(uuid,boolean,text), public.admin_upsert_network_category(text,text,text,int,boolean,text[]),
  public.admin_vip_stats(), public.admin_set_event_vip_exclusive(uuid,boolean) from public, anon;
grant execute on function public.vip_join(text,text,text[],text[],text,boolean), public.vip_update_profile(text,text,text[],text[],text,boolean,boolean),
  public.my_vip(), public.directory_search(text,text[],text[],int,int), public.directory_suggestions(int), public.my_tickets(),
  public.admin_update_vip_offer(date,int), public.admin_vip_members(text,text), public.admin_vip_set_suspended(uuid,boolean,text),
  public.admin_vip_moderate_profile(uuid,boolean,text), public.admin_upsert_network_category(text,text,text,int,boolean,text[]),
  public.admin_vip_stats(), public.admin_set_event_vip_exclusive(uuid,boolean) to authenticated;
-- Public pages need the promotional date and price (non-sensitive).
grant execute on function public.vip_complimentary_until(), public.vip_price_cents() to anon, authenticated;
