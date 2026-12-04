// 2027 National Expansion Roadmap: data + the homepage map. Native SVG, no map library, no paid API.
// Data: cities (show_on_roadmap) + public_settings.roadmap from the database; SITE.roadmap in preview mode.
// Roadmap cities are targets. Only the status an admin sets is shown (Active only after explicit admin confirmation).
import { getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { listEvents } from "./data.js";
import { esc } from "./util.js";
import { VIEWBOX, NATION, STATE_BORDERS, project } from "./us-map-data.js";

export const STATUS_LABEL = { founding: "Founding city", planned: "Planned", launching_soon: "Launching soon", active: "Active" };
export const QUARTERS = SITE.roadmap.quarters;
const fallback = () => ({ visible: SITE.roadmap.visible, target: SITE.roadmap.target,
  cities: SITE.roadmap.cities.map(c => ({ ...c, launch_date: null })) });

// { visible, target, cities:[{slug,name,quarter,status,lat,lon,launch_date}] } ordered for display.
export async function loadRoadmap(){
  if (!isConfigured()) return fallback();
  try {
    const c = await getClient();
    const [cities, setting] = await Promise.all([
      c.from("cities").select("slug,name,roadmap_quarter,public_status,launch_date,latitude,longitude")
        .eq("show_on_roadmap", true).order("roadmap_position").order("name"),
      c.from("public_settings").select("value").eq("key", "roadmap").maybeSingle(),
    ]);
    if (cities.error) throw cities.error;            // e.g. the roadmap migration isn't deployed yet
    const s = setting.data?.value || {};
    return {
      visible: s.visible !== false, target: typeof s.target === "string" && s.target ? s.target : SITE.roadmap.target,
      cities: cities.data.map(r => ({ slug: r.slug, name: r.name, quarter: r.roadmap_quarter, status: r.public_status,
        lat: Number(r.latitude), lon: Number(r.longitude), launch_date: r.launch_date })),
    };
  } catch (e) { console.warn("roadmap: using built-in data", e?.message || e); return fallback(); }
}

export const quarterLabel = q => `Q${q} 2027`;
export const launchLabel = d => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US",
  { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const OPERATING = ["founding", "active"];

// The one next step a city offers: operating cities with published upcoming events → their events (registration and
// waitlist live there); target cities → the City Partner form with that city preselected. Otherwise nothing.
export function cityAction(c, eventCities){
  if (OPERATING.includes(c.status))
    return eventCities.has(c.slug) ? { href: `events.html?city=${encodeURIComponent(c.slug)}#calendar-section`, label: "See upcoming events", kind: "events" } : null;
  return { href: `partners.html?city=${encodeURIComponent(c.slug)}#city-partner`, label: "Become a City Partner", kind: "partner" };
}

// Label placement on the map (dx, dy, text-anchor). Keeps the crowded Northeast and Texas readable; new cities
// default to the right of their marker.
const LABEL = { boston: [12, -7, "start"], "new-york": [11, 9, "start"], "washington-dc": [11, 12, "start"],
  chicago: [0, -14, "middle"], miami: [-11, 5, "end"], austin: [-11, 8, "end"], dallas: [11, 3, "start"],
  seattle: [11, 5, "start"], "los-angeles": [11, 8, "start"], "san-francisco": [11, 4, "start"] };

function mapSvg(cities, pts, hub){
  const [hx, hy] = pts[hub];
  const lines = pts.map(([x, y], i) => {
    if (i === hub) return "";
    const mx = (hx + x) / 2, my = (hy + y) / 2, lift = Math.hypot(x - hx, y - hy) * 0.16;
    const d = `M${hx} ${hy}Q${mx.toFixed(1)} ${(my - lift).toFixed(1)} ${x} ${y}`;
    return `<path class="rm-line" data-i="${i}" d="${d}"/><path class="rm-flow" data-i="${i}" d="${d}"/>`;
  }).join("");
  const pins = cities.map((c, i) => {
    const [x, y] = pts[i], [dx, dy, anchor] = LABEL[c.slug] || [11, 4, "start"];
    const label = `${c.name}: ${quarterLabel(c.quarter)}, ${STATUS_LABEL[c.status] || ""}`;
    const r = i === hub ? 7.5 : 5.5;
    return `<g class="rm-pin rm-pin--${esc(c.status)}${i === hub ? " rm-pin--hub" : ""}" data-i="${i}" data-q="${c.quarter}" tabindex="0"
      role="button" aria-describedby="rm-tip" aria-label="${esc(label)}" transform="translate(${x} ${y})">
      <g class="rm-pin__mark">${c.status === "launching_soon" ? `<circle class="rm-pulse" r="${r}"/>` : ""}${i === hub
        ? `<circle class="rm-halo" r="13"/>` : ""}<circle class="rm-pin__hit" r="16"/><circle class="rm-pin__dot" r="${r}"/></g>
      <text class="rm-pin__label" x="${dx}" y="${dy}" text-anchor="${anchor}">${esc(c.name)}</text></g>`;
  }).join("");
  return `<svg class="rm-svg" viewBox="${VIEWBOX}" role="group" aria-labelledby="rm-map-title" focusable="false">
    <title id="rm-map-title">Map of the 2027 target cities, connected to Boston</title>
    <path class="rm-nation" d="${NATION}"/><path class="rm-states" d="${STATE_BORDERS}"/>
    <g aria-hidden="true">${lines}</g>${pins}</svg>`;
}

// A thin cumulative progress bar (SVG attributes, so no inline styles under the CSP).
const bar = (n, total) => `<svg class="rm-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false">
  <rect class="rm-bar__track" width="100" height="4" rx="2"/><rect class="rm-bar__fill" width="${total ? Math.round(n / total * 100) : 0}" height="4" rx="2"/></svg>`;

function quarterCards(cities){
  let running = 0;
  return [1, 2, 3, 4].map(q => {
    const list = cities.filter(c => c.quarter === q);
    running += list.length;
    return `<li class="rm-q" data-q="${q}"><p class="rm-q__when">${quarterLabel(q)}</p><h3 class="rm-q__title">${esc(QUARTERS[q])}</h3>
      <ul class="rm-q__cities">${list.map(c => `<li><span class="rm-dot rm-dot--${esc(c.status)}" aria-hidden="true"></span>
        <span>${esc(c.name)}</span><span class="rm-q__status">${esc(STATUS_LABEL[c.status] || "")}${c.launch_date
          ? ` · ${esc(launchLabel(c.launch_date))}` : ""}</span></li>`).join("") || `<li class="muted">To be announced</li>`}</ul>
      <p class="rm-q__total">${bar(running, cities.length)}<span>${running} of ${cities.length} cities</span></p></li>`;
  }).join("");
}

function legend(cities){
  const present = Object.keys(STATUS_LABEL).filter(s => cities.some(c => c.status === s));
  return present.map(s => `<li><span class="rm-dot rm-dot--${s}" aria-hidden="true"></span>${STATUS_LABEL[s]}</li>`).join("");
}

// Quarter selector: highlights one quarter's cities on the map and its card. Selecting it again (or "All") clears it.
function wireQuarters(section, cities){
  const box = section.querySelector("#rm-filter"), live = section.querySelector("#rm-focus");
  box.innerHTML = `<button type="button" class="chip" data-q="" aria-pressed="true">All</button>` +
    [1, 2, 3, 4].map(q => `<button type="button" class="chip" data-q="${q}" aria-pressed="false">Q${q}</button>`).join("");
  const select = q => {
    box.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.q === q)));
    const n = Number(q);
    section.querySelectorAll(".rm-pin, .rm-line, .rm-flow").forEach(el =>
      el.classList.toggle("is-dim", !!n && cities[Number(el.dataset.i)].quarter !== n));
    section.querySelectorAll(".rm-q").forEach(el => {
      el.classList.toggle("is-selected", !!n && Number(el.dataset.q) === n);
      el.classList.toggle("is-dim", !!n && Number(el.dataset.q) !== n);
    });
    const names = cities.filter(c => c.quarter === n).map(c => c.name);
    live.textContent = n ? `${quarterLabel(n)}, ${QUARTERS[n]}: ${names.join(", ") || "no cities yet"}. ` +
      `${cities.filter(c => c.quarter <= n).length} of ${cities.length} cities by the end of the quarter.` : "All quarters shown.";
  };
  box.addEventListener("click", e => {
    const b = e.target.closest("button[data-q]"); if (!b) return;
    select(b.getAttribute("aria-pressed") === "true" && b.dataset.q ? "" : b.dataset.q);
  });
}

