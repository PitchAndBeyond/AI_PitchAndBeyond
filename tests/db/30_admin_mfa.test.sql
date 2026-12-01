-- MFA enforcement: privileged roles act as standard users until the session is MFA-verified (aal2).
\set ON_ERROR_STOP 1

-- M1 admin with a password-only session (aal1): no admin powers
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
set request.jwt.claims = '{"aal":"aal1"}';
do $$ begin
  assert not is_admin(), 'M1a aal1 admin is_admin';
  assert has_role('admin'), 'M1b role still visible so sign-in can prompt for MFA';
  assert (select count(*) from startup_applications)=0, 'M1c aal1 admin reads applications';
  assert (select count(*) from email_outbox)=0, 'M1d aal1 admin reads outbox';
  assert (select count(*) from audit_logs)=0, 'M1e aal1 admin reads audit';
  assert (select count(*) from profiles)=1, 'M1f aal1 admin sees only own profile';
  begin perform admin_set_status('contact_messages', (select gen_random_uuid()), 'closed');
        raise exception 'M1g aal1 status change'; exception when insufficient_privilege then null; end;
  begin insert into user_roles(user_id,role) values ('00000000-0000-0000-0000-000000000011','event_staff');
        raise exception 'M1h aal1 granted role'; exception when others then if sqlerrm like 'M1h%' then raise; end if; end;
  update events set theme='aal1 edit';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin assert (select count(*) from events where theme='aal1 edit')=0, 'M1i aal1 admin edited event'; end $$;

-- M2 no claims at all (e.g. a forged/minimal token) is treated as aal1
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
do $$ begin
  assert not is_admin(), 'M2a missing aal treated as admin';
  assert (select count(*) from vip_interest)=0, 'M2b no-aal admin reads vip list';
end $$;
reset role; reset request.jwt.claim.sub;

-- M3 city manager at aal1 sees nothing of their own city
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013';
set request.jwt.claims = '{"aal":"aal1"}';
do $$ begin
  assert (select count(*) from startup_applications)=0, 'M3a aal1 manager reads applications';
  assert (select count(*) from event_waitlist)=0, 'M3b aal1 manager reads waitlist';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- M4 same admin at aal2: full access restored
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
set request.jwt.claims = '{"aal":"aal2"}';
do $$ begin
  assert is_admin(), 'M4a aal2 admin';
  assert (select count(*) from startup_applications)=1, 'M4b aal2 admin reads applications';
  perform admin_set_status('contact_messages', (select id from contact_messages limit 1), 'replied');
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- M5 standard user claiming aal2 is still a standard user
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
set request.jwt.claims = '{"aal":"aal2"}';
do $$ begin
  assert not is_admin(), 'M5a user with aal2 is admin';
  assert (select count(*) from contact_messages)=0, 'M5b user with aal2 reads messages';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
select 'ALL ADMIN MFA TESTS PASSED' as result;
