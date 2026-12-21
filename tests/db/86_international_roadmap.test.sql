-- International expansion roadmap (migration 33): markets in the United States and Europe on the existing cities rows.
-- Data, who can change it (anon, standard user, city managers incl. a wrong-city manager, admin without MFA: nobody),
-- validation, country → city conversion, removal rules, and that events, sales and operating cities never change.
-- Everything runs in one transaction and is rolled back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000086b1','ir-member@test.dev', now()),
 ('00000000-0000-0000-0000-0000000086b2','ir-nyc-manager@test.dev', now());
insert into user_roles(user_id, role, city_id) select '00000000-0000-0000-0000-0000000086b2','city_manager',id from cities where slug='new-york';
create temp table ir0 as select (select count(*) from events) events, (select count(*) from events where registration_status <> 'waitlist') open,
  (select count(*) from cities where is_active) operating, (select id from cities where slug = 'germany') de,
  (select id from cities where slug = 'boston') bos, (select id from cities where slug = 'new-york') nyc;
grant select on ir0 to anon, authenticated;

-- I1 the 2027 roadmap: 16 target markets in 6 countries; Europe by country only; Boston the only founding/operating market
do $$ begin
  assert (select count(*) from cities where show_on_roadmap) = 16, 'I1a 16 target markets';
  assert (select count(distinct country_code) from cities where show_on_roadmap) = 6, 'I1b 6 countries';
  assert (select string_agg(name || ':Q' || roadmap_quarter || coalesce(':M' || target_month, ''), ', ' order by roadmap_position)
          from cities where show_on_roadmap and region = 'europe') =
    'Germany:Q1:M2, North Macedonia:Q1:M3, United Kingdom:Q2, Netherlands:Q3, Slovenia:Q4', 'I1c Europe timeline';
  assert (select string_agg(name || coalesce(':M' || target_month, ''), ', ' order by roadmap_position) from cities
          where show_on_roadmap and roadmap_quarter = 1 and region = 'united_states') = 'Boston:M1, Houston:M2, New York City:M3', 'I1d US Q1 months';
  assert (select format('%s|%s|%s|%s|%s|%s|%s', state, timezone, is_active, public_status, latitude, longitude, market_level) from cities where slug = 'houston')
    = 'Texas|America/Chicago|f|planned|29.76040|-95.36980|city', 'I1d2 Houston: Texas, planned only, not operating';
  assert not exists (select 1 from events e join cities c on c.id = e.city_id where c.slug = 'houston'), 'I1d3 no Houston events';
  assert (select count(*) from cities where region = 'europe' and market_level = 'country' and latitude is null and state is null) = 5, 'I1e Europe: countries, no cities';
  assert (select string_agg(country_code, ',' order by country_code) from cities where region = 'europe') = 'DE,GB,MK,NL,SI', 'I1f country codes';
  assert (select timezone from cities where slug = 'north-macedonia') = 'Europe/Skopje', 'I1g time zones';
  assert (select count(*) from cities where show_on_roadmap and public_status = 'planned') = 15
     and (select public_status from cities where slug = 'boston') = 'founding', 'I1h everything planned except founding Boston';
  assert not exists (select 1 from cities where region = 'europe' and is_active), 'I1i no European market is operating';
  assert not exists (select 1 from events e join cities c on c.id = e.city_id where c.region = 'europe'), 'I1j no events in Europe';
  assert (select count(*) from cities where region = 'united_states' and market_level = 'city' and country_code = 'US') =
         (select count(*) from cities where region = 'united_states'), 'I1k every existing row is a US city';
  assert public.roadmap_country_info('RU') is null and public.roadmap_country_info('MK')->>'name' = 'North Macedonia', 'I1l country list';
