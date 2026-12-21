// 2027 international expansion roadmap: data + the homepage map. Native SVG, no map library, no paid API.
// Data: cities rows with show_on_roadmap ("markets") + public_settings.roadmap from the database; SITE.roadmap in preview.
// A market is a city (marker at its coordinates) or a country-level target (the country is highlighted) until an admin
// confirms a city. Markets are targets: only the status an admin sets is shown (Active only after explicit confirmation).
import { getClient, isConfigured } from "./supabase.js";
import { SITE } from "../../config/site.config.js";
import { listEvents } from "./data.js";
import { esc } from "./util.js";
import { W, H, VIEWS, LAND, BORDERS, STATES, COUNTRIES, project } from "./world-map-data.js";

export const STATUS_LABEL = { founding: "Founding market", planned: "Planned", launching_soon: "Launching soon", active: "Active" };
export const QUARTERS = SITE.roadmap.quarters;
export const REGION_LABEL = { united_states: "United States", europe: "Europe" };
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const countryName = code => COUNTRIES[code]?.name || code || "";
// Countries a market can be in (same list as the database and the Edge Function): United States first, then A–Z.
export const COUNTRY_LIST = Object.entries(COUNTRIES).map(([code, c]) => ({ code, name: c.name, region: c.region }))
  .sort((a, b) => (a.code === "US" ? -1 : b.code === "US" ? 1 : a.name.localeCompare(b.name)));

const fallback = () => ({ visible: SITE.roadmap.visible, target: SITE.roadmap.target,
  markets: SITE.roadmap.markets.map(m => ({ month: null, lat: null, lon: null, ...m, region: COUNTRIES[m.country]?.region, launch_date: null })) });

// { visible, target, markets:[{slug,name,country,region,level,quarter,month,status,lat,lon,launch_date}] } in display order.
export async function loadRoadmap(){
  if (!isConfigured()) return fallback();
  try {
    const c = await getClient();
    const [rows, setting] = await Promise.all([
      c.from("cities").select("slug,name,country_code,region,market_level,target_month,roadmap_quarter,public_status,launch_date,latitude,longitude")
        .eq("show_on_roadmap", true).order("roadmap_position").order("name"),
      c.from("public_settings").select("value").eq("key", "roadmap").maybeSingle(),
    ]);
    if (rows.error) throw rows.error;            // e.g. the roadmap migration isn't deployed yet
    const s = setting.data?.value || {};
    return {
      visible: s.visible !== false, target: typeof s.target === "string" && s.target ? s.target : SITE.roadmap.target,
      markets: rows.data.map(r => ({ slug: r.slug, name: r.name, country: r.country_code, region: r.region, level: r.market_level,
        quarter: r.roadmap_quarter, month: r.target_month, status: r.public_status, launch_date: r.launch_date,
        lat: r.latitude == null ? null : Number(r.latitude), lon: r.longitude == null ? null : Number(r.longitude) })),
    };
  } catch (e) { console.warn("roadmap: using built-in data", e?.message || e); return fallback(); }
}

// Markets the map can draw: a quarter, and coordinates (city) or a known country (country-level target).
export const drawable = m => m.quarter >= 1 && m.quarter <= 4 && COUNTRIES[m.country] &&
  (m.level === "country" ? m.country !== "US" : Number.isFinite(m.lat) && Number.isFinite(m.lon));

