-- International expansion roadmap (owner request, December 2026): United States + Europe.
-- Backward compatible and additive. It reuses the roadmap structure from migration 29 instead of adding tables:
--   * a roadmap MARKET is a cities row. New columns say which country/region it is in, whether it is a city or a
--     country-level target ("Germany" until an admin confirms a city), and an optional planned month.
--   * every existing row keeps its data: defaults make it a United States city market; nothing is renamed or moved.
--   * European targets are country-level rows (no city, no coordinates): Germany, North Macedonia, United Kingdom,
--     Netherlands, Slovenia. They are TARGETS: is_active stays false, no events, no ticket sales.
--   * converting a country target into a city later is an UPDATE of the same row, so City Partner applications
--     (partner_inquiries.preferred_city_id) stay attached.
-- No RLS, policy or grant is widened. New admin functions check is_admin() (MFA) and write the audit log.

-- ---------- 1. Countries a market can be in ----------
-- MUST match COUNTRIES in supabase/functions/_shared/options.ts and public/assets/js/world-map-data.js
-- (checked by tests/functions/functions.test.ts). Russia (mostly outside the map) and microstates are not listed.
create or replace function public.roadmap_country_info(p_code text) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('name', v.name, 'region', v.region, 'timezone', v.tz)
  from (values
    ('US','United States','united_states','America/New_York'),
    ('AL','Albania','europe','Europe/Tirane'), ('AT','Austria','europe','Europe/Vienna'),
    ('BA','Bosnia and Herzegovina','europe','Europe/Sarajevo'), ('BE','Belgium','europe','Europe/Brussels'),
    ('BG','Bulgaria','europe','Europe/Sofia'), ('BY','Belarus','europe','Europe/Minsk'),
    ('CH','Switzerland','europe','Europe/Zurich'), ('CY','Cyprus','europe','Asia/Nicosia'),
    ('CZ','Czechia','europe','Europe/Prague'), ('DE','Germany','europe','Europe/Berlin'),
    ('DK','Denmark','europe','Europe/Copenhagen'), ('EE','Estonia','europe','Europe/Tallinn'),
    ('ES','Spain','europe','Europe/Madrid'), ('FI','Finland','europe','Europe/Helsinki'),
    ('FR','France','europe','Europe/Paris'), ('GB','United Kingdom','europe','Europe/London'),
    ('GR','Greece','europe','Europe/Athens'), ('HR','Croatia','europe','Europe/Zagreb'),
    ('HU','Hungary','europe','Europe/Budapest'), ('IE','Ireland','europe','Europe/Dublin'),
    ('IS','Iceland','europe','Atlantic/Reykjavik'), ('IT','Italy','europe','Europe/Rome'),
    ('LT','Lithuania','europe','Europe/Vilnius'), ('LU','Luxembourg','europe','Europe/Luxembourg'),
    ('LV','Latvia','europe','Europe/Riga'), ('MD','Moldova','europe','Europe/Chisinau'),
    ('ME','Montenegro','europe','Europe/Podgorica'), ('MK','North Macedonia','europe','Europe/Skopje'),
    ('MT','Malta','europe','Europe/Malta'), ('NL','Netherlands','europe','Europe/Amsterdam'),
    ('NO','Norway','europe','Europe/Oslo'), ('PL','Poland','europe','Europe/Warsaw'),
    ('PT','Portugal','europe','Europe/Lisbon'), ('RO','Romania','europe','Europe/Bucharest'),
    ('RS','Serbia','europe','Europe/Belgrade'), ('SE','Sweden','europe','Europe/Stockholm'),
    ('SI','Slovenia','europe','Europe/Ljubljana'), ('SK','Slovakia','europe','Europe/Bratislava'),
    ('UA','Ukraine','europe','Europe/Kyiv'), ('XK','Kosovo','europe','Europe/Belgrade')
  ) as v(code, name, region, tz)
  where v.code = p_code
$$;

-- ---------- 2. Market fields on cities (defaults = what every existing row already is) ----------
alter table public.cities
  add column country_code text not null default 'US' check (country_code ~ '^[A-Z]{2}$'),
  add column region text not null default 'united_states' check (region in ('united_states','europe')),
  add column market_level text not null default 'city' check (market_level in ('city','country')),
  add column target_month smallint check (target_month between 1 and 12);

