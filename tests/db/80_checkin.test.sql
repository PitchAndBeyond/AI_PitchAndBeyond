-- Door staff + check-in: event-scoped grants with expiry, MFA, name/type only, three results, atomicity.
\set ON_ERROR_STOP 1
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000021','door@test.dev',now()),
 ('00000000-0000-0000-0000-000000000022','door-feb@test.dev',now()),
 ('00000000-0000-0000-0000-000000000023','door-old@test.dev',now());
create temp table c as select
  (select id from events where slug='2027-01-ai-beyond-the-hype') jan,
  (select id from events where slug='2027-02-ai-agents-the-digital-workforce') feb;
grant select on c to anon, authenticated;
insert into tickets(event_id, kind, source, attendee_name, email, token) values
 ((select jan from c), 'general', 'paid', 'Valid Val', 'val@test.dev', repeat('V', 32)),
 ((select jan from c), 'general', 'paid', 'Refunded Ray', 'ray@test.dev', repeat('R', 32)),
 ((select jan from c), 'sponsor_guest', 'complimentary', 'Cancelled Cat', 'cat@test.dev', repeat('C', 32)),
 ((select feb from c), 'general', 'paid', 'February Fay', 'fay@test.dev', repeat('F', 32)),
 ((select jan from c), 'investor', 'complimentary', 'Race Rita', 'rita@test.dev', repeat('X', 32));
update tickets set status = 'refunded' where email = 'ray@test.dev';
update tickets set status = 'cancelled' where email = 'cat@test.dev';

-- S1 only an MFA admin grants door staff; default expiry = end of the day after the event; audited
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform admin_grant_event_staff('door@test.dev', (select jan from c)); raise exception 'S1a city manager granted';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare r jsonb; begin
  r := admin_grant_event_staff('DOOR@test.dev', (select jan from c));
  assert (r->>'expires_at')::timestamptz = (((select starts_at at time zone timezone from events where id = (select jan from c))::date + 2)::timestamp at time zone 'America/New_York'), 'S1b default expiry: ' || r::text;
  perform admin_grant_event_staff('door-feb@test.dev', (select feb from c));
  perform admin_grant_event_staff('door-old@test.dev', (select jan from c), now() + interval '1 hour');
  begin perform admin_grant_event_staff('nobody@test.dev', (select jan from c)); raise exception 'S1c unknown email';
        exception when no_data_found then null; end;
  begin perform admin_grant_event_staff('door@test.dev', (select jan from c), now() - interval '1 day'); raise exception 'S1d past expiry';
        exception when invalid_parameter_value then null; end;
  assert (select count(*) from admin_list_event_staff((select jan from c)) where email like 'door%') = 2, 'S1e list';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select count(*) from audit_logs where action = 'grant_event_staff' and actor_id = '00000000-0000-0000-0000-000000000012') = 3, 'S1f audited';
  update user_roles set expires_at = now() - interval '1 minute' where user_id = '00000000-0000-0000-0000-000000000023';
end $$;

-- S2 door staff without MFA: nothing
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000021'; set request.jwt.claims = '{"aal":"aal1"}';
do $$ begin
  begin perform check_in_ticket((select jan from c), repeat('V', 32)); raise exception 'S2a aal1 check-in';
        exception when insufficient_privilege then null; end;
  assert (select count(*) from my_checkin_events()) = 0, 'S2b aal1 sees events';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- S2c door staff with a passkey-only aal2 session (migration 35): nothing either
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000021';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"passkey","timestamp":1}]}';
do $$ begin
  assert not staffs_event((select jan from c)), 'S2c passkey staff staffs event';
  begin perform check_in_ticket((select jan from c), repeat('V', 32)); raise exception 'S2d passkey check-in';
        exception when insufficient_privilege then null; end;
  assert (select count(*) from my_checkin_events()) = 0, 'S2e passkey staff sees events';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- S3 door staff with MFA: three results, name + type only, never email
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000021'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare r jsonb; begin
  assert (select array_agg(slug) from my_checkin_events()) = array['2027-01-ai-beyond-the-hype'], 'S3a only assigned event';
  r := check_in_ticket((select jan from c), repeat('V', 32));
  assert r->>'result' = 'ok' and r->>'attendee_name' = 'Valid Val' and r->>'ticket_kind' = 'General admission', 'S3b green ' || r::text;
  r := check_in_ticket((select jan from c), repeat('V', 32));
  assert r->>'result' = 'already' and r->>'checked_in_at' is not null, 'S3c yellow ' || r::text;
  r := check_in_ticket((select jan from c), repeat('R', 32));
  assert r->>'result' = 'invalid' and r->>'reason' = 'refunded', 'S3d refunded ' || r::text;
  r := check_in_ticket((select jan from c), repeat('C', 32));
  assert r->>'result' = 'invalid' and r->>'reason' = 'cancelled', 'S3e cancelled ' || r::text;
  r := check_in_ticket((select jan from c), repeat('F', 32));
  assert r->>'result' = 'invalid' and r->>'reason' = 'wrong_event' and r->>'other_event' like 'AI Pitch Night: AI Agents%', 'S3f wrong event ' || r::text;
  r := check_in_ticket((select jan from c), 'garbage');
  assert r->>'result' = 'invalid' and r->>'reason' = 'not_found', 'S3g not found';
  -- name only since migration 31: an email (or part of one) never matches, so staff can't probe addresses
  assert (select count(*) from staff_search((select jan from c), 'val@test')) = 0, 'S3h search must not match emails';
  assert (select count(*) from staff_search((select jan from c), '@')) = 0, 'S3h2 email fragment';
  assert (select count(*) from staff_search((select jan from c), '%%')) = 0, 'S3h3 LIKE wildcard is literal';
  assert (select count(*) from staff_search((select jan from c), 'refunded')) = 1, 'S3i search by name';
  assert (select count(*) from staff_search((select jan from c), 'fay')) = 0, 'S3j search is event-scoped';
  r := (select to_jsonb(s) from staff_search((select jan from c), 'refunded') s limit 1);
  assert not (r ? 'email') and position('@' in r::text) = 0, 'S3k search leaks email';
  assert staff_counts((select jan from c))->>'checked_in' = '1', 'S3l count';
  -- manual check-in by ticket id works the same way
  r := check_in_ticket((select jan from c), null, (select ticket_id from staff_search((select jan from c), 'refunded')));
  assert r->>'reason' = 'refunded', 'S3m manual id';