export const quarterLabel = q => `Q${q} 2027`;
export const whenLabel = m => m.month ? `${MONTHS[m.month - 1]} 2027` : quarterLabel(m.quarter);
export const placeLabel = m => m.level === "country" || m.country === "US" ? m.name : `${m.name}, ${countryName(m.country)}`;
export const launchLabel = d => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US",
  { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const OPERATING = ["founding", "active"];

// The one next step a market offers: operating cities with published upcoming events → their events (registration and
// waitlist live there); target markets → the City Partner form with that market preselected. Otherwise nothing.
export function cityAction(m, eventCities){
  if (OPERATING.includes(m.status))
    return eventCities.has(m.slug) ? { href: `events.html?city=${encodeURIComponent(m.slug)}#calendar-section`, label: "See upcoming events", kind: "events" } : null;
  return { href: `partners.html?city=${encodeURIComponent(m.slug)}#city-partner`, label: "Become a City Partner", kind: "partner" };
}

// Label placement (dx, dy, text-anchor) in screen pixels at the marker. Keeps the Northeast, Texas and central Europe
// readable; new markets default to the right of their marker.
const LABEL = { boston: [10, -6, "start"], "new-york": [10, 9, "start"], "washington-dc": [-6, 15, "end"],
  chicago: [0, -12, "middle"], miami: [-10, 5, "end"], austin: [-10, 8, "end"], dallas: [10, 3, "start"],
  seattle: [10, 5, "start"], "los-angeles": [10, 8, "start"], "san-francisco": [10, 4, "start"],
  "united-kingdom": [0, 17, "middle"], netherlands: [0, -11, "middle"], germany: [10, 3, "start"],
  slovenia: [-10, 5, "end"], "north-macedonia": [10, 6, "start"] };

function mapSvg(markets, pts, hub){
  const [hx, hy] = pts[hub];
  const lines = pts.map(([x, y], i) => {
    if (i === hub) return "";
    const mx = (hx + x) / 2, my = (hy + y) / 2, lift = Math.min(Math.hypot(x - hx, y - hy) * 0.16, 70);
    const d = `M${hx} ${hy}Q${mx.toFixed(1)} ${(my - lift).toFixed(1)} ${x} ${y}`;
    return `<path class="rm-line" data-i="${i}" d="${d}"/><path class="rm-flow" data-i="${i}" d="${d}"/>`;
  }).join("");
  // Country highlights: a country-level target is filled by its status; a country with city markets gets a faint tint.
  const shapes = [...new Set(markets.map(m => m.country))].filter(c => COUNTRIES[c]?.d).map(code => {
    const i = markets.findIndex(m => m.country === code && m.level === "country"), m = markets[i];
    return `<path class="rm-country ${m ? `rm-country--${esc(m.status)}" data-i="${i}` : "rm-country--network"}" d="${COUNTRIES[code].d}"/>`;
  }).join("");
  const pins = markets.map((m, i) => {
    const [x, y] = pts[i], [dx, dy, anchor] = LABEL[m.slug] || [10, 4, "start"];
    const label = `${placeLabel(m)}${m.level === "country" ? " (city to be confirmed)" : ""}: ${whenLabel(m)}, ${STATUS_LABEL[m.status] || ""}`;
    const r = i === hub ? 6.5 : 4.5, country = m.level === "country";
    const dot = country ? `<rect class="rm-pin__dot" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" transform="rotate(45)"/>`
      : `<circle class="rm-pin__dot" r="${r}"/>`;
    return `<g class="rm-pin rm-pin--${esc(m.status)}${country ? " rm-pin--country" : ""}${i === hub ? " rm-pin--hub" : ""}" data-i="${i}"
      tabindex="0" role="button" aria-describedby="rm-tip" aria-label="${esc(label)}" transform="translate(${x} ${y})"><g class="rm-pin__s">
      <g class="rm-pin__mark">${m.status === "launching_soon" ? `<circle class="rm-pulse" r="${r}"/>` : ""}${i === hub
        ? `<circle class="rm-halo" r="11"/>` : ""}<circle class="rm-pin__hit" r="11"/>${dot}</g>
      <text class="rm-pin__label" x="${dx}" y="${dy}" text-anchor="${anchor}" data-dx="${dx}" data-anchor="${anchor}">${esc(m.name)}</text></g></g>`;
  }).join("");
  return `<svg class="rm-svg" viewBox="${VIEWS.global.join(" ")}" role="group" aria-labelledby="rm-map-title" focusable="false">
    <title id="rm-map-title">Map of the 2027 target markets in the United States and Europe, connected to Boston</title>
    <path class="rm-land" d="${LAND}"/><path class="rm-borders" d="${BORDERS}"/><path class="rm-states" d="${STATES}"/>
    <g class="rm-shapes">${shapes}</g><g aria-hidden="true">${lines}</g>${pins}</svg>`;
}

// A thin cumulative progress bar (SVG attributes, so no inline styles under the CSP).
const bar = (n, total) => `<svg class="rm-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false">
  <rect class="rm-bar__track" width="100" height="4" rx="2"/><rect class="rm-bar__fill" width="${total ? Math.round(n / total * 100) : 0}" height="4" rx="2"/></svg>`;

const marketItem = m => `<li><span class="rm-dot rm-dot--${esc(m.status)}${m.level === "country" ? " rm-dot--country" : ""}" aria-hidden="true"></span>
  <span>${esc(m.name)}</span>
  <span class="rm-q__status">${[m.month ? MONTHS[m.month - 1] : "", STATUS_LABEL[m.status] || "",
    m.launch_date ? `Launch ${launchLabel(m.launch_date)}` : ""].filter(Boolean).map(esc).join(" · ")}</span></li>`;

function quarterCards(markets, region){
  const list = markets.filter(m => !region || m.region === region);
  const unit = region === "europe" ? "markets in Europe" : region === "united_states" ? "US markets" : "markets";
  let running = 0;
  return [1, 2, 3, 4].map(q => {
    const inQ = list.filter(m => m.quarter === q);
    running += inQ.length;
    const groups = Object.keys(REGION_LABEL).filter(r => !region || r === region).map(r => {
      const g = inQ.filter(m => m.region === r);
      return g.length ? `<p class="rm-q__region">${esc(REGION_LABEL[r])}</p><ul class="rm-q__cities">${g.map(marketItem).join("")}</ul>` : "";
    }).join("");
    return `<li class="rm-q" data-q="${q}"><p class="rm-q__when">${quarterLabel(q)}</p><h3 class="rm-q__title">${esc(QUARTERS[q])}</h3>
      ${groups || `<ul class="rm-q__cities"><li class="muted">To be announced</li></ul>`}
      <p class="rm-q__total">${bar(running, list.length)}<span>${running} of ${list.length} ${unit}</span></p></li>`;
  }).join("");
}

function legend(markets){
  const present = Object.keys(STATUS_LABEL).filter(s => markets.some(m => m.status === s));
  return present.map(s => `<li><span class="rm-dot rm-dot--${s}" aria-hidden="true"></span>${STATUS_LABEL[s]}</li>`).join("") +
    (markets.some(m => m.level === "country") ? `<li><span class="rm-dot rm-dot--country" aria-hidden="true"></span>Country target (city to be confirmed)</li>` : "");
}

// The view box for a view at a given screen width. Wide screens: every view has the global map's proportions, so the map
// never changes height. Phones: the United States and Europe views are taller, so the markets stay large enough to tap.
function viewBoxFor(name, width){
  const [x, y, w, h] = VIEWS[name], a = name !== "global" && width < 640 ? 1.5 : W / H;
  const cx = x + w / 2, cy = y + h / 2, w2 = w / h < a ? h * a : w, h2 = w / h < a ? h : w / a;
  return [cx - w2 / 2, cy - h2 / 2, w2, h2];
}

// Smoothly moves the map between the Global / United States / Europe views (instant with reduced motion).
// Markers and labels keep the same on-screen size at every zoom level and screen width.
function viewer(svg){
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let vb = VIEWS.global.slice(), anim = 0, current = "global";
  const rescale = () => {
    const w = svg.getBoundingClientRect().width || 1, k = vb[2] / w;
    svg.querySelectorAll(".rm-pin__s").forEach(g => g.setAttribute("transform", `scale(${k.toFixed(4)})`));
    // Names need room: hidden when the map is too small to keep them apart (the quarter cards list every market).
    svg.classList.toggle("rm-svg--compact", w / vb[2] < 0.7);
    if (!svg.classList.contains("rm-svg--compact")) fitLabels(k);
  };
  // A name that would run off the edge of the view moves to the other side of its marker.
  const fitLabels = k => svg.querySelectorAll(".rm-pin").forEach(pin => {
    const t = pin.querySelector(".rm-pin__label"), [dx, anchor] = [Number(t.dataset.dx), t.dataset.anchor];
    const [px] = pin.getAttribute("transform").match(/[-\d.]+/g).map(Number);
    t.setAttribute("x", dx); t.setAttribute("text-anchor", anchor);
    const b = t.getBBox(), left = px + b.x * k, right = px + (b.x + b.width) * k;
    if (right > vb[0] + vb[2] - 2) { t.setAttribute("text-anchor", "end"); t.setAttribute("x", -Math.max(Math.abs(dx), 9)); }
    else if (left < vb[0] + 2) { t.setAttribute("text-anchor", "start"); t.setAttribute("x", Math.max(Math.abs(dx), 9)); }
  });
  const apply = v => { vb = v; svg.setAttribute("viewBox", v.map(n => n.toFixed(1)).join(" ")); rescale(); };
  const go = name => {
    current = name;
    const to = viewBoxFor(name, svg.getBoundingClientRect().width);
    cancelAnimationFrame(anim);
    if (reduce.matches) return apply(to.slice());
    const from = vb.slice(), t0 = performance.now(), ms = 700;
    const step = now => {
      const t = Math.min(1, (now - t0) / ms), e = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      apply(from.map((a, i) => a + (to[i] - a) * e));
      if (t < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  let lastW = 0;
  new ResizeObserver(() => {      // crossing the phone breakpoint changes the view's proportions
    const w = svg.getBoundingClientRect().width;
    if ((w < 640) !== (lastW < 640) && current !== "global") apply(viewBoxFor(current, w)); else rescale();
    lastW = w;
  }).observe(svg);
  rescale();
  return go;
}

// Region (Global / United States / Europe) and quarter (All / Q1–Q4) filters, combined.
function wireFilters(section, markets, go, onChange){
  const geo = section.querySelector("#rm-geo"), box = section.querySelector("#rm-filter"), live = section.querySelector("#rm-focus");
  const regions = Object.keys(REGION_LABEL).filter(r => markets.some(m => m.region === r));
  geo.innerHTML = `<button type="button" class="chip" data-r="" aria-pressed="true">Global</button>` +
    regions.map(r => `<button type="button" class="chip" data-r="${r}" aria-pressed="false">${esc(REGION_LABEL[r])}</button>`).join("");
  box.innerHTML = `<button type="button" class="chip" data-q="" aria-pressed="true">All</button>` +
    [1, 2, 3, 4].map(q => `<button type="button" class="chip" data-q="${q}" aria-pressed="false">Q${q}</button>`).join("");
  const state = { r: "", q: 0 };
  const update = () => {
    geo.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.r === state.r)));
    box.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.q || 0) === state.q)));
    const out = m => (state.r && m.region !== state.r) || (state.q && m.quarter !== state.q);
    section.querySelectorAll(".rm-pin, .rm-line, .rm-flow, .rm-country[data-i]").forEach(el =>
      el.classList.toggle("is-dim", out(markets[Number(el.dataset.i)])));
    // Markets outside the chosen region are off screen: keep them out of the keyboard order too.
    section.querySelectorAll(".rm-pin").forEach(el => el.setAttribute("tabindex", state.r && markets[Number(el.dataset.i)].region !== state.r ? "-1" : "0"));
    onChange(state);
    const shown = markets.filter(m => !out(m));
    const where = state.r ? REGION_LABEL[state.r] : "United States and Europe";
    live.textContent = `${where}${state.q ? `, ${quarterLabel(state.q)} ${QUARTERS[state.q]}` : ""}: ` +
      `${shown.map(m => m.name).join(", ") || "no markets yet"}.`;
  };
  geo.addEventListener("click", e => {
    const b = e.target.closest("button[data-r]"); if (!b || b.dataset.r === state.r) return;
    state.r = b.dataset.r; go(state.r || "global"); update();
  });
  box.addEventListener("click", e => {
    const b = e.target.closest("button[data-q]"); if (!b) return;
    const q = Number(b.dataset.q || 0);
    state.q = state.q === q ? 0 : q; update();
  });
  update();
}

