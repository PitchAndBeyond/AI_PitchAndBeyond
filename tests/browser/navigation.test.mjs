// Browser checks for the simplified navigation: no Home/About items (the wordmark links home, About lives on the
// homepage at #about), the gold button is the waitlist until the next event's tickets are on sale, signed-in and
// admin items still appear, the old About URL redirects, and the header fits at 320–1280 px.
// Simulated viewports in Chromium with a stand-in Supabase client and the production CSP (not real devices).
// Run: node tests/browser/navigation.test.mjs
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
const EV = (sales_state) => [{ id: "e1", slug: "2027-01-ai-beyond-the-hype", event_type: "AI Pitch Night", theme: "AI Beyond the Hype",
  planned_month: "2027-01-01", city_name: "Boston, Massachusetts", city_short: "Boston", starts_at: null, logistics_published: false,
  status: "coming_soon", registration_status: sales_state === "on_sale" ? "open" : "waitlist", sales_state, ticket_types: [] }];
const ITEMS = ["Events", "VIP Club", "Media", "Partners", "2027 Vision", "Sign in", "Join the waitlist"];
const items = page => page.$$eval("#site-nav .nav-list > li", lis => lis.map(li => li.innerText.trim()));
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

// ---------- Items, order and fit at every width (signed out, waitlist mode) ----------
for (const width of [320, 375, 390, 414, 768, 961, 1024, 1280]) {
  const name = `items-${width}`;
  const { page, ctx, errors } = await open("index.html", { tables: { public_events: EV("waitlist"), public_settings: [] } }, { width, height: 800 });
  const desktop = width >= 961;
  if (!desktop) await page.click(".nav-toggle");
  ok(JSON.stringify(await items(page)) === JSON.stringify(ITEMS), name, `items: ${JSON.stringify(await items(page))}`);
  const navText = await page.locator("#site-nav").innerText();
  ok(!/\bHome\b|\bAbout\b/.test(navText), name, "Home/About still in the navigation");
  ok(await page.locator('#site-nav a[href="pitch.html"]').count() === 0 && await page.locator('.site-footer a[href="pitch.html"]').count() === 1, name, "Pitch your startup: footer only");
  ok(await page.locator(".site-header a.wordmark").getAttribute("href") === "index.html", name, "wordmark should link home");
  const cta = page.locator("#nav-cta");
  ok(await cta.isVisible() && await cta.evaluate(a => a.classList.contains("btn--primary")), name, "gold CTA visible");
  ok(await cta.getAttribute("href") === "#waitlist", name, "CTA should go to the homepage waitlist");
  ok(await noHScroll(page), name, "horizontal scroll");
  if (desktop) {   // one compact row, nothing overlapping the wordmark
    const tops = await page.$$eval("#site-nav .nav-list > li", lis => lis.map(li => Math.round(li.getBoundingClientRect().top + li.getBoundingClientRect().height / 2)));
    ok(Math.max(...tops) - Math.min(...tops) <= 4, name, `nav wraps: ${tops}`);
    const mark = await page.locator(".site-header .wordmark").boundingBox(), first = await page.locator("#site-nav .nav-list > li").first().boundingBox();
    ok(mark.x + mark.width < first.x, name, "nav overlaps the wordmark");
    ok((await page.locator(".site-header").boundingBox()).height < 90, name, "header too tall");
  }
  ok(errors.length === 0, name, errors.join(" | "));
  await ctx.close();
}

