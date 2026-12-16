// Affiliate referral links (?ref=CODE). The visit is counted when the link opens, but nothing is stored on the device
// unless the visitor allows it: only then the server issues a token, kept for 15 days in a first-party cookie.
// First referral wins: a valid cookie is never replaced. The server re-checks the token (real click, within 15 days,
// active affiliate, not the affiliate's own purchase) whenever it is used; the cookie alone proves nothing.
import { callFunction, isConfigured } from "./supabase.js";

const COOKIE = "aipb_ref";
const CODE = /^[A-Za-z0-9]{10}$/;
const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
const DECLINED = "aipb_ref_declined";

export function refToken(){
  const m = document.cookie.match(/(?:^|;\s*)aipb_ref=([^;]+)/);
  return m && TOKEN.test(m[1]) ? m[1] : null;
}
function setCookie(token, expiresAt){
  const secs = Math.max(0, Math.min(15 * 86400, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)));
  if (!secs || !TOKEN.test(token)) return;
  document.cookie = `${COOKIE}=${token}; Max-Age=${secs}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}
const session = {
  get: k => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} },
};

function prompt(root, code){
  const box = document.createElement("section");
  box.className = "ref-consent";
  box.setAttribute("aria-label", "Referral cookie");
  box.innerHTML = `<p><strong>You followed a referral link.</strong> May we keep a cookie for 15 days so the AI Pitch &amp; Beyond
    affiliate who shared it gets credit if you buy a ticket? It isn't used for advertising or to follow you on other sites.
    <a href="${root}privacy.html#cookies">How we use it</a></p>
    <div class="ref-consent__actions">
      <button type="button" class="btn btn--primary btn--small" data-ref-allow>Allow referral cookie</button>
      <button type="button" class="btn btn--ghost btn--small" data-ref-decline>No thanks</button>
    </div>
    <p class="ref-consent__msg" role="status" aria-live="polite" hidden></p>`;
  document.body.append(box);
  const msg = box.querySelector(".ref-consent__msg");
  const done = text => {
    box.querySelectorAll("button").forEach(b => b.remove());
    msg.textContent = text; msg.hidden = false;
    setTimeout(() => box.remove(), 2500);
  };
  box.querySelector("[data-ref-allow]").addEventListener("click", async () => {
    try {
      const r = await callFunction("affiliate-click", { ref: code, consent: true });
      if (r?.valid && r.token) { setCookie(r.token, r.expires_at); done("Thanks. The referral is saved for 15 days."); }
      else done("This referral link is no longer active. You can keep browsing as normal.");
    } catch { done("We couldn't save the referral. You can keep browsing as normal."); }
  });
  box.querySelector("[data-ref-decline]").addEventListener("click", () => {
    session.set(DECLINED, "1");
    done("No cookie was set.");
  });
}

export function initReferral(root = ""){
  const url = new URL(location.href);
  const code = url.searchParams.get("ref");
  if (code === null) return;
  // Keep the address bar clean (and stop the code being shared onwards by copy-paste).
  url.searchParams.delete("ref");
  history.replaceState(history.state, "", url.pathname + (url.search || "") + url.hash);
  if (!CODE.test(code) || !isConfigured()) return;
  // Count the visit (no cookie, no device storage). A later "Allow" upgrades this same visit on the server.
  const counted = callFunction("affiliate-click", { ref: code, consent: false }).catch(() => null);
  if (refToken() || session.get(DECLINED)) return;   // first referral wins; a "No thanks" lasts for this visit
  counted.then(r => { if (r?.valid) prompt(root, code); });
}
