-- Beyond Network moderation (migration 25): community guidelines gate, one membership per LinkedIn profile, uploaded
-- photos (private storage), member reports (confidential) and admin moderation. Negative tests: anonymous, standard
-- user, VIP member, city manager, admin without MFA. No automatic suspension.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000091','rita@mod.test', now()),   -- member, will report
 ('00000000-0000-0000-0000-000000000092','sam@mod.test',  now()),   -- member, will be reported
 ('00000000-0000-0000-0000-000000000093','tom@mod.test',  now()),   -- tries to reuse Sam's LinkedIn
 ('00000000-0000-0000-0000-000000000094','una@mod.test',  now());   -- ordinary account (no VIP)
select pg_temp.as_user('00000000-0000-0000-0000-000000000091'); set role authenticated;
select vip_join('Rita Reporter', 'https://www.linkedin.com/in/rita-reporter', '{investors}', '{mentorship}', null, true, 'Founder');
select pg_temp.as_user('00000000-0000-0000-0000-000000000092'); set role authenticated;
select vip_join('Sam Spammer', 'linkedin.com/in/sam-spammer', '{customers}', '{investment}', null, true, 'Seller');
reset role;

-- G1 community guidelines: required before browsing; accepted once
select pg_temp.as_user('00000000-0000-0000-0000-000000000091'); set role authenticated;
do $$ begin
  assert not (my_vip_extras()->>'guidelines_accepted')::bool, 'G1a not accepted yet';
  begin perform directory_search(); raise exception 'G1b browsed without accepting';
  exception when raise_exception then if sqlerrm not like '%community guidelines%' then raise; end if; end;
  begin perform directory_suggestions(); raise exception 'G1c suggestions without accepting';
  exception when raise_exception then if sqlerrm not like '%community guidelines%' then raise; end if; end;
  perform vip_accept_guidelines();
  assert (my_vip_extras()->>'guidelines_accepted')::bool, 'G1d accepted';
  assert (directory_search()->>'total')::int >= 0, 'G1e browse after accepting';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000092'); set role authenticated;
select vip_accept_guidelines();
select pg_temp.as_user('00000000-0000-0000-0000-000000000094'); set role authenticated;
do $$ begin
  begin perform vip_accept_guidelines(); raise exception 'G1f non-member accepted'; exception when no_data_found then null; end;
end $$;
reset role;

-- G2 one membership per LinkedIn profile (normalised: different spelling of the same link is caught)
select pg_temp.as_user('00000000-0000-0000-0000-000000000093'); set role authenticated;
do $$ begin
  begin perform vip_join('Tom Twin', 'https://linkedin.com/in/Sam-Spammer/?trk=x', '{investors}', '{mentorship}', null, true);
        raise exception 'G2a duplicate LinkedIn accepted'; exception when unique_violation then null; end;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from member_profiles where user_id = '00000000-0000-0000-0000-000000000093'), 'G2b profile created';
  assert exists (select 1 from pg_indexes where indexname = 'member_profiles_linkedin_unique'), 'G2c unique index';
end $$;

-- G3 uploaded photos: own folder only, private bucket, readable by directory members only
create temp table ids as select (select public_id::text from member_profiles where user_id = '00000000-0000-0000-0000-000000000091') rita,
                                (select public_id::text from member_profiles where user_id = '00000000-0000-0000-0000-000000000092') sam;
grant select on ids to anon, authenticated;
do $$ begin assert not (select public from storage.buckets where id = 'member-photos'), 'G3a bucket must be private'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000091'); set role authenticated;
do $$ declare r jsonb; begin
  insert into storage.objects(bucket_id, name) values ('member-photos', (select rita from ids) || '/photo-1.webp');
  begin insert into storage.objects(bucket_id, name) values ('member-photos', (select sam from ids) || '/evil.webp');
        raise exception 'G3b wrote into another member''s folder'; exception when insufficient_privilege then null; end;
  begin perform vip_set_photo((select sam from ids) || '/photo-1.webp'); raise exception 'G3c set someone else''s photo'; exception when invalid_parameter_value then null; end;
  begin perform vip_set_photo((select rita from ids) || '/missing.webp'); raise exception 'G3d set a missing photo'; exception when invalid_parameter_value then null; end;
  r := vip_set_photo((select rita from ids) || '/photo-1.webp');
  assert (r->>'ok')::bool and r->'previous' = 'null'::jsonb, 'G3e set ' || r::text;
  assert my_vip_extras()->>'photo_path' = (select rita from ids) || '/photo-1.webp', 'G3f extras';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000092'); set role authenticated;
do $$ declare m jsonb; begin
  select x into m from jsonb_array_elements(directory_search('rita')->'members') x;
  assert m->>'photo_path' = (select rita from ids) || '/photo-1.webp' and m->'photo_url' = 'null'::jsonb, 'G3g directory photo ' || m::text;
  assert m->>'headline' = 'Founder' and not (m ? 'note'), 'G3h card fields';
  assert (select count(*) from storage.objects where bucket_id = 'member-photos') = 1, 'G3i listed member can read photos';
  delete from storage.objects where bucket_id = 'member-photos';   -- RLS: not hers, nothing deleted
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000094'); set role authenticated;
do $$ begin assert (select count(*) from storage.objects where bucket_id = 'member-photos') = 0, 'G3j non-member reads photos'; end $$;
select pg_temp.as_user(''); set role anon;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'member-photos') = 0, 'G3k anon reads photos';
  begin insert into storage.objects(bucket_id, name) values ('member-photos', 'x/y.webp'); raise exception 'G3l anon upload'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin assert (select count(*) from storage.objects where bucket_id = 'member-photos') = 1, 'G3m photo deleted by another member'; end $$;

