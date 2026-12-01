-- Media page: "Latest Interviews" — the three most recent full-length videos (was one).
-- media_latest_video keeps its single-video fields (video_id, title, published_at: the newest video, so older code and
-- the admin page keep working) and gains "videos": up to 3 entries {video_id, title, published_at}, newest first.
-- The last successful list is kept when a later check fails (persistent fallback).

drop function public.media_save_latest(text, text, timestamptz, text, text);
create function public.media_save_latest(p_video_id text, p_title text, p_published_at timestamptz,
  p_channel_id text, p_error text default null, p_videos jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb := coalesce((select value from public.platform_settings where key = 'media_latest_video'), '{}'::jsonb);
        nv jsonb; list jsonb;
begin
  if p_video_id is not null and p_video_id !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'bad video id' using errcode = '22023'; end if;
  if p_channel_id is not null and p_channel_id !~ '^UC[A-Za-z0-9_-]{22}$' then raise exception 'bad channel id' using errcode = '22023'; end if;
  if p_video_id is null then   -- failed attempt: keep the last good video(s), remember when
    nv := cur || jsonb_build_object('last_attempt_at', now(), 'last_error', left(coalesce(p_error, 'unknown error'), 300));
  else
    -- Validated, de-duplicated, newest first, at most 3. The single video is always part of the list.
    select coalesce(jsonb_agg(jsonb_build_object('video_id', v.id, 'title', v.title, 'published_at', v.pub) order by v.pub desc nulls last, v.ord), '[]')
      into list
    from (select distinct on (x.id) x.id, x.title, x.pub, x.ord
          from (select e->>'video_id' id, left(regexp_replace(coalesce(e->>'title', ''), '[[:cntrl:]]', ' ', 'g'), 300) title,
                       (e->>'published_at')::timestamptz pub, o ord
                from jsonb_array_elements(coalesce(p_videos, '[]'::jsonb)) with ordinality as t(e, o)
                union all select p_video_id, left(regexp_replace(coalesce(p_title, ''), '[[:cntrl:]]', ' ', 'g'), 300), p_published_at, 0) x
          where x.id ~ '^[A-Za-z0-9_-]{11}$'
          order by x.id, x.ord) v;
    select coalesce(jsonb_agg(e order by o), '[]') into list from jsonb_array_elements(list) with ordinality t(e, o) where o <= 3;
    nv := jsonb_build_object('video_id', list->0->>'video_id', 'title', list->0->>'title', 'published_at', list->0->'published_at',
      'videos', list, 'channel_id', coalesce(p_channel_id, cur->>'channel_id'), 'checked_at', now(), 'last_attempt_at', now());
  end if;
  insert into public.platform_settings (key, value, is_public) values ('media_latest_video', nv, true)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return nv;
end $$;
revoke all on function public.media_save_latest(text,text,timestamptz,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.media_save_latest(text,text,timestamptz,text,text,jsonb) to service_role;

-- Seed the list with the three latest full-length interviews (checked 1 December 2026 in YouTube's public feed of the
-- channel's long-form uploads) only if no list exists yet. No checked_at: the function still looks for newer uploads.
update public.platform_settings
set value = (value - 'checked_at') || jsonb_build_object('videos', jsonb_build_array(
      jsonb_build_object('video_id', 'iFRvtWEwZfY', 'published_at', '2026-11-30T16:45:23+00:00',
        'title', 'Can AI Grade Better Than Teachers? | The Future of Education w/ Jack Tran - Co-founder of GraideMind'),
      jsonb_build_object('video_id', 'sa6hGksnxlU', 'published_at', '2026-11-16T17:00:32+00:00',
        'title', 'AGENCY BEFORE AGENTS | Why Human Agency Matters More Than AI Agents | Thena Founder Priya'),
      jsonb_build_object('video_id', 'N2japLcXHxo', 'published_at', '2026-11-03T16:45:20+00:00',
        'title', 'Building, Investing & Winning in the AI Era | Paul Rios on Startup Success'))),
    updated_at = now()
where key = 'media_latest_video' and not (value ? 'videos');
