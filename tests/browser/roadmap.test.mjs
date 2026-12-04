// Browser checks for the 2027 expansion roadmap and City Partner recruitment:
//  - homepage roadmap (preview data and database data): map markers at the right projected positions, Boston hub,
//    tooltips by mouse, keyboard and tap, reduced motion, admin visibility switch, page hierarchy, layouts 320–1280 px;
//  - partners.html City Partner form: city list from the roadmap, "Other city", exact payload, required fields;
//  - Admin → Partners: applications (counts, filters, search, details, status, notes), roadmap editor, settings;
//  - Admin → Records no longer lists City Partner applications.
// Production CSP is served on every page. Database rules are tested in tests/db/86_expansion_city_partners.test.sql.
// Run: node tests/browser/roadmap.test.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const CSP = (await readFile(join(PUBLIC, "_headers"), "utf8")).match(/Content-Security-Policy: (.+)/)[1];
const CONFIG = String(await readFile(join(PUBLIC, "config/site.config.js")));
const PREVIEW_CONFIG = CONFIG.replace(/url: "[^"]*",/, 'url: "",');
const LIVE_CONFIG = CONFIG.replace(/url: "[^"]*",/, 'url: "https://fake.supabase.co",').replace(/publishableKey: "[^"]*"/, 'publishableKey: "fake-key"');
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  try {
    const body = path === "config/site.config.js" ? (req.headers.cookie?.includes("mode=preview") ? PREVIEW_CONFIG : LIVE_CONFIG)
      : await readFile(join(PUBLIC, path));
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream", "Content-Security-Policy": CSP }); res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(0);
const BASE = `http://localhost:${server.address().port}/`;

// Stand-in client that applies eq/neq filters, so per-key reads behave like the real API.
const FAKE = `
const S = window.__fake; S.calls = { push: c => window.__record(JSON.parse(JSON.stringify(c))) };
function query(t){ const f = []; const rows = () => (S.tables[t] || []).filter(r => f.every(fn => fn(r)));
  const q = { select(){return q}, order(){return q}, limit(){return q},
    eq(k, v){ f.push(r => r[k] === v); S.calls.push(["eq", t, k, v]); return q; },
    neq(k, v){ f.push(r => r[k] !== v); S.calls.push(["neq", t, k, v]); return q; },
    maybeSingle(){ return Promise.resolve(S.tableError?.[t] ? { data: null, error: S.tableError[t] } : { data: rows()[0] ?? null, error: null }); },
    then(ok, bad){ return Promise.resolve(S.tableError?.[t] ? { data: null, error: S.tableError[t] } : { data: rows(), error: null }).then(ok, bad); } };
  return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => ({}),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1" } }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    const e = (S.rpcError || {})[name]; if (e) return { data: null, error: e };
    return { data: (S.rpc || {})[name] ?? null, error: null }; },
  from: t => query(t),
  functions: { invoke: async (name, { body }) => { S.calls.push(["fn", name, body]);
    const e = (S.fnError || {})[name]; if (e) return { error: { message: "x", context: { json: async () => ({ error: e }) } } };
    return { data: { ok: true } }; } },
}; } };`;

const failures = []; let checks = 0;
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };
const browser = await chromium.launch();
async function open(path, { preview = false, viewport = { width: 1280, height: 900 }, reducedMotion = "no-preference", state = {} } = {}){
  const ctx = await browser.newContext({ viewport, reducedMotion });
  if (preview) await ctx.addCookies([{ name: "mode", value: "preview", url: BASE }]);
  const recorded = [];
  await ctx.exposeBinding("__record", (_s, c) => { recorded.push(c); });
  await ctx.route("**/assets/vendor/supabase-js-2.45.4/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.addInitScript(s => { window.__fake = s; }, { rpc: {}, tables: { public_events: [], public_settings: [] }, session: null, ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + path, { waitUntil: "load" });
  await page.waitForTimeout(300);
  return { page, ctx, errors, calls: () => recorded, rpc: n => recorded.filter(c => c[0] === "rpc" && c[1] === n) };
}

// Expected marker centres: d3.geoAlbers fitted to the 960×600 map (generator output), within 0.5 px.
const EXPECTED = { boston: [888.69, 161.64], "new-york": [850.87, 208.89], "washington-dc": [809.8, 258.96], chicago: [626.08, 218.96],
  miami: [805.25, 555.33], austin: [456.84, 482.42], dallas: [475.28, 427.16], seattle: [101.18, 44.38],
  "los-angeles": [90.68, 351.99], "san-francisco": [40.21, 253.26] };
const ORDER = Object.keys(EXPECTED);
const pinPositions = page => page.$$eval(".rm-pin", ps => ps.map(p => {
  const m = p.getAttribute("transform").match(/translate\(([-\d.]+) ([-\d.]+)\)/); return [Number(m[1]), Number(m[2])]; }));

// ---------- homepage, preview data, three widths ----------
for (const [w, h] of [[1280, 900], [768, 1024], [390, 844], [320, 640]]) {
  const name = `home-${w}`;
  const { page, ctx, errors } = await open("index.html", { preview: true, viewport: { width: w, height: h } });
  const sec = page.locator("#roadmap");
  await sec.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  ok(await sec.isVisible(), name, "roadmap hidden");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), name, "horizontal scroll");
  ok(errors.length === 0, name, errors.join(" | "));
  if (w === 1280) {
    const text = await sec.innerText();
    for (const t of ["Our 2027 vision", "Born in Boston. Built for America.", "Connecting America's innovation hubs. One city at a time.",
      "Target completion: December 2027", "Proposed expansion roadmap. Targets are subject to local partnerships and operational readiness.",
      "Your city. Your community.", "Help shape the next chapter of AI Pitch & Beyond.", "Foundation", "Regional Expansion", "National Growth", "Coast to Coast"])
      ok(text.includes(t), name, `missing "${t}"`);
    const goals = await page.locator(".roadmap__goals div").allInnerTexts();
    ok(JSON.stringify(goals.map(g => g.replace(/\s+/g, " ").trim())) === JSON.stringify(["Target cities 10", "Monthly events goal 20", "National network 1"]), name, `goals ${goals}`);
    ok(/not current figures/.test(await page.getAttribute(".roadmap__goals", "aria-label")), name, "goals not labelled as targets");
    const pos = await pinPositions(page);
    ok(pos.length === 10, name, `${pos.length} markers`);
    pos.forEach((p, i) => ok(Math.hypot(p[0] - EXPECTED[ORDER[i]][0], p[1] - EXPECTED[ORDER[i]][1]) < 0.5, name, `${ORDER[i]} at ${p}`));
    ok(await page.locator(".rm-pin--founding").count() === 1 && /Boston/.test(await page.getAttribute(".rm-pin--founding", "aria-label")), name, "Boston not the founding hub");
    ok(await page.locator(".rm-pin--founding .rm-halo").count() === 1 && await page.locator(".rm-halo").count() === 1, name, "Boston not highlighted");
    ok(await page.locator(".rm-pulse").count() === 0, name, "pulse without a Launching soon city");
    ok(await page.locator(".rm-pin--active, .rm-pin--launching_soon").count() === 0, name, "unconfirmed city shown as operating");
    // status colours: planned = muted gray, founding = solid gold
    ok(await page.locator(".rm-pin--planned .rm-pin__dot").first().evaluate(d => getComputedStyle(d).fill) === "rgb(44, 44, 44)", name, "planned not gray");
    ok(await page.locator(".rm-pin--founding .rm-pin__dot").evaluate(d => getComputedStyle(d).fill) === "rgb(212, 175, 55)", name, "founding not gold");
    ok(await page.locator(".rm-line").count() === 9 && await page.locator(".rm-flow").count() === 9, name, "connections from Boston");
    // quarter cards
    const cards = await page.locator(".rm-q").allInnerTexts();
    ok(cards.length === 4, name, "4 quarter cards");
    const has = (i, list) => list.every(c => cards[i].includes(c));
    ok(has(0, ["Q1 2027", "Boston", "Founding city", "New York City", "2 of 10 cities"]) && has(1, ["Q2 2027", "Washington DC", "Chicago", "4 of 10 cities"])
      && has(2, ["Q3 2027", "Miami", "Austin", "Dallas", "7 of 10 cities"]) && has(3, ["Q4 2027", "Seattle", "Los Angeles", "San Francisco", "10 of 10 cities"]),
      name, `cities per quarter ${cards.join(" | ")}`);
    ok(JSON.stringify(await page.$$eval(".rm-bar__fill", r => r.map(x => x.getAttribute("width")))) === '["20","40","70","100"]', name, "progress bars");
    ok(!/January|February|March|April|May|June|July|August|September|October|November/.test(await sec.innerText()), name, "a month is promised");
    const tops = await page.locator(".rm-q").evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
    ok(new Set(tops).size === 1, name, "quarter cards not in one row on desktop");
    // CTA: secondary (outlined) button to the City Partner form; event CTAs stay primary
    const cta = page.locator(".roadmap__cta a");
    ok(await cta.innerText() === "Become a City Partner" && await cta.getAttribute("href") === "partners.html#city-partner"
       && /btn--ghost/.test(await cta.getAttribute("class")) && !/btn--primary/.test(await cta.getAttribute("class")), name, "CTA");
    ok(await sec.locator(".btn--primary").count() === 0, name, "a primary button competes with events");
    // hierarchy: roadmap is the last section, after events, VIP and the waitlist; nothing fixed or modal added
    const order = await page.$$eval("main > section", s => s.map(x => x.id || x.className));
    ok(order.at(-1) === "roadmap" && order.indexOf("upcoming") < order.indexOf("waitlist") && order.indexOf("waitlist") < order.indexOf("roadmap"), name, `order ${order}`);
    ok(await sec.evaluate(s => [...s.querySelectorAll("*")].every(e => !["fixed", "sticky"].includes(getComputedStyle(e).position))), name, "fixed or sticky element");
    ok(await page.locator("dialog, [role=dialog]").count() === 0, name, "pop-up");
    // mouse: tooltip with name, quarter and status
    await page.locator(".rm-pin__hit").nth(3).hover();
    const tip = page.locator("#rm-tip");
    ok(await tip.isVisible() && /Chicago/.test(await tip.innerText()) && /Q2 2027/.test(await tip.innerText()) && /Planned/.test(await tip.innerText()), name, "hover tooltip");
    ok(await tip.locator("a").count() === 0 && await tip.evaluate(t => getComputedStyle(t).pointerEvents) === "none", name, "hover preview blocks nearby markers");
    await page.mouse.move(5, 5); await page.waitForTimeout(200);
    ok(await tip.isHidden(), name, "tooltip stays after hover");
    // click a planned city: its City Partner link, with the city preselected
    await page.locator(".rm-pin__hit").nth(3).click();
    const plink = tip.locator("a");
    ok(await plink.innerText() === "Become a City Partner" && await plink.getAttribute("href") === "partners.html?city=chicago#city-partner", name, "planned city CTA");
    ok(!/rm-tip__link--events/.test(await plink.getAttribute("class")), name, "partner CTA styled as primary");
    await page.mouse.move(5, 5); await page.waitForTimeout(200);
    ok(await tip.isVisible(), name, "opened tooltip closed by moving the mouse");
    await page.locator(".roadmap__note").click();
    ok(await tip.isHidden(), name, "click outside");
    // quarter selector
    const qb = page.locator(".rm-filter button");
    ok(JSON.stringify(await qb.allInnerTexts()) === '["All","Q1","Q2","Q3","Q4"]', name, "quarter buttons");
    await qb.nth(2).click();
    const dimmed = await page.$$eval(".rm-pin", ps => ps.map(p => p.classList.contains("is-dim")));
    ok(JSON.stringify(dimmed) === JSON.stringify(ORDER.map(k => !["washington-dc", "chicago"].includes(k))), name, `Q2 highlight ${dimmed}`);
    ok(await page.locator(".rm-q.is-selected").count() === 1 && /Q2 2027/.test(await page.locator(".rm-q.is-selected").innerText()), name, "Q2 card");
    ok(/Q2 2027, Regional Expansion: Washington DC, Chicago\. 4 of 10 cities/.test(await page.locator("#rm-focus").textContent()), name, "Q2 announced");
    ok(await qb.nth(2).getAttribute("aria-pressed") === "true" && await qb.nth(0).getAttribute("aria-pressed") === "false", name, "pressed state");
    await qb.nth(2).click();
    ok(await page.locator(".rm-pin.is-dim, .rm-q.is-dim").count() === 0 && await qb.nth(0).getAttribute("aria-pressed") === "true", name, "second click clears");
    await qb.nth(4).click(); await qb.nth(0).click();
    ok(await page.locator(".rm-pin.is-dim").count() === 0, name, "All clears");
    // keyboard: Tab reaches markers in order; focus shows the tooltip; Escape hides it
    await qb.last().focus();
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => document.activeElement.getAttribute("aria-label"));
    ok(/^Boston: Q1 2027, Founding city$/.test(focused || ""), name, `first focus ${focused}`);
    ok(await tip.isVisible() && /Boston/.test(await tip.innerText()), name, "focus tooltip");
    ok(await page.evaluate(() => document.activeElement.getAttribute("aria-describedby")) === "rm-tip", name, "tooltip not described");
    await page.keyboard.press("Escape");
    ok(await tip.isHidden(), name, "Escape");
    // Enter opens Boston: its published events (registration / waitlist) are one Tab-free step away
    await page.keyboard.press("Enter");
    const act = await page.evaluate(() => [document.activeElement.textContent, document.activeElement.getAttribute("href")]);
    ok(JSON.stringify(act) === '["See upcoming events","events.html?city=boston#calendar-section"]', name, `Boston action ${act}`);
    await page.keyboard.press("Escape");
    ok(/^Boston/.test(await page.evaluate(() => document.activeElement.getAttribute("aria-label"))) && await tip.isHidden(), name, "Escape returns to the marker");
    await page.keyboard.press("Enter"); await page.keyboard.press("Tab");
    ok(/^New York City: Q1 2027, Planned$/.test(await page.evaluate(() => document.activeElement.getAttribute("aria-label"))), name, "Tab from the link to the next marker");
    // reveal ran once; connections flow
    ok(await sec.evaluate(s => s.classList.contains("is-in")), name, "reveal");
    await page.waitForTimeout(1500);
    ok(await page.locator(".rm-flow").first().evaluate(l => getComputedStyle(l).animationName) === "rm-flow", name, "connections not animated");
    await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/home-desktop.png` : "/dev/null" }).catch(() => {});
  }
  if (w <= 390) {
    // phones: labels hidden (cards list every city), markers enlarged, tap opens the tooltip below the marker
    ok(await page.locator(".rm-pin__label").first().isHidden(), name, "map labels on a phone");
    const box = await page.locator(".rm-pin__dot").nth(1).boundingBox();
    ok(box.width >= 6, name, `marker too small (${box.width})`);
    await page.locator(".rm-pin__hit").nth(1).click();
    const tip = page.locator("#rm-tip");
    ok(await tip.isVisible() && /New York City/.test(await tip.innerText()) && await tip.locator('a[href="partners.html?city=new-york#city-partner"]').count() === 1, name, "tap tooltip + CTA");
    const tb = await tip.boundingBox(), vw = w;
    ok(tb.x >= 0 && tb.x + tb.width <= vw + 1, name, `tooltip off screen ${JSON.stringify(tb)}`);
    ok(tb.y > (await page.locator(".roadmap__goals").boundingBox()).y + 40, name, "tooltip covers the goals");
    await page.locator(".roadmap__note").click();
    ok(await tip.isHidden(), name, "tap elsewhere closes");
    const cols = await page.locator(".rm-q").evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().left))).size);
    ok(cols <= 2, name, `${cols} card columns on a phone`);
  }
  await ctx.close();
}

// ---------- reduced motion: no pulse, lines visible immediately ----------
{
  const { page, ctx } = await open("index.html", { preview: true, reducedMotion: "reduce" });
  await page.locator("#roadmap").scrollIntoViewIfNeeded();
  ok(await page.locator(".rm-flow").first().evaluate(p => getComputedStyle(p).animationName) === "none", "reduced-motion", "connections animate");
  ok(await page.locator(".rm-line").first().evaluate(l => getComputedStyle(l).strokeOpacity) === "0.3", "reduced-motion", "lines hidden");
  ok(await page.locator(".rm-pin").nth(5).evaluate(p => getComputedStyle(p).opacity) === "1", "reduced-motion", "markers hidden");
  await ctx.close();
}

// ---------- database data: admin statuses, launch dates, order; hidden when switched off; fallback on error ----------
const CITY = (o) => ({ slug: "x", name: "X", roadmap_quarter: 2, public_status: "planned", launch_date: null, latitude: 40.7128, longitude: -74.006, show_on_roadmap: true, ...o });
const DB_CITIES = [CITY({ id: "c-bos", slug: "boston", name: "Boston", roadmap_quarter: 1, public_status: "founding", latitude: 42.3601, longitude: -71.0589, is_active: true, roadmap_position: 10 }),
  CITY({ id: "c-nyc", slug: "new-york", name: "New York", public_status: "launching_soon", launch_date: "2027-04-15", roadmap_position: 20 }),
  CITY({ id: "c-den", slug: "denver", name: "Denver<script>", roadmap_quarter: 3, latitude: 39.7392, longitude: -104.9903, roadmap_position: 30 }),
  CITY({ id: "c-hid", slug: "hidden", name: "Hidden City", show_on_roadmap: false, roadmap_position: 40 })];
{
  const { page, ctx, errors, calls } = await open("index.html", { state: { tables: { public_events: [], cities: DB_CITIES,
    public_settings: [{ key: "roadmap", value: { visible: true, target: "Q4 2027" } }] } } });
  await page.locator("#roadmap").scrollIntoViewIfNeeded();
  ok(await page.locator(".rm-pin").count() === 3, "home-db", "hidden city on the map");
  ok(calls().some(c => c[0] === "eq" && c[1] === "cities" && c[2] === "show_on_roadmap" && c[3] === true), "home-db", "not filtered by show_on_roadmap");
  ok(/Q4 2027/.test(await page.locator(".roadmap__target").innerText()), "home-db", "target from settings");
  ok(/^3$/.test(await page.locator('[data-rm="cities"]').innerText()), "home-db", "target-city count from data");
  ok(await page.locator(".rm-pin--launching_soon").count() === 1, "home-db", "admin status");
  ok((await page.locator(".rm-q").nth(1).innerText()).includes("Launching soon · April 15, 2027"), "home-db", "confirmed launch date");
  ok((await page.locator(".rm-q").nth(2).innerText()).includes("Denver<script>"), "home-db", "name not escaped");
  ok(/To be announced/.test(await page.locator(".rm-q").nth(3).innerText()), "home-db", "empty quarter");
  ok(errors.length === 0, "home-db", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("index.html", { state: { tables: { public_events: [], cities: DB_CITIES,
    public_settings: [{ key: "roadmap", value: { visible: false, target: "December 2027" } }] } } });
  ok(await page.locator("#roadmap").isHidden(), "home-hidden", "visible although switched off");
  ok(await page.locator("#upcoming").isVisible() && await page.locator("#waitlist").isVisible(), "home-hidden", "events or waitlist affected");
  await ctx.close();
}
{ // city actions by status: operating city with published events → its events; operating without events → nothing;
  // Launching soon → pulsing gold + City Partner link; Active → solid gold
  const EV = (slug, city, status = "planned") => ({ slug, city_slug: city, city_short: city, status, planned_month: "2027-05-01", event_type: "AI Pitch Night",
    theme: "T", ticket_types: [], registration_status: "waitlist", logistics_published: false });
  const cities = [CITY({ slug: "boston", name: "Boston", roadmap_quarter: 1, public_status: "founding", latitude: 42.3601, longitude: -71.0589 }),
    CITY({ slug: "chicago", name: "Chicago", roadmap_quarter: 2, public_status: "active", latitude: 41.8781, longitude: -87.6298 }),
    CITY({ slug: "miami", name: "Miami", roadmap_quarter: 3, public_status: "active", latitude: 25.7617, longitude: -80.1918 }),
    CITY({ slug: "austin", name: "Austin", roadmap_quarter: 3, public_status: "launching_soon", latitude: 30.2672, longitude: -97.7431 })];
  const { page, ctx, errors } = await open("index.html", { state: { tables: { cities, public_settings: [],
    public_events: [EV("b1", "boston"), EV("c1", "chicago"), EV("m-old", "miami", "completed")] } } });
  await page.locator("#roadmap").scrollIntoViewIfNeeded(); await page.waitForTimeout(1500);
  const tip = page.locator("#rm-tip");
  const open1 = async i => { await page.locator(".roadmap__note").click(); await page.locator(".rm-pin__hit").nth(i).click(); return tip.locator("a"); };
  let a = await open1(1);
  ok(await a.innerText() === "See upcoming events" && await a.getAttribute("href") === "events.html?city=chicago#calendar-section"
     && /rm-tip__link--events/.test(await a.getAttribute("class")), "home-status", "active city with events");
  a = await open1(2);
  ok(await a.count() === 0 && /Active/.test(await tip.innerText()), "home-status", "active city without upcoming events offers a link");
  a = await open1(3);
  ok(await a.getAttribute("href") === "partners.html?city=austin#city-partner", "home-status", "launching soon CTA");
  ok(await page.locator(".rm-pin--launching_soon .rm-pulse").count() === 1 && await page.locator(".rm-pulse").count() === 1, "home-status", "pulse only on Launching soon");
  ok(await page.locator(".rm-pulse").evaluate(p => getComputedStyle(p).animationName) === "rm-pulse", "home-status", "Launching soon not pulsing");
  ok(await page.locator(".rm-pin--active .rm-pin__dot").first().evaluate(d => getComputedStyle(d).fill) === "rgb(212, 175, 55)", "home-status", "Active not solid gold");
  ok(JSON.stringify(await page.$$eval("#rm-legend li", l => l.map(x => x.textContent))) === '["Founding city","Launching soon","Active"]', "home-status", "legend");
  ok(errors.length === 0, "home-status", errors.join(" | "));
  await ctx.close();
}
{ // events.html?city=…: one city's events; unknown city → every event, no note
  const { page, ctx, errors } = await open("events.html?city=boston", { preview: true });
  ok(/Showing events in Boston/.test(await page.locator("#cal-city").innerText()) && await page.locator("#calendar .cal-item").count() > 5, "events-city", "Boston filter");
  ok(await page.getAttribute("#cal-city a", "href") === "events.html#calendar-section", "events-city", "show all link");
  ok(errors.length === 0, "events-city", errors.join(" | "));
  await ctx.close();
  const b = await open("events.html?city=seattle", { preview: true });
  ok(await b.page.locator("#cal-city").isHidden() && await b.page.locator("#calendar .cal-item").count() > 5, "events-city", "city without events hides the calendar");
  await b.ctx.close();
}
{ // roadmap migration not deployed yet (column missing): built-in roadmap, no error shown
  const { page, ctx } = await open("index.html", { state: { tableError: { cities: { message: "column cities.roadmap_quarter does not exist" } } } });
  ok(await page.locator(".rm-pin").count() === 10, "home-fallback", "fallback roadmap");
  await ctx.close();
}

// ---------- partners.html: City Partner form ----------
{
  const { page, ctx, errors, calls } = await open("partners.html#city-partner", { state: { tables: { partners: [], cities: DB_CITIES } } });
  const opts = await page.$$eval("#cp-city option", o => o.map(x => [x.value, x.textContent]));
  ok(JSON.stringify(opts) === JSON.stringify([["", "Choose a city"], ["boston", "Boston"], ["new-york", "New York"], ["denver", "Denver<script>"], ["other", "Other city"]]), "cp-form", `options ${JSON.stringify(opts)}`);
  const text = await page.locator("#city-partner").innerText();
  for (const t of ["Organizes and hosts", "venues and sponsors", "startups, founders and investors", "Grows the local community", "local marketing",
    "Records pitches", "operational updates", "brand, the platform and ticketing, national marketing strategy, advertising optimization and media editing"])
    ok(text.toLowerCase().includes(t.toLowerCase()), "cp-form", `responsibility "${t}"`);
  ok(!/%|equity|salary|commission|revenue share|guarantee/i.test(text), "cp-form", "compensation or earnings language");
  ok(/doesn't create a role, employment or any financial arrangement/.test(text), "cp-form", "no-promise note");
  // required fields block submission
  await page.click("#city-partner-form button[type=submit]");
  ok(!calls().some(c => c[0] === "fn"), "cp-form", "submitted with empty required fields");
  // other city
  ok(await page.locator("#cp-other-wrap").isHidden(), "cp-form", "other city shown by default");
  await page.selectOption("#cp-city", "other");
  ok(await page.locator("#cp-other").isVisible() && await page.locator("#cp-other").isEnabled(), "cp-form", "other city not shown");
  await page.fill("#cp-name", "Nia Park"); await page.fill("#cp-email", "nia@example.com");
  await page.fill("#cp-li", "https://www.linkedin.com/in/nia"); await page.fill("#cp-other", "Denver, CO");
  await page.fill("#cp-role", "Community lead"); await page.selectOption("#cp-avail", "5_10");
  await page.fill("#cp-why", "Build the local founder scene."); await page.fill("#cp-ev", "Ran 12 meetups");
  await page.click("#city-partner-form button[type=submit]");
  await page.waitForTimeout(300);
  const fn = calls().filter(c => c[0] === "fn");
  ok(fn.length === 1 && fn[0][1] === "submit-partner-inquiry", "cp-form", "not sent to submit-partner-inquiry");
  const body = fn[0]?.[2] || {};
  ok(body.partnership_interest === "city_partner" && body.preferred_city === "other" && body.other_city === "Denver, CO" && body.website === ""
     && body.weekly_availability === "5_10" && body.events_experience === "Ran 12 meetups", "cp-form", `payload ${JSON.stringify(body)}`);
  ok(!["status", "role", "preferred_city_id", "city_id", "company"].some(k => k in body), "cp-form", "privileged field sent");
  ok(/Your application is in/.test(await page.locator("#city-partner-form .form-msg").innerText()), "cp-form", "success message");
  ok(await page.locator("#cp-other-wrap").isHidden() && await page.inputValue("#city-partner-form [name=partnership_interest]") === "city_partner", "cp-form", "reset state");
  // the sponsor form is unchanged and separate
  ok(await page.locator('form[data-fn="submit-partner-inquiry"]').count() === 2 && await page.locator("#pt-company").count() === 1, "cp-form", "sponsor form changed");
  ok(errors.length === 0, "cp-form", errors.join(" | "));
  await ctx.close();
}
{ // ?city= from the roadmap preselects the city; unknown values are ignored
  const { page, ctx } = await open("partners.html?city=dallas#city-partner", { preview: true });
  ok(await page.inputValue("#cp-city") === "dallas", "cp-preselect", "Dallas not preselected");
  ok(await page.evaluate(() => { const r = document.getElementById("city-partner").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), "cp-preselect", "form not in view");
  await ctx.close();
  for (const bad of ["atlantis", "other", "%3Cscript%3E"]) {
    const b = await open(`partners.html?city=${bad}#city-partner`, { preview: true });
    ok(await b.page.inputValue("#cp-city") === "" && await b.page.locator("#cp-other-wrap").isHidden(), "cp-preselect", `"${bad}" preselected something`);
    await b.ctx.close();
  }
}
{ // server error message is shown; phone layout
  const { page, ctx } = await open("partners.html#city-partner", { viewport: { width: 375, height: 812 },
    state: { tables: { partners: [], cities: DB_CITIES }, fnError: { "submit-partner-inquiry": "Enter a LinkedIn link (https://www.linkedin.com/…)." } } });
  await page.selectOption("#cp-city", "new-york");
  await page.fill("#cp-name", "Nia"); await page.fill("#cp-email", "nia@example.com"); await page.fill("#cp-li", "https://www.linkedin.com/in/nia");
  await page.fill("#cp-role", "Lead"); await page.selectOption("#cp-avail", "under_5"); await page.fill("#cp-why", "Why");
  await page.click("#city-partner-form button[type=submit]"); await page.waitForTimeout(300);
  ok(/LinkedIn link/.test(await page.locator("#city-partner-form .form-msg").innerText()), "cp-form-error", "server error not shown");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "cp-form-error", "horizontal scroll on a phone");
  await ctx.close();
}
{ // preview mode: built-in city list, clear "not connected" message
  const { page, ctx, calls } = await open("partners.html#city-partner", { preview: true });
  ok(await page.locator("#cp-city option").count() === 12, "cp-form-preview", "city list");
  await page.selectOption("#cp-city", "seattle");
  await page.fill("#cp-name", "Nia"); await page.fill("#cp-email", "nia@example.com"); await page.fill("#cp-li", "https://www.linkedin.com/in/nia");
  await page.fill("#cp-role", "Lead"); await page.selectOption("#cp-avail", "under_5"); await page.fill("#cp-why", "Why");
  await page.click("#city-partner-form button[type=submit]"); await page.waitForTimeout(200);
  ok(/connected/i.test(await page.locator("#city-partner-form .form-msg").innerText()) && !calls().some(c => c[0] === "fn"), "cp-form-preview", "preview message");
  await ctx.close();
}

