-- Launch-stage form tables: anon, standard user, wrong-city manager, right-city manager, admin.
-- Run via scripts/test-db.sh (each block raises on failure).
\set ON_ERROR_STOP 1
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000011','f-user@test.dev',now()),
 ('00000000-0000-0000-0000-000000000012','f-admin@test.dev',now()),
 ('00000000-0000-0000-0000-000000000013','f-boston-mgr@test.dev',now()),
 ('00000000-0000-0000-0000-000000000014','f-other-mgr@test.dev',now());
insert into cities(slug,name,state) values ('testville','Testville','Nowhere');
-- Role grants as the service role (auth.uid() is null), same path the admin dashboard's server side uses.
insert into user_roles(user_id,role) values ('00000000-0000-0000-0000-000000000012','admin');
insert into user_roles(user_id,role,city_id) select '00000000-0000-0000-0000-000000000013','city_manager',id from cities where slug='boston';
insert into user_roles(user_id,role,city_id) select '00000000-0000-0000-0000-000000000014','city_manager',id from cities where slug='testville';

-- F1 rows inserted the way Edge Functions do (service role), using the Boston default city
do $$ declare e uuid := (select id from events where slug='2027-02-ai-agents-the-digital-workforce'); begin
  insert into startup_applications(event_id,founder_name,email,startup_name,industry,stage,company_location,
    short_description,problem,ai_application,demo_available,looking_for,presenter_terms_accepted_at)
  values (e,'Ada','ada@test.dev','Acme AI','Health','mvp','Boston, MA','Short','Problem','AI use','yes','{investors,feedback}',now());
  insert into investor_interests(event_id,name,email,organization,category,preferred_stages,investor_confirmed)
  values (e,'Ivy','ivy@test.dev','Ivy Fund','angel','{mvp}',true);
  insert into partner_inquiries(name,company,email,partnership_interest,contributions)
  values ('Pat','Venue Co','pat@test.dev','founding_venue','{venue}');
  insert into contact_messages(name,email,topic,message) values ('Cal','cal@test.dev','general','Hello');
  insert into vip_interest(name,email) values ('Vic','vic@test.dev');
  assert (select count(*) from startup_applications where status='submitted' and city_id=default_city_id())=1, 'F1a default status + city';
  assert (select status from event_waitlist limit 1)='waiting', 'F1b waitlist default status';
end $$;

-- F2 anon: cannot read, insert, update or change status on any form table
set role anon;
do $$ declare t text; n int; begin
  foreach t in array array['startup_applications','investor_interests','partner_inquiries','contact_messages','vip_interest','event_waitlist'] loop
    execute format('select count(*) from %I', t) into n;
    assert n = 0, 'F2a anon read ' || t;
  end loop;
  begin insert into contact_messages(name,email,topic,message) values ('x','x@x.dev','general','spam');
        raise exception 'F2b anon inserted'; exception when insufficient_privilege then null; end;
  begin insert into vip_interest(name,email) values ('x','x@x.dev');
        raise exception 'F2c anon inserted vip'; exception when insufficient_privilege then null; end;
  begin perform admin_set_status('contact_messages', gen_random_uuid(), 'closed');
        raise exception 'F2d anon set status'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- F3 standard user: same — no reads, no writes, no status changes, cannot self-approve
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare t text; n int; begin
  foreach t in array array['startup_applications','investor_interests','partner_inquiries','contact_messages','vip_interest'] loop
    execute format('select count(*) from %I', t) into n;
    assert n = 0, 'F3a user read ' || t;
  end loop;
  begin insert into startup_applications(founder_name,email,startup_name,industry,stage,company_location,
          short_description,problem,ai_application,demo_available,presenter_terms_accepted_at,status)
        values ('x','x@x.dev','x','x','idea','x','x','x','x','yes',now(),'approved');
        raise exception 'F3b user inserted approved application'; exception when insufficient_privilege then null; end;
  update investor_interests set status='approved', complimentary_admission=true;   -- RLS: zero rows
  begin perform admin_set_status('investor_interests', (select gen_random_uuid()), 'approved');
        raise exception 'F3c user set status'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin assert (select count(*) from investor_interests where status='approved' or complimentary_admission)=0, 'F3d user approved investor'; end $$;

-- F4 manager of a different city: sees nothing from Boston, cannot change status
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000014';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare t text; n int; begin
  foreach t in array array['startup_applications','investor_interests','partner_inquiries','contact_messages','vip_interest','event_waitlist'] loop
    execute format('select count(*) from %I', t) into n;
    assert n = 0, 'F4a wrong-city manager read ' || t;
  end loop;
end $$;
do $$ begin
  begin perform admin_set_status('contact_messages', (select id from contact_messages limit 1), 'closed');
        raise exception 'F4b wrong-city manager set status'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
