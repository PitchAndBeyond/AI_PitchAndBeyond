// Media page settings: featured video mode, fallback video, channel ID. Saved with admin_update_media_video
// (admin + MFA, audited; it validates the link and refuses Shorts). The page re-checks YouTube after each save.
import { $, esc, guard, say, when } from "./admin-common.js";

const c = await guard("admin", "admin/media.html");
const f = $("media-form"), msg = f.querySelector(".form-msg");
const note = (kind, text) => { msg.dataset.kind = kind; msg.textContent = text; msg.hidden = false; };
const watch = id => id ? `https://www.youtube.com/watch?v=${id}` : "";

async function load(){
  const { data, error } = await c.from("platform_settings").select("key,value");
  if (error) { say("error", error.message); return; }
  const get = k => (data || []).find(r => r.key === k)?.value || {};
  const cfg = get("media_video"), cache = get("media_latest_video");
  f.mode.value = cfg.mode === "manual" ? "manual" : "auto";
  f.fallback_url.value = watch(cfg.fallback_video_id); f.fallback_title.value = cfg.fallback_title || "";
  f.channel_id.value = cfg.channel_id || "";
  $("media-state").innerHTML = [
    ["Showing now", cfg.mode === "manual" ? (cfg.fallback_title || cfg.fallback_video_id || "—")
        : (Array.isArray(cache.videos) && cache.videos.length ? cache.videos.map((v, i) => `${i + 1}. ${v.title || v.video_id}`).join("  ") : cache.title || "Not checked yet"),
      cfg.mode === "manual" ? "Fallback video (chosen)" : cache.video_id ? "Newest full-length videos, newest first" : "Checked on the next page view"],
    ["Last checked", cache.checked_at ? when(cache.checked_at) : "—", cache.last_error && cache.last_attempt_at !== cache.checked_at ? `Last attempt failed: ${cache.last_error}` : ""],
  ].map(([k, v, s]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}<small>${esc(s)}</small></dd></div>`).join("");
}

if (c) {
  $("admin-status").hidden = true; $("app").hidden = false;
  await load();
  f.addEventListener("submit", async e => {
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
    const { error } = await c.rpc("admin_update_media_video", { p_mode: f.mode.value, p_fallback_url: f.fallback_url.value.trim() || null,
      p_fallback_title: f.fallback_title.value || null, p_channel_id: f.channel_id.value.trim() || null });
    btn.disabled = false;
    if (error) return note("error", error.message);
    note("ok", "Saved. The Media page checks YouTube again on its next visit.");
    await load();
  });
}
