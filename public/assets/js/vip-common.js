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

// One member card. Only public networking fields; LinkedIn opens in a new tab.
export function memberCard(m, cats, extra = ""){
  const tags = (kind, keys) => (keys || []).map(k => `<li>${esc(cats.label(kind, k))}</li>`).join("");
  return `<article class="member" aria-label="${esc(m.full_name)}">
    <div class="member__head"><span class="avatar" aria-hidden="true">${esc(initials(m.full_name))}</span>
      <h3 class="member__name">${esc(m.full_name)}${m.is_me ? ' <span class="status">You</span>' : ""}</h3></div>
    ${extra}
    <div class="member__tags"><p class="member__label">Looking for</p><ul class="taglist">${tags("seeking", m.seeking)}</ul></div>
    <div class="member__tags"><p class="member__label">Can help with</p><ul class="taglist taglist--gold">${tags("offering", m.offering)}</ul></div>
    ${m.note ? `<p class="member__note">${esc(m.note)}</p>` : ""}
    <a class="btn btn--ghost member__cta" href="${esc(m.linkedin_url)}" target="_blank" rel="noopener noreferrer nofollow">Connect on LinkedIn<span class="sr-only"> with ${esc(m.full_name)} (opens in a new tab)</span></a>
  </article>`;
}

export const siteUrl = () => SITE.siteUrl;