-- (Run as superuser so the id lookup isn't hidden by RLS.)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000014';
do $$ declare cid uuid := (select id from contact_messages limit 1); begin
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}', true);
  begin perform admin_set_status('contact_messages', cid, 'closed');
        raise exception 'F4c wrong-city manager set status (real id)'; exception when insufficient_privilege then null; end;
end $$;
reset request.jwt.claim.sub;

-- F5 Boston manager: can read Boston rows, but status changes are admin-only at this stage
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (select count(*) from startup_applications)=1, 'F5a boston manager sees application';
  -- Contact messages, VIP-interest sign-ups and sponsor inquiries belong to no city (migration 31): admins only.
  assert (select count(*) from contact_messages)=0, 'F5b boston manager must not see unassigned contact messages';
  assert (select count(*) from vip_interest)=0, 'F5b2 boston manager must not see VIP-interest sign-ups';
  assert (select count(*) from partner_inquiries)=0, 'F5b3 boston manager must not see sponsor inquiries';
  assert (select count(*) from investor_interests)=1, 'F5b4 boston manager sees the Boston event investor';
  begin perform admin_set_status('contact_messages', (select id from contact_messages limit 1), 'closed');
        raise exception 'F5c manager set status'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- F6 admin: reads all, status allow-list enforced, changes audited, injection-proof entity name
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare sa uuid := (select id from startup_applications limit 1); begin
  assert (select count(*) from vip_interest)=1, 'F6a admin reads vip';
  assert admin_set_status('startup_applications', sa, 'under_review', 'first look') = 'under_review', 'F6b set status';
  assert (select status from startup_applications where id=sa)='under_review', 'F6c status saved';
  begin perform admin_set_status('startup_applications', sa, 'payment_pending');
        raise exception 'F6d payment status allowed'; exception when invalid_parameter_value then null; end;
  begin perform admin_set_status('startup_applications', sa, 'hacked');
        raise exception 'F6e bogus status allowed'; exception when invalid_parameter_value then null; end;
  begin perform admin_set_status('profiles; drop table events; --', sa, 'new');
        raise exception 'F6f unknown entity allowed'; exception when invalid_parameter_value then null; end;
  begin perform admin_set_status('contact_messages', gen_random_uuid(), 'closed');
        raise exception 'F6g missing record'; exception when no_data_found then null; end;
  perform admin_set_status('event_waitlist', (select id from event_waitlist limit 1), 'notified');
  -- direct table updates are still blocked for admins: status changes must go through the audited function
  update contact_messages set status='closed';
  assert (select status from contact_messages limit 1)='new', 'F6h admin bypassed audited function';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select count(*) from audit_logs where action='status_change' and entity='startup_applications'
          and details->>'from'='submitted' and details->>'to'='under_review'
          and actor_id='00000000-0000-0000-0000-000000000012')=1, 'F6i status change audited with actor';
  assert (select count(*) from audit_logs where action='status_change' and entity='event_waitlist')=1, 'F6j waitlist audited';
  assert to_regclass('public.events') is not null, 'F6k events table survived';
end $$;

-- F7 data rules: required terms, allowed values, https links, duplicates
do $$ begin
  begin insert into startup_applications(founder_name,email,startup_name,industry,stage,company_location,
          short_description,problem,ai_application,demo_available)
        values ('x','t@x.dev','x','x','idea','x','x','x','x','yes');
        raise exception 'F7a no presenter terms'; exception when not_null_violation then null; end;
  begin insert into startup_applications(founder_name,email,startup_name,industry,stage,company_location,
          short_description,problem,ai_application,demo_available,presenter_terms_accepted_at,website_url)
        values ('x','t@x.dev','x','x','idea','x','x','x','x','yes',now(),'javascript:alert(1)');
        raise exception 'F7b non-https url'; exception when check_violation then null; end;
  begin insert into startup_applications(founder_name,email,startup_name,industry,stage,company_location,
          short_description,problem,ai_application,demo_available,presenter_terms_accepted_at,looking_for)
        values ('x','t@x.dev','x','x','idea','x','x','x','x','yes',now(),'{money}');
        raise exception 'F7c bad looking_for'; exception when check_violation then null; end;
  begin insert into startup_applications(event_id,founder_name,email,startup_name,industry,stage,company_location,
          short_description,problem,ai_application,demo_available,presenter_terms_accepted_at)
        select event_id,'Ada','ADA@test.dev','ACME AI','Health','mvp','Boston','s','p','a','yes',now() from startup_applications limit 1;
        raise exception 'F7d duplicate application'; exception when unique_violation then null; end;
  begin insert into vip_interest(name,email) values ('Vic','VIC@test.dev');
        raise exception 'F7e duplicate vip'; exception when unique_violation then null; end;
  begin insert into investor_interests(name,email,organization,category,investor_confirmed) values ('x','x@x.dev','x','accredited',true);
        raise exception 'F7f bad investor category'; exception when check_violation then null; end;
end $$;
select 'ALL LAUNCH FORM TESTS PASSED' as result;
