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
export function avatar(name, photoUrl){
  const ini = initials(name), src = safePhoto(photoUrl);
  return src
    ? `<img class="avatar avatar--photo" src="${esc(src)}" alt="" width="48" height="48" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-initials="${esc(ini)}">`
    : `<span class="avatar" aria-hidden="true">${esc(ini)}</span>`;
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
export function memberCard(m, cats, extra = ""){
  const tags = (kind, keys) => (keys || []).map(k => `<li>${esc(cats.label(kind, k))}</li>`).join("");
  return `<article class="member" aria-label="${esc(m.full_name)}">
    <div class="member__head">${avatar(m.full_name, m.photo_url)}
      <div><h3 class="member__name">${esc(m.full_name)}${m.is_me ? ' <span class="status">You</span>' : ""}</h3>
      ${m.headline ? `<p class="member__headline">${esc(m.headline)}</p>` : ""}</div></div>
    ${extra}
    <div class="member__tags"><p class="member__label">Looking for</p><ul class="taglist">${tags("seeking", m.seeking)}</ul></div>
    <div class="member__tags"><p class="member__label">Can help with</p><ul class="taglist taglist--gold">${tags("offering", m.offering)}</ul></div>
    ${m.note ? `<p class="member__note">${esc(m.note)}</p>` : ""}
    <a class="btn btn--ghost member__cta" href="${esc(m.linkedin_url)}" target="_blank" rel="noopener noreferrer nofollow">Connect on LinkedIn<span class="sr-only"> with ${esc(m.full_name)} (opens in a new tab)</span></a>
  </article>`;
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
export function linkedinErrorText(err){
  const m = String(err?.message || err || "");
  if (/manual.*link/i.test(m)) return "Connecting LinkedIn to an existing account isn't switched on yet. Try again later.";
  if (/provider.*not.*enabled|unsupported provider/i.test(m)) return "LinkedIn sign-in isn't switched on yet.";
  return "Couldn't open LinkedIn. Try again in a minute.";
}

export const siteUrl = () => SITE.siteUrl;