-- The country must be a listed one, and the region is the country's region.
alter table public.cities add constraint cities_country_region check (public.roadmap_country_info(country_code)->>'region' = region);
-- A planned month falls inside the planned quarter.
alter table public.cities add constraint roadmap_month_in_quarter check (target_month is null
  or (roadmap_quarter is not null and roadmap_quarter = (target_month + 2) / 3));

-- Coordinates: was "contiguous United States only"; now the map region of the market. Country-level targets have none
-- (the map highlights the country instead).
alter table public.cities drop constraint cities_latitude_check, drop constraint cities_longitude_check;
alter table public.cities add constraint roadmap_coordinates_in_region check (latitude is null or longitude is null or case region
  when 'united_states' then latitude between 24 and 50 and longitude between -125 and -66
  when 'europe' then latitude between 34 and 72 and longitude between -25 and 45 end);
alter table public.cities add constraint country_market_has_no_city_fields check (market_level = 'city'
  or (latitude is null and longitude is null and not is_active));
alter table public.cities drop constraint roadmap_city_complete;
alter table public.cities add constraint roadmap_city_complete check (not show_on_roadmap or
  (roadmap_quarter is not null and public_status is not null
   and (market_level = 'country' or (latitude is not null and longitude is not null))));
-- One country-level target per country.
create unique index cities_one_country_market on public.cities (country_code) where market_level = 'country';

-- ---------- 3. 2027 timeline data (only fills what is still empty; later admin edits are never overwritten) ----------
update public.cities set target_month = 1, updated_at = now() where slug = 'boston' and target_month is null and roadmap_quarter = 1;
update public.cities set target_month = 3, updated_at = now() where slug = 'new-york' and target_month is null and roadmap_quarter = 1;

insert into public.cities (slug, name, state, timezone, is_active, country_code, region, market_level, roadmap_quarter,
                           target_month, public_status, roadmap_position, show_on_roadmap)
select v.slug, v.name, null, v.tz, false, v.code, 'europe', 'country', v.q, v.m, 'planned', v.pos, true
from (values
  ('germany','Germany','DE','Europe/Berlin',1,2,110),
  ('north-macedonia','North Macedonia','MK','Europe/Skopje',1,3,120),
  ('united-kingdom','United Kingdom','GB','Europe/London',2,null,130),
  ('netherlands','Netherlands','NL','Europe/Amsterdam',3,null,140),
  ('slovenia','Slovenia','SI','Europe/Ljubljana',4,null,150)
) as v(slug, name, code, tz, q, m, pos)
where not exists (select 1 from public.cities c where c.slug = v.slug or (c.country_code = v.code and c.market_level = 'country'));

-- ---------- 4. City Partner applications: country ----------
alter table public.partner_inquiries add column country_code text check (country_code ~ '^[A-Z]{2}$');
-- Existing applications for a roadmap city are in that city's country (rows with only "other city" stay unknown).
update public.partner_inquiries p set country_code = c.country_code from public.cities c
where p.preferred_city_id = c.id and p.partnership_interest = 'city_partner' and p.country_code is null;