// ---------- Admin → Partners ----------
const SESSION = { user: { id: "a1", email: "admin@example.org", user_metadata: {} } };
const APP = (o) => ({ id: "i1", created_at: "2026-12-02T15:00:00Z", name: "Nia Park", email: "nia@example.com", partnership_interest: "city_partner",
  linkedin_url: "https://www.linkedin.com/in/nia", preferred_city_id: "c-nyc", other_city: null, professional_role: "Community lead",
  experience: null, events_experience: "Ran 12 meetups", community_experience: null, marketing_experience: null, motivation: "Build NYC.",
  weekly_availability: "5_10", message: null, status: "new", status_changed_at: null, ...o });
const APPS = [APP(), APP({ id: "i2", name: "Otto <b>Ray</b>", email: "otto@example.com", preferred_city_id: null, other_city: "Denver", status: "interview", created_at: "2026-11-20T12:00:00Z" }),
  APP({ id: "i3", name: "Ada", email: "ada@example.com", preferred_city_id: "c-den", status: "approved", created_at: "2026-12-03T12:00:00Z", linkedin_url: "javascript:alert(1)" }),
  { id: "s1", created_at: "2026-12-01T12:00:00Z", name: "Sam", company: "Venue Co", email: "sam@venue.co", partnership_interest: "event_sponsor", status: "new" }];
