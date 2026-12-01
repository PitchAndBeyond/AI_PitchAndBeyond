-- Media page: "Latest Interview" (featured YouTube video).
-- media_video        (public, admin-managed): mode 'auto' (newest full-length video from the channel) or 'manual'
--                    (always the fallback video); the fallback video, shown whenever automatic retrieval fails.
-- media_latest_video (public cache, written only by the latest-video Edge Function with the service role): the newest
--                    full-length upload found in YouTube's free public feed of the channel's long-form uploads
--                    (no API key, Shorts excluded), re-checked at most about once an hour.
-- Nothing here is secret: video IDs and titles are public. No API keys are used anywhere.

insert into public.platform_settings (key, value, is_public) values
  ('media_video', jsonb_build_object('mode', 'auto', 'channel_handle', '@ai.businessmindset', 'channel_id', 'UCLmwQ_JmL9Q-n2Da4Z10_6w',
     'fallback_video_id', null, 'fallback_title', null), true),
  ('media_latest_video', '{}'::jsonb, true)
on conflict (key) do nothing;

-- YouTube video ID from a pasted link (watch?v=, youtu.be/, /embed/, /live/) or a bare 11-character ID.
-- Shorts links are refused (the page shows full-length videos only).
create or replace function public.youtube_video_id(p_url text) returns text
language plpgsql immutable as $$
declare u text := trim(coalesce(p_url, '')); id text;
begin
  if u = '' then return null; end if;
  if u ~* '^https?://(www\.|m\.)?youtube\.com/shorts/' then
    raise exception 'Shorts can''t be featured. Use a full-length video link.' using errcode = '22023'; end if;
  id := coalesce(
    substring(u from '^([A-Za-z0-9_-]{11})$'),
    substring(u from '^https?://(?:www\.|m\.)?youtube(?:-nocookie)?\.com/(?:watch\?(?:[^#]*&)?v=|embed/|live/)([A-Za-z0-9_-]{11})(?:[?&#/]|$)'),
    substring(u from '^https?://youtu\.be/([A-Za-z0-9_-]{11})(?:[?&#/]|$)'));
  if id is null then raise exception 'Enter a YouTube video link, like https://www.youtube.com/watch?v=…' using errcode = '22023'; end if;
  return id;
end $$;

-- Admin (MFA): mode, fallback video, optional channel ID override. Audited. Saving makes the page re-check YouTube.
create or replace function public.admin_update_media_video(p_mode text, p_fallback_url text, p_fallback_title text,
  p_channel_id text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid text := public.youtube_video_id(p_fallback_url);
        t text := nullif(left(trim(regexp_replace(coalesce(p_fallback_title, ''), '[[:cntrl:]]', ' ', 'g')), 200), '');
        ch text := nullif(trim(coalesce(p_channel_id, '')), ''); before jsonb; after jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_mode not in ('auto', 'manual') then raise exception 'Choose automatic or a specific video.' using errcode = '22023'; end if;
  if p_mode = 'manual' and vid is null then raise exception 'Add the video link to show.' using errcode = '22023'; end if;
  if ch is not null and ch !~ '^UC[A-Za-z0-9_-]{22}$' then
    raise exception 'A channel ID starts with UC and has 24 characters.' using errcode = '22023'; end if;
  select value into before from public.platform_settings where key = 'media_video';
  after := coalesce(before, '{}'::jsonb) || jsonb_build_object('mode', p_mode, 'fallback_video_id', vid, 'fallback_title', t,
            'channel_id', coalesce(ch, before->>'channel_id'));
  update public.platform_settings set value = after, updated_by = auth.uid(), updated_at = now() where key = 'media_video';
  -- Re-check YouTube on the next page view (keep the last video so the page never goes blank).
  update public.platform_settings set value = value - 'checked_at' - 'last_attempt_at', updated_at = now() where key = 'media_latest_video';
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'media_video', 'platform_settings', 'media_video', jsonb_build_object('before', before, 'after', after));
  return after;
end $$;

-- Edge Function only: current settings and cache.
create or replace function public.media_video_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'config', coalesce((select value from public.platform_settings where key = 'media_video'), '{}'::jsonb),
    'cache', coalesce((select value from public.platform_settings where key = 'media_latest_video'), '{}'::jsonb))
$$;

-- Edge Function only: store the newest full-length video (or just the failed attempt, keeping the last good video).
create or replace function public.media_save_latest(p_video_id text, p_title text, p_published_at timestamptz,
  p_channel_id text, p_error text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb := coalesce((select value from public.platform_settings where key = 'media_latest_video'), '{}'::jsonb); nv jsonb;
begin
  if p_video_id is not null and p_video_id !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'bad video id' using errcode = '22023'; end if;
  if p_channel_id is not null and p_channel_id !~ '^UC[A-Za-z0-9_-]{22}$' then raise exception 'bad channel id' using errcode = '22023'; end if;
  if p_video_id is null then   -- failed attempt: remember when, so visitors don't trigger a retry on every view
    nv := cur || jsonb_build_object('last_attempt_at', now(), 'last_error', left(coalesce(p_error, 'unknown error'), 300));
  else
    nv := jsonb_build_object('video_id', p_video_id, 'title', left(regexp_replace(coalesce(p_title, ''), '[[:cntrl:]]', ' ', 'g'), 300),
      'published_at', p_published_at, 'channel_id', coalesce(p_channel_id, cur->>'channel_id'), 'checked_at', now(), 'last_attempt_at', now());
  end if;
  insert into public.platform_settings (key, value, is_public) values ('media_latest_video', nv, true)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return nv;
end $$;

revoke all on function public.youtube_video_id(text) from public, anon, authenticated;
revoke all on function public.admin_update_media_video(text,text,text,text) from public, anon;
grant execute on function public.admin_update_media_video(text,text,text,text) to authenticated;
revoke all on function public.media_video_state(), public.media_save_latest(text,text,timestamptz,text,text) from public, anon, authenticated;
grant execute on function public.media_video_state(), public.media_save_latest(text,text,timestamptz,text,text) to service_role;
