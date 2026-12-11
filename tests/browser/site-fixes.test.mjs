// Browser checks for the December 2026 fixes: mobile navigation (320–768 px + desktop), VIP price $4.99 everywhere,
// no unconfirmed event times/agendas in public pages, and the admin event-logistics controls.
// Simulated viewports in Chromium with a stand-in Supabase client and the production CSP (not real devices).
// Run: node tests/browser/site-fixes.test.mjs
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
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  try {
    let body = await readFile(join(PUBLIC, path));
    if (path === "config/site.config.js") body = String(body).replace(/url: "[^"]*",/, 'url: "https://fake.supabase.co",').replace(/publishableKey: "[^"]*"/, 'publishableKey: "fake-key"');
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream", "Content-Security-Policy": CSP }); res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(0);
const BASE = `http://localhost:${server.address().port}/`;

// Stand-in client. window.__fake = { rpc: {name: value | ["__seq", …]}, fn: {...}, tables: {...}, session, rpcError: {name: {message, code}} }
const FAKE = `
const S = window.__fake; S.calls = { push: c => window.__record(JSON.parse(JSON.stringify(c))) };
const next = (m, k) => { const v = m[k]; return Array.isArray(v) && v[0] === "__seq" ? (v.length > 2 ? v.splice(1, 1)[0] : v[1]) : v; };
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, neq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: (S.tables[t] || [])[0] ?? null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: S.tables[t] || [], error: null }).then(ok, bad); } }; return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => { S.calls.push(["signOut"]); return {}; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    signUp: async (a) => { S.calls.push(["signUp", a]); return { data: { user: { id: "u1" }, session: null }, error: null }; },
    updateUser: async (a) => { S.calls.push(["updateUser", a]); return { data: {}, error: null }; },
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1",
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal || "aal1") === "aal2" ? "totp" : "password", timestamp: 1 }] } }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    const e = (S.rpcError || {})[name]; if (e) return { data: null, error: e };
    return { data: next(S.rpc, name) ?? null, error: null }; },
  from: t => query(t),
  storage: { from: b => ({ upload: async (path, file, o) => { S.calls.push(["upload", b, path, o]); return { data: { path }, error: null }; },
    remove: async (paths) => { S.calls.push(["remove", b, paths]); return { data: [], error: null }; } }) },
  functions: { invoke: async (name, { body }) => { S.calls.push(["fn", name, body]);
    const e = (S.fnError || {})[name]; if (e) return { error: { message: "x", context: { json: async () => ({ error: e }) } } };
    return { data: next(S.fn, name) ?? { ok: true } }; } },
}; } };`;

const failures = []; let checks = 0;
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };
const browser = await chromium.launch();
async function open(path, state, viewport = { width: 1280, height: 900 }){
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const recorded = [];
  await ctx.exposeBinding("__record", (_s, c) => { recorded.push(c); });
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.route("https://checkout.stripe.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Stripe</title>" }));
  await ctx.route("https://billing.stripe.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Portal</title>" }));
  await ctx.addInitScript(s => { window.__fake = s; }, { rpc: {}, fn: {}, tables: { public_events: [], public_settings: [], network_categories: [] }, session: null, ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(200);
  return { page, ctx, errors, calls: () => recorded, rpc: n => recorded.filter(c => c[0] === "rpc" && c[1] === n) };
}
const SESSION = { user: { id: "u1", email: "member@example.org", user_metadata: {} } };
const WIDTHS = [320, 375, 390, 414, 768];
const PAGES = ["index.html", "events.html", "event.html?e=2027-01-ai-beyond-the-hype", "vip.html", "partners.html", "pitch.html", "contact.html"];
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const EVENTS = [
  { id: "e1", slug: "2027-01-ai-beyond-the-hype", event_type: "AI Pitch Night", theme: "AI Beyond the Hype", planned_month: "2027-01-01",
    city_name: "Boston, Massachusetts", city_short: "Boston", starts_at: null, ends_at: null, time_label: null, venue_name: null, venue_address: null,
    logistics_published: false, status: "coming_soon", registration_status: "waitlist", sales_state: "waitlist", expected_attendance: 40, startup_slots: "4–5",
    description: "Our first AI Pitch Night looks past the buzz to AI startups building practical products that solve real problems.",
    what_to_expect: "Discover innovative AI startups focused on practical AI.\n\n- Live startup presentations\n- Interactive Q&A with founders",
    ticket_types: [{ id: "g", name: "General Admission", kind: "general", price_cents: 2900, planned_standard_cents: 4900, state: "waitlist" }] },
  { id: "e2", slug: "2027-02-ai-agents-the-digital-workforce", event_type: "AI Pitch Night", theme: "AI Agents: The Digital Workforce", planned_month: "2027-02-01",
    city_name: "Boston, Massachusetts", city_short: "Boston", starts_at: "2027-02-18T23:30:00Z", ends_at: null, time_label: "6:30 PM", venue_name: "Confirmed Hall",
    venue_address: "1 Example St", logistics_published: true, timezone: "America/New_York", status: "coming_soon", registration_status: "waitlist", sales_state: "waitlist",
    description: "Agents.", what_to_expect: "Agents at work.", ticket_types: [] }];

// ---------- Mobile navigation, every width, signed out ----------
for (const width of WIDTHS) {
  const { page, ctx, errors } = await open("index.html", {}, { width, height: 740 });
  const btn = page.locator(".nav-toggle");
  ok(await btn.isVisible() && await btn.getAttribute("aria-expanded") === "false", `nav-${width}`, "menu button");
  ok(await page.locator("#site-nav").isHidden(), `nav-${width}`, "menu open on load");
  await btn.click();
  const box = await page.locator("#site-nav").boundingBox();
  ok(box && box.height > 400 && box.width >= width - 1, `nav-${width}`, `open menu too small: ${JSON.stringify(box)}`);
  ok(await btn.getAttribute("aria-expanded") === "true" && /Close/.test(await btn.innerText()), `nav-${width}`, "expanded state");
  const links = await page.locator("#site-nav a").all();
  let visible = 0, onTop = 0;
  for (const a of links) {
    await a.scrollIntoViewIfNeeded();
    const r = await a.boundingBox();
    if (r && r.height > 0) visible++;
    if (r && await a.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)) || document.elementFromPoint(x, y)?.closest("a") === el, [r.x + 4, r.y + r.height / 2])) onTop++;
  }
  ok(links.length === 7 && visible === links.length && onTop === links.length, `nav-${width}`, `links visible ${visible}/${links.length}, on top ${onTop}`);
  const texts = await page.locator("#site-nav").innerText();
  ok(/Events/.test(texts) && /VIP Club/.test(texts) && /Sign in/.test(texts) && !/My account|Sign out/.test(texts), `nav-${width}`, "signed-out items");
  ok(await noHScroll(page), `nav-${width}`, "horizontal scroll with menu open");
  await page.keyboard.press("Escape");
  ok(await page.locator("#site-nav").isHidden() && await btn.getAttribute("aria-expanded") === "false", `nav-${width}`, "Escape closes");
  await btn.click();
  await Promise.all([page.waitForURL(/events\.html/), page.locator('#site-nav a[href="events.html"]').first().click()]);
  ok(await page.locator("#site-nav").isHidden(), `nav-${width}`, "menu closes after choosing a link");
  ok(errors.length === 0, `nav-${width}`, errors.join(" | "));
  await ctx.close();
}
{ // outside click on page content (menu covers it, so: open on a page, click the backdrop area of the panel)
  const { page, ctx } = await open("contact.html", {}, { width: 390, height: 844 });
  await page.click(".nav-toggle");
  const box = await page.locator("#site-nav").boundingBox();
  await page.mouse.click(box.x + box.width - 5, box.y + box.height - 5);   // empty panel area below the links
  ok(await page.locator("#site-nav").isHidden(), "nav-outside", "click outside the links didn't close the menu");
  // click on the page itself (outside the header) while open
  await page.click(".nav-toggle");
  await page.evaluate(() => document.querySelector("main").click());
  ok(await page.locator("#site-nav").isHidden(), "nav-outside", "click on the page didn't close the menu");
  // keyboard: open with Enter, focus moves into the menu, Escape returns focus to the button
  await page.goto(page.url());
  await page.focus(".nav-toggle"); await page.keyboard.press("Enter");
  const focused = await page.evaluate(() => document.activeElement?.closest("#site-nav") !== null);
  await page.keyboard.press("Escape");
  ok(focused && await page.evaluate(() => document.activeElement?.classList.contains("nav-toggle")), "nav-keyboard", "focus management");
  await ctx.close();
}
{ // signed-in VIP member: My account + Beyond Network + Sign out in the menu
  const { page, ctx } = await open("index.html", { session: SESSION, rpc: { my_vip: { access: "complimentary" }, is_admin: false, has_role: false } }, { width: 375, height: 740 });
  await page.waitForTimeout(200);
  await page.click(".nav-toggle");
  const t = await page.locator("#site-nav").innerText();
  ok(/My account/.test(t) && /Beyond Network/.test(t) && /Sign out/.test(t) && !/Sign in/.test(t) && !/VIP Club/.test(t), "nav-member", t);
  ok(await page.locator('#site-nav a[href="network.html"]').isVisible() && await page.locator('#site-nav a[href="dashboard.html"]').isVisible(), "nav-member", "links visible");
  await ctx.close();
  const o = await open("index.html", { session: SESSION, rpc: { my_vip: { access: "expired" }, is_admin: false, has_role: false } }, { width: 375, height: 740 });
  await o.page.waitForTimeout(200); await o.page.click(".nav-toggle");
  const t2 = await o.page.locator("#site-nav").innerText();
  ok(/My account/.test(t2) && /VIP Club/.test(t2) && !/Beyond Network/.test(t2), "nav-expired", t2);
  await o.ctx.close();
}
{ // desktop unaffected: no menu button, links inline in one row
  for (const [w, s] of [[1280, null], [1024, null], [1280, SESSION]]) {
    const { page, ctx, errors } = await open("index.html", s ? { session: s, rpc: { my_vip: { access: "active" }, is_admin: false, has_role: false } } : {}, { width: w, height: 800 });
    await page.waitForTimeout(200);
    ok(await page.locator(".nav-toggle").isHidden() && await page.locator("#site-nav").isVisible(), `desktop-${w}`, "menu button on desktop");
    const tops = await page.locator(".nav-list > li").evaluateAll(lis => lis.map(li => Math.round(li.getBoundingClientRect().top)));
    ok(Math.max(...tops) - Math.min(...tops) < 20, `desktop-${w}${s ? "-member" : ""}`, `nav wraps: ${tops}`);
    ok(await noHScroll(page), `desktop-${w}`, "horizontal scroll");
    ok(errors.length === 0, `desktop-${w}`, errors.join(" | "));
    await ctx.close();
  }
}
{ // Emulated phones (touch + mobile user agent + device pixel ratio) in Chromium: tap to open, tap a link
  const { devices } = require("playwright");
  for (const name of ["iPhone 13", "Pixel 7"]) {
    const ctx = await browser.newContext({ ...devices[name] });
    await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
    await ctx.exposeBinding("__record", () => {});
    await ctx.addInitScript(s => { window.__fake = s; }, { rpc: {}, fn: {}, tables: {}, session: null });
    const page = await ctx.newPage();
    await page.goto(BASE + "index.html", { waitUntil: "networkidle" });
    await page.tap(".nav-toggle");
    const box = await page.locator("#site-nav").boundingBox();
    ok(box && box.height > 400, `device-${name}`, `menu height ${box?.height}`);
    await Promise.all([page.waitForURL(/partners\.html/), page.tap('#site-nav a[href="partners.html"]')]);
    ok(await page.locator("#site-nav").isHidden(), `device-${name}`, "menu stayed open after navigating");
    await ctx.close();
  }
}
// ---------- No horizontal scroll on main pages at phone widths ----------
for (const width of [320, 375]) {
  for (const p of PAGES) {
    const { page, ctx } = await open(p, { tables: { public_events: EVENTS } }, { width, height: 740 });
    ok(await noHScroll(page), `overflow-${width}`, `${p} scrolls sideways`);
    await ctx.close();
  }
}