// Tooltip: hover or keyboard focus previews a city (name, quarter, status; it never blocks the markers around it).
// Click, tap or Enter opens it with the city's next step as a link: Enter moves focus to the link, Escape returns.
function wireTooltip(map, cities, eventCities){
  const tip = map.querySelector("#rm-tip"), pins = [...map.querySelectorAll(".rm-pin")];
  let pinned = null, timer = 0, quiet = false;
  const cancel = () => clearTimeout(timer);
  const show = (pin, open = false) => {
    cancel();
    const c = cities[Number(pin.dataset.i)], act = cityAction(c, eventCities);
    const [x, y] = project(c.lon, c.lat);
    tip.innerHTML = `<strong>${esc(c.name)}</strong><span>Target: ${esc(quarterLabel(c.quarter))} · ${esc(QUARTERS[c.quarter] || "")}</span>
      <span class="rm-tip__status">${esc(STATUS_LABEL[c.status] || "")}${c.launch_date ? ` · Launch ${esc(launchLabel(c.launch_date))}` : ""}</span>
      ${act && open ? `<a class="rm-tip__link${act.kind === "events" ? " rm-tip__link--events" : ""}" href="${esc(act.href)}">${esc(act.label)}</a>` : ""}`;
    tip.style.left = `${(x / 960) * 100}%`;
    tip.style.top = `${(y / 600) * 100}%`;
    tip.classList.toggle("rm-tip--below", y < 170 || map.clientWidth < 560);   // phones: never cover the text above
    tip.classList.toggle("rm-tip--left", x > 780);
    tip.classList.toggle("rm-tip--right", x < 180);
    tip.hidden = false;
    tip.classList.toggle("is-open", open);
    pins.forEach(p => p.classList.toggle("is-active", p === pin));
    const link = tip.querySelector("a");
    link?.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); const p = pinned; hide(); quiet = true; p?.focus(); quiet = false; }
      if (e.key === "Tab") { e.preventDefault(); const p = pinned, i = pins.indexOf(p); hide();
        (e.shiftKey ? p : pins[i + 1] || p)?.focus(); }
    });
  };
  const hide = () => { cancel(); tip.hidden = true; pinned = null; pins.forEach(p => p.classList.remove("is-active")); };
  const later = () => { cancel(); timer = setTimeout(() => { if (!pinned) hide(); }, 120); };
  pins.forEach(pin => {
    pin.addEventListener("mouseenter", () => { if (!pinned) show(pin); });
    pin.addEventListener("mouseleave", later);
    pin.addEventListener("focus", () => { if (!quiet && pinned !== pin) { pinned = null; show(pin); } });
    pin.addEventListener("blur", () => { if (!pinned && !tip.contains(document.activeElement)) later(); });
    pin.addEventListener("click", e => { e.stopPropagation(); if (pinned === pin) return hide(); pinned = pin; show(pin, true); });
    pin.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault(); pinned = pin; show(pin, true); tip.querySelector("a")?.focus();
      }
      if (e.key === "Escape") hide();
    });
  });
  document.addEventListener("click", e => { if (!map.contains(e.target)) hide(); });
}

