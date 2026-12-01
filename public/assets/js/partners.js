// Confirmed partners and sponsors (partners.html). Only rows an admin marked as confirmed are readable (RLS),
// so nothing unconfirmed or placeholder is ever shown. With no confirmed partners (or in preview mode) the
// section stays hidden. Admins manage the list in admin/partners.html.
import { getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { esc } from "./util.js";

// Same keys as the partners.category CHECK in migration 20261201000018 (display order).
export const PARTNER_CATEGORIES = [["venue_partner", "Venue partners"], ["event_sponsor", "Event sponsors"],
  ["strategic_partner", "Strategic partners"], ["community_partner", "Community partners"], ["media_partner", "Media partners"],
  ["in_kind_partner", "In-kind partners"]];
export const LOGO_BUCKET = "partner-logos";
export const logoUrl = path => /^[a-z0-9-]{1,80}\.(png|jpg|jpeg|webp)$/.test(path || "")
  ? `${SITE.supabase.url}/storage/v1/object/public/${LOGO_BUCKET}/${path}` : "";
const safeLink = u => /^https:\/\/[^\s"'<>]+$/.test(u || "") ? u : "";

export function partnerCard(p){
  const logo = logoUrl(p.logo_path), link = safeLink(p.website_url);
  const inner = `${logo ? `<img class="partner__logo" src="${esc(logo)}" alt="${esc(p.name)} logo" loading="lazy" decoding="async">` : ""}
    <h4 class="partner__name">${esc(p.name)}</h4>${p.description ? `<p>${esc(p.description)}</p>` : ""}`;
  return `<li class="card partner">${inner}${link
    ? `<a class="partner__link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Visit website<span class="sr-only"> of ${esc(p.name)} (opens in a new tab)</span></a>` : ""}</li>`;
}

export async function renderPartners(section = document.getElementById("our-partners")){
  if (!section || !isConfigured()) return;
  const c = await getClient();
  const { data, error } = await c.from("partners").select("name,category,website_url,logo_path,description,position")
    .eq("is_confirmed", true).order("position").order("name");
  if (error || !data?.length) return;
  section.querySelector("#partner-groups").innerHTML = PARTNER_CATEGORIES.map(([key, title]) => {
    const list = data.filter(p => p.category === key);
    return list.length ? `<h3>${esc(title)}</h3><ul class="cards partners">${list.map(partnerCard).join("")}</ul>` : "";
  }).join("");
  section.hidden = false;
}

if (document.getElementById("our-partners")) renderPartners();