// Tooltip: hover or keyboard focus previews a market (name, target month or quarter, status; it never blocks the
// markers around it). Click, tap or Enter opens it with the market's next step as a link: Enter moves focus to the link,
// Escape returns. Clicking a highlighted country opens its marker.
function wireTooltip(map, markets, eventCities){
  const tip = map.querySelector("#rm-tip"), pins = [...map.querySelectorAll(".rm-pin")];
  let pinned = null, timer = 0, quiet = false;
  const cancel = () => clearTimeout(timer);
  const show = (pin, open = false) => {
    cancel();
    const m = markets[Number(pin.dataset.i)], act = cityAction(m, eventCities);
    tip.innerHTML = `<strong>${esc(placeLabel(m))}</strong>${m.level === "country" ? `<span>Country target · city to be confirmed</span>` : ""}
      <span>Target: ${esc(whenLabel(m))} · Q${esc(m.quarter)} ${esc(QUARTERS[m.quarter] || "")}</span>
      <span class="rm-tip__status">${esc(STATUS_LABEL[m.status] || "")}${m.launch_date ? ` · Launch ${esc(launchLabel(m.launch_date))}` : ""}</span>
      ${act && open ? `<a class="rm-tip__link${act.kind === "events" ? " rm-tip__link--events" : ""}" href="${esc(act.href)}">${esc(act.label)}</a>` : ""}`;
    const box = map.getBoundingClientRect(), p = pin.querySelector(".rm-pin__dot").getBoundingClientRect();
    const x = p.left + p.width / 2 - box.left, y = p.top + p.height / 2 - box.top;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.classList.toggle("rm-tip--below", y < box.height * 0.42 || box.width < 560);   // phones: never cover the text above
    tip.classList.toggle("rm-tip--left", x > box.width * 0.8);
    tip.classList.toggle("rm-tip--right", x < box.width * 0.2);
    tip.hidden = false;
    tip.classList.toggle("is-open", open);
    pins.forEach(p2 => p2.classList.toggle("is-active", p2 === pin));
    const link = tip.querySelector("a");
    link?.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); const p2 = pinned; hide(); quiet = true; p2?.focus(); quiet = false; }
      if (e.key === "Tab") { e.preventDefault(); const p2 = pinned, i = pins.indexOf(p2); hide();
        (e.shiftKey ? p2 : pins.slice(i + 1).find(x2 => x2.getAttribute("tabindex") === "0") || p2)?.focus(); }
    });
  };
  const hide = () => { cancel(); tip.hidden = true; pinned = null; pins.forEach(p => p.classList.remove("is-active")); };
  const later = () => { cancel(); timer = setTimeout(() => { if (!pinned) hide(); }, 120); };
  const open = pin => { if (pinned === pin) return hide(); pinned = pin; show(pin, true); };
  // Close markers' tap areas overlap (Houston and Austin on a phone): a pointer goes to the marker whose dot is nearest,
  // not to whichever marker happens to be drawn on top. Keyboard events carry no position and keep their own marker.
  const nearest = (pin, e) => {
    if (!e.clientX && !e.clientY) return pin;
    let best = pin, bestD = Infinity;
    for (const p of pins) {
      const r = p.querySelector(".rm-pin__dot").getBoundingClientRect();
      if (!r.width) continue;
      const d = Math.hypot(r.left + r.width / 2 - e.clientX, r.top + r.height / 2 - e.clientY);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  };
  pins.forEach(pin => {
    pin.addEventListener("mouseenter", e => { if (!pinned) show(nearest(pin, e)); });
    pin.addEventListener("mousemove", e => { if (!pinned) { const n = nearest(pin, e); if (!n.classList.contains("is-active")) show(n); } });
    pin.addEventListener("mouseleave", later);
    pin.addEventListener("focus", () => { if (!quiet && pinned !== pin) { pinned = null; show(pin); } });
    pin.addEventListener("blur", () => { if (!pinned && !tip.contains(document.activeElement)) later(); });
    pin.addEventListener("click", e => { e.stopPropagation(); open(nearest(pin, e)); });
    pin.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault(); pinned = pin; show(pin, true); tip.querySelector("a")?.focus();
      }
      if (e.key === "Escape") hide();
    });
  });
  map.querySelectorAll(".rm-country[data-i]").forEach(shape => {
    const pin = pins.find(p => p.dataset.i === shape.dataset.i);
    shape.addEventListener("click", e => { e.stopPropagation(); open(pin); });
    shape.addEventListener("mouseenter", () => { if (!pinned) show(pin); });
    shape.addEventListener("mouseleave", later);
  });
  map.addEventListener("rm-view", hide);
  document.addEventListener("click", e => { if (!map.contains(e.target)) hide(); });
}