end $$;
-- the constraints hold on direct writes too
do $$ begin
  begin update cities set region = 'europe' where slug = 'chicago'; raise exception 'I1m region/country mismatch'; exception when check_violation then null; end;
  begin update cities set latitude = 52.5, longitude = 13.4 where slug = 'germany'; raise exception 'I1n coordinates on a country target';
  exception when check_violation then null; end;
  begin update cities set target_month = 7 where slug = 'germany'; raise exception 'I1o month outside its quarter'; exception when check_violation then null; end;
  begin insert into cities(slug, name, country_code, region, market_level) values ('germany-2', 'Germany', 'DE', 'europe', 'country');
    raise exception 'I1p second country target'; exception when unique_violation then null; end;
  begin insert into partner_inquiries(name, company, email, partnership_interest, country_code) values ('S', 'C', 's@ir.dev', 'strategic', 'usa');
    raise exception 'I1q bad country code'; exception when check_violation then null; end;
end $$;

-- I2 anon reads the public roadmap and nothing else
select pg_temp.as_user(''); set role anon;
do $$ declare n int; begin
  assert (select count(*) from cities where show_on_roadmap and region = 'europe') = 5, 'I2a visitors read European targets';
  begin perform admin_save_roadmap_market(null, 'FR', '', null, null, null, null, 4, 'planned', 160, null, true);
    raise exception 'I2b anon added a market'; exception when insufficient_privilege then null; end;
  begin perform admin_delete_roadmap_market((select de from ir0)); raise exception 'I2c anon removed a market';
    exception when insufficient_privilege then null; end;
  begin update cities set public_status = 'active' where region = 'europe'; get diagnostics n = row_count;
    if n > 0 then raise exception 'I2d anon changed a status'; end if; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- I3 standard member, Boston and New York (wrong city) managers, admin without MFA: no changes
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000086b1:aal2', '00000000-0000-0000-0000-000000000013:aal2',
                             '00000000-0000-0000-0000-0000000086b2:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    set local role authenticated;
    begin perform admin_save_roadmap_market((select de from ir0), 'DE', 'Berlin', null, 52.52, 13.405, 2, 1, 'launching_soon', 110, null, true);
      raise exception 'I3a % changed a market', who; exception when insufficient_privilege then null; end;
    begin perform admin_save_roadmap_market(null, 'FR', '', null, null, null, null, 4, 'planned', 160, null, true);
      raise exception 'I3b % added a market', who; exception when insufficient_privilege then null; end;
    begin perform admin_delete_roadmap_market((select de from ir0)); raise exception 'I3c % removed a market', who;
      exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
do $$ begin assert (select name = 'Germany' and market_level = 'country' from cities where slug = 'germany'), 'I3d Germany unchanged'; end $$;

-- An application for the Germany target before it becomes a city (stored by the Edge Function = service role)
insert into partner_inquiries (name, email, partnership_interest, linkedin_url, preferred_city_id, other_city, country_code,
  professional_role, motivation, weekly_availability)
values ('Greta', 'greta@ir.dev', 'city_partner', 'https://www.linkedin.com/in/greta', (select de from ir0), 'Munich', 'DE',
  'Founder', 'Bring it to Germany', '5_10');

