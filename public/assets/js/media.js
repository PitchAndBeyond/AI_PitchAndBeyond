// Media page: "Latest Interviews". Shows the three newest full-length videos from the YouTube channel (found
// server-side by the latest-video Edge Function from YouTube's free public feed, Shorts excluded; no API key anywhere),
// newest first and largest; or the admin's chosen video (Admin → Media). Privacy-enhanced embeds (youtube-nocookie.com),
// lazy-loaded, never autoplay, 16:9. Fewer than three videos → only those are shown (no placeholders).
import { callFunction, getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { esc } from "./util.js";

const box = document.getElementById("latest-video");
const ID = /^[A-Za-z0-9_-]{11}$/;
const FRESH_MS = 60 * 60 * 1000;   // same as the Edge Function's re-check interval
const channelUrl = () => /^https:\/\//.test(SITE.social.youtube || "") ? SITE.social.youtube : "https://www.youtube.com/@ai.businessmindset";

export const MAX_VIDEOS = 3;
export function videoHtml(v, { featured = false } = {}){
  const title = String(v.title || "").trim() || "Latest interview";
  return `<article class="video-item${featured ? " video-item--featured" : ""}">
    <div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${v.video_id}?rel=0&playsinline=1" title="${esc(title)}"
      loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen
      referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
    <h3 class="video__title">${esc(title)}</h3>
    ${featured ? `<p class="muted video__alt">Video not loading? <a href="https://www.youtube.com/watch?v=${v.video_id}" target="_blank" rel="noopener noreferrer">Watch it on YouTube<span class="sr-only"> (opens in a new tab)</span></a>.</p>` : ""}
  </article>`;
}
// Valid videos from a cache/function answer ({videos:[…]} or an older single-video object), newest first, max 3.
export function videoList(o){
  const raw = Array.isArray(o?.videos) && o.videos.length ? o.videos : o?.video_id ? [o] : [];
  const seen = new Set();
  return raw.filter(v => ID.test(v?.video_id || "") && !seen.has(v.video_id) && seen.add(v.video_id)).slice(0, MAX_VIDEOS);
}
const show = o => {
  const list = videoList(o);
  if (!list.length) return false;
  const [first, ...rest] = list;
  box.innerHTML = videoHtml(first, { featured: true }) +
    (rest.length ? `<div class="video-grid">${rest.map(v => videoHtml(v)).join("")}</div>` : "");
  box.dataset.ids = list.map(v => v.video_id).join(",");
  return true;
};
const unavailable = () => {
  box.innerHTML = `<p class="muted">The latest interviews can't be shown here right now. <a href="${esc(channelUrl())}" target="_blank" rel="noopener noreferrer">Watch our interviews on YouTube<span class="sr-only"> (opens in a new tab)</span></a>.</p>`;
};
// "View All Interviews on YouTube": the channel's Videos tab, from the central social settings.
document.querySelectorAll("[data-social-videos]").forEach(a => { a.href = `${channelUrl().replace(/\/+$/, "")}/videos`; });
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);

async function main(){
  const defaults = { videos: SITE.media?.defaultVideos };
  if (!isConfigured()) return show(defaults) || unavailable();
  const c = await getClient();
  const { data } = await c.from("public_settings").select("key,value");   // small public table (no secrets)
  const get = k => (data || []).find(r => r.key === k)?.value || {};
  const config = get("media_video"), cache = get("media_latest_video");
  const fallback = ID.test(config.fallback_video_id || "") ? { video_id: config.fallback_video_id, title: config.fallback_title } : null;
  // Admin override: always this video.
  if (config.mode === "manual" && fallback) return show(fallback);
  // Show the best videos we already know straight away (last list found, else the fallback / built-in defaults)…
  const known = videoList(cache).length ? cache : fallback || defaults;
  const shown = show(known);
  // …then, if that information is over an hour old, ask the server for the newest full-length uploads.
  // A cache from before the three-video list (no "videos") counts as outdated, so the server is asked for the list.
  const fresh = Array.isArray(cache.videos) && cache.checked_at && Date.now() - Date.parse(cache.checked_at) < FRESH_MS;
  if (fresh && shown) return;
  try {
    const v = await withTimeout(callFunction("latest-video", {}), 8000);
    const ids = videoList(v).map(x => x.video_id).join(",");
    if (ids && ids !== box.dataset.ids) show(v);
    else if (!shown && !show(v)) unavailable();
  } catch {
    if (!shown) unavailable();
  }
}
main().catch(() => show({ videos: SITE.media?.defaultVideos }) || unavailable());
