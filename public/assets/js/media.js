// Media page: "Latest Interview". Shows the newest full-length video from the YouTube channel (found server-side by
// the latest-video Edge Function from YouTube's free public feed, Shorts excluded; no API key anywhere), or the
// admin's fallback video (Admin → Media). Privacy-enhanced embed (youtube-nocookie.com), no autoplay, 16:9.
import { callFunction, getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { esc } from "./util.js";

const box = document.getElementById("latest-video");
const ID = /^[A-Za-z0-9_-]{11}$/;
const FRESH_MS = 60 * 60 * 1000;   // same as the Edge Function's re-check interval
const channelUrl = () => /^https:\/\//.test(SITE.social.youtube || "") ? SITE.social.youtube : "https://www.youtube.com/@ai.businessmindset";

export function videoHtml(v){
  const title = String(v.title || "").trim() || "Latest interview";
  return `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${v.video_id}?rel=0&playsinline=1" title="${esc(title)}"
      loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen
      referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
    <h3 class="video__title">${esc(title)}</h3>
    <p class="muted video__alt">Video not loading? <a href="https://www.youtube.com/watch?v=${v.video_id}" target="_blank" rel="noopener noreferrer">Watch it on YouTube<span class="sr-only"> (opens in a new tab)</span></a>.</p>`;
}
const show = v => { if (v && ID.test(v.video_id || "")) { box.innerHTML = videoHtml(v); return true; } return false; };
const unavailable = () => {
  box.innerHTML = `<p class="muted">The latest interview can't be shown here right now. <a href="${esc(channelUrl())}" target="_blank" rel="noopener noreferrer">Watch our interviews on YouTube<span class="sr-only"> (opens in a new tab)</span></a>.</p>`;
};
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);

async function main(){
  if (!isConfigured()) return show(SITE.media?.defaultVideo) || unavailable();
  const c = await getClient();
  const { data } = await c.from("public_settings").select("key,value");   // small public table (no secrets)
  const get = k => (data || []).find(r => r.key === k)?.value || {};
  const config = get("media_video"), cache = get("media_latest_video");
  const fallback = ID.test(config.fallback_video_id || "") ? { video_id: config.fallback_video_id, title: config.fallback_title } : null;
  // Admin override: always this video.
  if (config.mode === "manual" && fallback) return show(fallback);
  // Show the best video we already know straight away (last video found, else the default/fallback video)…
  const known = ID.test(cache.video_id || "") ? cache : fallback || SITE.media?.defaultVideo;
  const shown = show(known);
  // …then, if that information is over an hour old, ask the server for the newest full-length upload.
  const fresh = cache.checked_at && Date.now() - Date.parse(cache.checked_at) < FRESH_MS;
  if (fresh && shown) return;
  try {
    const v = await withTimeout(callFunction("latest-video", {}), 8000);
    if (ID.test(v?.video_id || "") && v.video_id !== known?.video_id) show(v);
    else if (!shown && !show(v)) unavailable();
  } catch {
    if (!shown) unavailable();
  }
}
main().catch(() => show(SITE.media?.defaultVideo) || unavailable());