// ---------- VIP price $4.99 everywhere ----------
for (const p of ["index.html", "vip.html", "membership-terms.html"]) {
  const { page, ctx } = await open(p, { tables: { public_settings: [{ key: "vip_offer", value: { complimentary_until: "2027-06-01", monthly_price_cents: 499 } }] } });
  const text = await page.locator("main").innerText();
  ok(/\$4\.99/.test(text) && !/\$5(?![0-9])(\.00)?/.test(text), `price-${p}`, text.match(/.{0,40}\$[0-9.]+.{0,20}/g)?.join(" | "));
  if (p === "vip.html") {
    const meta = await page.getAttribute('meta[name="description"]', "content");
    ok(/\$4\.99\/month/.test(meta) && /June 1, 2027/.test(meta) && /No credit card/.test(meta), "price-meta", meta);
    ok(/Cancel anytime/.test(text) && /never be charged unless you subscribe/.test(text), "price-terms", "cancel/authorization wording");
  }
  await ctx.close();
}
{ // preview (no database): fallback is also $4.99
  const src = await readFile(join(PUBLIC, "config/site.config.js"), "utf8");
  ok(/monthlyPriceCents: 499/.test(src), "price-config", "central fallback");
}

// ---------- Public event pages: no unconfirmed times; published logistics appear ----------
{
  const { page, ctx, errors } = await open("event.html?e=2027-01-ai-beyond-the-hype", { tables: { public_events: EVENTS } }, { width: 390, height: 844 });
  const main = await page.locator("main").innerText();
  ok(/AI Beyond the Hype/.test(main) && /January 2027 · Boston/.test(main) && main.includes("Exact date, time and venue to be announced."), "event-unconfirmed", main.slice(0, 300));
  ok(!/\d:\d\d|\d ?(AM|PM)\b|hour|agenda|schedule/i.test(main), "event-unconfirmed", "times/agenda shown");
  ok(/What to Expect/.test(main) && await page.locator(".expect li").count() === 2, "event-unconfirmed", "What to Expect");
  ok(/\$29/.test(main) && await page.locator("#waitlist-form").count() === 1, "event-unconfirmed", "price + waitlist kept");
  ok(!/\$49|planned standard/i.test(main), "event-unconfirmed", "planned standard price ($49) from the database must not be shown");
  ok(await page.locator('script[type="application/ld+json"]').count() === 0, "event-unconfirmed", "structured data");
  ok(!(await page.content()).match(/6:00|9:00 PM/), "event-unconfirmed", "times in page source");
  ok(errors.length === 0, "event-unconfirmed", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("event.html?e=2027-02-ai-agents-the-digital-workforce", { tables: { public_events: EVENTS } });
  const facts = await page.locator(".facts").innerText();
  ok(/Confirmed Hall/.test(facts) && /6:30 PM/.test(facts) && /February 18, 2027/.test(facts), "event-published", facts);
  ok(await page.locator('script[type="application/ld+json"]').count() === 1, "event-published", "structured data for a published event");
  await ctx.close();
}
for (const p of ["events.html", "index.html"]) {
  const { page, ctx } = await open(p, { tables: { public_events: [EVENTS[0]] } });
  const text = await page.locator("main").innerText();
  ok(!/\d:\d\d|\d ?(AM|PM)\b|3-hour|hour experience/i.test(text), `times-${p}`, text.match(/.{0,30}(\d:\d\d|hour).{0,30}/i)?.[0]);
  await ctx.close();
}

// ---------- Admin: publish logistics, public content, internal agenda ----------
{
  const ev = { id: "e1", slug: "2027-01-ai-beyond-the-hype", event_type: "AI Pitch Night", theme: "AI Beyond the Hype", timezone: "America/New_York",
    starts_at: "2027-01-21T23:00:00Z", venue_name: "Hall", logistics_published: false, description: "Desc", what_to_expect: "Expect", venue_commercial_ok: true };
  const { page, ctx, rpc, errors } = await open("admin/event.html?e=2027-01-ai-beyond-the-hype", { session: SESSION, aal: "aal2",
    rpc: { is_admin: true, admin_event_overview: { sold_paid: 0, sold_presenter: 0, sold_comp: 0, capacity: null, seats_taken: 0, presenter_held: 0, checkout_held: 0,
      checked_in: 0, waitlist: 0, waitlist_not_emailed: 0, revenue: { gross_cents: 0, refunded_cents: 0, fee_cents: 0, net_cents: 0, payments: 0 },
      missing: ["Date, time and venue not published"], registration_status: "waitlist", status: "coming_soon" },
      admin_event_attendees: [], admin_list_event_staff: [], admin_set_event_logistics_published: null, admin_update_event_content: null, admin_set_event_agenda: 2 },
    tables: { events: [ev], event_agenda_items: [{ position: 1, time_label: "Doors", title: "Welcome" }] } });
  ok(/Not published/.test(await page.locator("#logistics-state").innerText()) && /Publish date, time and venue/.test(await page.locator("#logistics-btn").innerText()), "admin-logistics", "state");
  ok(/Date, time and venue not published/.test(await page.locator("#readiness").innerText()), "admin-logistics", "checklist item");
  ok(await page.inputValue("#ag-items") === "Doors | Welcome" && await page.inputValue("#ct-expect") === "Expect", "admin-logistics", "forms prefilled");
  page.once("dialog", d => d.accept());
  await page.click("#logistics-btn"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_set_event_logistics_published")[0]?.[2]) === JSON.stringify({ p_event: "e1", p_published: true }), "admin-logistics", "publish call");
  await page.fill("#ct-expect", "New\n\n- Item"); await page.click("#content-form button"); await page.waitForTimeout(100);
  ok(rpc("admin_update_event_content")[0]?.[2]?.p_what_to_expect === "New\n\n- Item", "admin-logistics", "content saved");
  await page.fill("#ag-items", "Doors | Welcome\nPitches\n"); await page.click("#agenda-form button"); await page.waitForTimeout(100);
  ok(JSON.stringify(rpc("admin_set_event_agenda")[0]?.[2]?.p_items) === JSON.stringify([{ time_label: "Doors", title: "Welcome" }, { time_label: "", title: "Pitches" }]), "admin-logistics", "agenda saved");
  ok(errors.length === 0, "admin-logistics", errors.join(" | "));
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} SITE-FIX BROWSER CHECKS PASSED (simulated viewports, stand-in Supabase client)`);
