// Browser checks for signing out after 30 minutes without activity (public/assets/js/idle.js): on page load after a long
// break, while idle on a page, kept alive by activity in any tab, admin return path, visitors untouched, first visit,
// password-reset links, door check-in scans. Stand-in Supabase client, Playwright fake clock, production CSP.
// Run: node tests/browser/idle.test.mjs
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
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async (o) => { S.calls.push(["signOut", o || null]); S.session = null; try { sessionStorage.setItem("__signedout", "1"); } catch {} return {}; },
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
const T0 = new Date("2027-01-10T15:00:00Z").getTime();
const MIN = 60 * 1000;
const SESSION = { user: { id: "u1", email: "member@test.dev", user_metadata: {} } };
// lastActive: minutes before T0 (null = never stored)
async function open(path, { session = SESSION, lastActive = 5 } = {}){
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.clock.install({ time: T0 });
  const recorded = [];
  await ctx.exposeBinding("__record", (_s, c) => { recorded.push(c); });
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.route("**/auth/v1/settings", r => r.fulfill({ status: 200, contentType: "application/json", body: '{"external":{"email":true}}' }));
  await ctx.addInitScript(([s, last]) => {
    window.__fake = s;
    if (sessionStorage.getItem("__signedout")) s.session = null;   // a sign-out lasts across page loads, like the real client
    if (last !== null && !sessionStorage.getItem("__seeded")) { localStorage.setItem("aipb_last_active", String(last)); sessionStorage.setItem("__seeded", "1"); }
  }, [{ rpc: { has_role: false, is_admin: false }, fn: {}, tables: { public_events: [], public_settings: [], network_categories: [] }, session }, lastActive === null ? null : T0 - lastActive * MIN]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  await page.clock.runFor(1000);
  return { page, ctx, errors, signOuts: () => recorded.filter(c => c[0] === "signOut") };
}

// Waits for where the page finally lands. On a guarded page the idle sign-out and the page's own sign-in redirect can
// race; waitForURL then reports the first, superseded navigation as aborted although the page still reaches login.
async function landsOn(page, re, ms = 15000){
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (re.test(page.url())) { await page.waitForLoadState("load").catch(() => {}); if (re.test(page.url())) return; }
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error(`page did not reach ${re} (at ${page.url()})`);
}

{ // came back after 31 minutes: signed out before anything else, sent to sign in with a message and the page to return to
  const { page, ctx, signOuts } = await open("about.html", { lastActive: 31 });
  await landsOn(page, /login\.html/); await page.clock.runFor(500);
  ok(signOuts().length === 1 && signOuts()[0][1]?.scope === "local", "expired-load", `signOut: ${JSON.stringify(signOuts())}`);
  const u = new URL(page.url());
  ok(u.searchParams.get("expired") === "1" && u.searchParams.get("next") === "about.html", "expired-load", page.url());
  ok(/signed out after 30 minutes without activity/.test(await page.locator("#login-status").innerText()), "expired-load", "message on the sign-in page");
  await ctx.close();
}
{ // active 5 minutes ago: stays signed in; 30 idle minutes later: signed out
  const { page, ctx, signOuts } = await open("index.html", { lastActive: 5 });
  ok(signOuts().length === 0 && /index\.html/.test(page.url()), "idle", "signed out while recently active");
  await page.clock.runFor(29 * MIN);
  ok(signOuts().length === 0, "idle", "signed out before 30 minutes");
  await page.clock.runFor(2 * MIN);
  await landsOn(page, /login\.html\?expired=1/);
  ok(signOuts().length === 1, "idle", "not signed out after 31 idle minutes");
  ok(new URL(page.url()).searchParams.get("next") === "index.html", "idle", page.url());
  await ctx.close();
}
{ // activity keeps the session: 20 min idle, a key press, 20 min idle → still signed in
  const { page, ctx, signOuts } = await open("index.html", { lastActive: 1 });
  await page.clock.runFor(20 * MIN); await page.keyboard.press("Tab");
  await page.clock.runFor(20 * MIN);
  ok(signOuts().length === 0 && /index\.html/.test(page.url()), "activity", "signed out despite activity");
  await page.mouse.move(200, 200); await page.mouse.move(300, 300);
  await page.clock.runFor(25 * MIN);
  ok(signOuts().length === 0, "activity", "mouse movement not counted");
  await ctx.close();
}
{ // activity in another tab keeps this tab signed in (shared timestamp)
  const { page, ctx, signOuts } = await open("index.html", { lastActive: 1 });
  const other = await ctx.newPage(); await other.goto(BASE + "events.html", { waitUntil: "domcontentloaded" });
  await page.clock.runFor(20 * MIN); await other.keyboard.press("Tab"); await other.mouse.move(10, 10);
  await page.clock.runFor(20 * MIN);
  ok(signOuts().length === 0 && /index\.html/.test(page.url()), "tabs", "signed out while another tab was in use");
  await ctx.close();
}
{ // admin page path: next keeps the admin page
  const { page, ctx } = await open("admin/operations.html", { lastActive: 45 });
  await landsOn(page, /login\.html/);
  ok(new URL(page.url()).searchParams.get("next") === "admin/operations.html", "admin", page.url());
  await ctx.close();
}
{ // visitors (not signed in): nothing happens
  const { page, ctx, signOuts } = await open("index.html", { session: null, lastActive: 120 });
  await page.clock.runFor(40 * MIN);
  ok(signOuts().length === 0 && /index\.html/.test(page.url()), "visitor", "visitor redirected or signed out");
  await ctx.close();
}
{ // first visit after this feature (no timestamp yet): counting starts now, no sign-out
  const { page, ctx, signOuts } = await open("index.html", { lastActive: null });
  ok(signOuts().length === 0 && await page.evaluate(() => Number(localStorage.getItem("aipb_last_active"))) > 0, "first", "no timestamp started");
  await ctx.close();
}
{ // a password-reset / invitation link opened hours later counts as a new sign-in, not as idle
  const { page, ctx, signOuts } = await open("login.html#access_token=x&type=recovery", { lastActive: 300 });
  await page.clock.runFor(2000);
  ok(signOuts().length === 0, "recovery", "reset link session signed out as idle");
  await ctx.close();
}
{ // door check-in counts a scan as activity
  const src = await readFile(join(PUBLIC, "assets/js/checkin.js"), "utf8");
  ok(/async function checkIn\(args\)\{\s*if \(busy\) return;\s*markActive\(\)/.test(src), "checkin", "scan does not count as activity");
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} IDLE SIGN-OUT BROWSER CHECKS PASSED (stand-in Supabase client, fake clock)`);