end $$;

-- S4 door staff read nothing directly and can't use admin functions or other events
do $$ begin
  begin perform count(*) from tickets; assert (select count(*) from tickets) = 0, 'S4a staff reads tickets';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from event_waitlist) = 0, 'S4b waitlist';
  assert (select count(*) from startup_applications) = 0, 'S4c applications';
  assert (select count(*) from payments) = 0, 'S4d payments';
  assert (select count(*) from audit_logs) = 0, 'S4e audit';
  assert (select count(*) from contact_messages) = 0, 'S4f contact';
  assert not is_admin(), 'S4g staff is admin';
  begin perform check_in_ticket((select feb from c), repeat('F', 32)); raise exception 'S4h other event';
        exception when insufficient_privilege then null; end;
  begin perform admin_grant_event_staff('door@test.dev', (select feb from c)); raise exception 'S4i staff granted';
        exception when insufficient_privilege then null; end;
  begin perform admin_list_event_staff((select jan from c)); raise exception 'S4j staff listed staff';
        exception when insufficient_privilege then null; end;
  begin insert into user_roles(user_id, role, event_id) values ('00000000-0000-0000-0000-000000000021', 'event_staff', (select feb from c));
        raise exception 'S4k self-grant'; exception when others then if sqlerrm like 'S4k%' then raise; end if; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- S5 expired grant is refused server-side
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000023'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform check_in_ticket((select jan from c), repeat('X', 32)); raise exception 'S5 expired staff';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- S6 two door staff scan the same ticket at the same moment: exactly one green
select dblink_connect('door_a', format('dbname=%s host=%s port=%s user=%s', current_database(),
  split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_user));
select dblink_connect('door_b', format('dbname=%s host=%s port=%s user=%s', current_database(),
  split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_user));
do $$ declare a jsonb; b jsonb; q text := format('select check_in_ticket(%L, %L)', (select jan from c), repeat('X', 32)); s text; begin
  foreach s in array array['door_a','door_b'] loop
    perform dblink_exec(s, $q$set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000021'$q$);
    perform dblink_exec(s, $q$set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}'$q$);
    perform dblink_exec(s, 'set role authenticated');
  end loop;
  perform dblink_exec('door_a', 'begin');
  select x into a from dblink('door_a', q) as t(x jsonb);
  perform dblink_send_query('door_b', q);
  perform pg_sleep(0.3);
  perform dblink_exec('door_a', 'commit');
  select x into b from dblink_get_result('door_b') as t(x jsonb);
  assert a->>'result' = 'ok' and b->>'result' = 'already', 'S6 duplicate check-in: ' || a::text || ' / ' || b::text;
end $$;
select dblink_disconnect('door_a'); select dblink_disconnect('door_b');

-- S7 revoke removes access immediately; admin can always check in
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
select admin_revoke_event_staff((select role_id from admin_list_event_staff((select jan from c)) where email = 'door@test.dev'));
do $$ begin assert check_in_ticket((select feb from c), repeat('F', 32))->>'result' = 'ok', 'S7a admin check-in'; end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000021'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform staff_counts((select jan from c)); raise exception 'S7b revoked staff still works';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin assert exists (select 1 from audit_logs where action = 'revoke_event_staff'), 'S7c revoke audited'; end $$;

-- S8 anon: nothing
set role anon;
do $$ begin
  begin perform check_in_ticket((select jan from c), repeat('V', 32)); raise exception 'S8 anon check-in';
        exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'ALL CHECK-IN TESTS PASSED' as result;
