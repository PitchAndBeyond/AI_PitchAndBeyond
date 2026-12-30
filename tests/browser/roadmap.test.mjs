// Browser checks for the 2027 international expansion roadmap and City Partner recruitment:
//  - homepage roadmap (preview data and database data): United States + Europe map, city markers at the right projected
//    positions, country-level European targets, Boston hub, Global / United States / Europe and quarter filters,
//    tooltips by mouse, keyboard and tap, reduced motion, admin visibility switch, page hierarchy, layouts 320–1280 px;
//  - partners.html City Partner form: country + city from the roadmap, country targets, preselection, exact payload;
//  - Admin → Partners: applications (counts, filters, search, details, status, notes), market editor (country targets,
//    convert to a city, delete), settings;
//  - Admin → Records no longer lists City Partner applications.
// Production CSP is served on every page. Database rules: tests/db/86_expansion_city_partners.test.sql, 86_international_roadmap.test.sql.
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
const MAP = await import(new URL("../../public/assets/js/world-map-data.js", import.meta.url));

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
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1",
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal || "aal1") === "aal2" ? "totp" : "password", timestamp: 1 }] } }) } },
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
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.addInitScript(s => { window.__fake = s; }, { rpc: {}, tables: { public_events: [], public_settings: [] }, session: null, ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + path, { waitUntil: "load" });
  await page.waitForTimeout(300);
  return { page, ctx, errors, calls: () => recorded, rpc: n => recorded.filter(c => c[0] === "rpc" && c[1] === n) };
}

// Expected marker centres: cities at their projected coordinates, country targets at the country's anchor (both from
// the generated map data, whose projection the generator checks against d3), within 0.5 px.
const SITE_MARKETS = [...CONFIG.matchAll(/\{ slug: "([^"]+)", name: "([^"]+)", country: "([A-Z]{2})", level: "(city|country)"[^}]*?(?:lat: ([-\d.]+), lon: ([-\d.]+))? \}/g)]
  .map(m => ({ slug: m[1], country: m[3], level: m[4], lat: Number(m[5]), lon: Number(m[6]) }));