export async function mountRoadmap(section){
  if (!section) return;
  const [rm, events] = await Promise.all([loadRoadmap(), listEvents().catch(() => [])]);
  const cities = rm.cities.filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lon) && c.quarter >= 1 && c.quarter <= 4);
  if (!rm.visible || !cities.length) return;            // admins can hide the whole section
  // Cities with published, not finished events (public_events only lists published ones).
  const eventCities = new Set(events.filter(e => !["completed", "cancelled"].includes(e.status)).map(e => e.city_slug).filter(Boolean));
  const set = (k, v) => section.querySelectorAll(`[data-rm="${k}"]`).forEach(el => { el.textContent = v; });
  set("cities", String(cities.length));
  set("events", String(SITE.roadmap.monthlyEventsGoal));
  set("target", rm.target);
  const pts = cities.map(c => project(c.lon, c.lat).map(v => Math.round(v * 10) / 10));
  const hub = Math.max(0, cities.findIndex(c => c.status === "founding"));
  const map = section.querySelector("#rm-map");
  map.insertAdjacentHTML("afterbegin", mapSvg(cities, pts, hub));
  section.querySelector("#rm-legend").innerHTML = legend(cities);
  section.querySelector("#rm-quarters").innerHTML = quarterCards(cities);
  wireQuarters(section, cities);
  wireTooltip(map, cities, eventCities);
  section.hidden = false;
  // One subtle reveal for this section only: the connections fade in once, then flow slowly (none with reduced motion).
  if (!("IntersectionObserver" in window)) return section.classList.add("is-in");
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { section.classList.add("is-in"); io.disconnect(); }
  }, { threshold: 0.2 });
  io.observe(map);
}
