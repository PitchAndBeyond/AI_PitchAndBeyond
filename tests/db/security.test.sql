-- Database security tests. Run: scripts/test-db.sh  (each block raises on failure)
\set ON_ERROR_STOP 1
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-00000000000a','owner@test.dev',now()),
 ('00000000-0000-0000-0000-00000000000b','user@test.dev',now()),
 ('00000000-0000-0000-0000-00000000000c','admin@test.dev',now()),
 ('00000000-0000-0000-0000-00000000000d','unverified@test.dev',null);

-- T1 profiles auto-created on signup
do $$ begin assert (select count(*) from profiles)=4, 'T1 profile trigger'; end $$;

-- T2 bootstrap refuses unverified email, works once, refuses second time
do $$ begin
  begin perform bootstrap_super_admin('unverified@test.dev'); raise exception 'T2a should fail'; exception when others then if sqlerrm like 'T2a%' then raise; end if; end;
  perform bootstrap_super_admin('owner@test.dev');
  begin perform bootstrap_super_admin('user@test.dev'); raise exception 'T2b should fail'; exception when others then if sqlerrm like 'T2b%' then raise; end if; end;
end $$;

-- T3 anon: sees published events, cannot see waitlist, profiles, roles of others, audit logs
set role anon;
do $$ begin
  assert (select count(*) from public_events)=21, 'T3a anon sees public events';
  assert (select count(*) from public_settings where key='social')=1, 'T3b public settings';
  assert (select count(*) from platform_settings where key='payments_mode')=0, 'T3c private setting hidden';
  assert (select count(*) from profiles)=0, 'T3d anon profiles';
  assert (select count(*) from user_roles)=0, 'T3e anon roles';
  assert (select count(*) from audit_logs)=0, 'T3f anon audit';
end $$;
do $$ begin
  begin perform rate_limit_hit('x',1,60); raise exception 'T3g anon called rate_limit_hit'; exception when insufficient_privilege then null; end;
  begin perform bootstrap_super_admin('user@test.dev'); raise exception 'T3h anon bootstrap'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- T4 standard user: own profile only, cannot self-grant admin, cannot edit events
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from profiles)=1, 'T4a sees only own profile';
  assert not is_admin(), 'T4b not admin';
  begin insert into user_roles(user_id,role) values ('00000000-0000-0000-0000-00000000000b','admin');
        raise exception 'T4c self-granted admin'; exception when others then if sqlerrm like 'T4c%' then raise; end if; end;
  update events set theme='hacked'; -- RLS filters to zero rows
  assert (select count(*) from events where theme='hacked')=0, 'T4d user edited event';
  update profiles set company='Acme' where id='00000000-0000-0000-0000-00000000000b';
  update profiles set company='Evil' where id='00000000-0000-0000-0000-00000000000a';
end $$;
reset role; reset request.jwt.claim.sub;
do $$ begin assert (select company from profiles where email='owner@test.dev') is null, 'T4e edited other profile'; end $$;

-- T5 super admin grants admin; admin cannot grant admin but can grant event_staff
-- (privileged actions need an MFA-verified session: aal2, see migration 04)
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into user_roles(user_id,role) values ('00000000-0000-0000-0000-00000000000c','admin');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert is_admin(), 'T5a admin recognised';
  begin insert into user_roles(user_id,role) values ('00000000-0000-0000-0000-00000000000b','admin');
        raise exception 'T5b admin granted admin'; exception when others then if sqlerrm like 'T5b%' then raise; end if; end;
  insert into user_roles(user_id,role,city_id,event_id) select '00000000-0000-0000-0000-00000000000b','event_staff',c.id,e.id
    from cities c join events e on e.city_id = c.id where c.slug='boston' and e.slug='2027-01-ai-beyond-the-hype';
end $$;
reset role; reset request.jwt.claims;
do $$ begin assert (select count(*) from audit_logs where entity='user_roles')>=3, 'T5c role changes audited'; end $$;

-- T6 ticket sales cannot open until date, venue and venue permission are confirmed (capacity optional: null = no limit)
do $$ begin
  begin update events set registration_status='open' where slug='2027-01-ai-beyond-the-hype';
        raise exception 'T6a opened unconfirmed event'; exception when check_violation then null; end;
  update events set starts_at='2027-01-22 18:00 America/New_York' where slug='2027-01-ai-beyond-the-hype';
  begin update events set registration_status='open' where slug='2027-01-ai-beyond-the-hype';
        raise exception 'T6b opened without a venue'; exception when check_violation then null; end;
  update events set venue_name='Test Venue' where slug='2027-01-ai-beyond-the-hype';
  begin update events set registration_status='open' where slug='2027-01-ai-beyond-the-hype';
        raise exception 'T6c opened without venue permission'; exception when check_violation then null; end;
  update events set venue_commercial_ok=true where slug='2027-01-ai-beyond-the-hype';
  begin update events set registration_status='open' where slug='2027-01-ai-beyond-the-hype';
        raise exception 'T6c2 opened with unpublished date/time/venue'; exception when check_violation then null; end;
  update events set logistics_published=true, registration_status='open' where slug='2027-01-ai-beyond-the-hype';
  assert (select capacity from events where slug='2027-01-ai-beyond-the-hype') is null, 'T6d opened with no capacity (no limit)';
  begin update events set venue_commercial_ok=false where slug='2027-01-ai-beyond-the-hype';
        raise exception 'T6e withdrew venue permission while open'; exception when check_violation then null; end;
  begin update events set starts_at=null where slug='2027-01-ai-beyond-the-hype';
        raise exception 'T6f cleared the date while open'; exception when check_violation then null; end;
  update events set capacity=60 where slug='2027-01-ai-beyond-the-hype';
  update events set capacity=null where slug='2027-01-ai-beyond-the-hype';   -- capacity can be added and removed while open
end $$;

-- T7 waitlist duplicate prevention; money is integer cents
do $$ declare e uuid := (select id from events where slug='2027-02-ai-agents-the-digital-workforce'); begin
  insert into event_waitlist(event_id,name,email,category) values (e,'A','dup@test.dev','attendee');
  begin insert into event_waitlist(event_id,name,email,category) values (e,'A','DUP@test.dev','attendee');
        raise exception 'T7a duplicate waitlist'; exception when unique_violation then null; end;
  assert (select price_cents from ticket_types t join events ev on ev.id=t.event_id
          where ev.slug='2027-01-ai-beyond-the-hype' and t.kind='general')=2900, 'T7b GA = 2900 cents';
end $$;

-- T8 unpublished events hidden from anon
update events set is_published=false where slug='2027-12-vip-appreciation-night';
set role anon;
do $$ begin assert (select count(*) from public_events)=20, 'T8 unpublished hidden'; end $$;
reset role;

-- T9 rate limiter blocks after max
do $$ begin
  assert rate_limit_hit('t9',2,3600) and rate_limit_hit('t9',2,3600), 'T9a first two allowed';
  assert not rate_limit_hit('t9',2,3600), 'T9b third blocked';
end $$;
select 'ALL DATABASE SECURITY TESTS PASSED' as result;
