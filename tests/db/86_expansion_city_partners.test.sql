-- 2027 expansion roadmap (cities) and City Partner applications (partner_inquiries), migration 29.
-- Users: ...012 = admin, ...013 = Boston city manager (tests/db/10_launch_forms.test.sql). Added here: a New York city
-- manager (...c1), a plain member (...c2).
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000c1','nyc.manager@test.dev', now()),
 ('00000000-0000-0000-0000-0000000000c2','member@test.dev', now());
insert into user_roles(user_id, role, city_id) select '00000000-0000-0000-0000-0000000000c1','city_manager',id from cities where slug='new-york';

-- R1 roadmap data (United States part; Europe is tested in 89_international_roadmap): 10 target cities, Boston founding, nothing operating except Boston, nothing on sale because of it
do $$ begin
  assert (select count(*) from cities where show_on_roadmap and region = 'united_states') = 11, 'R1a eleven roadmap cities (Houston added in migration 38)';
  assert (select string_agg(name || ':Q' || roadmap_quarter, ', ' order by roadmap_position) from cities where show_on_roadmap and region = 'united_states') =
    'Boston:Q1, Houston:Q1, New York City:Q1, Washington DC:Q2, Chicago:Q2, Miami:Q3, Austin:Q3, Dallas:Q3, Seattle:Q4, Los Angeles:Q4, San Francisco:Q4', 'R1b quarters and order (revised timeline, migration 30)';
  assert (select array_agg(n order by q) from (select roadmap_quarter q, count(*) n from cities where show_on_roadmap and region = 'united_states' group by 1) x) = array[3,2,3,3]::bigint[], 'R1b cities per quarter 3/2/3/3 (cumulative 3, 5, 8, 11)';
  assert (select public_status from cities where slug = 'boston') = 'founding', 'R1c Boston founding';
  assert (select count(*) from cities where show_on_roadmap and region = 'united_states' and slug <> 'boston' and public_status = 'planned' and not is_active) = 10, 'R1d others planned, not operating';
  assert not exists (select 1 from events e join cities c on c.id = e.city_id where c.slug <> 'boston'), 'R1e no events outside Boston';
  assert (select value->>'visible' from public_settings where key = 'roadmap') = 'true', 'R1f roadmap visible (public setting)';
  assert not exists (select 1 from public_settings where key = 'partner_notify_email'), 'R1g notification address is private';
end $$;
select pg_temp.as_user(''); set role anon;
do $$ begin
  assert (select count(*) from cities where show_on_roadmap) = 16, 'R1h visitors read the roadmap';
  assert not exists (select 1 from public_settings where key = 'partner_notify_email'), 'R1i anon cannot see the notification address';
  begin update cities set public_status = 'active'; exception when insufficient_privilege then null; end;
  begin perform admin_save_roadmap_city(null, 'Denver', 'Colorado', 39.7, -105, 4, 'planned', 110, null, true); raise exception 'R1j anon added a city';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin assert not exists (select 1 from cities where public_status = 'active'), 'R1k anon changed a status'; end $$;

-- R2 roadmap management: MFA admins only, validated, audited; "Active" needs explicit confirmation; never opens sales
create temp table r2 as select (select count(*) from events where registration_status = 'open') open_before,
  (select count(*) from user_roles) roles_before, (select id from cities where slug = 'chicago') chicago;
