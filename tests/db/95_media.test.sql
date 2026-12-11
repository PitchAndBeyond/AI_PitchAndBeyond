-- Media page featured video (migration 22): link parsing, admin-only settings (MFA, audited), service-role-only cache.
-- Negative tests: anonymous, standard user, city manager, admin without MFA.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000081','viewer@media.test', now());

-- M1 defaults: automatic, the real channel, no invented fallback video; both settings public (no secrets)
do $$ begin
  assert (select value->>'mode' = 'auto' and value->>'channel_id' = 'UCLmwQ_JmL9Q-n2Da4Z10_6w' and value->>'fallback_video_id' = 'iFRvtWEwZfY'
          and value->>'fallback_title' like 'Can AI Grade Better Than Teachers?%' from platform_settings where key = 'media_video'), 'M1a defaults (migration 23 default video)';
  -- the last successfully retrieved video is seeded (persistent fallback) but not marked as checked, so a newer one is still looked for
  assert (select value->>'video_id' = 'iFRvtWEwZfY' and not (value ? 'checked_at') from platform_settings where key = 'media_latest_video'), 'M1c seeded cache';
  assert (select string_agg(e->>'video_id', ',' order by o) from platform_settings, jsonb_array_elements(value->'videos') with ordinality t(e, o)
          where key = 'media_latest_video') = 'iFRvtWEwZfY,sa6hGksnxlU,N2japLcXHxo', 'M1d seeded three latest (migration 24)';
  assert (select is_public from platform_settings where key = 'media_video') and (select is_public from platform_settings where key = 'media_latest_video'), 'M1b public';
end $$;