-- ---------- 5. Roadmap management (admins + MFA, audited) ----------
-- Saves one market. p_city empty = a country-level target (named after the country, no coordinates).
-- A city market needs coordinates inside its region. Converting a country target into a city = save the same row with
-- a city name and coordinates; its applications stay attached. Never changes is_active, events or ticket sales.
create or replace function public.admin_save_roadmap_market(p_id uuid, p_country text, p_city text, p_state text,
  p_latitude numeric, p_longitude numeric, p_month int, p_quarter int, p_status text, p_position int, p_launch_date date,
  p_show boolean, p_confirm_active boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cc text := upper(trim(coalesce(p_country, '')));
  info jsonb := public.roadmap_country_info(upper(trim(coalesce(p_country, ''))));
  city text := regexp_replace(trim(coalesce(p_city, '')), '\s+', ' ', 'g');
  st text := nullif(regexp_replace(trim(coalesce(p_state, '')), '\s+', ' ', 'g'), '');
  lvl text; n text; q int := p_quarter; old public.cities; cid uuid; sl text; has_events boolean := false;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if info is null then raise exception 'Choose a country from the list.' using errcode = '22023'; end if;
  lvl := case when city = '' then 'country' else 'city' end;
  n := case lvl when 'country' then info->>'name' else city end;
  -- The United States is shown city by city; only other countries can be a country-level target.
  if lvl = 'country' and cc = 'US' then
    raise exception 'Enter a city: United States markets are always cities.' using errcode = '22023'; end if;
  if lvl = 'city' and char_length(city) not between 2 and 80 then
    raise exception 'Enter a city name (2–80 characters), or leave it empty for a country-level target.' using errcode = '22023'; end if;
  if char_length(coalesce(st, '')) > 80 then raise exception 'Keep the state or region under 80 characters.' using errcode = '22023'; end if;
  if p_month is not null then
    if p_month not between 1 and 12 then raise exception 'Choose a month.' using errcode = '22023'; end if;
    if q is not null and q <> (p_month + 2) / 3 then
      raise exception 'The planned month is not in the chosen quarter.' using errcode = '22023'; end if;
    q := (p_month + 2) / 3;
  end if;
  if q is null or q not between 1 and 4 then raise exception 'Choose a target quarter (Q1–Q4).' using errcode = '22023'; end if;
  if p_status is null or p_status not in ('founding','planned','launching_soon','active') then
    raise exception 'Choose a public status.' using errcode = '22023'; end if;
  if lvl = 'city' then
    if p_latitude is null or p_longitude is null then
      raise exception 'Enter the city''s latitude and longitude.' using errcode = '22023'; end if;
    if (info->>'region' = 'united_states' and (p_latitude not between 24 and 50 or p_longitude not between -125 and -66))
       or (info->>'region' = 'europe' and (p_latitude not between 34 and 72 or p_longitude not between -25 and 45)) then
      raise exception 'These coordinates are outside the map for %. Check the latitude and longitude.', info->>'name' using errcode = '22023'; end if;
  end if;
  if p_id is not null then
    select * into old from public.cities where id = p_id for update;
    if not found then raise exception 'Market not found' using errcode = 'P0002'; end if;
    has_events := exists (select 1 from public.events where city_id = p_id);
    -- An operating city or one with events stays a city in its country (events, tickets and time zones depend on it).
    if (old.is_active or has_events) and (cc <> old.country_code or lvl <> old.market_level) then
      raise exception '% runs events, so its country and city can''t change here.', old.name using errcode = '22023'; end if;
  end if;
  if lvl = 'country' and exists (select 1 from public.cities where country_code = cc and market_level = 'country'
                                 and id is distinct from p_id) then
    raise exception '% already has a country-level target. Edit that one instead.', info->>'name' using errcode = '23505'; end if;
  if lvl = 'country' and p_status = 'active' then
    raise exception 'Only a city can be Active. Convert the country target into a city first.' using errcode = '22023'; end if;
  -- "Active" is shown only after an explicit confirmation; it does not open events or ticket sales.
  if p_status = 'active' and coalesce(old.public_status, '') <> 'active' and not coalesce(p_confirm_active, false) then
    raise exception 'Confirm that this city is really operating before showing it as Active.' using errcode = '22023'; end if;

  sl := trim(both '-' from regexp_replace(lower(translate(n, 'ÄÖÜäöüßÀÁÂÃÅàáâãåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕòóôõÙÚÛùúûÇçČčŠšŽžĆćĐđŁłŃńŚśŹźŻżŘřĚěŇňŤťĎď',
                                                    'AOUaousAAAAAaaaaaEEEEeeeeIIIIiiiiOOOOooooUUUuuuCcCcSsZzCcDdLlNnSsZzZzRrEeNnTtDd')), '[^a-z0-9]+', '-', 'g'));
  if sl = '' then raise exception 'Enter a name with letters or numbers.' using errcode = '22023'; end if;
  if p_id is null then
    if exists (select 1 from public.cities where slug = sl) then
      raise exception 'A market with this name already exists.' using errcode = '23505'; end if;
    insert into public.cities(slug, name, state, timezone, is_active, country_code, region, market_level, target_month,
                              roadmap_quarter, public_status, roadmap_position, launch_date, show_on_roadmap, latitude, longitude)
    values (sl, n, case lvl when 'city' then st end, info->>'timezone', false, cc, info->>'region', lvl, p_month, q, p_status,
            coalesce(p_position, 100), p_launch_date, coalesce(p_show, true),
            case lvl when 'city' then p_latitude end, case lvl when 'city' then p_longitude end)
    returning id into cid;
  else
    -- The link name (slug) follows a conversion or a country change when nothing depends on it; otherwise it stays.
    if sl = old.slug or has_events or old.is_active or exists (select 1 from public.cities where slug = sl and id <> p_id) then
      sl := old.slug; end if;
    update public.cities set slug = sl, name = n, state = case lvl when 'city' then coalesce(st, case when cc = old.country_code then old.state end) end,
      timezone = case when cc = old.country_code then timezone else info->>'timezone' end,
      country_code = cc, region = info->>'region', market_level = lvl, target_month = p_month, roadmap_quarter = q,
      public_status = p_status, roadmap_position = coalesce(p_position, roadmap_position), launch_date = p_launch_date,
      show_on_roadmap = coalesce(p_show, show_on_roadmap),
      latitude = case lvl when 'city' then p_latitude end, longitude = case lvl when 'city' then p_longitude end, updated_at = now()
    where id = p_id;
    cid := p_id;
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'roadmap_market', 'cities', cid::text, jsonb_build_object(
    'before', case when p_id is null then null else jsonb_build_object('name', old.name, 'country', old.country_code,
      'level', old.market_level, 'month', old.target_month, 'quarter', old.roadmap_quarter, 'status', old.public_status,
      'show', old.show_on_roadmap, 'launch_date', old.launch_date) end,
    'after', jsonb_build_object('name', n, 'country', cc, 'level', lvl, 'month', p_month, 'quarter', q, 'status', p_status,
      'show', p_show, 'launch_date', p_launch_date)));
  return cid;
