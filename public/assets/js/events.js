import { listEvents, nextEvent } from "./data.js";
import { ticketCard, vipViewer } from "./event-card.js";
import { mountWaitlist } from "./waitlist.js";
import { getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { esc, monthLabel, STATUS_LABEL } from "./util.js";

// Upcoming Events shows the Founding Season (Boston, January–March 2027) and any other event an admin has published
// by moving it past "Planned" (Admin → Events → status). Hidden events stay in the database, the admin portal and
// their own event pages; nothing here changes them.
const FOUNDING_CITY = "boston", FOUNDING_END = "2027-04-01";        // same cut-off as event-card.js
const PUBLISHED = new Set(["coming_soon", "registration_open", "sold_out"]);
const isFounding = e => e.city_slug === FOUNDING_CITY && String(e.planned_month) < FOUNDING_END;
const isShown = e => isFounding(e) || PUBLISHED.has(e.status);

const US_STATES = { Alabama:"AL", Alaska:"AK", Arizona:"AZ", Arkansas:"AR", California:"CA", Colorado:"CO", Connecticut:"CT",
  Delaware:"DE", "District of Columbia":"DC", Florida:"FL", Georgia:"GA", Hawaii:"HI", Idaho:"ID", Illinois:"IL", Indiana:"IN",
  Iowa:"IA", Kansas:"KS", Kentucky:"KY", Louisiana:"LA", Maine:"ME", Maryland:"MD", Massachusetts:"MA", Michigan:"MI",
  Minnesota:"MN", Mississippi:"MS", Missouri:"MO", Montana:"MT", Nebraska:"NE", Nevada:"NV", "New Hampshire":"NH",
  "New Jersey":"NJ", "New Mexico":"NM", "New York":"NY", "North Carolina":"NC", "North Dakota":"ND", Ohio:"OH", Oklahoma:"OK",
  Oregon:"OR", Pennsylvania:"PA", "Rhode Island":"RI", "South Carolina":"SC", "South Dakota":"SD", Tennessee:"TN", Texas:"TX",
  Utah:"UT", Vermont:"VT", Virginia:"VA", Washington:"WA", "West Virginia":"WV", Wisconsin:"WI", Wyoming:"WY" };
const countryName = code => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code); } catch { return code; } };

// "Boston, MA, United States": city, state and country from the public cities table (preview: from the event's
// "City, State" name and the roadmap fallback).
async function locationLabels(){
  const rows = new Map();
  if (isConfigured()) {
    const { data } = await (await getClient()).from("cities").select("slug,name,state,country_code");
    for (const c of data || []) rows.set(c.slug, c);
  }
  return e => {
    const [city, state] = String(e.city_name || "").split(/,\s*/);
    const c = rows.get(e.city_slug) || { name: e.city_short || city, state,
      country_code: SITE.roadmap?.markets?.find(m => m.slug === e.city_slug)?.country || "US" };
    const st = c.country_code === "US" ? US_STATES[c.state] || c.state : c.state;
    return [c.name || e.city_name, st, c.country_code && countryName(c.country_code)].filter(Boolean).join(", ");
  };
}

const [events, next, viewer, label] = await Promise.all([listEvents(), nextEvent(), vipViewer(), locationLabels()]);
if (next) document.getElementById("next-event").innerHTML = ticketCard(next, { viewer });
const cal = document.getElementById("calendar");
const shown = events.filter(isShown);
// ?city=<slug> (from the homepage roadmap): show one city's events, if that city has any; otherwise every event.
const citySlug = new URLSearchParams(location.search).get("city");
const cityEvents = citySlug ? shown.filter(e => e.city_slug === citySlug) : [];
const base = cityEvents.length ? cityEvents : shown;
if (cityEvents.length) {
  const note = document.getElementById("cal-city");
  note.innerHTML = `Showing events in ${esc(cityEvents[0].city_short || cityEvents[0].city_name || citySlug)}. <a href="events.html#calendar-section">Show all cities</a>`;
  note.hidden = false;
}
const groupBy = (list, key) => list.reduce((m, e) => { const k = key(e); (m.get(k) || m.set(k, []).get(k)).push(e); return m; }, new Map());
const PIN = `<svg class="cal-loc__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z"/></svg>`;
const months = list => [...groupBy(list, e => e.planned_month.slice(0,7))].map(([m, items]) => `<section class="cal-month"><h4>${esc(monthLabel(m))}</h4><div class="cal-items">
    ${items.map(e => `<div class="cal-item"><a href="event.html?e=${encodeURIComponent(e.slug)}"><span class="kind">${esc(e.event_type)}</span><strong>${esc(e.theme)}</strong></a>
      <span class="status${e.status==="planned"?" status--planned":""}">${esc(STATUS_LABEL[e.status]||e.status)}</span></div>`).join("")}
  </div></section>`).join("");
// One group per location, in date order (events arrive sorted by month).
cal.innerHTML = [...groupBy(base, e => e.city_slug || e.city_name)].map(([, list]) => `<section class="cal-loc">
  <h3 class="cal-loc__name">${PIN}<span>${esc(label(list[0]))}</span>${list.some(isFounding) ? `<span class="cal-loc__season">Founding Season</span>` : ""}</h3>
  ${months(list)}
</section>`).join("") || `<p class="muted">No upcoming events yet.</p>`;
mountWaitlist(document.getElementById("waitlist-form"), next?.slug);
