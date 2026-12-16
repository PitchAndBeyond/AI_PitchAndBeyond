// Signs a signed-in person out after 30 minutes without using the site (any tab). Activity is a click, tap, key,
// scroll or mouse movement, or a door check-in; the time of the last one is shared by every tab through localStorage
// (aipb_last_active), so reading in one tab keeps the others signed in. The check also runs when a tab becomes
// visible again (timers sleep in background tabs and on phones), and on page load, so opening the site after a long
// break signs the old session out before it's used. Sign-out uses scope "local": it ends this browser's session
// (Supabase revokes its refresh token) without signing the person out on their other devices.
import { getClient, isConfigured } from "./supabase.js";

export const IDLE_MS = 30 * 60 * 1000;
const KEY = "aipb_last_active";
const WRITE_EVERY = 15 * 1000;     // at most one localStorage write per 15 s while active
const CHECK_EVERY = 30 * 1000;

const store = {
  get(){ try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } },
  set(v){ try { localStorage.setItem(KEY, String(v)); } catch {} },
};
let lastWrite = 0;
export function markActive(){
  const now = Date.now();
  if (now - lastWrite < WRITE_EVERY) return;
  lastWrite = now; store.set(now);
}
export const idleFor = () => { const t = store.get(); return t ? Date.now() - t : 0; };

// A sign-in that is happening right now (email confirmation, password reset or invitation link, LinkedIn return)
// counts as activity: read the URL before the Supabase client consumes it.
if (/(^|[#&])(access_token|error_description)=|type=(recovery|invite|signup|magiclink)/.test(location.hash)
    || /[?&]code=/.test(location.search)) { lastWrite = 0; markActive(); }

let expiring = false;
async function expire(c, root){
  if (expiring) return;
  expiring = true;
  try { await c.auth.signOut({ scope: "local" }); } catch {}
  let path = location.pathname.slice(new URL(root || "./", location.href).pathname.length);
  if (path === "" || path.endsWith("/")) path += "index.html";
  const page = /\.html$/.test(path) ? path : `${path}.html`;
  const next = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.html$/.test(page) && page !== "login.html"
    ? page + (/^\?e=[a-z0-9-]{1,120}$/.test(location.search) ? location.search : "") : "";
  location.replace(`${root}login.html?expired=1${next ? `&next=${encodeURIComponent(next)}` : ""}`);
}

export async function initIdleSignOut(root = ""){
  if (!isConfigured()) return;
  const c = await getClient(); if (!c) return;
  const check = async () => {
    const { data } = await c.auth.getSession().catch(() => ({ data: {} }));
    if (!data?.session) return;
    const last = store.get();
    if (!last) { lastWrite = 0; markActive(); return; }   // first visit since this feature: start counting now
    if (Date.now() - last >= IDLE_MS) await expire(c, root);
  };
  await check();          // before this page load counts as activity
  if (expiring) return;
  markActive();
  for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"])
    addEventListener(ev, markActive, { passive: true, capture: true });
  setInterval(check, CHECK_EVERY);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
  addEventListener("pageshow", check);
  addEventListener("focus", check);
  // Another tab signed out (idle or "Sign out"): leave pages that show account data.
  c.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT" && !expiring && idleFor() >= IDLE_MS) { expiring = true; location.replace(`${root}login.html?expired=1`); }
  });
}