end $$;

-- Migration 29's function keeps working for existing callers: same arguments, same rules, and it keeps the market's
-- country and (when still inside the quarter) its planned month.
create or replace function public.admin_save_roadmap_city(p_id uuid, p_name text, p_state text, p_latitude numeric,
  p_longitude numeric, p_quarter int, p_status text, p_position int, p_launch_date date, p_show boolean,
  p_confirm_active boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare old public.cities;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_id is not null then select * into old from public.cities where id = p_id; end if;
  return public.admin_save_roadmap_market(p_id, coalesce(old.country_code, 'US'), coalesce(nullif(trim(coalesce(p_name, '')), ''), '-'),
    p_state, p_latitude, p_longitude, case when (old.target_month + 2) / 3 = p_quarter then old.target_month end, p_quarter,
    p_status, p_position, p_launch_date, p_show, p_confirm_active);
end $$;

-- Removes a market that nothing depends on. Anything with events, roles, applications or other records is kept:
-- hide it from the roadmap instead. Boston (founding) and operating cities can never be removed here.
create or replace function public.admin_delete_roadmap_market(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare old public.cities;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into old from public.cities where id = p_id for update;
  if not found then raise exception 'Market not found' using errcode = 'P0002'; end if;
  if old.is_active or old.public_status in ('founding','active') then
    raise exception '% is an operating city and can''t be removed.', old.name using errcode = '22023'; end if;
  if exists (select 1 from public.events where city_id = p_id)
     or exists (select 1 from public.user_roles where city_id = p_id)
     or exists (select 1 from public.partner_inquiries where city_id = p_id or preferred_city_id = p_id) then
    raise exception '% has events, roles or applications. Hide it from the roadmap instead; nothing is lost.', old.name using errcode = '23503'; end if;
  begin
    delete from public.cities where id = p_id;
  exception when foreign_key_violation then
    raise exception '% is used by other records. Hide it from the roadmap instead; nothing is lost.', old.name using errcode = '23503';
  end;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'roadmap_market_removed', 'cities', p_id::text, jsonb_build_object('name', old.name, 'slug', old.slug,
    'country', old.country_code, 'level', old.market_level));
end $$;

-- ---------- 6. Privileges ----------
revoke all on function public.admin_save_roadmap_market(uuid,text,text,text,numeric,numeric,int,int,text,int,date,boolean,boolean),
  public.admin_delete_roadmap_market(uuid) from public, anon;
grant execute on function public.admin_save_roadmap_market(uuid,text,text,text,numeric,numeric,int,int,text,int,date,boolean,boolean),
  public.admin_delete_roadmap_market(uuid) to authenticated;
