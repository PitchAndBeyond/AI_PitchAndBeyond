-- LinkedIn sign-in + profile improvements (migration 20261201000019): headline, LinkedIn photo, headline search,
-- account linking, directory access. Supabase Auth itself (the OAuth round trip, automatic/manual linking) can't run
-- here: auth.identities rows are inserted the way Supabase Auth writes them, and the database rules are tested.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;

-- Complimentary period 60 days ahead (98_vip moved it into the past), so everyone who joins here has access.
update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') + interval '60 days', 'YYYY-MM-DD'))
 where key = 'vip_offer';

-- Lia: signed up with "Continue with LinkedIn" (Supabase Auth created the user + identity, email verified by LinkedIn).
-- Max: existing password account, connects LinkedIn later. Ned: identity with a picture outside LinkedIn's image host.
-- Ola: no LinkedIn, but put a "picture" in her own user metadata (members can write that, so it must be ignored).
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data) values
 ('00000000-0000-0000-0000-000000000051','lia@vip.test', now(), '{"full_name":"Lia Lambert","name":"Lia Lambert","picture":"https://media.licdn.com/dms/image/lia"}'),
 ('00000000-0000-0000-0000-000000000052','max@vip.test', now(), '{"first_name":"Max"}'),
 ('00000000-0000-0000-0000-000000000053','ned@vip.test', now(), '{}'),
 ('00000000-0000-0000-0000-000000000054','ola@vip.test', now(), '{"picture":"https://media.licdn.com/dms/image/spoof"}');
insert into auth.identities(user_id, provider, provider_id, identity_data) values
 ('00000000-0000-0000-0000-000000000051','linkedin_oidc','li-sub-lia', jsonb_build_object('sub','li-sub-lia','name','Lia  Lambert',
   'given_name','Lia','family_name','Lambert','email','lia@vip.test','email_verified',true,
   'picture','https://media.licdn.com/dms/image/v2/D4E03AQ/profile-displayphoto-shrink_100_100/0/170?e=1790000000&v=beta&t=a-b_C')),
 ('00000000-0000-0000-0000-000000000053','linkedin_oidc','li-sub-ned', jsonb_build_object('sub','li-sub-ned','name','Ned Noble',
   'picture','https://evil.example/track.png?u=ned')),
 ('00000000-0000-0000-0000-000000000052','email','00000000-0000-0000-0000-000000000052', '{"sub":"00000000-0000-0000-0000-000000000052","email":"max@vip.test"}');

-- L1 schema + privileges
do $$ begin
  assert to_regprocedure('public.vip_join(text,text,text[],text[],text,boolean)') is null, 'L1a old vip_join still exists (ambiguous overloads)';
  assert to_regprocedure('public.vip_update_profile(text,text,text[],text[],text,boolean,boolean)') is null, 'L1b old vip_update_profile still exists';
  assert not has_function_privilege('anon', 'public.vip_join(text,text,text[],text[],text,boolean,text)', 'execute'), 'L1c anon can join';
  assert not has_function_privilege('anon', 'public.vip_update_profile(text,text,text[],text[],text,boolean,boolean,text,boolean)', 'execute'), 'L1d anon can update';
  assert not has_function_privilege('anon', 'public.admin_vip_members(text,text)', 'execute'), 'L1e anon admin list';
  assert not has_function_privilege('authenticated', 'public.vip_linkedin_identity(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.vip_linkedin_picture(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.vip_member_photo(uuid,boolean)', 'execute')
     and not has_function_privilege('authenticated', 'public.vip_clean_headline(text)', 'execute')
     and not has_function_privilege('anon', 'public.vip_linkedin_identity(uuid)', 'execute'), 'L1f internal helpers callable';
  assert not has_table_privilege('authenticated', 'auth.identities', 'select')
     and not has_table_privilege('authenticated', 'auth.identities', 'insert')
     and not has_table_privilege('anon', 'auth.identities', 'insert'), 'L1g members can read/write identities';
  -- existing members keep their profiles (no headline yet, photo preference on, still listed)
  assert (select headline is null and show_photo from member_profiles where user_id = '00000000-0000-0000-0000-000000000041'), 'L1h existing profile changed';
  assert vip_listed('00000000-0000-0000-0000-000000000041'), 'L1i existing member no longer listed';
end $$;