const ADMIN = { session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_partner_notify_email: "team@example.org" },
  tables: { partners: [], cities: DB_CITIES, partner_inquiries: APPS, public_settings: [{ key: "roadmap", value: { visible: true, target: "December 2027" } }],
    partner_inquiry_notes: [{ id: "n1", inquiry_id: "i1", note: "Strong <i>fit</i>", created_at: "2026-12-03T10:00:00Z" }] } };
{
  const { page, ctx, errors, rpc, calls } = await open("admin/partners.html", { state: ADMIN });
  ok(calls().some(c => c[0] === "eq" && c[1] === "partner_inquiries" && c[2] === "partnership_interest" && c[3] === "city_partner"), "admin-cp", "not filtered to city partners");
  ok(/3 of 3 applications/.test(await page.locator("#cp-summary").innerText()), "admin-cp", "count");
  const counts = await page.locator("#cp-cities tbody tr").allInnerTexts();
  const row = n => counts.find(r => r.startsWith(n)) || "";
  ok(/Headquarters/.test(row("Boston")) && /No partner selected/.test(row("New York")) && /Selected/.test(row("Denver")) && /\t1\t/.test(row("Other cities")), "admin-cp", `counts ${counts.join(" / ")}`);
  ok(!counts.some(r => r.startsWith("Hidden City")), "admin-cp", "hidden city counted");
  // filters
  await page.selectOption("#cp-f-city", "c-nyc");
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()), "admin-cp", "city filter");
  await page.selectOption("#cp-f-city", "other");
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()) && /Otto <b>Ray<\/b>/.test(await page.locator("#cp-table").innerText()), "admin-cp", "other-city filter / escaping");
  await page.selectOption("#cp-f-city", "");
  await page.selectOption("#cp-f-status", "approved");
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()), "admin-cp", "status filter");
  await page.selectOption("#cp-f-status", "");
  await page.fill("#cp-f-from", "2026-12-01");
  ok(/2 of 3/.test(await page.locator("#cp-summary").innerText()), "admin-cp", "date filter");
  await page.fill("#cp-f-from", "");
  await page.fill("#cp-q", "OTTO@");
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()), "admin-cp", "search by email");
  await page.fill("#cp-q", "");
  ok(await page.$$eval("#cp-f-status option", o => o.map(x => x.textContent).join("|")) === "All statuses|New|Under review|Interview|Approved|Declined", "admin-cp", "statuses");
  // details
  await page.click('[data-open="i1"]');
  const d = await page.locator("#cp-detail").innerText();
  ok(/Nia Park: New York/.test(d) && /Build NYC\./.test(d) && /Ran 12 meetups/.test(d) && /5–10 hours a week/.test(d), "admin-cp", "details");
  ok(/Strong <i>fit<\/i>/.test(d), "admin-cp", "note escaped");
  ok(await page.getAttribute("#cp-d-mail", "href") === "mailto:nia@example.com?subject=Your%20AI%20Pitch%20%26%20Beyond%20City%20Partner%20application", "admin-cp", "mailto");
  ok(await page.locator('#cp-detail a[href="https://www.linkedin.com/in/nia"][rel~="noopener"]').count() === 1, "admin-cp", "LinkedIn link");
  // status (explicit button, no email, no role)
  await page.selectOption("#cp-d-status", "approved");
  ok(rpc("admin_set_status").length === 0, "admin-cp", "status saved without the button");
  await page.click("#cp-d-save"); await page.waitForTimeout(150);
  const st = rpc("admin_set_status");
  ok(st.length === 1 && JSON.stringify(st[0][2]) === JSON.stringify({ p_entity: "partner_inquiries", p_id: "i1", p_status: "approved" }), "admin-cp", `status rpc ${JSON.stringify(st)}`);
  ok(/No email was sent and no access was granted/.test(await page.locator("#cp-d-msg").innerText()), "admin-cp", "status message");
  ok(!calls().some(c => c[0] === "fn") && rpc("admin_grant_role").length === 0, "admin-cp", "email or role on approval");
  ok(/Selected/.test((await page.locator("#cp-cities tbody tr").allInnerTexts()).find(r => r.startsWith("New York"))), "admin-cp", "counts not refreshed");
  // notes
  await page.fill("#cp-note", "Call on Monday");
  await page.click("#cp-note-form button"); await page.waitForTimeout(150);
  const nt = rpc("admin_add_partner_note");
  ok(nt.length === 1 && nt[0][2].p_inquiry === "i1" && nt[0][2].p_note === "Call on Monday", "admin-cp", "note rpc");
  // Ada's unsafe LinkedIn value is not linked
  await page.click('[data-open="i3"]');
  ok(await page.locator('#cp-detail a[href^="javascript"]').count() === 0, "admin-cp", "unsafe link");
  ok(errors.length === 0, "admin-cp", errors.join(" | "));

  // ---------- roadmap editor ----------
  const rm = await page.locator("#rm-table tbody tr").allInnerTexts();
  ok(rm.length === 4 && /Hidden/.test(rm[3]), "admin-rm", `roadmap rows ${rm.length}`);
  ok(await page.isChecked("#rm-settings [name=visible]") && await page.inputValue("#rm-target") === "December 2027" && await page.inputValue("#rm-notify") === "team@example.org", "admin-rm", "settings loaded");
  await page.uncheck("#rm-settings [name=visible]"); await page.fill("#rm-notify", "");
  await page.click("#rm-settings button"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_set_roadmap_settings")[0]?.[2]) === JSON.stringify({ p_visible: false, p_target: "December 2027" })
     && rpc("admin_set_partner_notify_email")[0]?.[2].p_email === "", "admin-rm", "settings rpc");
  await page.click('[data-city="c-nyc"]');
  ok(await page.inputValue("#rc-name") === "New York" && await page.inputValue("#rc-status") === "launching_soon" && await page.inputValue("#rc-date") === "2027-04-15", "admin-rm", "edit form");
  await page.selectOption("#rc-status", "active");
  ok(await page.locator("#rc-confirm-wrap").isVisible(), "admin-rm", "Active confirmation not asked");
  await page.click("#rm-city-form button[type=submit]");
  ok(rpc("admin_save_roadmap_city").length === 0, "admin-rm", "Active saved without confirmation");
  await page.check("#rm-city-form [name=confirm_active]");
  await page.click("#rm-city-form button[type=submit]"); await page.waitForTimeout(200);
  const sv = rpc("admin_save_roadmap_city")[0]?.[2] || {};
  ok(sv.p_id === "c-nyc" && sv.p_status === "active" && sv.p_confirm_active === true && sv.p_quarter === 2 && sv.p_launch_date === "2027-04-15", "admin-rm", `save ${JSON.stringify(sv)}`);
  ok(/No events or ticket sales were changed/.test(await page.locator("#rm-city-form .form-msg").innerText()), "admin-rm", "save message");
  // add a city
  await page.fill("#rc-name", "Atlanta"); await page.selectOption("#rc-q", "4"); await page.fill("#rc-lat", "33.749"); await page.fill("#rc-lon", "-84.388");
  await page.click("#rm-city-form button[type=submit]"); await page.waitForTimeout(200);
  const add = rpc("admin_save_roadmap_city")[1]?.[2] || {};
  ok(add.p_id === null && add.p_name === "Atlanta" && add.p_status === "planned" && add.p_confirm_active === false && add.p_show === true, "admin-rm", `add ${JSON.stringify(add)}`);
  // reorder: Boston down → Boston 20, New York 10; everything else as stored, never a silent Active confirmation
  let n0 = rpc("admin_save_roadmap_city").length;
  ok(await page.locator('[data-move="-1"][data-id="c-bos"]').isDisabled() && await page.locator('[data-move="1"][data-id="c-hid"]').isDisabled(), "admin-rm", "ends not disabled");
  await page.click('[data-move="1"][data-id="c-bos"]'); await page.waitForTimeout(250);
  const mv = rpc("admin_save_roadmap_city").slice(n0).map(c => [c[2].p_id, c[2].p_position, c[2].p_quarter, c[2].p_status, c[2].p_show, c[2].p_confirm_active]);
  ok(JSON.stringify(mv) === JSON.stringify([["c-nyc", 10, 2, "launching_soon", true, false], ["c-bos", 20, 1, "founding", true, false]]), "admin-rm", `reorder ${JSON.stringify(mv)}`);
  // remove from / show on the roadmap (asks first; cancelling changes nothing)
  n0 = rpc("admin_save_roadmap_city").length;
  page.once("dialog", d => d.dismiss());
  await page.click('[data-toggle="c-den"]'); await page.waitForTimeout(150);
  ok(rpc("admin_save_roadmap_city").length === n0, "admin-rm", "removed without confirmation");
  page.once("dialog", d => d.accept());
  await page.click('[data-toggle="c-den"]'); await page.waitForTimeout(250);
  const rmv = rpc("admin_save_roadmap_city").at(-1)?.[2] || {};
  ok(rmv.p_id === "c-den" && rmv.p_show === false && rmv.p_quarter === 3 && rmv.p_name === "Denver<script>", "admin-rm", `remove ${JSON.stringify(rmv)}`);
  await page.click('[data-toggle="c-hid"]'); await page.waitForTimeout(250);
  ok(rpc("admin_save_roadmap_city").at(-1)?.[2].p_show === true && rpc("admin_save_roadmap_city").at(-1)?.[2].p_id === "c-hid", "admin-rm", "show again");
  // applications by location: a city in the counts table filters the list
  await page.click('[data-city-apps="c-den"]');
  ok(await page.inputValue("#cp-f-city") === "c-den" && /1 of 3/.test(await page.locator("#cp-summary").innerText()), "admin-rm", "by-location filter");
  await page.click('[data-city-apps="other"]');
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()) && /Otto/.test(await page.locator("#cp-table").innerText()), "admin-rm", "other cities by location");
  ok(errors.length === 0, "admin-rm", errors.join(" | "));
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/admin-partners.png` : "/dev/null", fullPage: true }).catch(() => {});
  await ctx.close();
}
{ // database errors are shown, not hidden
  const { page, ctx } = await open("admin/partners.html", { state: { ...ADMIN, rpcError: { admin_set_status: { message: "Status confirmed is not allowed here" } } } });
  await page.click('[data-open="i1"]'); await page.selectOption("#cp-d-status", "declined"); await page.click("#cp-d-save"); await page.waitForTimeout(150);
  ok(/not allowed/.test(await page.locator("#cp-d-msg").innerText()), "admin-cp-error", "error not shown");
  await ctx.close();
}
{ // Records tab excludes City Partner applications
  const { page, ctx, calls } = await open("admin/index.html", { state: ADMIN });
  await page.click('[data-tab="partner_inquiries"]'); await page.waitForTimeout(200);
  ok(calls().some(c => c[0] === "neq" && c[1] === "partner_inquiries" && c[2] === "partnership_interest" && c[3] === "city_partner"), "admin-records", "city partners not excluded");
  const t = await page.locator("#table").innerText();
  ok(/Venue Co/.test(t) && !/Nia Park/.test(t), "admin-records", "records list");
  await ctx.close();
}
{ // non-admin: nothing loads
  const { page, ctx, calls } = await open("admin/partners.html", { state: { ...ADMIN, rpc: { is_admin: false } } });
  ok(await page.locator("#app").isHidden() && !calls().some(c => c[0] === "eq" && c[1] === "partner_inquiries"), "admin-denied", "applications loaded for a non-admin");
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} ROADMAP AND CITY PARTNER BROWSER CHECKS PASSED (stand-in Supabase client)`);
