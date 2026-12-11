-- Migration 32: investor registration is a quick check (name, email, "I'm an investor").
-- Organization and category become optional, the confirmation is required, and access rules are unchanged:
-- anon, standard users and a wrong-city manager can't read or write; only admins (MFA) and the event's city manager read.
\set ON_ERROR_STOP 1
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000085a1','iq-user@test.dev',now()),
 ('00000000-0000-0000-0000-0000000085a2','iq-other-mgr@test.dev',now()),
 ('00000000-0000-0000-0000-0000000085a3','iq-admin@test.dev',now());
insert into cities(slug,name,state) values ('iq-town','IQ Town','Nowhere');
insert into user_roles(user_id,role,city_id) select '00000000-0000-0000-0000-0000000085a2','city_manager',id from cities where slug='iq-town';
insert into user_roles(user_id,role) values ('00000000-0000-0000-0000-0000000085a3','admin');

-- IQ1 service role (the Edge Function): the quick form saves name + email + confirmation only
do $$ declare e uuid := (select id from events where slug='2027-03-the-one-person-startup'); r uuid; begin
  insert into investor_interests(event_id,city_id,name,email,investor_confirmed)
  values (e,(select city_id from events where id=e),'Quinn','quinn@iq.dev',true) returning id into r;
  assert (select organization is null and category is null and investor_confirmed and status='submitted' and not complimentary_admission
          from investor_interests where id=r), 'IQ1a quick registration saved with defaults';
  -- the confirmation is required
  begin insert into investor_interests(name,email) values ('NoCheck','nocheck@iq.dev');
        raise exception 'IQ1b row without investor confirmation accepted'; exception when check_violation then null; end;
  begin insert into investor_interests(name,email,investor_confirmed) values ('NoCheck','nocheck@iq.dev',false);
        raise exception 'IQ1c investor_confirmed=false accepted'; exception when check_violation then null; end;
  -- existing checks still apply when the old fields are present
  begin insert into investor_interests(name,email,investor_confirmed,category) values ('Bad','bad@iq.dev',true,'accredited');
        raise exception 'IQ1d invalid category accepted'; exception when check_violation then null; end;
  -- rows from the old form were marked confirmed by the migration
  assert not exists (select 1 from investor_interests where category is not null and not investor_confirmed), 'IQ1e old rows confirmed';
end $$;

-- IQ2 anon: no read, no insert
set role anon;
do $$ begin
  assert (select count(*) from investor_interests)=0, 'IQ2a anon reads investors';
  begin insert into investor_interests(name,email,investor_confirmed) values ('A','a@iq.dev',true);
        raise exception 'IQ2b anon inserted'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- IQ3 standard user (even with an aal2 session): no read, no insert, no update
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000085a1';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare n int; begin
  assert (select count(*) from investor_interests)=0, 'IQ3a user reads investors';
  begin insert into investor_interests(name,email,investor_confirmed) values ('U','u@iq.dev',true);
        raise exception 'IQ3b user inserted'; exception when insufficient_privilege then null; end;
  update investor_interests set complimentary_admission = true where email='quinn@iq.dev';
  get diagnostics n = row_count; assert n = 0, 'IQ3c user updated';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- IQ4 wrong-city manager: can't read the Boston event's investor
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000085a2';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert not exists (select 1 from investor_interests where email='quinn@iq.dev'), 'IQ4a wrong-city manager reads investor';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- IQ5 admin with MFA reads it (and the new column); without MFA, nothing
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000085a3';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (select investor_confirmed from investor_interests where email='quinn@iq.dev'), 'IQ5a admin reads quick registration';
end $$;
set request.jwt.claims = '{"aal":"aal1"}';
do $$ begin
  assert not exists (select 1 from investor_interests where email='quinn@iq.dev'), 'IQ5b admin without MFA reads investor';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- clean up (shared test database)
delete from investor_interests where email='quinn@iq.dev';
delete from user_roles where user_id in ('00000000-0000-0000-0000-0000000085a2','00000000-0000-0000-0000-0000000085a3');
delete from cities where slug='iq-town';
delete from auth.users where id in ('00000000-0000-0000-0000-0000000085a1','00000000-0000-0000-0000-0000000085a2','00000000-0000-0000-0000-0000000085a3');
select 'ALL INVESTOR QUICK REGISTRATION TESTS PASSED' as result;
