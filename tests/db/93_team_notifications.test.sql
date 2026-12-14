-- Team notifications (migration 36): the private team_notify_email setting, who may read and change it, the internal
-- queue_team_notification(), member reports notifying the team without the reporter's identity or details, and the
-- two new email templates. Negative tests: anonymous, standard user, VIP member, city manager, admin without MFA.
-- Users: ...012 = admin, ...013 = Boston city manager (tests/db/10_launch_forms.test.sql).
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000f1','ella@notify.test', now()),   -- VIP member, will report
 ('00000000-0000-0000-0000-0000000000f2','finn@notify.test', now()),   -- VIP member, will be reported
 ('00000000-0000-0000-0000-0000000000f3','gus@notify.test',  now());   -- ordinary account
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1'); set role authenticated;
select vip_join('Ella Reporter', 'https://www.linkedin.com/in/ella-notify', '{investors}', '{mentorship}', null, true, 'Founder');
select vip_accept_guidelines();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2'); set role authenticated;
select vip_join('Finn Reported', 'https://www.linkedin.com/in/finn-notify', '{customers}', '{investment}', null, true, 'Seller');
select vip_accept_guidelines();
reset role;
create temp table n_ids as select (select public_id::text from member_profiles where user_id = '00000000-0000-0000-0000-0000000000f2') finn,
  (select public_id::text from member_profiles where user_id = '00000000-0000-0000-0000-0000000000f1') ella;
grant select on n_ids to anon, authenticated;

-- N1 the setting exists, starts empty and is private
do $$ begin
  assert (select value #>> '{}' from platform_settings where key = 'team_notify_email') = '', 'N1a starts empty';
  assert not (select is_public from platform_settings where key = 'team_notify_email'), 'N1b private';
  assert not exists (select 1 from public_settings where key = 'team_notify_email'), 'N1c not in public_settings';
end $$;

-- N2 only admins with the authenticator code may read or change it
do $$ declare who text; begin
  foreach who in array array[':aal1', '00000000-0000-0000-0000-0000000000f3:aal2', '00000000-0000-0000-0000-0000000000f1:aal2',
                             '00000000-0000-0000-0000-000000000013:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    execute case when split_part(who, ':', 1) = '' then 'set role anon' else 'set role authenticated' end;
    begin perform admin_set_team_notify_email('attacker@evil.test'); raise exception 'N2a % changed the address', who;
    exception when insufficient_privilege then null; end;
    begin assert admin_team_notify_email() is null, 'N2b ' || who || ' read the address';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
do $$ begin assert (select value #>> '{}' from platform_settings where key = 'team_notify_email') = '', 'N2c unchanged'; end $$;

-- N3 an admin with MFA sets it: validated, normalized, audited
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_set_team_notify_email('not-an-email'); raise exception 'N3a bad address accepted';
  exception when invalid_parameter_value then null; end;
  perform admin_set_team_notify_email('  Team@Example.org ');
  assert admin_team_notify_email() = 'team@example.org', 'N3b normalized';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from audit_logs where action = 'team_notify_email' and details->>'set' = 'true'
                 and actor_id = '00000000-0000-0000-0000-000000000012'), 'N3c audited';
  assert not exists (select 1 from audit_logs where action = 'team_notify_email' and details::text like '%example.org%'), 'N3d address not in the audit log';
end $$;

-- N4 queue_team_notification is internal: not callable from the API; the service role (Edge Functions) can
do $$ declare who text; begin
  foreach who in array array['anon', 'authenticated'] loop
    assert not has_function_privilege(who, 'public.queue_team_notification(text,jsonb)', 'execute'), 'N4a ' || who || ' can call it';
  end loop;
  assert has_function_privilege('service_role', 'public.queue_team_notification(text,jsonb)', 'execute'), 'N4b service role';
end $$;
set role service_role;
do $$ begin
  assert queue_team_notification('n4:1', '{"kind":"contact_message","name":"Test","topic":"general"}'), 'N4c queued';
  assert not queue_team_notification('n4:1', '{"kind":"contact_message"}'), 'N4d same key is not queued twice';
end $$;
reset role;
do $$ begin
  assert (select to_email::text || '|' || template from email_outbox where dedupe_key = 'n4:1') = 'team@example.org|team_new_submission', 'N4e to the team address';
end $$;

-- N5 a member report notifies the team: reason only, never the reporter or the details; duplicates don't
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1'); set role authenticated;
do $$ begin
  assert (report_member((select finn from n_ids)::uuid, 'harassment', 'Private details about what happened')->>'ok')::bool, 'N5a reported';
  assert (report_member((select finn from n_ids)::uuid, 'spam')->>'duplicate')::bool, 'N5b duplicate';
end $$;
reset role;
do $$ declare p jsonb; begin
  assert (select count(*) from email_outbox e join member_reports r on e.dedupe_key = 'team_report:' || r.id
          where r.reporter_id = '00000000-0000-0000-0000-0000000000f1') = 1, 'N5c one notification for one report';
  select e.payload into p from email_outbox e join member_reports r on e.dedupe_key = 'team_report:' || r.id
   where r.reporter_id = '00000000-0000-0000-0000-0000000000f1';
  assert p = '{"kind":"member_report","reason":"harassment"}'::jsonb, 'N5d payload is the reason only: ' || p::text;
  assert (select to_email from email_outbox e join member_reports r on e.dedupe_key = 'team_report:' || r.id
          where r.reporter_id = '00000000-0000-0000-0000-0000000000f1') = 'team@example.org', 'N5e to the team address';
end $$;

-- N6 no address set → nothing queued, and the report still works
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
select admin_set_team_notify_email('');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2'); set role authenticated;
do $$ begin
  assert (report_member((select ella from n_ids)::uuid, 'fake')->>'ok')::bool, 'N6a reported';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from member_reports where reporter_id = '00000000-0000-0000-0000-0000000000f2'), 'N6b report saved';
  assert not exists (select 1 from email_outbox e join member_reports r on e.dedupe_key = 'team_report:' || r.id
                     where r.reporter_id = '00000000-0000-0000-0000-0000000000f2'), 'N6c nothing queued without an address';
  -- N7 the two new templates are allowed by the outbox constraint
  assert enqueue_email('n7:1', 'sender@test.dev', 'contact_message_received', '{"name":"A","topic":"general"}'), 'N7a contact confirmation';
end $$;
-- Clean up so later files (98_vip counts listed members) see the same data as before.
delete from member_reports where reporter_id in ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000f2');
delete from auth.users where id in ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000f3');
delete from email_outbox where dedupe_key like 'n4:%' or dedupe_key like 'n7:%' or dedupe_key like 'team_report:%';
select 'ALL TEAM NOTIFICATION TESTS PASSED' as result;
