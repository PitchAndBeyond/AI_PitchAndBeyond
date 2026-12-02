// Public, read-only: the video for the Media page's "Latest Interview".
// Automatic mode: the newest FULL-LENGTH upload of the channel, read from YouTube's free public RSS feed of the
// channel's long-form uploads (playlist "UULF…": Shorts and live streams excluded). No API key, no paid service.
// The result is cached in platform_settings.media_latest_video and re-checked at most once an hour (failed attempts
// back off 10 minutes), so visitors never cause more than a trickle of requests to YouTube.
// Manual mode, or when YouTube can't be reached: the admin-chosen fallback video (or the last video found).
import { admin } from "../_shared/http.ts";

// This endpoint only returns PUBLIC data (a video ID and title; the same values anyone can read from
// public_settings) and needs no login or cookies, so any origin may read it. It deliberately does NOT depend on the
// ALLOWED_ORIGINS secret used by the form endpoints: with that secret unset, browsers blocked every call (no
// Access-Control-Allow-Origin header), the cache never filled and the Media page showed no video.
export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const json = (_req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } });

export const CHECK_EVERY_MS = 60 * 60 * 1000;
export const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL = /^UC[A-Za-z0-9_-]{22}$/;
const UA = { "user-agent": "Mozilla/5.0 (compatible; AIPitchAndBeyond/1.0; +https://ai-pitchandbeyond.pages.dev)",
             "cookie": "SOCS=CAI; CONSENT=YES+1" };

type Row = Record<string, any>;
export type Video = { video_id: string; title: string; published_at?: string | null };
export interface LatestVideoDeps { db: () => { rpc: (n: string, a?: Row) => PromiseLike<{ data: any; error: any }> }; fetch: typeof fetch; now: () => number }
export const defaultLatestVideoDeps: LatestVideoDeps = { db: admin, fetch: (...a) => fetch(...a), now: () => Date.now() };

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

// Entries of a YouTube Atom feed, newest first.
export function parseFeed(xml: string): Video[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => {
    const e = m[1];
    return { video_id: (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] ?? "",
             title: decode((e.match(/<title>([^<]*)<\/title>/) || [])[1] ?? "").trim(),
             published_at: (e.match(/<published>([^<]+)<\/published>/) || [])[1] ?? null };
  }).filter(v => ID.test(v.video_id));
}

// Channel ID from the handle page (only needed if no channel ID is configured).
async function channelFromHandle(deps: LatestVideoDeps, handle: string): Promise<string | null> {
  if (!/^@[A-Za-z0-9._-]{3,100}$/.test(handle)) return null;
  const r = await deps.fetch(`https://www.youtube.com/${handle}`, { headers: UA });
  if (!r.ok) return null;
  const html = await r.text();
  const id = (html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/) || html.match(/channel\/(UC[A-Za-z0-9_-]{22})/) || [])[1];
  return id && CHANNEL.test(id) ? id : null;
}

export const VIDEO_COUNT = 3;
const newestFirst = (a: Video, b: Video) => Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? "") || 0;

// Newest full-length videos (up to VIDEO_COUNT), newest first. Primary: the long-form uploads playlist feed (Shorts
// and live streams excluded by YouTube). Backup (if YouTube stops serving that playlist): the channel feed, skipping
// Shorts (a Short answers 200 at /shorts/<id>; other videos redirect).
export async function newestFullLengthVideos(deps: LatestVideoDeps, channelId: string, count = VIDEO_COUNT): Promise<Video[]> {
  const r = await deps.fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${channelId.slice(2)}`, { headers: UA });
  if (r.ok) {
    const list = parseFeed(await r.text()).sort(newestFirst).slice(0, count);
    if (list.length) return list;
  }
  const c = await deps.fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: UA });
  if (!c.ok) throw new Error(`feed answered ${c.status}`);
  const found: Video[] = [];
  for (const v of parseFeed(await c.text()).sort(newestFirst)) {   // the channel feed lists the ~15 newest uploads
    const s = await deps.fetch(`https://www.youtube.com/shorts/${v.video_id}`, { headers: UA, redirect: "manual" });
    if (s.status !== 200) found.push(v);   // not a Short
    if (found.length >= count) break;
  }
  if (!found.length) throw new Error("no full-length video found");
  return found;
}
// Kept for callers that need only the newest one.
export const newestFullLengthVideo = async (deps: LatestVideoDeps, channelId: string) => (await newestFullLengthVideos(deps, channelId, 1))[0];