// ---------- "2027 Vision": the expansion roadmap section on the homepage ----------
const ROADMAP_CITIES = [{ slug: "boston", name: "Boston", country_code: "US", market_level: "city", roadmap_quarter: 1,
  public_status: "founding", latitude: 42.36, longitude: -71.06 }];
{ // from another page: links to index.html#roadmap and lands on the section once it has loaded
  const { page, ctx, errors } = await open("events.html", { tables: { public_events: EV("waitlist"), public_settings: [], cities: ROADMAP_CITIES } });
  const v = page.locator("#site-nav a", { hasText: "2027 Vision" });
  ok(await v.getAttribute("href") === "index.html#roadmap" && !(await v.getAttribute("aria-current")), "vision-events", `href ${await v.getAttribute("href")}`);
  ok(!(await v.evaluate(a => a.classList.contains("btn"))), "vision-events", "plain menu link, not a button");
  await Promise.all([page.waitForURL(/index\.html#roadmap$/), v.click()]);
  await page.waitForTimeout(600);
  const box = await page.locator("#roadmap-h").boundingBox(), hdr = await page.locator(".site-header").boundingBox();
  ok(await page.locator("#roadmap").isVisible() && box && box.y >= hdr.y + hdr.height - 1 && box.y < 400, "vision-events", `roadmap heading not in view (${box?.y})`);
  ok(errors.length === 0, "vision-events", errors.join(" | "));
  await ctx.close();
}
{ // on the homepage (phone): same-page link, menu closes, page scrolls to the roadmap without reloading
  const { page, ctx, errors } = await open("index.html", { tables: { public_events: EV("waitlist"), public_settings: [], cities: ROADMAP_CITIES } }, { width: 390, height: 844 });
  await page.evaluate(() => { window.__noReload = true; });
  await page.click(".nav-toggle");
  const v = page.locator("#site-nav a", { hasText: "2027 Vision" });
  ok(await v.getAttribute("href") === "#roadmap", "vision-home", `href ${await v.getAttribute("href")}`);
  await v.click(); await page.waitForTimeout(400);
  ok(await page.evaluate(() => window.__noReload === true), "vision-home", "page reloaded");
  ok(await page.locator(".nav-toggle").getAttribute("aria-expanded") === "false", "vision-home", "menu should close");
  const box = await page.locator("#roadmap-h").boundingBox(), hdr = await page.locator(".site-header").boundingBox();
  ok(box && box.y >= hdr.y + hdr.height - 1 && box.y < 400, "vision-home", `roadmap heading not in view (${box?.y})`);
  ok(await page.locator("#nav-cta").evaluate(a => a.classList.contains("btn--primary")), "vision-home", "registration CTA still the gold button");
  ok(errors.length === 0, "vision-home", errors.join(" | "));
  await ctx.close();
}
{ // admin pages use ../
  const { page, ctx } = await open("admin/index.html", { session: SESSION, aal: "aal2", rpc: { is_admin: true, my_vip: null }, tables: { public_events: EV("waitlist"), public_settings: [] } });
  ok(await page.locator("#site-nav a", { hasText: "2027 Vision" }).getAttribute("href") === "../index.html#roadmap", "vision-admin", "relative link");
  await ctx.close();
}

// ---------- CTA states ----------
{ // other pages send the waitlist CTA to the homepage form; the waitlist button works from there
  const { page, ctx } = await open("vip.html", { tables: { public_events: EV("waitlist"), public_settings: [] } });
  ok(await page.locator("#nav-cta").getAttribute("href") === "index.html#waitlist", "cta-vip", "href");
  await Promise.all([page.waitForURL(/index\.html#waitlist$/), page.click("#nav-cta")]);
  ok(await page.locator("#waitlist-form").isVisible(), "cta-vip", "waitlist form reached");
  await ctx.close();
}
{ const { page, ctx } = await open("events.html", { tables: { public_events: EV("waitlist"), public_settings: [] } });
  ok(await page.locator("#nav-cta").getAttribute("href") === "#waitlist" && await page.locator("#waitlist").count() === 1, "cta-events", "same-page waitlist");
  ok(await page.locator('#site-nav a[href="events.html"]').getAttribute("aria-current") === "page", "cta-events", "Events marked current");
  await ctx.close();
}
for (const state of ["sold_out", "closed"]) {
  const { page, ctx } = await open("index.html", { tables: { public_events: EV(state), public_settings: [] } });
  ok(await page.locator("#nav-cta").innerText() === "Join the waitlist", `cta-${state}`, "should stay on the waitlist");
  await ctx.close();
}
for (const path of ["index.html", "partners.html"]) {   // ticket sales open: registration becomes the gold button
  const { page, ctx, errors } = await open(path, { tables: { public_events: EV("on_sale"), public_settings: [] } }, { width: 1280, height: 800 });
  const cta = page.locator("#nav-cta");
  ok(await cta.innerText() === "Get tickets" && await cta.getAttribute("href") === "event.html?e=2027-01-ai-beyond-the-hype#tickets"
     && await cta.evaluate(a => a.classList.contains("btn--primary")), `cta-on-sale-${path}`, `${await cta.innerText()} ${await cta.getAttribute("href")}`);
  ok(await page.locator("#site-nav a", { hasText: "Join the waitlist" }).count() === 0, `cta-on-sale-${path}`, "waitlist CTA still shown");
  ok(errors.length === 0, `cta-on-sale-${path}`, errors.join(" | "));
  await ctx.close();
}
{ // preview mode (no Supabase config): fallback events are in waitlist mode
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.route("**/config/site.config.js", async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace(/url: "[^"]*",/, 'url: "",') }); });
  await page.goto(BASE + "index.html", { waitUntil: "networkidle" });
  ok(await page.locator("#nav-cta").innerText() === "Join the waitlist", "cta-preview", "preview CTA");
  await ctx.close();
}

// ---------- Signed in: account, VIP and admin items still appear and fit ----------
{ const { page, ctx, errors } = await open("index.html", { session: SESSION, tables: { public_events: EV("waitlist"), public_settings: [] },
    rpc: { my_vip: { access: "complimentary" }, is_admin: true, has_role: false } }, { width: 1280, height: 800 });
  await page.waitForTimeout(200);
  const t = await items(page);
  ok(JSON.stringify(t) === JSON.stringify(["Events", "Beyond Network", "Media", "Partners", "2027 Vision", "My account", "Admin", "Sign out", "Join the waitlist"]), "admin", JSON.stringify(t));
  ok(await page.locator('#site-nav a[href="admin/index.html"]').isVisible(), "admin", "Admin link");
  const tops = await page.$$eval("#site-nav .nav-list > li", lis => lis.map(li => Math.round(li.getBoundingClientRect().top + li.getBoundingClientRect().height / 2)));
  ok(Math.max(...tops) - Math.min(...tops) <= 4, "admin", `nav wraps at 1280 with admin items: ${tops}`);
  ok(errors.length === 0, "admin", errors.join(" | "));
  await ctx.close();
}
{ const { page, ctx, calls } = await open("index.html", { session: SESSION, tables: { public_events: EV("waitlist"), public_settings: [] },
    rpc: { my_vip: null, is_admin: false, has_role: ["__seq", false, true] } }, { width: 375, height: 800 });
  await page.waitForTimeout(200); await page.click(".nav-toggle");
  const t = await items(page);
  ok(JSON.stringify(t) === JSON.stringify(["Events", "VIP Club", "Media", "Partners", "2027 Vision", "My account", "Check-in", "Sign out", "Join the waitlist"]), "staff", JSON.stringify(t));
  await page.click("#sign-out"); await page.waitForTimeout(150);
  ok(calls().some(c => c[0] === "signOut"), "staff", "sign out works");
  await ctx.close();
}
{ // admin pages use ../ links
  const { page, ctx } = await open("admin/index.html", { session: SESSION, aal: "aal2", rpc: { is_admin: true, my_vip: null }, tables: { public_events: EV("waitlist"), public_settings: [] } });
  const got = [page.url(), await page.locator("#nav-cta").getAttribute("href"), await page.locator(".site-header .wordmark").getAttribute("href")];
  ok(got[0].includes("/admin/") && got[1] === "../index.html#waitlist" && got[2] === "../index.html", "admin-root", `relative links ${got}`);
  await ctx.close();
}

// ---------- About content on the homepage, old URL redirects ----------
{ const { page, ctx } = await open("about.html", { tables: { public_events: EV("waitlist"), public_settings: [] } }, { width: 390, height: 844 });
  await page.waitForURL(/index\.html#about$/);
  const about = page.locator("#about");
  ok(await about.count() === 1 && /Not a competition/.test(await about.innerText()) && /Where and when/.test(await about.innerText()), "about", "about content on homepage");
  ok(/no judges, no rankings and no prizes/.test(await about.innerText()) && /January 2027/.test(await about.innerText()), "about", "about text");
  const box = await page.locator("#about-h").boundingBox(), hdr = await page.locator(".site-header").boundingBox();
  ok(box.y >= hdr.y + hdr.height - 1 && box.y < 400, "about", `heading hidden under the header or not scrolled to (${box.y})`);
  ok(await page.locator('.site-footer a[href="index.html#about"]').count() === 1, "about", "footer About link");
  const body = await page.locator("main").innerText();
  ok((body.match(/no judges, no rankings and no prizes/g) || []).length === 1, "about", "about text duplicated");
  ok(await noHScroll(page), "about", "horizontal scroll at 390");
  await ctx.close();
}
const redirects = await readFile(join(PUBLIC, "_redirects"), "utf8");
ok(/^\/about\s+\/#about\s+301$/m.test(redirects) && /^\/about\.html\s+\/#about\s+301$/m.test(redirects), "redirects", "_redirects rules");
ok(!/about\.html/.test(await readFile(join(PUBLIC, "sitemap.xml"), "utf8")), "sitemap", "about.html still in the sitemap");
{ // no page or script links to the old About URL (except the redirect page itself)
  const { readdir } = await import("node:fs/promises");
  const walk = async d => (await Promise.all((await readdir(d, { withFileTypes: true })).map(e => e.isDirectory() ? (e.name === "vendor" ? [] : walk(join(d, e.name))) : [join(d, e.name)]))).flat();
  const bad = [];
  for (const f of await walk(PUBLIC)) if (/\.(html|js)$/.test(f) && !f.endsWith("/about.html") && /about\.html/.test(await readFile(f, "utf8"))) bad.push(f);
  ok(bad.length === 0, "links", `old About links in ${bad.join(", ")}`);
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} NAVIGATION BROWSER CHECKS PASSED (simulated viewports, stand-in Supabase client)`);