grant select on r2 to anon, authenticated;
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000c2:aal2', '00000000-0000-0000-0000-000000000013:aal2',
                             '00000000-0000-0000-0000-0000000000c1:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    set local role authenticated;
    begin perform admin_save_roadmap_city((select chicago from r2), 'Chicago', 'Illinois', 41.88, -87.63, 3, 'active', 40, null, true, true);
      raise exception 'R2a % changed the roadmap', who; exception when insufficient_privilege then null; end;
    begin perform admin_set_roadmap_settings(false, ''); raise exception 'R2b % hid the roadmap', who; exception when insufficient_privilege then null; end;
    begin perform admin_add_partner_note(gen_random_uuid(), 'x'); raise exception 'R2c % added a note', who; exception when insufficient_privilege then null; end;
    assert admin_partner_notify_email() is null, 'R2d ' || who || ' read the notification address';
    reset role;
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare cid uuid; begin
  begin perform admin_save_roadmap_city((select chicago from r2), 'Chicago', 'Illinois', 41.88, -87.63, 3, 'active', 40, null, true);
    raise exception 'R2e Active without confirmation'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_city((select chicago from r2), 'Chicago', 'Illinois', 41.88, -87.63, 5, 'planned', 40, null, true);
    raise exception 'R2f quarter 5'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_city(null, 'Anchorage', 'Alaska', 61.2, -149.9, 4, 'planned', 120, null, true);
    raise exception 'R2g outside the map'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_roadmap_city(null, 'Boston', null, 42.36, -71.06, 1, 'planned', 1, null, true);
    raise exception 'R2h duplicate city'; exception when unique_violation then null; end;
  perform admin_save_roadmap_city((select chicago from r2), 'Chicago', 'Illinois', 41.8781, -87.6298, 3, 'launching_soon', 40, '2027-08-14', true);
  perform admin_save_roadmap_city((select chicago from r2), 'Chicago', 'Illinois', 41.8781, -87.6298, 3, 'active', 40, '2027-08-14', true, true);
  cid := admin_save_roadmap_city(null, '  Denver ', 'Colorado', 39.7392, -104.9903, 4, 'planned', 110, null, false);
  assert (select slug from cities where id = cid) = 'denver', 'R2i new city slug';
  perform admin_set_roadmap_settings(false, 'December 2027');
  begin perform admin_set_partner_notify_email('not-an-email'); raise exception 'R2j bad email'; exception when invalid_parameter_value then null; end;
  perform admin_set_partner_notify_email(' Partners@Example.org ');
  assert admin_partner_notify_email() = 'partners@example.org', 'R2k admin reads the notification address';
end $$;
reset role;
do $$ begin
  assert (select public_status = 'active' and launch_date = '2027-08-14' and not is_active from cities where slug = 'chicago'), 'R2l Active shown, operating flag untouched';
  assert (select count(*) from events where registration_status = 'open') = (select open_before from r2), 'R2m no sales opened';
  assert not exists (select 1 from events e join cities c on c.id = e.city_id where c.slug in ('chicago','denver')), 'R2n no events created';
  assert (select not show_on_roadmap and not is_active from cities where slug = 'denver'), 'R2o hidden new city';
  assert (select value->>'visible' from platform_settings where key = 'roadmap') = 'false', 'R2p roadmap hidden';
  assert (select count(*) from audit_logs where action in ('roadmap_market','roadmap_settings','partner_notify_email')) = 5, 'R2q audited';
end $$;
-- restore for later files
update cities set public_status = 'planned', launch_date = null where slug = 'chicago';
update platform_settings set value = '{"visible":true,"target":"December 2027"}' where key = 'roadmap';

-- C1 applications are stored only through the Edge Function (service role); shape, essentials and duplicates enforced
create temp table c1 as select (select id from cities where slug = 'new-york') ny, (select id from cities where slug = 'miami') mia;
grant select on c1 to anon, authenticated;
insert into partner_inquiries (name, email, partnership_interest, linkedin_url, preferred_city_id, professional_role, experience,
  events_experience, motivation, weekly_availability)
values ('Nia Partner', 'nia@test.dev', 'city_partner', 'https://www.linkedin.com/in/nia', (select ny from c1), 'Community lead',
  'Ten years in startup programs', 'Ran 30 meetups', 'Bring the format to New York', '10_20');
