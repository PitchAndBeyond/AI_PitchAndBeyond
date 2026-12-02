// Shared by the VIP pages (vip.html, dashboard.html, network.html, admin/vip.html).
// Everything dynamic goes through esc(). The database re-validates every value (vip_join / vip_update_profile).
import { getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { esc } from "./util.js";

// Fallback lists (preview mode). Mirrors migration 20261201000015; the database list is admin-managed.
export const FALLBACK_CATEGORIES = {
  seeking: [["investors","Investors"],["cofounders","Co-founders"],["business_partners","Business partners"],["mentors_advisors","Mentors and advisors"],
    ["customers","Potential customers"],["startup_founders","Startup founders"],["ai_tech_experts","AI and technology experts"],
    ["marketing_professionals","Marketing professionals"],["career_opportunities","Career opportunities"],["industry_experts","Industry experts"],["other","Other"]],
  offering: [["mentorship","Mentorship"],["investment","Investment"],["introductions","Professional introductions"],["ai_technical","AI and technical expertise"],
    ["software_development","Software development"],["product_development","Product development"],["marketing_branding","Marketing and branding"],
    ["sales_bizdev","Sales and business development"],["fundraising_guidance","Fundraising guidance"],["financial_expertise","Financial expertise"],
    ["legal_expertise","Legal expertise"],["operations","Operations and process optimization"],["career_guidance","Career guidance"],
    ["industry_expertise","Industry expertise"],["other","Other"]],
};

let cache = null;
export async function loadCategories(){
  if (cache) return cache;
  const out = { seeking: FALLBACK_CATEGORIES.seeking.map(([key, label]) => ({ key, label })),
                offering: FALLBACK_CATEGORIES.offering.map(([key, label]) => ({ key, label })) };
  if (isConfigured()) {
    const c = await getClient();
    const { data } = await c.from("network_categories").select("kind,key,label,position,is_active").eq("is_active", true).order("position");
    if (data?.length) { out.seeking = data.filter(d => d.kind === "seeking"); out.offering = data.filter(d => d.kind === "offering"); }
  }
  out.label = (kind, key) => (out[kind].find(c => c.key === key) || {}).label || key.replace(/_/g, " ");
  return (cache = out);
}

// Tag picker: real checkboxes (keyboard + screen reader friendly), styled as chips.
export function tagPicker(name, list, selected = []){
  return `<div class="tags">${list.map(c => `<label class="tag"><input type="checkbox" name="${esc(name)}" value="${esc(c.key)}" data-list${selected.includes(c.key) ? " checked" : ""}><span>${esc(c.label)}</span></label>`).join("")}</div>`;
}
export const checkedValues = (form, name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value);

// Personal LinkedIn profile URL (linkedin.com/in/…). Same rule as the database; the server normalises it.
export const LINKEDIN_RE = /^(https?:\/\/)?([a-z]{2,3}\.)?(www\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]{3,100}\/?([?#].*)?$/i;
export const validLinkedIn = u => LINKEDIN_RE.test(String(u || "").trim());

export const initials = name => String(name || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";

// Promotional terms from public settings (admin-configurable). Fallback = launch terms.
export async function vipOffer(){
  const base = { until: SITE.vip.complimentaryUntil, price_cents: SITE.vip.monthlyPriceCents, timezone: SITE.vip.timezone };
  if (!isConfigured()) return base;
  const c = await getClient();
  const { data } = await c.from("public_settings").select("value").eq("key", "vip_offer").maybeSingle();
  return { until: data?.value?.complimentary_until || base.until, price_cents: data?.value?.monthly_price_cents ?? base.price_cents,
           timezone: data?.value?.timezone || base.timezone };
}
export const untilLabel = ymd => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export const priceLabel = cents => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
// Fill [data-vip-until] / [data-vip-price] placeholders in static copy.
export async function fillOfferText(root = document){
  const o = await vipOffer();
  root.querySelectorAll("[data-vip-until]").forEach(el => { el.textContent = untilLabel(o.until); });
  root.querySelectorAll("[data-vip-price]").forEach(el => { el.textContent = priceLabel(o.price_cents); });
  return o;
}

// LinkedIn photos come only from the database (the member's LinkedIn identity); this check is a second guard.
export const safePhoto = u => typeof u === "string" && /^https:\/\/media\.licdn\.com\/[^\s"'<>]+$/.test(u) ? u : "";
// Uploaded photos live in a PRIVATE bucket: cards render initials with data-photo-path, then hydratePhotos() swaps in
// short-lived signed URLs (Storage checks that the viewer may browse the directory).
export const PHOTO_PATH = /^[0-9a-f-]{36}\/[a-z0-9-]{1,60}\.(jpg|png|webp)$/;
export function avatar(name, photoUrl, photoPath){
  const ini = initials(name), src = safePhoto(photoUrl);
  if (src) return `<img class="avatar avatar--photo" src="${esc(src)}" alt="" width="48" height="48" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-initials="${esc(ini)}">`;
  return `<span class="avatar" aria-hidden="true"${PHOTO_PATH.test(photoPath || "") ? ` data-photo-path="${esc(photoPath)}"` : ""}>${esc(ini)}</span>`;
}
export async function hydratePhotos(c, root = document){
  const spans = [...root.querySelectorAll(".avatar[data-photo-path]")];
  if (!c || !spans.length) return;
  const paths = [...new Set(spans.map(el => el.dataset.photoPath))];
  const { data } = await c.storage.from("member-photos").createSignedUrls(paths, 3600).catch(() => ({ data: null }));
  const url = Object.fromEntries((data || []).filter(d => d.signedUrl).map(d => [d.path, d.signedUrl]));
  const base = `${SITE.supabase.url}/storage/v1/object/sign/member-photos/`;
  for (const el of spans) {
    const u = url[el.dataset.photoPath];
    if (!u || !u.startsWith(base)) continue;   // initials stay
    const img = document.createElement("img");
    img.className = "avatar avatar--photo"; img.alt = ""; img.width = 48; img.height = 48; img.loading = "lazy";
    img.dataset.initials = el.textContent; img.src = u;
    if (el.id) img.id = el.id;   // keep hooks (e.g. the dashboard preview)
    el.replaceWith(img);
  }
}
// LinkedIn photo links can expire or be blocked: fall back to initials (one listener for every page using cards).
document.addEventListener("error", e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("avatar--photo")) return;
  const span = document.createElement("span");
  span.className = "avatar"; span.setAttribute("aria-hidden", "true"); span.textContent = img.dataset.initials || "?";
  img.replaceWith(span);
}, true);

// One member card. Only public networking fields; LinkedIn opens in a new tab. Headline sits directly under the name.
// One member card: photo or initials, name, headline, looking for, can help with, Connect on LinkedIn, and a discreet
// "…" menu with Report member (not on your own card).
export function memberCard(m, cats, extra = ""){
  const tags = (kind, keys) => (keys || []).map(k => `<li>${esc(cats.label(kind, k))}</li>`).join("");
  const menu = m.is_me || !m.id ? "" : `<details class="member__menu">
      <summary aria-label="More options for ${esc(m.full_name)}"><span aria-hidden="true">⋯</span></summary>
      <div class="member__menu-panel"><button type="button" class="linklike" data-report="${esc(m.id)}" data-name="${esc(m.full_name)}">Report member</button></div>
    </details>`;
  return `<article class="member" aria-label="${esc(m.full_name)}">
    <div class="member__head">${avatar(m.full_name, m.photo_url, m.photo_path)}
      <div class="member__who"><h3 class="member__name">${esc(m.full_name)}${m.is_me ? ' <span class="status">You</span>' : ""}</h3>
      ${m.headline ? `<p class="member__headline">${esc(m.headline)}</p>` : ""}</div>${menu}</div>
    ${extra}
    <div class="member__tags"><p class="member__label">Looking for</p><ul class="taglist">${tags("seeking", m.seeking)}</ul></div>
    <div class="member__tags"><p class="member__label">Can help with</p><ul class="taglist taglist--gold">${tags("offering", m.offering)}</ul></div>
    <a class="btn btn--ghost member__cta" href="${esc(m.linkedin_url)}" target="_blank" rel="noopener noreferrer nofollow">Connect on LinkedIn<span class="sr-only"> with ${esc(m.full_name)} (opens in a new tab)</span></a>
  </article>`;
}

// Why a member was suggested (Smart Connections). "attending" is set by the database only when BOTH members opted in
// to event matching and are going to the same upcoming Beyond Connections event.
export function suggestionWhy(m, cats){
  const parts = [
    m.attending ? `Also going to ${esc(m.attending)}` : "",
    m.they_offer?.length ? `Can help with ${m.they_offer.map(k => esc(cats.label("offering", k))).join(", ")}` : "",
    m.they_want?.length ? `Looking for ${m.they_want.map(k => esc(cats.label("offering", k))).join(", ")}, which you offer` : ""];
  return `<p class="member__why">${parts.filter(Boolean).join(" · ")}</p>`;
}

// ---------- Report member (confidential; reviewed by administrators) ----------
export const REPORT_REASONS = [["spam", "Spam or unsolicited sales messages"], ["harassment", "Harassment or inappropriate behavior"],
  ["fake", "Fake profile or scam"], ["other", "Other"]];
let reportDialog = null;
function dialog(){
  if (reportDialog) return reportDialog;
  reportDialog = document.createElement("dialog");
  reportDialog.className = "report-dialog"; reportDialog.setAttribute("aria-labelledby", "report-h");
  reportDialog.innerHTML = `<form class="form" method="dialog" novalidate>
      <h2 id="report-h" class="dash-h">Report <span data-who></span></h2>
      <p class="muted">Reports are confidential. Only our administrators see them, and the member isn't told who reported them.</p>
      <fieldset><legend>Reason</legend>${REPORT_REASONS.map(([k, l], i) =>
        `<label class="check"><input type="radio" name="reason" value="${k}"${i === 0 ? " required" : ""}> ${esc(l)}</label>`).join("")}</fieldset>
      <div class="field"><label for="report-details">What happened? <span class="hint">(optional, up to 500 characters)</span></label><textarea id="report-details" name="details" maxlength="500" rows="3"></textarea></div>
      <div class="actions"><button class="btn btn--primary" type="submit" value="send">Send report</button><button class="btn btn--ghost" type="button" data-cancel>Cancel</button></div>
      <p class="form-msg" role="status" aria-live="polite" hidden></p>
    </form>`;
  document.body.append(reportDialog);
  return reportDialog;
}
export function wireReports(c, root = document){
  root.addEventListener("click", e => {
    const b = e.target.closest("button[data-report]"); if (!b) return;
    b.closest("details")?.removeAttribute("open");
    const d = dialog(), f = d.querySelector("form"), msg = f.querySelector(".form-msg");
    f.reset(); msg.hidden = true; f.querySelector("[data-who]").textContent = b.dataset.name;
    f.querySelector("button[type=submit]").disabled = false;
    f.onsubmit = async ev => {
      ev.preventDefault();
      const reason = f.reason.value;
      const say = (k, t) => { msg.dataset.kind = k; msg.textContent = t; msg.hidden = false; };
      if (!reason) return say("error", "Choose a reason.");
      f.querySelector("button[type=submit]").disabled = true;
      const { data, error } = await c.rpc("report_member", { p_member: b.dataset.report, p_reason: reason, p_details: f.details.value.trim() || null });
      if (error) { f.querySelector("button[type=submit]").disabled = false; return say("error", error.message); }
      say("ok", data?.duplicate ? "You've already reported this member. We'll review it." : "Thanks. Our team will review this report.");
      setTimeout(() => d.close(), 1800);
    };
    f.querySelector("[data-cancel]").onclick = () => d.close();
    d.showModal();
  });
}

// ---------- Community guidelines (required before browsing the directory) ----------
export const GUIDELINES = "Beyond Network is built on trust, collaboration and meaningful professional connections. Members must respect " +
  "professional boundaries and must not engage in spam, unsolicited mass messaging, aggressive sales tactics, harassment, fraud " +
  "or unauthorized collection of member information. Violations may result in membership suspension or termination.";
export const isGuidelinesError = err => /community guidelines/i.test(err?.message || "");
export function guidelinesBox(){
  return `<div class="guidelines-box" role="region" aria-labelledby="gl-h">
    <h2 id="gl-h" class="dash-h">Community guidelines</h2>
    <p>${esc(GUIDELINES)}</p>
    <p class="muted"><a href="community-guidelines.html">Read the full community guidelines</a></p>
    <label class="check"><input type="checkbox" id="gl-agree"> I agree to the community guidelines.</label>
    <div class="actions"><button class="btn btn--primary" type="button" id="gl-accept" disabled>Accept and continue</button></div>
    <p class="form-msg" role="status" aria-live="polite" hidden></p>
  </div>`;
}
export function wireGuidelines(c, root, onAccepted){
  const box = root.querySelector(".guidelines-box"); if (!box) return;
  const cb = box.querySelector("#gl-agree"), btn = box.querySelector("#gl-accept"), msg = box.querySelector(".form-msg");
  cb.addEventListener("change", () => { btn.disabled = !cb.checked; });
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const { error } = await c.rpc("vip_accept_guidelines");
    if (error) { msg.dataset.kind = "error"; msg.textContent = error.message; msg.hidden = false; btn.disabled = false; return; }
    onAccepted();
  });
}

// ---------- "Continue with LinkedIn" (Supabase Auth, LinkedIn OpenID Connect provider) ----------
// Shown only when the provider is switched on in Supabase (public Auth settings), so the button never leads to an error.
let liEnabled = null;
export async function linkedinEnabled(){
  if (!isConfigured()) return false;
  if (liEnabled !== null) return liEnabled;
  try {
    const r = await fetch(`${SITE.supabase.url}/auth/v1/settings`, { headers: { apikey: SITE.supabase.publishableKey } });
    liEnabled = r.ok && (await r.json())?.external?.linkedin_oidc === true;
  } catch { liEnabled = false; }
  return liEnabled;
}
// Fixed same-site return pages (they must be listed in Supabase → Authentication → URL Configuration → Redirect URLs).
export const LINKEDIN_RETURN = ["vip.html", "login.html", "dashboard.html"];
const returnUrl = page => { if (!LINKEDIN_RETURN.includes(page)) throw new Error("bad return page"); return `${location.origin}/${page}`; };
export async function continueWithLinkedIn(c, page){
  const { error } = await c.auth.signInWithOAuth({ provider: "linkedin_oidc", options: { redirectTo: returnUrl(page) } });
  if (error) throw error;
}
// Signed-in account: attach LinkedIn to THIS account (no new account). Needs "manual linking" on in Supabase.
export async function connectLinkedIn(c){
  const { error } = await c.auth.linkIdentity({ provider: "linkedin_oidc", options: { redirectTo: returnUrl("dashboard.html") } });
  if (error) throw error;
}
// Errors Supabase/LinkedIn send back in the return URL, in plain words (null when there's none).
export function linkedinReturnError(){
  const p = new URLSearchParams(location.hash.replace(/^#/, "") + "&" + location.search.replace(/^\?/, ""));
  const code = p.get("error_code") || p.get("error"); const desc = p.get("error_description") || "";
  if (!code && !desc) return null;
  if (/identity.*already|already.*linked|identity_already_exists/i.test(code + " " + desc))
    return "That LinkedIn account is already connected to another account here. Sign in with LinkedIn to use that account, or disconnect it there first.";
  if (/manual.*link/i.test(code + " " + desc)) return "Connecting LinkedIn to an existing account isn't switched on yet. Try again later.";
  if (/access_denied|cancel/i.test(code + " " + desc)) return "LinkedIn sign-in was cancelled. Nothing was changed.";
  if (/email/i.test(desc)) return "LinkedIn didn't share a verified email address, so we couldn't sign you in. Join with your email instead.";
  return "LinkedIn sign-in didn't work. Try again, or use your email and password.";
}
// Shown wherever a LinkedIn button is disabled, so the missing configuration is never silent.
export const LINKEDIN_OFF_TEXT = "Continue with LinkedIn isn't switched on yet: the site's LinkedIn sign-in (Supabase's LinkedIn (OIDC) provider) still has to be enabled by the site administrator.";
export async function linkedinButtonState(btn, statusEl, extra = ""){
  const preview = !isConfigured();
  const on = !preview && await linkedinEnabled();
  btn.disabled = !on;
  if (!on) { statusEl.dataset.kind = "error"; statusEl.textContent = preview ? "LinkedIn sign-in isn't connected in preview mode." : `${LINKEDIN_OFF_TEXT}${extra}`; statusEl.hidden = false; }
  return on;
}
export function linkedinErrorText(err){
  const m = String(err?.message || err || "");
  if (/manual.*link/i.test(m)) return "Connecting LinkedIn to an existing account isn't switched on yet. Try again later.";
  if (/provider.*not.*enabled|unsupported provider/i.test(m)) return "LinkedIn sign-in isn't switched on yet.";
  return "Couldn't open LinkedIn. Try again in a minute.";
}

export const siteUrl = () => SITE.siteUrl;
