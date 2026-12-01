-- Profile column grants: users edit their own allowed fields only.
\set ON_ERROR_STOP 1
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
do $$ begin
  update profiles set company='Allowed Co' where id='00000000-0000-0000-0000-000000000011';
  begin update profiles set email='spoof@test.dev' where id='00000000-0000-0000-0000-000000000011';
        raise exception 'P1 user changed email'; exception when insufficient_privilege then null; end;
  begin update profiles set status='suspended' where id='00000000-0000-0000-0000-000000000011';
        raise exception 'P2 user changed status'; exception when insufficient_privilege then null; end;
  begin update profiles set id='00000000-0000-0000-0000-000000000012' where id='00000000-0000-0000-0000-000000000011';
        raise exception 'P3 user changed id'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub;
set role anon;
do $$ begin
  begin update profiles set company='x'; raise exception 'P4 anon update'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select company from profiles where id='00000000-0000-0000-0000-000000000011')='Allowed Co', 'P5 allowed field saved';
  assert (select email from profiles where id='00000000-0000-0000-0000-000000000011')='f-user@test.dev', 'P6 email unchanged';
end $$;
select 'ALL PROFILE GRANT TESTS PASSED' as result;