do $$ begin
  begin insert into partner_inquiries (name, email, partnership_interest, linkedin_url, preferred_city_id, professional_role, motivation, weekly_availability)
    values ('Dup', 'nia@test.dev', 'city_partner', 'https://www.linkedin.com/in/nia', (select ny from c1), 'Role', 'Again', '5_10');
    raise exception 'C1a duplicate open application'; exception when unique_violation then null; end;
  begin insert into partner_inquiries (name, email, partnership_interest, preferred_city_id, professional_role, motivation, weekly_availability)
    values ('No LinkedIn', 'x@test.dev', 'city_partner', (select ny from c1), 'Role', 'M', '5_10');
    raise exception 'C1b missing LinkedIn'; exception when check_violation then null; end;
  begin insert into partner_inquiries (name, email, partnership_interest, linkedin_url, professional_role, motivation, weekly_availability)
    values ('No city', 'y@test.dev', 'city_partner', 'https://www.linkedin.com/in/y', 'Role', 'M', '5_10');
    raise exception 'C1c missing city'; exception when check_violation then null; end;
  begin insert into partner_inquiries (name, email, partnership_interest) values ('Sponsor', 's@test.dev', 'event_sponsor');
    raise exception 'C1d sponsor without company'; exception when check_violation then null; end;
  begin insert into partner_inquiries (name, email, partnership_interest, linkedin_url, preferred_city_id, professional_role, motivation, weekly_availability)
    values ('Bad', 'b@test.dev', 'city_partner', 'https://evil.example/in/b', (select ny from c1), 'Role', 'M', '5_10');
    raise exception 'C1e non-LinkedIn link'; exception when check_violation then null; end;
end $$;
insert into partner_inquiries (name, email, partnership_interest, linkedin_url, preferred_city_id, professional_role, motivation, weekly_availability)
values ('Nia Partner', 'nia@test.dev', 'city_partner', 'https://www.linkedin.com/in/nia', (select mia from c1), 'Community lead', 'Miami too', '5_10');
insert into partner_inquiries (name, email, partnership_interest, linkedin_url, other_city, professional_role, motivation, weekly_availability)
values ('Otto Other', 'otto@test.dev', 'city_partner', 'https://www.linkedin.com/in/otto', 'Denver', 'Founder', 'Denver needs this', 'under_5');
insert into partner_inquiries (name, company, email, partnership_interest) values ('Sam Sponsor', 'Acme', 'sam@test.dev', 'event_sponsor');
create temp table c2 as select (select id from partner_inquiries where email = 'nia@test.dev' and preferred_city_id = (select ny from c1)) app,
  (select id from partner_inquiries where email = 'sam@test.dev') sponsor;
grant select on c2 to anon, authenticated;

-- C2 who can read: admins (MFA) only for city partner applications; city managers keep their sponsor inquiries
select pg_temp.as_user(''); set role anon;
do $$ begin assert (select count(*) from partner_inquiries) = 0, 'C2a anon reads nothing';
  begin insert into partner_inquiries (name, company, email, partnership_interest) values ('A','B','a@b.co','strategic'); raise exception 'C2b anon insert';
  exception when insufficient_privilege then null; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2', 'aal2'); set role authenticated;
do $$ begin assert (select count(*) from partner_inquiries) = 0 and (select count(*) from partner_inquiry_notes) = 0, 'C2c member reads nothing'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ begin
  assert not exists (select 1 from partner_inquiries where partnership_interest = 'city_partner'), 'C2d Boston manager reads no city partner applications';
  -- Sponsor inquiries belong to no city since migration 31, so they are admin-only.
  assert not exists (select 1 from partner_inquiries where id = (select sponsor from c2)), 'C2e Boston manager must not read sponsor inquiries';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1', 'aal2'); set role authenticated;
do $$ begin
  assert not exists (select 1 from partner_inquiries where partnership_interest = 'city_partner'), 'C2f New York manager reads no applications, even for New York';
  assert not exists (select 1 from partner_inquiries), 'C2g New York manager reads no Boston records';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal1'); set role authenticated;
do $$ begin assert (select count(*) from partner_inquiries) = 0, 'C2h admin without MFA reads nothing'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin assert (select count(*) from partner_inquiries where partnership_interest = 'city_partner') = 3, 'C2i MFA admin reads all applications'; end $$;

