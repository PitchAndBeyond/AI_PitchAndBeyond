-- End-to-end data flow for member photos and headlines (migrations 19, 25, 26):
-- existing member → headline saved → LinkedIn connected (identity row as Supabase Auth writes it, photo under
-- "picture" or "avatar_url") → photo synced on the next LinkedIn sign-in → what ANOTHER member's directory returns.
-- Plus the admin profile-health counts and their permissions (anon, member, city manager, admin without MFA).
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000a1','existing@flow.test', now()),   -- existing password member
 ('00000000-0000-0000-0000-0000000000a2','viewer@flow.test',   now());   -- another member who browses
insert into auth.identities(user_id, provider, provider_id, identity_data) values
 ('00000000-0000-0000-0000-0000000000a1','email','00000000-0000-0000-0000-0000000000a1','{"sub":"00000000-0000-0000-0000-0000000000a1","email":"existing@flow.test"}');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
select vip_join('Erin Existing', 'https://www.linkedin.com/in/erin-existing', '{investors}', '{mentorship}', null, true, null);
select vip_accept_guidelines();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); set role authenticated;
select vip_join('Vic Viewer', 'https://www.linkedin.com/in/vic-viewer', '{customers}', '{investment}', null, true, 'Partner, Seed Fund');
select vip_accept_guidelines();
reset role;

-- F1 before LinkedIn: no headline yet, initials (no photo)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); set role authenticated;
do $$ declare m jsonb; begin
  select x into m from jsonb_array_elements(directory_search('erin')->'members') x;
  assert m->'headline' = 'null'::jsonb and m->'photo_url' = 'null'::jsonb and m->'photo_path' = 'null'::jsonb, 'F1 ' || m::text;
end $$;
-- F2 the member adds a headline in My account (existing preferences unchanged)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
select vip_update_profile('Erin Existing', 'https://www.linkedin.com/in/erin-existing', '{investors}', '{mentorship}', null, true, true, 'Founder, AI health startup');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); set role authenticated;
do $$ declare m jsonb; begin
  select x into m from jsonb_array_elements(directory_search('erin')->'members') x;
  assert m->>'headline' = 'Founder, AI health startup' and m->'seeking' = '["investors"]'::jsonb, 'F2 headline in directory ' || m::text;
  assert (directory_search('AI health')->>'total')::int = 1, 'F2b headline searchable';
end $$;
reset role;

-- F3 "Connect LinkedIn Account": Supabase Auth adds a linkedin_oidc identity to the SAME user. Photo stored as avatar_url
-- only (the variant migration 26 handles); no duplicate account.
do $$ declare n int := (select count(*) from auth.users); begin
  insert into auth.identities(user_id, provider, provider_id, identity_data) values ('00000000-0000-0000-0000-0000000000a1', 'linkedin_oidc', 'li-erin',
    '{"iss":"https://www.linkedin.com/oauth","sub":"li-erin","name":"Erin Existing","given_name":"Erin","family_name":"Existing","email":"existing@flow.test","email_verified":true,"avatar_url":"https://media.licdn.com/dms/image/v2/erin-1/profile-displayphoto-shrink_200_200/0/1?e=1&v=beta&t=x","provider_id":"li-erin"}');
  assert (select count(*) from auth.users) = n, 'F3a duplicate account';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ declare r jsonb := my_vip(); begin
  assert (r#>>'{linkedin,connected}')::bool and r#>>'{linkedin,photo_url}' like 'https://media.licdn.com/dms/image/v2/erin-1/%', 'F3b own account sees LinkedIn photo ' || r::text;
  assert r#>>'{profile,headline}' = 'Founder, AI health startup' and r->>'access' = 'complimentary', 'F3c membership + headline kept';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); set role authenticated;
do $$ declare m jsonb; begin
  select x into m from jsonb_array_elements(directory_search('erin')->'members') x;
  assert m->>'photo_url' like 'https://media.licdn.com/dms/image/v2/erin-1/%' and m->>'headline' = 'Founder, AI health startup', 'F3d other member sees photo + headline ' || m::text;
end $$;
reset role;

-- F4 "Sync LinkedIn profile": the next LinkedIn sign-in refreshes identity_data (claim name "picture" this time)
update auth.identities set identity_data = identity_data - 'avatar_url' || '{"picture":"https://media.licdn.com/dms/image/v2/erin-2/new.jpg"}'
 where user_id = '00000000-0000-0000-0000-0000000000a1' and provider = 'linkedin_oidc';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); set role authenticated;
do $$ begin
  assert (select x->>'photo_url' from jsonb_array_elements(directory_search('erin')->'members') x) = 'https://media.licdn.com/dms/image/v2/erin-2/new.jpg', 'F4 synced photo';
end $$;
reset role;

-- F5 uploaded photo (fallback for members without LinkedIn) takes priority when set; removing it shows LinkedIn again
insert into storage.objects(bucket_id, name) select 'member-photos', public_id::text || '/photo-1.webp' from member_profiles where user_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
select vip_set_photo((select my_vip_extras()->>'public_id') || '/photo-1.webp');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2'); set role authenticated;
do $$ declare m jsonb; begin
  select x into m from jsonb_array_elements(directory_search('erin')->'members') x;
  assert m->>'photo_path' like '%/photo-1.webp' and m->'photo_url' = 'null'::jsonb, 'F5a uploaded photo ' || m::text;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
select vip_set_photo(null);
reset role;

-- F6 admin profile health (counts only), admins with MFA only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1', 'aal2'); set role authenticated;
do $$ begin begin perform admin_vip_profile_health(); raise exception 'F6a member'; exception when insufficient_privilege then null; end; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ begin begin perform admin_vip_profile_health(); raise exception 'F6b city manager'; exception when insufficient_privilege then null; end; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal1'); set role authenticated;
do $$ begin begin perform admin_vip_profile_health(); raise exception 'F6c admin without MFA'; exception when insufficient_privilege then null; end; end $$;
select pg_temp.as_user(''); set role anon;
do $$ begin begin perform admin_vip_profile_health(); raise exception 'F6d anon'; exception when insufficient_privilege then null; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare h jsonb := admin_vip_profile_health(); begin
  assert (h->>'profiles')::int = 2 and (h->>'with_headline')::int = 2 and (h->>'linkedin_connected')::int = 1
     and (h->>'linkedin_photo')::int = 1 and (h->>'uploaded_photo')::int = 0 and (h->>'shown_with_photo')::int = 1
     and (h->>'guidelines_accepted')::int = 2, 'F6e counts ' || h::text;
end $$;
reset role;

-- F7 the photo is never taken from user-editable metadata
update auth.users set raw_user_meta_data = '{"picture":"https://media.licdn.com/dms/image/spoof","avatar_url":"https://media.licdn.com/dms/image/spoof"}'
 where id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ begin assert (select x->'photo_url' from jsonb_array_elements(directory_search('vic')->'members') x) = 'null'::jsonb, 'F7 metadata trusted'; end $$;
reset role;

-- clean up (later files count members/emails)
delete from storage.objects where bucket_id = 'member-photos';
delete from auth.users where email like '%@flow.test';
delete from email_outbox where to_email like '%@flow.test';
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL LINKEDIN DATA-FLOW TESTS PASSED' as result;