// Title for a fallback video without one (free oEmbed, no key). Best effort.
async function oembedTitle(deps: LatestVideoDeps, id: string): Promise<string> {
  try {
    const r = await deps.fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { headers: UA });
    return r.ok ? String((await r.json())?.title ?? "").slice(0, 300) : "";
  } catch { return ""; }
}

export function latestVideoHandler(deps: LatestVideoDeps = defaultLatestVideoDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST" && req.method !== "GET") return json(req, { error: "Method not allowed" }, 405);
    const db = deps.db();
    const { data: state, error } = await db.rpc("media_video_state");
    if (error || !state) { console.error("media_video_state", error); return json(req, { error: "Video settings unavailable" }, 503); }
    const config: Row = state.config ?? {}, cache: Row = state.cache ?? {};
    const fallback = async () => {
      if (config.fallback_video_id && ID.test(config.fallback_video_id))
        return { video_id: config.fallback_video_id, title: config.fallback_title || await oembedTitle(deps, config.fallback_video_id), source: "fallback" };
      if (cache.video_id && ID.test(cache.video_id)) return { video_id: cache.video_id, title: cache.title ?? "", source: "cache" };
      return null;
    };
    // Response: the newest video's fields at the top level (compatibility) + "videos": up to 3, newest first.
    const reply = (v: Row | null, videos?: Video[]) => v
      ? json(req, { ok: true, ...v, videos: (videos?.length ? videos : [{ video_id: v.video_id, title: v.title ?? "", published_at: v.published_at ?? null }]).slice(0, VIDEO_COUNT) })
      : json(req, { ok: false, error: "No video available", videos: [] }, 404);
    const cachedList = (): Video[] => (Array.isArray(cache.videos) ? cache.videos : cache.video_id ? [cache] : [])
      .filter((x: Row) => ID.test(x?.video_id ?? "")).map((x: Row) => ({ video_id: x.video_id, title: x.title ?? "", published_at: x.published_at ?? null }))
      .slice(0, VIDEO_COUNT);
    const fromCache = (source: string) => { const l = cachedList(); return l.length ? reply({ ...l[0], source }, l) : null; };

    if (config.mode === "manual") return reply(await fallback());
    const age = (k: string) => cache[k] ? deps.now() - Date.parse(cache[k]) : Infinity;
    // A cache written before the three-video list existed (no "videos") is outdated: re-check YouTube now.
    if (cache.video_id && Array.isArray(cache.videos) && age("checked_at") < CHECK_EVERY_MS) return fromCache("auto")!;
    if (age("last_attempt_at") < RETRY_AFTER_FAILURE_MS) {   // recent failure: don't hammer YouTube
      return fromCache("cache") ?? reply(await fallback());
    }
    try {
      const channel = CHANNEL.test(config.channel_id ?? "") ? config.channel_id
        : CHANNEL.test(cache.channel_id ?? "") ? cache.channel_id : await channelFromHandle(deps, config.channel_handle ?? "");
      if (!channel) throw new Error("channel not found");
      const list = await newestFullLengthVideos(deps, channel);
      const v = list[0];
      await db.rpc("media_save_latest", { p_video_id: v.video_id, p_title: v.title, p_published_at: v.published_at ?? null,
        p_channel_id: channel, p_videos: list });
      return reply({ ...v, source: "auto" }, list);
    } catch (e) {
      console.error("latest-video", e);
      await db.rpc("media_save_latest", { p_video_id: null, p_title: null, p_published_at: null, p_channel_id: null, p_error: String(e).slice(0, 300) });
      return fromCache("cache") ?? reply(await fallback());
    }
  };
}