-- G4 reports: members report listed members; confidential; no self/duplicate spam
select pg_temp.as_user('00000000-0000-0000-0000-000000000091'); set role authenticated;
do $$ declare r jsonb; begin
  begin perform report_member((select sam from ids)::uuid, 'nonsense'); raise exception 'G4a bad reason'; exception when invalid_parameter_value then null; end;
  begin perform report_member((select rita from ids)::uuid, 'spam'); raise exception 'G4b self report'; exception when invalid_parameter_value then null; end;
  r := report_member((select sam from ids)::uuid, 'spam', E'Mass sales DMs\n');
  assert (r->>'ok')::bool and not (r ? 'duplicate'), 'G4c report ' || r::text;
  assert (report_member((select sam from ids)::uuid, 'harassment')->>'duplicate')::bool, 'G4d one open report per pair';
  assert (select count(*) from member_reports) = 0, 'G4e member reads reports';
  begin insert into member_reports(reporter_id, reported_id, reason) values (auth.uid(), auth.uid(), 'spam'); raise exception 'G4f direct insert';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000094'); set role authenticated;
do $$ begin begin perform report_member((select sam from ids)::uuid, 'spam'); raise exception 'G4g non-member reported'; exception when insufficient_privilege then null; end; end $$;
select pg_temp.as_user(''); set role anon;
do $$ begin
  begin perform report_member((select sam from ids)::uuid, 'spam'); raise exception 'G4h anon reported'; exception when insufficient_privilege then null; end;
  assert (select count(*) from member_reports) = 0, 'G4i anon reads reports';
end $$;
reset role;
do $$ begin
  assert (select details from member_reports) = 'Mass sales DMs', 'G4j details cleaned';
  -- many reports never suspend anyone automatically
  insert into member_reports(reporter_id, reported_id, reason) select '00000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-000000000092', 'spam' from generate_series(1, 5);
  assert vip_access('00000000-0000-0000-0000-000000000092') = 'complimentary', 'G4k auto-suspended by report count';
  delete from member_reports where details is null;
end $$;

-- G5 only MFA admins see and handle reports
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-000000000091:aal2', '00000000-0000-0000-0000-000000000013:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    set local role authenticated;
    begin perform admin_member_reports(); raise exception 'G5a % listed reports', who; exception when insufficient_privilege then null; end;
    begin perform admin_handle_report((select id from member_reports limit 1), 'dismiss'); raise exception 'G5b % handled a report', who;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare rep uuid := (select id from member_reports limit 1); r record; begin
  select * into r from admin_member_reports() limit 1;
  assert r.reported_name = 'Sam Spammer' and r.reporter_name = 'Rita Reporter' and r.reason = 'spam' and r.reported_open_reports = 1, 'G5c list';
  begin perform admin_handle_report(rep, 'warn', ''); raise exception 'G5d warning without text'; exception when invalid_parameter_value then null; end;
  perform admin_handle_report(rep, 'warn', 'Please stop sending unsolicited sales messages.');
  perform admin_handle_report(rep, 'suspend', 'Repeated spam');
  assert (select suspended_at is not null from vip_memberships where user_id = '00000000-0000-0000-0000-000000000092'), 'G5e suspended';
  perform admin_handle_report(rep, 'reinstate', 'Appeal accepted');
  assert (select suspended_at is null from vip_memberships where user_id = '00000000-0000-0000-0000-000000000092'), 'G5f reinstated';
  perform admin_handle_report(rep, 'dismiss', null);
  begin perform admin_handle_report(rep, 'ban'); raise exception 'G5g unknown action'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$ begin
  assert (select status from member_reports limit 1) = 'dismissed', 'G5h final status';
  assert (select warning_note from vip_memberships where user_id = '00000000-0000-0000-0000-000000000092') like 'Please stop%', 'G5i warning stored';
  assert exists (select 1 from email_outbox where template = 'vip_member_warning' and to_email = 'sam@mod.test'), 'G5j warning email queued';
  assert (select count(*) from audit_logs where entity = 'member_reports') = 4, 'G5k audited';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000092'); set role authenticated;
do $$ begin assert my_vip_extras()->>'warning_note' like 'Please stop%', 'G5l member sees the warning'; end $$;
reset role;

-- G6 report rate limit (10 per day)
select pg_temp.as_user('00000000-0000-0000-0000-000000000091'); set role authenticated;
do $$ declare i int; begin
  for i in 1..20 loop
    begin perform report_member((select sam from ids)::uuid, 'other');
    exception when program_limit_exceeded then return; end;
  end loop;
  raise exception 'G6 no report rate limit';
end $$;
reset role;

-- clean up: later test files count members and emails
delete from member_reports; delete from storage.objects where bucket_id = 'member-photos';
delete from auth.users where id in ('00000000-0000-0000-0000-000000000091','00000000-0000-0000-0000-000000000092',
  '00000000-0000-0000-0000-000000000093','00000000-0000-0000-0000-000000000094');
delete from email_outbox where to_email like '%@mod.test';
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL VIP MODERATION TESTS PASSED' as result;
