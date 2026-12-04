// 2027 National Expansion Roadmap: data + the homepage map. Native SVG, no map library, no paid API.
// Data: cities (show_on_roadmap) + public_settings.roadmap from the database; SITE.roadmap in preview mode.
// Roadmap cities are targets. Only the status an admin sets is shown (Active only after explicit admin confirmation).
import { getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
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

// Label placement on the map (dx, dy, text-anchor). Keeps the crowded Northeast and Texas readable; new cities
// default to the right of their marker.
const LABEL = { boston: [11, -7, "start"], "new-york": [11, 9, "start"], "washington-dc": [11, 12, "start"],
  chicago: [0, -14, "middle"], miami: [-11, 5, "end"], austin: [-11, 8, "end"], dallas: [11, 3, "start"],
  seattle: [11, 5, "start"], "los-angeles": [11, 8, "start"], "san-francisco": [11, 4, "start"] };

function mapSvg(cities){
  const pts = cities.map(c => project(c.lon, c.lat).map(v => Math.round(v * 10) / 10));
  const hub = Math.max(0, cities.findIndex(c => c.status === "founding"));
  const [hx, hy] = pts[hub];
  const lines = pts.map(([x, y], i) => {
    if (i === hub) return "";
    const mx = (hx + x) / 2, my = (hy + y) / 2, lift = Math.hypot(x - hx, y - hy) * 0.16;
    return `<path class="rm-line" pathLength="1" d="M${hx} ${hy}Q${mx.toFixed(1)} ${(my - lift).toFixed(1)} ${x} ${y}"/>`;
  }).join("");
  const pins = cities.map((c, i) => {
    const [x, y] = pts[i], [dx, dy, anchor] = LABEL[c.slug] || [11, 4, "start"];
    const label = `${c.name}: ${quarterLabel(c.quarter)}, ${STATUS_LABEL[c.status] || ""}`;
    return `<g class="rm-pin rm-pin--${esc(c.status)}" data-i="${i}" tabindex="0" role="button" aria-describedby="rm-tip"
      aria-label="${esc(label)}" transform="translate(${x} ${y})">
      <g class="rm-pin__mark">${i === hub ? `<circle class="rm-pulse" r="7"/>` : ""}<circle class="rm-pin__hit" r="16"/><circle class="rm-pin__dot" r="${i === hub ? 7 : 5.5}"/></g>
      <text class="rm-pin__label" x="${dx}" y="${dy}" text-anchor="${anchor}">${esc(c.name)}</text></g>`;
  }).join("");
  return `<svg class="rm-svg" viewBox="${VIEWBOX}" role="group" aria-labelledby="rm-map-title" focusable="false">
    <title id="rm-map-title">Map of the 2027 target cities, connected to Boston</title>
    <path class="rm-nation" d="${NATION}"/><path class="rm-states" d="${STATE_BORDERS}"/>
    <g aria-hidden="true">${lines}</g>${pins}</svg>`;
}

function quarterCards(cities){
  return [1, 2, 3, 4].map(q => {
    const list = cities.filter(c => c.quarter === q);
    return `<li class="rm-q"><p class="rm-q__when">${quarterLabel(q)}</p><h3 class="rm-q__title">${esc(QUARTERS[q])}</h3>
      <ul class="rm-q__cities">${list.map(c => `<li><span class="rm-dot rm-dot--${esc(c.status)}" aria-hidden="true"></span>
        <span>${esc(c.name)}</span><span class="rm-q__status">${esc(STATUS_LABEL[c.status] || "")}${c.launch_date
          ? ` · ${esc(launchLabel(c.launch_date))}` : ""}</span></li>`).join("") || `<li class="muted">To be announced</li>`}</ul></li>`;
  }).join("");
}

function legend(cities){
  const present = Object.keys(STATUS_LABEL).filter(s => cities.some(c => c.status === s));
  return present.map(s => `<li><span class="rm-dot rm-dot--${s}" aria-hidden="true"></span>${STATUS_LABEL[s]}</li>`).join("");
}

// Tooltip: hover, focus or tap a marker. Escape or tapping elsewhere closes it.
function wireTooltip(map, cities){
  const tip = map.querySelector("#rm-tip");
  let pinned = null;
  const show = pin => {
    const c = cities[Number(pin.dataset.i)];
    const [x, y] = project(c.lon, c.lat);
    tip.innerHTML = `<strong>${esc(c.name)}</strong><span>${esc(quarterLabel(c.quarter))} · ${esc(QUARTERS[c.quarter] || "")}</span>
      <span class="rm-tip__status">${esc(STATUS_LABEL[c.status] || "")}${c.launch_date ? ` · Launch ${esc(launchLabel(c.launch_date))}` : ""}</span>`;
    tip.style.left = `${(x / 960) * 100}%`;
    tip.style.top = `${(y / 600) * 100}%`;
    tip.classList.toggle("rm-tip--below", y < 150 || map.clientWidth < 560);   // phones: never cover the text above
    tip.classList.toggle("rm-tip--left", x > 780);
    tip.classList.toggle("rm-tip--right", x < 180);
    tip.hidden = false;
    map.querySelectorAll(".rm-pin.is-active").forEach(p => p.classList.remove("is-active"));
    pin.classList.add("is-active");
  };
  const hide = () => { tip.hidden = true; pinned = null; map.querySelectorAll(".rm-pin.is-active").forEach(p => p.classList.remove("is-active")); };
  map.querySelectorAll(".rm-pin").forEach(pin => {
    pin.addEventListener("mouseenter", () => show(pin));
    pin.addEventListener("mouseleave", () => { if (pinned !== pin) hide(); });
    pin.addEventListener("focus", () => show(pin));
    pin.addEventListener("blur", () => { if (pinned !== pin) hide(); });
    pin.addEventListener("click", e => { e.stopPropagation(); if (pinned === pin) return hide(); pinned = pin; show(pin); });
    pin.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pinned = pin; show(pin); }
      if (e.key === "Escape") hide();
    });
  });
  document.addEventListener("click", e => { if (!map.contains(e.target)) hide(); });
}

export async function mountRoadmap(section){
  if (!section) return;
  const rm = await loadRoadmap();
  const cities = rm.cities.filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lon) && c.quarter >= 1 && c.quarter <= 4);
  if (!rm.visible || !cities.length) return;            // admins can hide the whole section
  const set = (k, v) => section.querySelectorAll(`[data-rm="${k}"]`).forEach(el => { el.textContent = v; });
  set("cities", String(cities.length));
  set("events", String(SITE.roadmap.monthlyEventsGoal));
  set("target", rm.target);
  const map = section.querySelector("#rm-map");
  map.insertAdjacentHTML("afterbegin", mapSvg(cities));
  section.querySelector("#rm-legend").innerHTML = legend(cities);
  section.querySelector("#rm-quarters").innerHTML = quarterCards(cities);
  wireTooltip(map, cities);
  section.hidden = false;
  // One subtle reveal for this section only: the connection lines draw in once (skipped with reduced motion).
  if (!("IntersectionObserver" in window)) return section.classList.add("is-in");
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { section.classList.add("is-in"); io.disconnect(); }
  }, { threshold: 0.2 });
  io.observe(map);
}