const ORDER = SITE_MARKETS.map(m => m.slug);
const EXPECTED = Object.fromEntries(SITE_MARKETS.map(m => [m.slug, m.level === "country" ? MAP.COUNTRIES[m.country].at : MAP.project(m.lon, m.lat)]));
const US = ORDER.slice(0, 11), EU = ORDER.slice(11);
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
    for (const t of ["Our 2027 vision", "Born in Boston. Built for the World.", "Connecting the world's innovation hubs. One city at a time.",
      "Target completion: December 2027", "Proposed expansion roadmap. Targets are subject to local partnerships and operational readiness.",
      "European markets are shown by country until a city is confirmed.", "Our objectives for 2027, not current figures.",
      "Your city. Your community.", "Help shape the next chapter of AI Pitch & Beyond.", "Foundation", "Expansion", "Growth", "Global Reach"])
      ok(text.includes(t), name, `missing "${t}"`);
    const goals = await page.locator(".roadmap__goals div").allInnerTexts();
    ok(JSON.stringify(goals.map(g => g.replace(/\s+/g, " ").trim())) === JSON.stringify(["Target markets 16", "Countries 6", "Global network 1"]), name, `goals ${goals}`);
    ok(/not current figures/.test(await page.getAttribute(".roadmap__goals", "aria-label")), name, "goals not labelled as targets");
    const pos = await pinPositions(page);
    ok(pos.length === 16, name, `${pos.length} markers`);
    pos.forEach((p, i) => ok(Math.hypot(p[0] - EXPECTED[ORDER[i]][0], p[1] - EXPECTED[ORDER[i]][1]) < 0.5, name, `${ORDER[i]} at ${p}`));
    ok(await page.locator(".rm-pin--founding").count() === 1 && /Boston/.test(await page.getAttribute(".rm-pin--founding", "aria-label")), name, "Boston not the founding hub");
    ok(await page.locator(".rm-pin--founding .rm-halo").count() === 1 && await page.locator(".rm-halo").count() === 1, name, "Boston not highlighted");
    ok(await page.locator(".rm-pulse").count() === 0, name, "pulse without a Launching soon city");
    ok(await page.locator(".rm-pin--active, .rm-pin--launching_soon").count() === 0, name, "unconfirmed city shown as operating");
    // status colours: planned = muted gray, founding = solid gold
    ok(await page.locator(".rm-pin--planned .rm-pin__dot").first().evaluate(d => getComputedStyle(d).fill) === "rgb(44, 44, 44)", name, "planned not gray");
    ok(await page.locator(".rm-pin--founding .rm-pin__dot").evaluate(d => getComputedStyle(d).fill) === "rgb(212, 175, 55)", name, "founding not gold");
    ok(await page.locator(".rm-line").count() === 15 && await page.locator(".rm-flow").count() === 15, name, "connections from Boston");
    // geography: the United States west of Europe; Boston north-east of New York; the UK west of Germany; Skopje south of Slovenia
    const P = Object.fromEntries(ORDER.map((k, i) => [k, pos[i]]));
    ok(Math.max(...US.map(k => P[k][0])) < Math.min(...EU.map(k => P[k][0])), name, "United States not west of Europe");
    ok(P.boston[0] > P["new-york"][0] && P.boston[1] < P["new-york"][1] && P["united-kingdom"][0] < P.germany[0] && P["north-macedonia"][1] > P.slovenia[1], name, "geography");
    // Europe: country-level targets only (highlighted countries + diamond markers), no city markers
    ok(await page.locator(".rm-pin--country").count() === 5 && await page.locator(".rm-country[data-i]").count() === 5, name, "European country targets");
    ok(JSON.stringify(await page.$$eval(".rm-pin--country", p => p.map(x => x.getAttribute("aria-label")))) === JSON.stringify([
      "Germany (city to be confirmed): February 2027, Planned", "North Macedonia (city to be confirmed): March 2027, Planned",
      "United Kingdom (city to be confirmed): Q2 2027, Planned", "Netherlands (city to be confirmed): Q3 2027, Planned",
      "Slovenia (city to be confirmed): Q4 2027, Planned"]), name, "European target labels");
    ok(await page.locator(".rm-pin--country.rm-pin--active, .rm-pin--country.rm-pin--launching_soon, .rm-pin--country.rm-pin--founding").count() === 0, name, "European target shown as operating");
    // quarter cards
    const cards = await page.locator(".rm-q").allInnerTexts();
    ok(cards.length === 4, name, "4 quarter cards");
    const flat = cards.map(c => c.replace(/\s+/g, " "));
    const has = (i, list) => list.every(c => flat[i].includes(c));
    ok(has(0, ["Q1 2027", "Foundation", "United States Boston January · Founding market Houston February · Planned New York City March · Planned",
      "Europe Germany February · Planned North Macedonia March · Planned", "5 of 16 markets"])
      && has(1, ["Q2 2027", "Expansion", "United States Washington DC Planned Chicago Planned", "Europe United Kingdom Planned", "8 of 16 markets"])
      && has(2, ["Q3 2027", "Growth", "Miami", "Austin", "Dallas", "Europe Netherlands Planned", "12 of 16 markets"])
      && has(3, ["Q4 2027", "Global Reach", "Seattle", "Los Angeles", "San Francisco", "Europe Slovenia Planned", "16 of 16 markets"]),
      name, `markets per quarter ${flat.join(" | ")}`);
    ok(JSON.stringify(await page.$$eval(".rm-bar__fill", r => r.map(x => x.getAttribute("width")))) === '["31","50","75","100"]', name, "progress bars");
    // planned months only where the timeline has one (Boston, Houston, New York City, Germany, North Macedonia)
    ok((await sec.innerText()).match(/January|February|March|April|May|June|July|August|September|October|November|December/g).join(",") ===
      "January,February,March,February,March,December", name, "months");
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
    await page.locator(".rm-pin__hit").nth(4).hover();
    const tip = page.locator("#rm-tip");
    ok(await tip.isVisible() && /Chicago/.test(await tip.innerText()) && /Q2 2027/.test(await tip.innerText()) && /Planned/.test(await tip.innerText()), name, "hover tooltip");
    ok(await tip.evaluate(t => getComputedStyle(t).pointerEvents) === "none", name, "hover preview blocks nearby markers");
    ok(await tip.locator("a").count() === 0 && await tip.evaluate(t => getComputedStyle(t).pointerEvents) === "none", name, "hover preview blocks nearby markers");
    await page.mouse.move(5, 5); await page.waitForTimeout(200);
    ok(await tip.isHidden(), name, "tooltip stays after hover");
    // click a planned city: its City Partner link, with the city preselected
    await page.locator(".rm-pin__hit").nth(4).click();
    const plink = tip.locator("a");
    ok(await plink.innerText() === "Become a City Partner" && await plink.getAttribute("href") === "partners.html?city=chicago#city-partner", name, "planned city CTA");
    ok(!/rm-tip__link--events/.test(await plink.getAttribute("class")), name, "partner CTA styled as primary");
    await page.mouse.move(5, 5); await page.waitForTimeout(200);
    ok(await tip.isVisible(), name, "opened tooltip closed by moving the mouse");
    await page.locator(".roadmap__note").click();
    ok(await tip.isHidden(), name, "click outside");
    // quarter selector
    const qb = page.locator("#rm-filter button");
    ok(JSON.stringify(await qb.allInnerTexts()) === '["All","Q1","Q2","Q3","Q4"]', name, "quarter buttons");
    await qb.nth(2).click();
    const dimmed = await page.$$eval(".rm-pin", ps => ps.map(p => p.classList.contains("is-dim")));
    ok(JSON.stringify(dimmed) === JSON.stringify(ORDER.map(k => !["washington-dc", "chicago", "united-kingdom"].includes(k))), name, `Q2 highlight ${dimmed}`);
    ok(await page.locator(".rm-q.is-selected").count() === 1 && /Q2 2027/.test(await page.locator(".rm-q.is-selected").innerText()), name, "Q2 card");
    ok((await page.locator("#rm-focus").textContent()) === "United States and Europe, Q2 2027 Expansion: Washington DC, Chicago, United Kingdom.", name, "Q2 announced");
    ok(await qb.nth(2).getAttribute("aria-pressed") === "true" && await qb.nth(0).getAttribute("aria-pressed") === "false", name, "pressed state");
    await qb.nth(2).click();
    ok(await page.locator(".rm-pin.is-dim, .rm-q.is-dim").count() === 0 && await qb.nth(0).getAttribute("aria-pressed") === "true", name, "second click clears");
    await qb.nth(4).click(); await qb.nth(0).click();
    ok(await page.locator(".rm-pin.is-dim").count() === 0, name, "All clears");
    // region filter: zooms the map, dims and un-tabs the other region, filters the cards; combines with the quarter filter
    const gb = page.locator("#rm-geo button");
    ok(JSON.stringify(await gb.allInnerTexts()) === '["Global","United States","Europe"]', name, "region buttons");
    const vb0 = await page.getAttribute(".rm-svg", "viewBox");
    await gb.nth(2).click(); await page.waitForTimeout(900);
    const vb = (await page.getAttribute(".rm-svg", "viewBox")).split(" ").map(Number), ev = MAP.VIEWS.europe;
    ok(vb0 === MAP.VIEWS.global.map(n => n.toFixed(1)).join(" ") || vb0 === MAP.VIEWS.global.join(" "), name, `global view ${vb0}`);
    ok(vb[0] <= ev[0] + 1 && vb[1] <= ev[1] + 1 && vb[0] + vb[2] >= ev[0] + ev[2] - 1 && vb[1] + vb[3] >= ev[1] + ev[3] - 1 && vb[2] < 500, name, `Europe view ${vb}`);
    const geoDim = await page.$$eval(".rm-pin", ps => ps.map(p => [p.classList.contains("is-dim"), p.getAttribute("tabindex")]));
    ok(JSON.stringify(geoDim) === JSON.stringify(ORDER.map(k => US.includes(k) ? [true, "-1"] : [false, "0"])), name, `Europe dims ${geoDim}`);
    ok((await page.locator(".rm-q").allInnerTexts()).every(c => !/United States|Boston/.test(c)) && /2 of 5 markets in Europe/.test(await page.locator(".rm-q").first().innerText()), name, "Europe cards");
    await qb.nth(1).click();
    ok(JSON.stringify(await page.$$eval(".rm-pin:not(.is-dim)", p => p.map(x => x.getAttribute("aria-label").split(" (")[0]))) === '["Germany","North Macedonia"]', name, "Europe + Q1");
    ok((await page.locator("#rm-focus").textContent()) === "Europe, Q1 2027 Foundation: Germany, North Macedonia.", name, "Europe + Q1 announced");
    // a highlighted country opens its tooltip and City Partner link
    await page.locator('.rm-country[data-i="11"]').dispatchEvent("click");
    ok(/Germany/.test(await tip.innerText()) && /Country target · city to be confirmed/.test(await tip.innerText()) && /February 2027/.test(await tip.innerText())
       && await tip.locator('a[href="partners.html?city=germany#city-partner"]').count() === 1, name, "country target tooltip");
    await page.locator(".roadmap__note").click();
    await qb.nth(0).click(); await gb.nth(1).click(); await page.waitForTimeout(900);
    ok(await page.$$eval(".rm-pin.is-dim", p => p.length) === 5 && /11 of 11 US markets/.test(await page.locator(".rm-q").last().innerText()), name, "United States view");
    await gb.nth(0).click(); await page.waitForTimeout(900);
    ok(await page.locator(".rm-pin.is-dim").count() === 0 && (await page.getAttribute(".rm-svg", "viewBox")).split(" ").map(Number)[2] === 960, name, "back to Global");
    // keyboard: Tab reaches markers in order; focus shows the tooltip; Escape hides it
    await qb.last().focus();
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => document.activeElement.getAttribute("aria-label"));
    ok(/^Boston: January 2027, Founding market$/.test(focused || ""), name, `first focus ${focused}`);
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
    ok(/^Houston: February 2027, Planned$/.test(await page.evaluate(() => document.activeElement.getAttribute("aria-label"))), name, "Tab from the link to the next marker");
    // reveal ran once; connections flow
    ok(await sec.evaluate(s => s.classList.contains("is-in")), name, "reveal");
    await page.waitForTimeout(1500);
    ok(await page.locator(".rm-flow").first().evaluate(l => getComputedStyle(l).animationName) === "rm-flow", name, "connections not animated");
    await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/home-desktop.png` : "/dev/null" }).catch(() => {});
  }
  if (w <= 390) {
    // phones: labels hidden on the global view (cards list every market), markers enlarged, tap opens the tooltip below
    ok(await page.locator(".rm-pin__label").first().isHidden(), name, "map labels on a phone");
    const box = await page.locator(".rm-pin__dot").nth(1).boundingBox();
    ok(box.width >= 6, name, `marker too small (${box.width})`);
    await page.locator("#rm-geo button", { hasText: "United States" }).click(); await page.waitForTimeout(900);   // zoom in to tap the Northeast
    const tip = page.locator("#rm-tip");
    // Houston's dot lies inside Austin's (later, on top) tap area here: tapping Houston must still open Houston
    const hdot = page.locator('.rm-pin[aria-label^="Houston"] .rm-pin__dot');
    await hdot.scrollIntoViewIfNeeded();
    const hb = await hdot.boundingBox();
    ok((await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".rm-pin")?.getAttribute("aria-label"), [hb.x + hb.width / 2, hb.y + hb.height / 2]))
       ?.startsWith("Austin"), name, "test premise: Austin's tap area covers Houston's dot");
    await page.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2);
    ok(await tip.isVisible() && /Houston/.test(await tip.innerText()) && !/Austin/.test(await tip.innerText()), name, "tap Houston next to Austin");
    await page.locator(".roadmap__note").click();
    await page.locator(".rm-pin__hit").nth(2).click();
    ok(await tip.isVisible() && /New York City/.test(await tip.innerText()) && await tip.locator('a[href="partners.html?city=new-york#city-partner"]').count() === 1, name, "tap tooltip + CTA");
    const tb = await tip.boundingBox(), vw = w;
    ok(tb.x >= 0 && tb.x + tb.width <= vw + 1, name, `tooltip off screen ${JSON.stringify(tb)}`);
    ok(tb.y > (await page.locator(".roadmap__goals").boundingBox()).y + 40, name, "tooltip covers the goals");
    await page.locator(".roadmap__note").click();
    ok(await tip.isHidden(), name, "tap elsewhere closes");
    await page.locator("#rm-geo button", { hasText: "Global" }).click(); await page.waitForTimeout(900);
    const cols = await page.locator(".rm-q").evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().left))).size);
    ok(cols <= 2, name, `${cols} card columns on a phone`);
    // the Europe view on a phone is taller (zoomed in), its names are readable and stay inside the map
    const h0 = (await page.locator(".rm-svg").boundingBox()).height;
    await page.locator("#rm-geo button", { hasText: "Europe" }).click(); await page.waitForTimeout(900);
    const svgBox = await page.locator(".rm-svg").boundingBox();
    ok(svgBox.height > h0 * 1.4, name, `Europe view not taller on a phone (${h0} → ${svgBox.height})`);
    const labels = await page.$$eval(".rm-pin:not(.is-dim) .rm-pin__label", ls => ls.map(l => { const b = l.getBoundingClientRect(); return [b.left, b.right, b.width, getComputedStyle(l).display]; }));
    ok(labels.length === 5 && labels.every(([l, r, wd, d]) => d !== "none" && wd > 20 && l >= svgBox.x - 1 && r <= svgBox.x + svgBox.width + 1), name, `Europe labels ${JSON.stringify(labels)}`);
    const dot = await page.locator(".rm-pin--country .rm-pin__dot").first().boundingBox();
    ok(dot.width >= 8 && dot.width < 30, name, `marker size when zoomed ${dot.width}`);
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
  await page.locator("#rm-geo button", { hasText: "Europe" }).click();     // no animation: the view changes at once
  ok((await page.getAttribute(".rm-svg", "viewBox")).split(" ").map(Number)[2] < 500, "reduced-motion", "view not changed at once");
  await ctx.close();
}

// ---------- database data: admin statuses, launch dates, order; hidden when switched off; fallback on error ----------
const CITY = (o) => ({ slug: "x", name: "X", country_code: "US", region: "united_states", market_level: "city", target_month: null, roadmap_quarter: 2,
  public_status: "planned", launch_date: null, latitude: 40.7128, longitude: -74.006, show_on_roadmap: true, ...o });
const DB_CITIES = [CITY({ id: "c-bos", slug: "boston", name: "Boston", roadmap_quarter: 1, public_status: "founding", latitude: 42.3601, longitude: -71.0589, is_active: true, roadmap_position: 10 }),
  CITY({ id: "c-nyc", slug: "new-york", name: "New York", public_status: "launching_soon", launch_date: "2027-04-15", roadmap_position: 20 }),
  CITY({ id: "c-den", slug: "denver", name: "Denver<script>", roadmap_quarter: 3, latitude: 39.7392, longitude: -104.9903, roadmap_position: 30 }),
  CITY({ id: "c-de", slug: "germany", name: "Germany", country_code: "DE", region: "europe", market_level: "country", latitude: null, longitude: null,
    roadmap_quarter: 1, target_month: 2, roadmap_position: 40 }),
  CITY({ id: "c-hid", slug: "hidden", name: "Hidden City", show_on_roadmap: false, roadmap_position: 50 })];
{
  const { page, ctx, errors, calls } = await open("index.html", { state: { tables: { public_events: [], cities: DB_CITIES,
    public_settings: [{ key: "roadmap", value: { visible: true, target: "Q4 2027" } }] } } });
  await page.locator("#roadmap").scrollIntoViewIfNeeded();
  ok(await page.locator(".rm-pin").count() === 4, "home-db", "hidden city on the map");
  ok(await page.locator(".rm-pin--country").count() === 1 && await page.locator(".rm-country[data-i]").count() === 1, "home-db", "country target from data");
  ok(calls().some(c => c[0] === "eq" && c[1] === "cities" && c[2] === "show_on_roadmap" && c[3] === true), "home-db", "not filtered by show_on_roadmap");
  ok(/Q4 2027/.test(await page.locator(".roadmap__target").innerText()), "home-db", "target from settings");
  ok(await page.locator('[data-rm="markets"]').innerText() === "4" && await page.locator('[data-rm="countries"]').innerText() === "2", "home-db", "market and country counts from data");
  ok(JSON.stringify(await page.$$eval("#rm-geo button", b => b.map(x => x.textContent))) === '["Global","United States","Europe"]', "home-db", "region filter");
  ok(await page.locator(".rm-pin--launching_soon").count() === 1, "home-db", "admin status");
  ok((await page.locator(".rm-q").nth(1).innerText()).includes("Launching soon · Launch April 15, 2027"), "home-db", "confirmed launch date");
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
  ok(JSON.stringify(await page.$$eval("#rm-legend li", l => l.map(x => x.textContent))) === '["Founding market","Launching soon","Active"]', "home-status", "legend");
  ok(await page.locator("#rm-geo button").count() === 2, "home-status", "Europe filter without European markets");
  ok(errors.length === 0, "home-status", errors.join(" | "));
  await ctx.close();
}
{ // events.html?city=…: one city's events; unknown city → every event, no note
  const { page, ctx, errors } = await open("events.html?city=boston", { preview: true });
  ok(/Showing events in Boston/.test(await page.locator("#cal-city").innerText()) && await page.locator("#calendar .cal-item").count() === 3, "events-city", "Boston filter");
  ok(await page.getAttribute("#cal-city a", "href") === "events.html#calendar-section", "events-city", "show all link");
  ok(errors.length === 0, "events-city", errors.join(" | "));
  await ctx.close();
  const b = await open("events.html?city=seattle", { preview: true });
  ok(await b.page.locator("#cal-city").isHidden() && await b.page.locator("#calendar .cal-item").count() === 3, "events-city", "city without events hides the calendar");
  await b.ctx.close();
}
{ // Upcoming Events (connected): Founding Season always; other events and locations appear once an admin publishes them
  const EV = (slug, city, month, status = "planned") => ({ slug, city_slug: city, city_short: city, city_name: city, status, planned_month: month,
    event_type: "AI Pitch Night", theme: "Theme " + slug, ticket_types: [], registration_status: "waitlist", logistics_published: false });
  const cities = [CITY({ slug: "boston", name: "Boston", state: "Massachusetts" }), CITY({ slug: "chicago", name: "Chicago", state: "Illinois" }),
    CITY({ slug: "berlin", name: "Berlin", state: null, country_code: "DE", region: "europe", latitude: 52.52, longitude: 13.405 })];
  const { page, ctx, errors } = await open("events.html", { state: { tables: { cities, public_settings: [], public_events: [
    EV("b1", "boston", "2027-01-01", "coming_soon"), EV("b2", "boston", "2027-02-01"), EV("b3", "boston", "2027-03-01"),
    EV("b4", "boston", "2027-04-01"), EV("b5", "boston", "2027-05-01", "registration_open"),
    EV("c1", "chicago", "2027-04-01"), EV("c2", "chicago", "2027-06-01", "coming_soon"),
    EV("d1", "berlin", "2027-07-01", "sold_out"), EV("d2", "berlin", "2027-08-01", "completed") ] } } });
  const groups = await page.$$eval(".cal-loc", l => l.map(g => [g.querySelector(".cal-loc__name").textContent.trim(),
    [...g.querySelectorAll(".cal-item a")].map(a => a.getAttribute("href").slice(13))]));
  ok(JSON.stringify(groups) === JSON.stringify([["Boston, MA, United StatesFounding Season", ["b1", "b2", "b3", "b5"]],
    ["Chicago, IL, United States", ["c2"]], ["Berlin, Germany", ["d1"]]]), "events-upcoming", "groups " + JSON.stringify(groups));
  ok(await page.locator(".cal-loc__season").count() === 1, "events-upcoming", "Founding Season label only on Boston");
  ok(errors.length === 0, "events-upcoming", errors.join(" | "));
  await ctx.close();
}
{ // roadmap migration not deployed yet (column missing): built-in roadmap, no error shown
  const { page, ctx } = await open("index.html", { state: { tableError: { cities: { message: "column cities.roadmap_quarter does not exist" } } } });
  ok(await page.locator(".rm-pin").count() === 16, "home-fallback", "fallback roadmap");
  await ctx.close();
}

// ---------- partners.html: City Partner form ----------
{
  const { page, ctx, errors, calls } = await open("partners.html#city-partner", { state: { tables: { partners: [], cities: DB_CITIES } } });
  // countries: those on the roadmap first, then every other listed country (the same list as the database)
  const groups = await page.$$eval("#cp-country optgroup", g => g.map(x => [x.label, [...x.children].map(o => o.value)]));
  ok(JSON.stringify(groups[0]) === JSON.stringify(["On the 2027 roadmap", ["US", "DE"]]) && groups[1][1].length === Object.keys(MAP.COUNTRIES).length - 2
     && groups[1][1].includes("FR") && !groups[1][1].includes("RU"), "cp-form", `countries ${JSON.stringify(groups).slice(0, 200)}`);
  ok(await page.locator("#cp-city-wrap").isHidden() && await page.locator("#cp-other-wrap").isHidden(), "cp-form", "city fields before a country");
  await page.selectOption("#cp-country", "US");
  const opts = await page.$$eval("#cp-city option", o => o.map(x => [x.value, x.textContent]));
  ok(JSON.stringify(opts) === JSON.stringify([["", "Choose a city"], ["boston", "Boston"], ["new-york", "New York"], ["denver", "Denver<script>"], ["other", "Another city"]]), "cp-form", `options ${JSON.stringify(opts)}`);
  // a country-level target (Germany): no city list, an optional preferred city and a note
  await page.selectOption("#cp-country", "DE");
  ok(await page.locator("#cp-city-wrap").isHidden() && await page.locator("#cp-other").isVisible() && !(await page.locator("#cp-other").evaluate(i => i.required))
     && /Germany is on our 2027 roadmap as a country target/.test(await page.locator("#cp-city-note").innerText()) && await page.locator("#cp-other-opt").isVisible(), "cp-form", "Germany target");
  // a listed country without a market: the city is typed and required
  await page.selectOption("#cp-country", "FR");
  ok(await page.locator("#cp-city-wrap").isHidden() && await page.locator("#cp-city-note").isHidden() && await page.locator("#cp-other").evaluate(i => i.required && !i.disabled), "cp-form", "France: typed city required");
  await page.selectOption("#cp-country", "US");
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
  ok(body.partnership_interest === "city_partner" && body.country === "US" && body.preferred_city === "other" && body.other_city === "Denver, CO" && body.website === ""
     && body.weekly_availability === "5_10" && body.events_experience === "Ran 12 meetups", "cp-form", `payload ${JSON.stringify(body)}`);
  ok(!["status", "role", "preferred_city_id", "city_id", "company"].some(k => k in body), "cp-form", "privileged field sent");
  ok(/Your application is in/.test(await page.locator("#city-partner-form .form-msg").innerText()), "cp-form", "success message");
  ok(await page.locator("#cp-other-wrap").isHidden() && await page.inputValue("#city-partner-form [name=partnership_interest]") === "city_partner", "cp-form", "reset state");
  // Germany without a city: the server links it to the Germany target
  await page.selectOption("#cp-country", "DE");
  await page.fill("#cp-name", "Greta"); await page.fill("#cp-email", "greta@example.com"); await page.fill("#cp-li", "https://www.linkedin.com/in/greta");
  await page.fill("#cp-role", "Founder"); await page.selectOption("#cp-avail", "10_20"); await page.fill("#cp-why", "Germany.");
  await page.click("#city-partner-form button[type=submit]"); await page.waitForTimeout(300);
  const de = calls().filter(c => c[0] === "fn")[1]?.[2] || {};
  ok(de.country === "DE" && !("preferred_city" in de) && !de.other_city, "cp-form", `Germany payload ${JSON.stringify(de)}`);
  // the old sponsor form was replaced by the founding sponsorship section (inquiries go to the contact form); only the City Partner form remains
  ok(await page.locator('form[data-fn="submit-partner-inquiry"]').count() === 1 && await page.locator("#pt-company").count() === 0, "cp-form", "only the City Partner form should post partner inquiries");
  ok(errors.length === 0, "cp-form", errors.join(" | "));
  await ctx.close();
}
{ // ?city= from the roadmap preselects the city; unknown values are ignored
  const { page, ctx } = await open("partners.html?city=dallas#city-partner", { preview: true });
  ok(await page.inputValue("#cp-country") === "US" && await page.inputValue("#cp-city") === "dallas", "cp-preselect", "Dallas not preselected");
  ok(await page.evaluate(() => { const r = document.getElementById("city-partner").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), "cp-preselect", "form not in view");
  await ctx.close();
  for (const [slug, country] of [["north-macedonia", "MK"], ["slovenia", "SI"]]) {      // roadmap country targets
    const b = await open(`partners.html?city=${slug}#city-partner`, { preview: true });
    ok(await b.page.inputValue("#cp-country") === country && await b.page.locator("#cp-city-wrap").isHidden() && await b.page.locator("#cp-city-note").isVisible(), "cp-preselect", `${slug} not preselected`);
    await b.ctx.close();
  }
  const c2 = await open("partners.html?country=fr#city-partner", { preview: true });
  ok(await c2.page.inputValue("#cp-country") === "FR", "cp-preselect", "?country= not preselected");
  await c2.ctx.close();
  for (const bad of ["city=atlantis", "city=other", "city=%3Cscript%3E", "country=RU", "country=%3Cb%3E"]) {
    const b = await open(`partners.html?${bad}#city-partner`, { preview: true });
    ok(await b.page.inputValue("#cp-country") === "" && await b.page.locator("#cp-city-wrap").isHidden() && await b.page.locator("#cp-other-wrap").isHidden(), "cp-preselect", `"${bad}" preselected something`);
    await b.ctx.close();
  }
}
{ // server error message is shown; phone layout
  const { page, ctx } = await open("partners.html#city-partner", { viewport: { width: 375, height: 812 },
    state: { tables: { partners: [], cities: DB_CITIES }, fnError: { "submit-partner-inquiry": "Enter a LinkedIn link (https://www.linkedin.com/…)." } } });
  await page.selectOption("#cp-country", "US"); await page.selectOption("#cp-city", "new-york");
  await page.fill("#cp-name", "Nia"); await page.fill("#cp-email", "nia@example.com"); await page.fill("#cp-li", "https://www.linkedin.com/in/nia");
  await page.fill("#cp-role", "Lead"); await page.selectOption("#cp-avail", "under_5"); await page.fill("#cp-why", "Why");
  await page.click("#city-partner-form button[type=submit]"); await page.waitForTimeout(300);
  ok(/LinkedIn link/.test(await page.locator("#city-partner-form .form-msg").innerText()), "cp-form-error", "server error not shown");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "cp-form-error", "horizontal scroll on a phone");
  await ctx.close();
}
{ // preview mode: built-in city list, clear "not connected" message
  const { page, ctx, calls } = await open("partners.html#city-partner", { preview: true });
  await page.selectOption("#cp-country", "US");
  ok(await page.locator("#cp-city option").count() === 13, "cp-form-preview", "city list");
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
const APPS = [APP(), APP({ id: "i2", name: "Otto <b>Ray</b>", email: "otto@example.com", preferred_city_id: null, other_city: "Denver", country_code: "US", status: "interview", created_at: "2026-11-20T12:00:00Z" }),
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
  ok(/Headquarters/.test(row("Boston")) && /No partner selected/.test(row("New York")) && /Selected/.test(row("Denver")) && /\t1\t/.test(row("No roadmap market")), "admin-cp", `counts ${counts.join(" / ")}`);
  ok(!counts.some(r => r.startsWith("Hidden City")), "admin-cp", "hidden city counted");
  // filters
  await page.selectOption("#cp-f-city", "c-nyc");
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()), "admin-cp", "city filter");
  await page.selectOption("#cp-f-city", "other");
  ok(/1 of 3/.test(await page.locator("#cp-summary").innerText()) && /Otto <b>Ray<\/b>/.test(await page.locator("#cp-table").innerText()), "admin-cp", "other-city filter / escaping");
  ok(/United States\tDenver, United States \(no roadmap market\)/.test(await page.locator("#cp-table").innerText()), "admin-cp", "country column");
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
  ok(/Nia Park: New York/.test(d) && /Country\s+United States/.test(d) && /Build NYC\./.test(d) && /Ran 12 meetups/.test(d) && /5–10 hours a week/.test(d), "admin-cp", "details");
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

  // ---------- roadmap editor (markets) ----------
  const saves = () => rpc("admin_save_roadmap_market");
  const rm = await page.locator("#rm-table tbody tr").allInnerTexts();
  ok(rm.length === 5 && /Hidden/.test(rm[4]) && /Germany\s+Country target\tGermany\tEurope\tFebruary · Q1 Foundation/.test(rm[3]), "admin-rm", `roadmap rows ${JSON.stringify(rm)}`);
  ok(await page.locator('[data-convert]').count() === 1 && await page.locator('[data-delete="c-bos"]').count() === 0 && await page.locator('[data-delete="c-de"]').count() === 1, "admin-rm", "row actions");
  ok(await page.isChecked("#rm-settings [name=visible]") && await page.inputValue("#rm-target") === "December 2027" && await page.inputValue("#rm-notify") === "team@example.org", "admin-rm", "settings loaded");
  await page.uncheck("#rm-settings [name=visible]"); await page.fill("#rm-notify", "");
  await page.click("#rm-settings button"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_set_roadmap_settings")[0]?.[2]) === JSON.stringify({ p_visible: false, p_target: "December 2027" })
     && rpc("admin_set_partner_notify_email")[0]?.[2].p_email === "", "admin-rm", "settings rpc");
  await page.click('[data-city="c-nyc"]');
  ok(await page.inputValue("#rc-country") === "US" && await page.inputValue("#rc-name") === "New York" && await page.inputValue("#rc-status") === "launching_soon" && await page.inputValue("#rc-date") === "2027-04-15", "admin-rm", "edit form");
  await page.selectOption("#rc-status", "active");
  ok(await page.locator("#rc-confirm-wrap").isVisible(), "admin-rm", "Active confirmation not asked");
  await page.click("#rm-city-form button[type=submit]");
  ok(saves().length === 0, "admin-rm", "Active saved without confirmation");
  await page.check("#rm-city-form [name=confirm_active]");
  await page.click("#rm-city-form button[type=submit]"); await page.waitForTimeout(200);
  const sv = saves()[0]?.[2] || {};
  ok(sv.p_id === "c-nyc" && sv.p_country === "US" && sv.p_city === "New York" && sv.p_status === "active" && sv.p_confirm_active === true && sv.p_quarter === 2
     && sv.p_month === null && sv.p_launch_date === "2027-04-15", "admin-rm", `save ${JSON.stringify(sv)}`);
  ok(/No events or ticket sales were changed/.test(await page.locator("#rm-city-form .form-msg").innerText()), "admin-rm", "save message");
  // add a US city with a planned month (the month sets the quarter)
  await page.fill("#rc-name", "Atlanta"); await page.fill("#rc-lat", "33.749"); await page.fill("#rc-lon", "-84.388");
  await page.selectOption("#rc-month", "11");
  ok(await page.inputValue("#rc-q") === "4" && await page.locator("#rc-q").isDisabled(), "admin-rm", "month sets the quarter");
  await page.click("#rm-city-form button[type=submit]"); await page.waitForTimeout(200);
  const add = saves()[1]?.[2] || {};
  ok(add.p_id === null && add.p_country === "US" && add.p_city === "Atlanta" && add.p_month === 11 && add.p_quarter === 4 && add.p_status === "planned"
     && add.p_confirm_active === false && add.p_show === true, "admin-rm", `add ${JSON.stringify(add)}`);
  // add a country-level target: no city, no coordinates; Europe's coordinate range when a city is typed
  await page.selectOption("#rc-country", "FR");
  ok(await page.locator("#rc-lat-wrap").isHidden() && /Europe/.test(await page.locator("#rc-region").innerText()) && /highlights France/.test(await page.locator("#rc-region").innerText()), "admin-rm", "country target form");
  await page.selectOption("#rc-q", "3");
  await page.click("#rm-city-form button[type=submit]"); await page.waitForTimeout(200);
  const fr = saves()[2]?.[2] || {};
  ok(fr.p_country === "FR" && fr.p_city === "" && fr.p_latitude === null && fr.p_longitude === null && fr.p_quarter === 3 && fr.p_month === null, "admin-rm", `country target ${JSON.stringify(fr)}`);
  // convert Germany into Berlin (same market: applications stay attached)
  await page.click('[data-convert="c-de"]');
  ok(/Convert Germany into a city/.test(await page.locator("#rc-title").innerText()) && await page.evaluate(() => document.activeElement.id) === "rc-name"
     && await page.inputValue("#rc-country") === "DE" && await page.inputValue("#rc-month") === "2", "admin-rm", "convert form");
  await page.fill("#rc-name", "Berlin");
  ok(await page.getAttribute("#rc-lat", "min") === "34" && await page.getAttribute("#rc-lon", "max") === "45", "admin-rm", "Europe coordinate range");
  await page.fill("#rc-lat", "52.52"); await page.fill("#rc-lon", "13.405");
  await page.click("#rm-city-form button[type=submit]"); await page.waitForTimeout(200);
  const cv = saves()[3]?.[2] || {};
  ok(cv.p_id === "c-de" && cv.p_country === "DE" && cv.p_city === "Berlin" && cv.p_latitude === 52.52 && cv.p_longitude === 13.405 && cv.p_month === 2 && cv.p_quarter === 1, "admin-rm", `convert ${JSON.stringify(cv)}`);
  // reorder: Boston down → Boston 20, New York 10; everything else as stored, never a silent Active confirmation
  let n0 = saves().length;
  ok(await page.locator('[data-move="-1"][data-id="c-bos"]').isDisabled() && await page.locator('[data-move="1"][data-id="c-hid"]').isDisabled(), "admin-rm", "ends not disabled");
  await page.click('[data-move="1"][data-id="c-bos"]'); await page.waitForTimeout(250);
  const mv = saves().slice(n0).map(c => [c[2].p_id, c[2].p_position, c[2].p_quarter, c[2].p_status, c[2].p_show, c[2].p_confirm_active]);
  ok(JSON.stringify(mv) === JSON.stringify([["c-nyc", 10, 2, "launching_soon", true, false], ["c-bos", 20, 1, "founding", true, false]]), "admin-rm", `reorder ${JSON.stringify(mv)}`);
  ok(saves().slice(n0).every(c => c[2].p_country === "US" && c[2].p_city), "admin-rm", "reorder keeps the country and city");
  // hide / show on the roadmap (asks first; cancelling changes nothing)
  n0 = saves().length;
  page.once("dialog", d => d.dismiss());
  await page.click('[data-toggle="c-den"]'); await page.waitForTimeout(150);
  ok(saves().length === n0, "admin-rm", "hidden without confirmation");
  page.once("dialog", d => d.accept());
  await page.click('[data-toggle="c-den"]'); await page.waitForTimeout(250);
  const rmv = saves().at(-1)?.[2] || {};
  ok(rmv.p_id === "c-den" && rmv.p_show === false && rmv.p_quarter === 3 && rmv.p_city === "Denver<script>", "admin-rm", `hide ${JSON.stringify(rmv)}`);
  await page.click('[data-toggle="c-hid"]'); await page.waitForTimeout(250);
  ok(saves().at(-1)?.[2].p_show === true && saves().at(-1)?.[2].p_id === "c-hid", "admin-rm", "show again");
  // a country target hidden/reordered stays a country target (no city sent)
  page.once("dialog", d => d.accept());
  await page.click('[data-toggle="c-de"]'); await page.waitForTimeout(250);
  ok(saves().at(-1)?.[2].p_id === "c-de" && saves().at(-1)?.[2].p_city === "" && saves().at(-1)?.[2].p_country === "DE", "admin-rm", "country target hidden as a country target");
  // delete: asks first; the server decides (markets with events, roles or applications are refused)
  page.once("dialog", d => d.dismiss());
  await page.click('[data-delete="c-de"]'); await page.waitForTimeout(150);
  ok(rpc("admin_delete_roadmap_market").length === 0, "admin-rm", "deleted without confirmation");
  page.once("dialog", d => d.accept());
  await page.click('[data-delete="c-de"]'); await page.waitForTimeout(250);
  ok(JSON.stringify(rpc("admin_delete_roadmap_market")[0]?.[2]) === '{"p_id":"c-de"}' && /Germany deleted/.test(await page.locator("#rm-city-form .form-msg").innerText()), "admin-rm", "delete rpc");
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
  const { page, ctx } = await open("admin/partners.html", { state: { ...ADMIN, rpcError: { admin_set_status: { message: "Status confirmed is not allowed here" },
    admin_delete_roadmap_market: { message: "Germany has events, roles or applications. Hide it from the roadmap instead; nothing is lost." } } } });
  await page.click('[data-open="i1"]'); await page.selectOption("#cp-d-status", "declined"); await page.click("#cp-d-save"); await page.waitForTimeout(150);
  ok(/not allowed/.test(await page.locator("#cp-d-msg").innerText()), "admin-cp-error", "error not shown");
  page.once("dialog", d => d.accept());
  await page.click('[data-delete="c-de"]'); await page.waitForTimeout(200);
  ok(/Couldn't delete Germany: Germany has events, roles or applications/.test(await page.locator("#rm-city-form .form-msg").innerText()), "admin-cp-error", "delete refusal not shown");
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