-- C3 recruitment statuses: their own set, audited, no email, no role
create temp table c3 as select (select count(*) from email_outbox) mails, (select count(*) from user_roles) roles;
grant select on c3 to authenticated;
do $$ begin
  assert admin_set_status('partner_inquiries', (select app from c2), 'under_review') = 'under_review', 'C3a under review';
  assert admin_set_status('partner_inquiries', (select app from c2), 'interview') = 'interview', 'C3b interview';
  begin perform admin_set_status('partner_inquiries', (select app from c2), 'confirmed'); raise exception 'C3c sponsor status on an application';
  exception when invalid_parameter_value then null; end;
  begin perform admin_set_status('partner_inquiries', (select sponsor from c2), 'interview'); raise exception 'C3d application status on a sponsor';
  exception when invalid_parameter_value then null; end;
  assert admin_set_status('partner_inquiries', (select sponsor from c2), 'in_conversation') = 'in_conversation', 'C3e sponsor statuses unchanged';
  assert admin_set_status('partner_inquiries', (select app from c2), 'approved') = 'approved', 'C3f approved';
end $$;
reset role;
do $$ begin
  assert (select count(*) from email_outbox) = (select mails from c3), 'C3g a status change sends no email';
  assert (select count(*) from user_roles) = (select roles from c3), 'C3h approval grants no role';
  assert not exists (select 1 from user_roles r join auth.users u on u.id = r.user_id where u.email = 'nia@test.dev'), 'C3i applicant has no role';
  assert (select count(*) from audit_logs where entity = 'partner_inquiries' and action = 'status_change') >= 4, 'C3j audited';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1', 'aal2'); set role authenticated;
do $$ begin begin perform admin_set_status('partner_inquiries', (select app from c2), 'declined'); raise exception 'C3k city manager changed a status';
  exception when insufficient_privilege then null; end; end $$;
reset role;
-- a closed application frees the slot: the same person may apply again for that city
insert into partner_inquiries (name, email, partnership_interest, linkedin_url, preferred_city_id, professional_role, motivation, weekly_availability)
values ('Nia Partner', 'nia@test.dev', 'city_partner', 'https://www.linkedin.com/in/nia', (select ny from c1), 'Community lead', 'Again later', '10_20');

-- C4 private notes: admins only
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare n jsonb; begin
  begin perform admin_add_partner_note((select app from c2), '   '); raise exception 'C4a empty note'; exception when invalid_parameter_value then null; end;
  n := admin_add_partner_note((select app from c2), 'Strong <b>operator</b>; call next week.');
  assert n->>'note' = 'Strong <b>operator</b>; call next week.', 'C4b note stored as text';
  assert (select count(*) from partner_inquiry_notes where inquiry_id = (select app from c2)) = 1, 'C4c admin reads notes';
  begin insert into partner_inquiry_notes(inquiry_id, note) values ((select app from c2), 'direct'); raise exception 'C4d direct insert';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ begin assert (select count(*) from partner_inquiry_notes) = 0, 'C4e city manager reads no notes'; end $$;
reset role;

-- C5 city managers always name their city; email templates accepted by the outbox
select pg_temp.as_user('');
do $$ begin
  begin insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-0000000000c2', 'city_manager'); raise exception 'C5a city manager without a city';
  exception when check_violation then null; end;
  assert enqueue_email('test:cp1', 'nia@test.dev', 'city_partner_application_received', '{"name":"Nia"}'), 'C5b applicant template';
  assert enqueue_email('test:cp2', 'partners@example.org', 'city_partner_application_admin', '{"name":"Nia"}'), 'C5c admin template';
  assert not enqueue_email('test:cp1', 'nia@test.dev', 'city_partner_application_received', '{"name":"Nia"}'), 'C5d no duplicate email';
end $$;
delete from email_outbox where dedupe_key like 'test:cp%';
select 'ALL EXPANSION AND CITY PARTNER TESTS PASSED' as result;
