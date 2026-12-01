-- Media page: default video so visitors can always watch something, even before the first automatic check.
-- The latest full-length interview on @ai.businessmindset (verified on 1 December 2026 from YouTube's public feed of
-- the channel's long-form uploads; the newer upload that day was a Short and is excluded):
--   "Can AI Grade Better Than Teachers? | The Future of Education w/ Jack Tran - Co-founder of GraideMind" (iFRvtWEwZfY)
-- Only fills empty values: an admin's own fallback video and an already-found latest video are never overwritten.
update public.platform_settings
set value = value || jsonb_build_object('fallback_video_id', 'iFRvtWEwZfY',
      'fallback_title', 'Can AI Grade Better Than Teachers? | The Future of Education w/ Jack Tran - Co-founder of GraideMind'),
    updated_at = now()
where key = 'media_video' and coalesce(value->>'fallback_video_id', '') = '';

-- Last successfully retrieved video (persistent): seed it if nothing was found yet. No checked_at, so the
-- latest-video function still looks for a newer full-length video on the next visit.
update public.platform_settings
set value = jsonb_build_object('video_id', 'iFRvtWEwZfY',
      'title', 'Can AI Grade Better Than Teachers? | The Future of Education w/ Jack Tran - Co-founder of GraideMind',
      'published_at', '2026-11-30T16:45:23+00:00', 'channel_id', 'UCLmwQ_JmL9Q-n2Da4Z10_6w'),
    updated_at = now()
where key = 'media_latest_video' and coalesce(value->>'video_id', '') = '';
