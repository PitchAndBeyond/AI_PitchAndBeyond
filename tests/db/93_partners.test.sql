-- Confirmed partners and sponsors (migration 18): only confirmed rows are public; only admins with MFA manage them
-- and their logos. Negative tests: anonymous, standard user, city manager, admin without MFA.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000061','plain@partners.test', now());

-- P1 fresh database: no partners at all (nothing invented), bucket is locked down
do $$ begin
  assert (select count(*) from partners) = 0, 'P1a partners seeded';
  assert (select public and file_size_limit = 1048576 and not ('image/svg+xml' = any(allowed_mime_types))
          from storage.buckets where id = 'partner-logos'), 'P1b bucket settings';
end $$;

-- P2 admin with MFA manages partners
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare a uuid; b uuid; bad text; begin
  a := admin_save_partner(null, ' Confirmed Co ', 'event_sponsor', 'https://confirmed.example/', 'confirmed-co-1.png', 'Supports founders', 10, true);
  b := admin_save_partner(null, 'Pending Co', 'venue_partner', null, null, null, 20, false);
  assert (select name from partners where id = a) = 'Confirmed Co', 'P2a trimmed';
  assert (select count(*) from partners) = 2, 'P2b admin sees unconfirmed too';
  foreach bad in array array['http://insecure.example', 'javascript:alert(1)', 'https://', 'https://x .example'] loop
    begin perform admin_save_partner(null, 'Bad Link', 'event_sponsor', bad, null, null, 1, true); raise exception 'P2c accepted website %', bad;
    exception when check_violation then null; end;
  end loop;
  foreach bad in array array['../secret.png', 'logo.svg', 'Logo.PNG', 'a/b.png'] loop
    begin perform admin_save_partner(null, 'Bad Logo', 'event_sponsor', null, bad, null, 1, true); raise exception 'P2d accepted logo %', bad;
    exception when check_violation then null; end;
  end loop;
  begin perform admin_save_partner(null, 'Bad Cat', 'founding_venue', null, null, null, 1, true); raise exception 'P2e category';
  exception when check_violation then null; end;
  begin perform admin_save_partner(null, 'X', 'event_sponsor', null, null, null, 1, true); raise exception 'P2f short name';
  exception when check_violation then null; end;
  begin perform admin_save_partner(gen_random_uuid(), 'Ghost', 'event_sponsor', null, null, null, 1, true); raise exception 'P2g ghost update';
  exception when no_data_found then null; end;
  -- logo upload allowed for admins only
  insert into storage.objects(bucket_id, name) values ('partner-logos', 'confirmed-co-1.png');
end $$;
reset role;

-- P3 visitors and members see confirmed partners only
select pg_temp.as_user(''); set role anon;
do $$ begin
  assert (select count(*) from partners) = 1 and (select name from partners) = 'Confirmed Co', 'P3a anon sees unconfirmed';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000061'); set role authenticated;
do $$ begin assert (select count(*) from partners where not is_confirmed) = 0, 'P3b member sees unconfirmed'; end $$;
reset role;

-- P4 nobody else can write partners or logos
select pg_temp.as_user(''); set role anon;
do $$ begin
  begin insert into partners(name, category, is_confirmed) values ('Fake Sponsor', 'event_sponsor', true); raise exception 'P4a anon insert';
  exception when insufficient_privilege then null; end;
  begin perform admin_save_partner(null, 'Fake', 'event_sponsor', null, null, null, 1, true); raise exception 'P4b anon function';
  exception when insufficient_privilege then null; end;
  begin insert into storage.objects(bucket_id, name) values ('partner-logos', 'fake.png'); raise exception 'P4c anon logo upload';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ declare who text; aal text; begin
  foreach who in array array['00000000-0000-0000-0000-000000000061:aal2', '00000000-0000-0000-0000-000000000013:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    set local role authenticated;
    begin perform admin_save_partner(null, 'Fake', 'event_sponsor', null, null, null, 1, true); raise exception 'P4d % saved a partner', who;
    exception when insufficient_privilege then null; end;
    begin perform admin_delete_partner((select id from partners limit 1)); raise exception 'P4e % deleted a partner', who;
    exception when insufficient_privilege then null; end;
    begin update partners set is_confirmed = true; exception when insufficient_privilege then null; end;   -- no UPDATE privilege
    begin insert into storage.objects(bucket_id, name) values ('partner-logos', 'fake.png'); raise exception 'P4f % uploaded a logo', who;
    exception when insufficient_privilege then null; end;
    delete from storage.objects where bucket_id = 'partner-logos';   -- RLS: removes nothing
    perform 1;
    reset role;
  end loop;
end $$;
do $$ begin
  assert (select count(*) from partners where is_confirmed) = 1, 'P4g someone confirmed a partner';
  assert (select count(*) from storage.objects where bucket_id = 'partner-logos') = 1, 'P4h logo removed by a non-admin';
end $$;

-- P5 edit, unconfirm, delete (audited)
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare a uuid := (select id from partners where name = 'Confirmed Co'); begin
  perform admin_save_partner(a, 'Confirmed Co', 'strategic_partner', 'https://confirmed.example/about', null, null, 5, false);
  perform admin_delete_partner((select id from partners where name = 'Pending Co'));
  delete from storage.objects where bucket_id = 'partner-logos' and name = 'confirmed-co-1.png';
end $$;
reset role;
select pg_temp.as_user(''); set role anon;
do $$ begin assert (select count(*) from partners) = 0, 'P5a unconfirmed partner still public'; end $$;
reset role;
do $$ begin
  assert (select count(*) from partners) = 1 and (select logo_path is null and category = 'strategic_partner' from partners), 'P5b edit';
  assert (select count(*) from audit_logs where entity = 'partners') = 4, 'P5c audit log';
  assert not exists (select 1 from storage.objects where bucket_id = 'partner-logos'), 'P5d admin removed logo';
end $$;
delete from partners; delete from storage.objects where bucket_id = 'partner-logos';
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL PARTNER TESTS PASSED' as result;