-- I4 MFA admin: validated, audited; country → city conversion keeps the row and its applications
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
create temp table ir4 (fr uuid);
do $$ declare fr uuid; begin
  begin perform admin_save_roadmap_market(null, 'RU', '', null, null, null, null, 4, 'planned', 160, null, true);
    raise exception 'I4a unlisted country'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market(null, 'DE', '', null, null, null, null, 2, 'planned', 160, null, true);
    raise exception 'I4b second Germany target'; exception when unique_violation then null; end;
  begin perform admin_save_roadmap_market(null, 'FR', '', null, null, null, 5, 1, 'planned', 160, null, true);
    raise exception 'I4c May in Q1'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market(null, 'FR', 'Paris', null, 40.7, -74.0, null, 4, 'planned', 160, null, true);
    raise exception 'I4d US coordinates for Paris'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market(null, 'FR', 'Paris', null, null, null, null, 4, 'planned', 160, null, true);
    raise exception 'I4e city without coordinates'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market((select de from ir0), 'DE', '', null, null, null, 2, null, 'active', 110, null, true, true);
    raise exception 'I4f country target shown as Active'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market((select bos from ir0), 'DE', 'Boston', null, 52.5, 13.4, 1, 1, 'founding', 10, null, true);
    raise exception 'I4g Boston moved to Germany'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market((select bos from ir0), 'US', '', null, null, null, 1, 1, 'founding', 10, null, true);
    raise exception 'I4h Boston turned into a country target'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_market(null, 'US', '', null, null, null, null, 4, 'planned', 160, null, true);
    raise exception 'I4h2 US country-level target'; exception when invalid_parameter_value then null; end;
  -- a new country-level target: month sets the quarter, country sets region and time zone, no coordinates
  fr := admin_save_roadmap_market(null, 'fr', '  ', null, 48.85, 2.35, 11, null, 'planned', 160, null, false);
  insert into ir4 values (fr);
  -- convert Germany into Berlin
  perform admin_save_roadmap_market((select de from ir0), 'DE', ' Berlin ', null, 52.52, 13.405, 2, 1, 'launching_soon', 110, null, true);
  -- the migration 29 function still works and keeps New York's country and month
  perform admin_save_roadmap_city((select nyc from ir0), 'New York City', 'New York', 40.7128, -74.006, 1, 'planned', 20, null, true);
end $$;
reset role;
do $$ begin
  assert (select slug = 'france' and name = 'France' and region = 'europe' and market_level = 'country' and roadmap_quarter = 4
          and target_month = 11 and timezone = 'Europe/Paris' and latitude is null and not show_on_roadmap and not is_active
          from cities where id = (select fr from ir4)), 'I4i country target created';
  assert (select slug = 'berlin' and name = 'Berlin' and market_level = 'city' and country_code = 'DE' and latitude = 52.52
          and public_status = 'launching_soon' and timezone = 'Europe/Berlin' and not is_active
          from cities where id = (select de from ir0)), 'I4j Germany converted into Berlin (same row)';
  assert (select preferred_city_id from partner_inquiries where email = 'greta@ir.dev') = (select de from ir0), 'I4k application still attached';
  assert (select country_code = 'US' and target_month = 3 and roadmap_quarter = 1 from cities where id = (select nyc from ir0)), 'I4l NYC kept';
  assert (select count(*) from audit_logs where action = 'roadmap_market' and entity_id in
          ((select fr from ir4)::text, (select de from ir0)::text, (select nyc from ir0)::text)) = 3, 'I4m audited';
end $$;

-- I5 removal: only markets nothing depends on; operating cities never
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_delete_roadmap_market((select bos from ir0)); raise exception 'I5a Boston removed'; exception when invalid_parameter_value then null; end;
  begin perform admin_delete_roadmap_market((select de from ir0)); raise exception 'I5b market with an application removed';
    exception when foreign_key_violation then null; end;
  begin perform admin_delete_roadmap_market((select nyc from ir0)); raise exception 'I5c market with a city manager removed';
    exception when foreign_key_violation then null; end;
  perform admin_delete_roadmap_market((select fr from ir4));
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from cities where id = (select fr from ir4)), 'I5d unused market removed';
  assert exists (select 1 from audit_logs where action = 'roadmap_market_removed' and entity_id = (select fr from ir4)::text), 'I5e removal audited';
  assert exists (select 1 from user_roles where user_id = '00000000-0000-0000-0000-0000000086b2'), 'I5f the manager role was not cascaded away';
  -- nothing operational changed
  assert (select count(*) from events) = (select events from ir0), 'I5g no events created or removed';
  assert (select count(*) from events where registration_status <> 'waitlist') = (select open from ir0), 'I5h no sales opened';
  assert (select count(*) from cities where is_active) = (select operating from ir0), 'I5i operating cities unchanged';
end $$;

rollback;
select 'ALL INTERNATIONAL ROADMAP TESTS PASSED' as result;