export async function mountRoadmap(section){
  if (!section) return;
  const [rm, events] = await Promise.all([loadRoadmap(), listEvents().catch(() => [])]);
  const markets = rm.markets.filter(drawable);
  if (!rm.visible || !markets.length) return;            // admins can hide the whole section
  // Cities with published, not finished events (public_events only lists published ones).
  const eventCities = new Set(events.filter(e => !["completed", "cancelled"].includes(e.status)).map(e => e.city_slug).filter(Boolean));
  const set = (k, v) => section.querySelectorAll(`[data-rm="${k}"]`).forEach(el => { el.textContent = v; });
  set("markets", String(markets.length));
  set("countries", String(new Set(markets.map(m => m.country)).size));
  set("target", rm.target);
  const pts = markets.map(m => (m.level === "country" ? COUNTRIES[m.country].at : project(m.lon, m.lat)).map(v => Math.round(v * 10) / 10));
  const hub = Math.max(0, markets.findIndex(m => m.status === "founding"));
  const map = section.querySelector("#rm-map");
  section.hidden = false;                                  // visible first, so the map can measure itself
  map.insertAdjacentHTML("afterbegin", mapSvg(markets, pts, hub));
  section.querySelector("#rm-legend").innerHTML = legend(markets);
  const go = viewer(map.querySelector(".rm-svg"));
  const cards = section.querySelector("#rm-quarters");
  wireFilters(section, markets, v => { map.dispatchEvent(new Event("rm-view")); go(v); }, state => {
    cards.innerHTML = quarterCards(markets, state.r);
    cards.querySelectorAll(".rm-q").forEach(el => {
      el.classList.toggle("is-selected", !!state.q && Number(el.dataset.q) === state.q);
      el.classList.toggle("is-dim", !!state.q && Number(el.dataset.q) !== state.q);
    });
  });
  wireTooltip(map, markets, eventCities);
  // One subtle reveal for this section only: the connections fade in once, then flow slowly (none with reduced motion).
  if (!("IntersectionObserver" in window)) return section.classList.add("is-in");
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { section.classList.add("is-in"); io.disconnect(); }
  }, { threshold: 0.2 });
  io.observe(map);
}