-- M2 link parsing
do $$ declare bad text; begin
  assert youtube_video_id('https://www.youtube.com/watch?v=iFRvtWEwZfY') = 'iFRvtWEwZfY', 'M2a watch';
  assert youtube_video_id('https://www.youtube.com/watch?feature=share&v=iFRvtWEwZfY&t=30') = 'iFRvtWEwZfY', 'M2b watch with params';
  assert youtube_video_id('https://youtu.be/iFRvtWEwZfY?si=abc') = 'iFRvtWEwZfY', 'M2c youtu.be';
  assert youtube_video_id('https://www.youtube-nocookie.com/embed/iFRvtWEwZfY') = 'iFRvtWEwZfY', 'M2d embed';
  assert youtube_video_id('https://m.youtube.com/live/iFRvtWEwZfY') = 'iFRvtWEwZfY', 'M2e live';
  assert youtube_video_id('iFRvtWEwZfY') = 'iFRvtWEwZfY', 'M2f bare id';
  assert youtube_video_id('  ') is null, 'M2g empty';
  foreach bad in array array['https://www.youtube.com/shorts/xORYC94wXD0', 'https://evil.example/watch?v=iFRvtWEwZfY',
      'javascript:alert(1)', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/@ai.businessmindset'] loop
    begin perform youtube_video_id(bad); raise exception 'M2h accepted %', bad; exception when invalid_parameter_value then null; end;
  end loop;
end $$;

-- M3 nobody but MFA admins changes settings; nobody but the service role writes the cache
do $$ declare who text; begin
  foreach who in array array[':aal1', '00000000-0000-0000-0000-000000000081:aal2', '00000000-0000-0000-0000-000000000013:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    if split_part(who, ':', 1) = '' then set local role anon; else set local role authenticated; end if;
    begin perform admin_update_media_video('manual', 'https://youtu.be/AAAAAAAAAAA', 'Hacked', null); raise exception 'M3a % changed the video', who;
    exception when insufficient_privilege then null; end;
    begin perform media_save_latest('AAAAAAAAAAA', 'Hacked', now(), null); raise exception 'M3b % wrote the cache', who;
    exception when insufficient_privilege then null; end;
    begin perform media_video_state(); raise exception 'M3c % read the state function', who;
    exception when insufficient_privilege then null; end;
    begin update platform_settings set value = '{}' where key = 'media_video'; exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
do $$ begin
  assert (select value->>'mode' from platform_settings where key = 'media_video') = 'auto', 'M3d settings changed by a non-admin';
  assert not exists (select 1 from platform_settings where value::text like '%Hacked%'), 'M3e cache written by a non-admin';
end $$;
-- visitors can read both (public, no secrets) through public_settings
select pg_temp.as_user(''); set role anon;
do $$ begin assert (select count(*) from public_settings where key in ('media_video', 'media_latest_video')) = 2, 'M3f public read'; end $$;
reset role;

-- M4 service role (Edge Function) stores the latest video and failed attempts
set role service_role;
do $$ declare r jsonb; begin
  assert (media_video_state()->'config'->>'mode') = 'auto', 'M4a state';
  r := media_save_latest('iFRvtWEwZfY', E'Can AI Grade Better Than Teachers?\n', '2026-11-30 16:45:23+00', 'UCLmwQ_JmL9Q-n2Da4Z10_6w');
  assert r->>'video_id' = 'iFRvtWEwZfY' and r->>'title' = 'Can AI Grade Better Than Teachers? ' and r ? 'checked_at', 'M4b saved ' || r::text;
  r := media_save_latest(null, null, null, null, 'feed returned 500');
  assert r->>'video_id' = 'iFRvtWEwZfY' and r->>'last_error' = 'feed returned 500' and r ? 'last_attempt_at', 'M4c failure keeps the last video ' || r::text;
  begin perform media_save_latest('bad id!', 't', now(), null); raise exception 'M4d bad id'; exception when invalid_parameter_value then null; end;
  -- three latest (migration 24): validated, de-duplicated, newest first, at most 3; single fields = newest
  r := media_save_latest('iFRvtWEwZfY', 'Can AI Grade', '2026-11-30 16:45:23+00', 'UCLmwQ_JmL9Q-n2Da4Z10_6w', null, jsonb_build_array(
         jsonb_build_object('video_id', 'N2japLcXHxo', 'title', 'Paul Rios', 'published_at', '2026-11-03T16:45:20Z'),
         jsonb_build_object('video_id', 'iFRvtWEwZfY', 'title', 'Can AI Grade', 'published_at', '2026-11-30T16:45:23Z'),
         jsonb_build_object('video_id', 'bad id!', 'title', 'x', 'published_at', '2026-12-30T00:00:00Z'),
         jsonb_build_object('video_id', 'sa6hGksnxlU', 'title', 'Agency', 'published_at', '2026-11-16T17:00:32Z'),
         jsonb_build_object('video_id', 'ASqADC92mnI', 'title', 'Givvy', 'published_at', '2026-10-19T16:00:07Z')));
  assert (select string_agg(e->>'video_id', ',' order by o) from jsonb_array_elements(r->'videos') with ordinality t(e, o))
       = 'iFRvtWEwZfY,sa6hGksnxlU,N2japLcXHxo', 'M4e three newest, valid, unique ' || r::text;
  assert r->>'video_id' = 'iFRvtWEwZfY' and r ? 'checked_at', 'M4f single fields = newest';
  r := media_save_latest(null, null, null, null, 'feed down');
  assert jsonb_array_length(r->'videos') = 3 and r->>'last_error' = 'feed down', 'M4g failure keeps the list';
end $$;
reset role;

-- M5 admin with MFA: validation, manual mode, audit, re-check on save
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare r jsonb; begin
  begin perform admin_update_media_video('manual', '', null, null); raise exception 'M5a manual without a video'; exception when invalid_parameter_value then null; end;
  begin perform admin_update_media_video('sometimes', null, null, null); raise exception 'M5b mode'; exception when invalid_parameter_value then null; end;
  begin perform admin_update_media_video('auto', 'https://www.youtube.com/shorts/xORYC94wXD0', null, null); raise exception 'M5c short'; exception when invalid_parameter_value then null; end;
  begin perform admin_update_media_video('auto', null, null, 'not-a-channel'); raise exception 'M5d channel'; exception when invalid_parameter_value then null; end;
  r := admin_update_media_video('auto', 'https://youtu.be/sa6hGksnxlU', '  Agency before agents ', null);
  assert r->>'fallback_video_id' = 'sa6hGksnxlU' and r->>'fallback_title' = 'Agency before agents' and r->>'channel_id' = 'UCLmwQ_JmL9Q-n2Da4Z10_6w', 'M5e saved ' || r::text;
end $$;
reset role;
do $$ begin
  assert not ((select value from platform_settings where key = 'media_latest_video') ? 'checked_at')
     and (select value->>'video_id' from platform_settings where key = 'media_latest_video') = 'iFRvtWEwZfY', 'M5f re-check requested, last video kept';
  assert exists (select 1 from audit_logs where action = 'media_video'), 'M5g audited';
end $$;
-- restore defaults for later test files
update platform_settings set value = value || '{"mode":"auto","fallback_video_id":null,"fallback_title":null}'::jsonb where key = 'media_video';
update platform_settings set value = '{}' where key = 'media_latest_video';
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL MEDIA TESTS PASSED' as result;