-- L2 LinkedIn sign-up: prefill from the LinkedIn identity (not from user-editable metadata)
select pg_temp.as_user('00000000-0000-0000-0000-000000000051'); set role authenticated;
do $$ declare r jsonb := my_vip(); begin
  assert r->>'access' = 'none' and r->'profile' = 'null'::jsonb, 'L2a not a member yet ' || r::text;
  assert r#>>'{prefill,full_name}' = 'Lia Lambert', 'L2b name prefilled (cleaned) ' || r::text;
  assert (r#>>'{linkedin,connected}')::bool and r#>>'{linkedin,photo_url}' like 'https://media.licdn.com/dms/image/v2/%', 'L2c LinkedIn shown ' || r::text;
end $$;
-- L3 headline validation on join
do $$ declare r jsonb; begin
  begin perform vip_join('Lia Lambert', 'linkedin.com/in/lia-lambert', '{investors}', '{ai_technical}', null, true, repeat('x', 161));
    raise exception 'L3a 161-char headline accepted'; exception when invalid_parameter_value then null; end;
  r := vip_join('Lia Lambert', 'linkedin.com/in/lia-lambert', '{investors}', '{ai_technical}', null, true,
                E'  Founder &  CEO\tat <Genomics> AI \n ');
  assert (r->>'ok')::bool and r->>'access' = 'complimentary', 'L3b LinkedIn account joined ' || r::text;
end $$;
reset role;
do $$ begin
  assert (select headline from member_profiles where user_id = '00000000-0000-0000-0000-000000000051') = 'Founder & CEO at <Genomics> AI', 'L3c headline cleaned, stored as text';
  assert (select count(*) from auth.users where email = 'lia@vip.test') = 1, 'L3d one account';
end $$;

-- Max joins with a password account, using the old 6-argument call (cached older page): still works, no headline
select pg_temp.as_user('00000000-0000-0000-0000-000000000052'); set role authenticated;
do $$ declare r jsonb; begin
  r := vip_join(p_full_name => 'Max Mayer', p_linkedin => 'https://www.linkedin.com/in/max-mayer', p_seeking => '{customers}',
                p_offering => '{investment}', p_note => null, p_consent => true);
  assert (r->>'ok')::bool, 'L3e old call shape ' || r::text;
  assert my_vip()#>>'{profile,headline}' is null, 'L3f no headline';
  assert not (my_vip()#>>'{linkedin,connected}')::bool, 'L3g not connected';
  r := vip_join('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{investment}', null, true, repeat('y', 160));
  assert char_length(my_vip()#>>'{profile,headline}') = 160, 'L3h 160 chars accepted';
end $$;
reset role;
-- Ned and Ola join (Ola as a plain account, Ned with a bad picture URL)
select pg_temp.as_user('00000000-0000-0000-0000-000000000053'); set role authenticated;
select vip_join('Ned Noble', 'https://www.linkedin.com/in/ned-noble', '{investors}', '{mentorship}', null, true, 'Angel investor');
select pg_temp.as_user('00000000-0000-0000-0000-000000000054'); set role authenticated;
select vip_join('Ola Olsen', 'https://www.linkedin.com/in/ola-olsen', '{mentors_advisors}', '{ai_technical}', null, true, null);
reset role;

-- L4 profile updates: NULL keeps, '' clears, photo preference
select pg_temp.as_user('00000000-0000-0000-0000-000000000052'); set role authenticated;
do $$ begin
  perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{investment}', null, true, true);
  assert char_length(my_vip()#>>'{profile,headline}') = 160, 'L4a headline kept when not sent';
  perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{investment}', null, true, true, 'Partner, Seed Fund');
  assert my_vip()#>>'{profile,headline}' = 'Partner, Seed Fund', 'L4b headline updated';
  begin perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{investment}', null, true, true, repeat('z', 200));
    raise exception 'L4c long headline'; exception when invalid_parameter_value then null; end;
  perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{investment}', null, true, true, '   ');
  assert my_vip()#>>'{profile,headline}' is null, 'L4d blank clears';
  perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{investment}', null, true, true, 'Partner, Seed Fund');
  -- mandatory fields stay mandatory
  begin perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/company/x', '{customers}', '{investment}', null, true, true, 'x');
    raise exception 'L4e company page accepted'; exception when invalid_parameter_value then null; end;
  begin perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{}', '{investment}', null, true, true, 'x');
    raise exception 'L4f no seeking'; exception when invalid_parameter_value then null; end;
  begin perform vip_update_profile('Max Mayer', 'https://www.linkedin.com/in/max-mayer', '{customers}', '{}', null, true, true, 'x');
    raise exception 'L4g no offering'; exception when invalid_parameter_value then null; end;
  -- members can't read anyone else's profile row (headline included) directly
  assert (select count(*) from member_profiles) = 1, 'L4h read other profiles';
end $$;
reset role;

-- (migration 25: browsing requires accepted community guidelines; tested in 92_vip_moderation)
update vip_memberships set guidelines_accepted_at = now() where guidelines_accepted_at is null;
-- L5 directory: headline under the name, photo only from a valid LinkedIn identity, headline search
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ declare r jsonb; lia jsonb; ned jsonb; ola jsonb; begin
  r := directory_search(null, null, null, 1, 24);
  select m into lia from jsonb_array_elements(r->'members') m where m->>'full_name' = 'Lia Lambert';
  select m into ned from jsonb_array_elements(r->'members') m where m->>'full_name' = 'Ned Noble';
  select m into ola from jsonb_array_elements(r->'members') m where m->>'full_name' = 'Ola Olsen';
  assert lia->>'headline' = 'Founder & CEO at <Genomics> AI', 'L5a headline in directory ' || coalesce(lia::text, 'missing');
  assert lia->>'photo_url' like 'https://media.licdn.com/dms/image/v2/%', 'L5b LinkedIn photo';
  assert ned->>'headline' = 'Angel investor' and ned->'photo_url' = 'null'::jsonb, 'L5c non-LinkedIn image host refused';
  assert ola->'photo_url' = 'null'::jsonb, 'L5d user-metadata picture trusted';
  assert not (lia ? 'user_id') and not (lia ? 'email') and not (lia ? 'show_photo'), 'L5e private fields leaked';
  assert (directory_search('genomics')->>'total')::int = 1, 'L5f headline search';
  assert (directory_search('SEED FUND')->'members'->0->>'full_name') = 'Max Mayer', 'L5g case-insensitive headline search';
  assert (directory_search('lambert')->>'total')::int = 1, 'L5h name search still works';
  assert (directory_search('angel', '{investors}')->>'total')::int = 1 and (directory_search('angel', '{customers}')->>'total')::int = 0, 'L5i search + filters';
  assert (directory_search('no-such-headline-xyz')->>'total')::int = 0, 'L5j no match';
end $$;
reset role;
-- photo preference off: hidden from others; LinkedIn stays connected
select pg_temp.as_user('00000000-0000-0000-0000-000000000051'); set role authenticated;
do $$ begin
  perform vip_update_profile('Lia Lambert', 'linkedin.com/in/lia-lambert', '{investors}', '{ai_technical}', null, true, true, null, false);
  assert my_vip()#>>'{profile,headline}' = 'Founder & CEO at <Genomics> AI', 'L5k headline kept';
  assert not (my_vip()#>>'{profile,show_photo}')::bool, 'L5l preference saved';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ begin
  assert directory_search('lambert')->'members'->0->'photo_url' = 'null'::jsonb, 'L5m photo shown after opting out';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000051'); set role authenticated;
select vip_update_profile('Lia Lambert', 'linkedin.com/in/lia-lambert', '{investors}', '{ai_technical}', null, true, true, null, true);
reset role;

-- L6 account linking: Max connects LinkedIn (Supabase adds an identity to the SAME user). No new account,
-- membership and profile unchanged, photo appears. Disconnecting removes the photo, keeps everything else.
do $$ declare users_before int := (select count(*) from auth.users); begin
  insert into auth.identities(user_id, provider, provider_id, identity_data) values ('00000000-0000-0000-0000-000000000052',
    'linkedin_oidc', 'li-sub-max', '{"sub":"li-sub-max","name":"Max Mayer","email":"max.work@example.org","picture":"https://media.licdn.com/dms/image/max"}');
  assert (select count(*) from auth.users) = users_before, 'L6a linking created an account';
  -- the same LinkedIn account can't be attached to a second user (Supabase's unique identity rule)
  begin insert into auth.identities(user_id, provider, provider_id, identity_data)
          values ('00000000-0000-0000-0000-000000000054', 'linkedin_oidc', 'li-sub-max', '{}');
        raise exception 'L6b one LinkedIn account on two users'; exception when unique_violation then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000052'); set role authenticated;
do $$ declare r jsonb := my_vip(); begin
  assert (r#>>'{linkedin,connected}')::bool and r#>>'{linkedin,photo_url}' = 'https://media.licdn.com/dms/image/max', 'L6c connected ' || r::text;
  assert r->>'access' = 'complimentary' and r#>>'{profile,headline}' = 'Partner, Seed Fund' and r#>>'{profile,full_name}' = 'Max Mayer', 'L6d membership kept';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ begin assert directory_search('mayer')->'members'->0->>'photo_url' = 'https://media.licdn.com/dms/image/max', 'L6e photo after linking'; end $$;
reset role;
delete from auth.identities where provider = 'linkedin_oidc' and user_id = '00000000-0000-0000-0000-000000000052';
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ declare m jsonb := directory_search('mayer')->'members'->0; begin
  assert m->'photo_url' = 'null'::jsonb and m->>'headline' = 'Partner, Seed Fund', 'L6f disconnect: photo gone, profile kept ' || m::text;
end $$;
reset role;

-- L7 suggestions carry headline + photo
select pg_temp.as_user('00000000-0000-0000-0000-000000000052'); set role authenticated;   -- Max offers investment; Lia/Ned seek investors
do $$ declare s jsonb := directory_suggestions(12); lia jsonb; begin
  select x into lia from jsonb_array_elements(s) x where x->>'full_name' = 'Lia Lambert';
  assert lia->>'headline' = 'Founder & CEO at <Genomics> AI' and lia->>'photo_url' like 'https://media.licdn.com/%', 'L7a suggestion fields ' || s::text;
end $$;
reset role;

-- L8 directory access unchanged: anon, non-members, hidden, suspended, unverified
set role anon;
do $$ begin
  begin perform directory_search('genomics'); raise exception 'L8a anon searched'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000045'); set role authenticated;   -- ordinary account (98_vip)
do $$ begin
  begin perform directory_search('genomics'); raise exception 'L8b non-member searched'; exception when insufficient_privilege then null; end;
end $$;
reset role;
update member_profiles set hidden_by_admin = true where user_id = '00000000-0000-0000-0000-000000000053';
update auth.users set email_confirmed_at = null where id = '00000000-0000-0000-0000-000000000054';
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ begin
  assert (directory_search('angel')->>'total')::int = 0, 'L8c hidden profile found by headline';
  assert (directory_search('olsen')->>'total')::int = 0, 'L8d unverified member listed';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000054'); set role authenticated;
do $$ begin
  begin perform directory_search(); raise exception 'L8e unverified member browsed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
update member_profiles set hidden_by_admin = false where user_id = '00000000-0000-0000-0000-000000000053';
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000054';

-- L9 admin list: headline + LinkedIn connected, searchable; admins with MFA only
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  assert (select headline from admin_vip_members('genomics') where full_name = 'Lia Lambert') = 'Founder & CEO at <Genomics> AI', 'L9a admin headline search';
  assert (select linkedin_connected from admin_vip_members('lia@vip.test')) and not (select linkedin_connected from admin_vip_members('max@vip.test')), 'L9b connected flag';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal1'); set role authenticated;
do $$ begin begin perform admin_vip_members(); raise exception 'L9c admin without MFA'; exception when insufficient_privilege then null; end; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ begin begin perform admin_vip_members(); raise exception 'L9d city manager listed members'; exception when insufficient_privilege then null; end; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000051', 'aal2'); set role authenticated;
do $$ begin begin perform admin_vip_members(); raise exception 'L9e member listed members'; exception when insufficient_privilege then null; end; end $$;
reset role;

-- L10 deleting an account removes its LinkedIn identity and profile
do $$ begin
  delete from auth.users where id = '00000000-0000-0000-0000-000000000053';
  assert not exists (select 1 from auth.identities where user_id = '00000000-0000-0000-0000-000000000053')
     and not exists (select 1 from member_profiles where user_id = '00000000-0000-0000-0000-000000000053'), 'L10 deletion cascades';
end $$;
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL LINKEDIN PROFILE TESTS PASSED' as result;
