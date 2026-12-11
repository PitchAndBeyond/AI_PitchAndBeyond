// Browser checks for CONNECTED mode using a stand-in Supabase client.
// Run: node tests/browser/connected.test.mjs
// Playwright serves a fake supabase-js module in place of the CDN one, and a site.config.js with a
// Supabase URL set. This tests the real page code (admin dashboard, sign-in + MFA flow, form success
// and error paths). It does NOT test Supabase itself: RLS/MFA enforcement is covered by tests/db/.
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
    if (path === "config/site.config.js") body = String(body)
      .replace(/url: "[^"]*",/, 'url: "https://fake.supabase.co",').replace(/publishableKey: "[^"]*"/, 'publishableKey: "fake-anon-key"');
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream", "Content-Security-Policy": CSP });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(0);
const BASE = `http://localhost:${server.address().port}/`;

// The fake client. State lives in window.__fake, set per test with addInitScript.
const FAKE_SUPABASE = `
const S = window.__fake;
S.calls = [];
const result = t => ({ data: S.rows[t] || [], error: null });
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, neq(){return q}, limit(){return q},
  then(ok, bad){ return Promise.resolve(result(t)).then(ok, bad); } }; return q; }
export function createClient(){ return {
  auth: {
    getSession: async () => ({ data: { session: S.session } }),
    signInWithPassword: async ({ email, password }) => {
      S.calls.push(["signIn", email]);
      if (password !== "right-password") return { error: { message: "Invalid login credentials" } };
      S.session = { user: { email } }; return { data: {} };
    },
    signOut: async () => { S.session = null; return {}; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    resetPasswordForEmail: async () => ({}), updateUser: async () => ({}),
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal,
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal) === "aal2" ? "totp" : "password", timestamp: 1 }] } }),
      listFactors: async () => ({ data: { totp: S.factors, all: S.factors } }),
      unenroll: async () => ({}),
      enroll: async () => ({ data: { id: "factor-1", totp: { secret: "JBSWY3DPEHPK3PXP",
        qr_code: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>" } } }),
      challengeAndVerify: async ({ code }) => {
        S.calls.push(["verify", code]);
        if (code !== "123456") return { error: { message: "Invalid TOTP code" } };
        S.aal = "aal2"; if (S.amr) S.amr = [...S.amr, { method: "totp", timestamp: 2 }]; return { data: {} };
      },
    },
  },
  rpc: async (name, args) => {
    S.calls.push(["rpc", name, args]);
    if (name === "is_admin") return { data: S.admin && S.aal === "aal2" && (S.amr ?? [{ method: "totp" }]).some(m => m.method === "totp") };
    if (name === "has_role") return { data: S.admin };
    if (name === "admin_set_status") return S.rejectStatus === args.p_status
      ? { error: { message: "Status rejected is not allowed here" } } : { data: args.p_status };
    return { data: null };
  },
  from: t => query(t),
  functions: { invoke: async (name, { body }) => {
    S.calls.push(["fn", name, body]);
    if (S.fnError) return { error: { message: "Edge Function returned a non-2xx status code",
      context: { json: async () => ({ error: S.fnError }) } } };
    return { data: { ok: true } };
  } },
}; }`;

const EVENTS = [{ id: "e1", slug: "2027-01-ai-beyond-the-hype", planned_month: "2027-01-01", event_type: "AI Pitch Night",
  theme: "AI Beyond the Hype", city_name: "Boston, Massachusetts", starts_at: null, venue_name: null, time_label: null, logistics_published: false,
  status: "coming_soon", registration_status: "waitlist", ticket_types: [] }];
const ROWS = {
  public_events: EVENTS, public_settings: [],
  event_waitlist: [
    { id: "w1", created_at: "2026-12-01T15:00:00Z", name: "<img src=x onerror=alert(1)>", email: "x@test.dev", category: "attendee", interests: "", marketing_consent: true, status: "waiting", events: { theme: "AI Beyond the Hype", planned_month: "2027-01-01" } },
    { id: "w2", created_at: "2026-12-02T15:00:00Z", name: "=HYPERLINK(\"http://evil\")", email: "y@test.dev", category: "founder", interests: "robots", marketing_consent: false, status: "notified", events: null },
  ],
  startup_applications: [
    { id: "s1", created_at: "2026-12-01T15:00:00Z", founder_name: "Ada", email: "ada@test.dev", startup_name: "Acme AI", stage: "mvp", status: "submitted", looking_for: ["investors"], problem: "A problem", website_url: "https://acme.ai", events: null },
    { id: "s2", created_at: "2026-12-01T16:00:00Z", founder_name: "Bo", email: "bo@test.dev", startup_name: "Paid Co", stage: "growth", status: "confirmed", looking_for: [], events: null },
  ],
  investor_interests: [], partner_inquiries: [], contact_messages: [{ id: "c1", created_at: "2026-12-01T15:00:00Z", name: "Cal", email: "c@test.dev", topic: "general", message: "Hi", status: "new" }], vip_interest: [],
};

const failures = []; let checks = 0;
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };

const browser = await chromium.launch();
async function open(path, state){
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  // Stand in for the vendored supabase-js (a classic script that defines window.supabase).
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript",
    body: FAKE_SUPABASE.replace("export function createClient()", "window.supabase = { createClient }; function createClient()") }));
  // Supabase public Auth settings (decides whether "Continue with LinkedIn" is shown): provider off unless a test turns it on.
  await ctx.route("**/auth/v1/settings", r => r.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ external: { email: true, linkedin_oidc: Boolean(state?.linkedin) } }) }));
  await ctx.addInitScript(s => { window.__fake = s; }, { rows: ROWS, session: null, aal: "aal1", admin: false, factors: [], ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  return { page, ctx, errors, calls: () => page.evaluate(() => window.__fake.calls) };
}

// --- admin guard ---
{
  const { page, ctx } = await open("admin/index.html", {});
  ok(decodeURIComponent(page.url()).endsWith("login.html?next=admin/index.html"), "admin-guard", `no session should redirect to login, got ${page.url()}`);
  await ctx.close();
}
{
  const { page, ctx } = await open("admin/index.html", { session: {}, admin: true, aal: "aal1" });
  ok(page.url().includes("login.html"), "admin-guard", "aal1 admin should be sent to login for MFA");
  await ctx.close();
}
{ // migration 35: a passkey (or any non-authenticator) session is not MFA for admin pages, whatever its level
  const { page, ctx } = await open("admin/index.html", { session: {}, admin: true, aal: "aal2", amr: [{ method: "passkey", timestamp: 1 }] });
  ok(page.url().includes("login.html"), "admin-guard", `aal2 passkey-only admin should be sent to login for the code, got ${page.url()}`);
  await ctx.close();
}
{
  const { page, ctx } = await open("admin/index.html", { session: {}, admin: false, aal: "aal2" });
  ok(/doesn't have admin access/.test(await page.locator("#admin-status").textContent()), "admin-guard", "non-admin message");
  ok(await page.locator("#admin-app").isHidden(), "admin-guard", "admin UI shown to non-admin");
  await ctx.close();
}

// --- admin dashboard ---
{
  const { page, ctx, errors, calls } = await open("admin/index.html", { session: {}, admin: true, aal: "aal2", rejectStatus: "removed" });
  ok(await page.locator("#admin-app").isVisible(), "admin", "dashboard not shown to aal2 admin");
  ok(await page.locator("#tabs [role=tab]").count() === 6, "admin", "expected 6 tabs");
  ok(await page.locator("table.data tbody tr").count() === 2, "admin", "waitlist rows not rendered");
  ok(await page.locator("table.data img").count() === 0, "admin", "row HTML was not escaped");
  ok((await page.locator("table.data").textContent()).includes("<img src=x onerror=alert(1)>"), "admin", "escaped name not shown as text");
  ok(await page.locator('[data-tab="startup_applications"] .count').textContent() === "2", "admin", "tab counts not loaded");

  await page.fill("#q", "robots");
  ok(await page.locator("table.data tbody tr").count() === 1, "admin", "search should match the details text");
  await page.fill("#q", "");
  await page.selectOption("#status-filter", "notified");
  ok(await page.locator("table.data tbody tr").count() === 1, "admin", "status filter");
  await page.selectOption("#status-filter", "");

  await page.selectOption("#st-w1", "notified");
  await page.waitForTimeout(100);
  const setCall = (await calls()).find(c => c[1] === "admin_set_status");
  ok(JSON.stringify(setCall?.[2]) === JSON.stringify({ p_entity: "event_waitlist", p_id: "w1", p_status: "notified" }), "admin", `status change call: ${JSON.stringify(setCall)}`);
  ok(/audit log/.test(await page.locator("#admin-status").textContent()), "admin", "status change confirmation");

  await page.selectOption("#st-w2", "removed");          // server refuses this one
  await page.waitForTimeout(100);
  ok(await page.locator("#st-w2").inputValue() === "notified", "admin", "failed status change should revert the select");
  ok(/Status not changed/.test(await page.locator("#admin-status").textContent()), "admin", "failed status change message");

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
  const csv = await readFile(await dl.path(), "utf8");
  ok(/^﻿"Joined","Name","Email","Event","Attending as"/.test(csv), "admin-csv", "CSV header");
  ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), "admin-csv", "formula cell not neutralised / quotes not escaped");
  ok(dl.suggestedFilename().startsWith("event_waitlist-"), "admin-csv", "file name");

  await page.click('[data-tab="startup_applications"]');
  await page.waitForTimeout(100);
  ok(await page.locator("#st-s1").count() === 1 && await page.locator("#st-s2").count() === 0, "admin", "confirmed must be read-only");
  ok(!(await page.locator("#st-s1 option").allTextContents()).some(t => /Payment pending|Confirmed/.test(t)), "admin", "payment statuses offered");
  await page.keyboard.press("ArrowRight");
  ok(await page.locator('[data-tab="investor_interests"]').getAttribute("aria-selected") === "true", "admin", "arrow-key tab navigation");
  ok(errors.length === 0, "admin", errors.join(" | "));
  await ctx.close();
}

// --- sign-in + MFA ---
{
  const { page, ctx, errors } = await open("login.html", { admin: true, factors: [] });
  await page.fill("#li-email", "boss@test.dev"); await page.fill("#li-pass", "wrong");
  await page.click("#signin-form button[type=submit]");
  ok(/don't match/.test(await page.locator("#signin-form .form-msg:not(#li-login-status):not(#pk-login-status)").textContent()), "login", "wrong password message");
  await page.fill("#li-pass", "right-password");
  await page.click("#signin-form button[type=submit]");
  await page.locator("#enroll-form").waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  ok(await page.locator("#enroll-form").isVisible() && await page.locator("#signin-form").isHidden(), "login", "admin without a factor should see enrolment");
  ok(await page.locator("#enroll-secret").textContent() === "JBSWY3DPEHPK3PXP", "login", "manual key shown");
  await page.fill("#en-code", "000000"); await page.click("#enroll-form button[type=submit]");
  ok(/didn't work/.test(await page.locator("#enroll-form .form-msg").textContent()), "login", "wrong code message");
  // The stand-in client resets on each page load, so assert the redirect itself rather than where the next page ends up.
  const wentToAdmin = page.waitForRequest(r => /\/admin\/index\.html$/.test(r.url()) && r.isNavigationRequest(), { timeout: 5000 }).then(() => true, () => false);
  await page.fill("#en-code", "123456"); await page.click("#enroll-form button[type=submit]");
  ok(await wentToAdmin, "login", "should go to admin after MFA");
  ok(errors.length === 0, "login", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("login.html", { admin: true, factors: [{ id: "f9", status: "verified" }] });
  await page.fill("#li-email", "boss@test.dev"); await page.fill("#li-pass", "right-password");
  await page.click("#signin-form button[type=submit]");
  await page.locator("#verify-form").waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  ok(await page.locator("#verify-form").isVisible() && await page.locator("#enroll-form").isHidden(), "login", "admin with a factor should get the code prompt");
  await ctx.close();
}
{ // an admin arriving with a passkey-only aal2 session still gets the authenticator-code prompt, then goes to admin
  const { page, ctx, errors } = await open("login.html", { session: {}, admin: true, aal: "aal2", amr: [{ method: "passkey", timestamp: 1 }],
    factors: [{ id: "f9", status: "verified" }] });
  await page.locator("#verify-form").waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
  ok(await page.locator("#verify-form").isVisible() && !/admin\//.test(page.url()), "login", `passkey session skipped the code prompt: ${page.url()}`);
  const wentToAdmin = page.waitForRequest(r => /\/admin\/index\.html$/.test(r.url()) && r.isNavigationRequest(), { timeout: 5000 }).then(() => true, () => false);
  await page.fill("#vf-code", "123456"); await page.click("#verify-form button[type=submit]");
  ok(await wentToAdmin, "login", "should go to admin after the code");
  ok(errors.length === 0, "login", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("login.html?next=https://evil.test/x.html", { admin: false });
  await page.fill("#li-email", "user@test.dev"); await page.fill("#li-pass", "right-password");
  await page.click("#signin-form button[type=submit]");
  await page.waitForTimeout(150);
  ok(/dashboard\.html/.test(page.url()), "login", `ordinary member should land on the dashboard, got ${page.url()}`);
  ok(page.url().startsWith(BASE), "login", "open redirect via ?next");
  await ctx.close();
}

// --- header account menu ---
{
  const { page, ctx } = await open("index.html", { session: {}, admin: true, aal: "aal2" });
  await page.waitForTimeout(150);
  ok(await page.locator("#sign-out").isVisible(), "layout", "Sign out button");
  ok(await page.locator('.site-nav a[href="admin/index.html"]').count() === 1, "layout", "Admin link for aal2 admin");
  ok(await page.locator('.site-nav a[href$="dashboard.html"]').count() === 1, "layout", "My account link for signed-in people");
  await ctx.close();
}
{
  const { page, ctx } = await open("index.html", { session: {}, admin: true, aal: "aal1" });
  await page.waitForTimeout(150);
  ok(await page.locator('.site-nav a[href="admin/index.html"]').count() === 0, "layout", "Admin link shown before MFA");
  await ctx.close();
}

// --- contact email configured in the database: shown everywhere; placeholders still ignored ---
{
  const { page, ctx } = await open("contact.html", { rows: { ...ROWS, public_settings: [{ key: "contact_email", value: "hello@aipitch-sample.org" }] } });
  ok(await page.locator('.site-footer a[href="mailto:hello@aipitch-sample.org"]').count() === 1, "contact-email", "footer mailto");
  ok(await page.locator("[data-contact-email-row]").isVisible(), "contact-email", "Email row should show");
  ok(await page.locator("[data-contact-email]").first().textContent() === "hello@aipitch-sample.org", "contact-email", "address text");
  await ctx.close();
  const ph = await open("contact.html", { rows: { ...ROWS, public_settings: [{ key: "contact_email", value: "hello@example.com" }] } });
  ok(await ph.page.locator('a[href^="mailto:"]').count() === 0, "contact-email", "placeholder address must stay hidden");
  await ph.ctx.close();
}

// --- form success + server error paths ---
{
  const { page, ctx, calls } = await open("contact.html", {});
  await page.fill("#ct-name", "Cal"); await page.fill("#ct-email", "cal@test.dev");
  await page.selectOption("#ct-topic", "accessibility"); await page.fill("#ct-msg", "Is it step-free?");
  await page.click("main form button[type=submit]");
  await page.waitForTimeout(150);
  const fn = (await calls()).find(c => c[0] === "fn");
  ok(fn?.[1] === "submit-contact", "forms", "wrong function");
  ok(JSON.stringify(fn?.[2]) === JSON.stringify({ name: "Cal", email: "cal@test.dev", topic: "accessibility", message: "Is it step-free?", website: "", turnstile_token: "" }),
    "forms", `payload: ${JSON.stringify(fn?.[2])}`);
  ok(/message has been sent/.test(await page.locator(".form-msg").textContent()), "forms", "success message");
  ok(await page.inputValue("#ct-name") === "", "forms", "form not reset after success");
  await ctx.close();
}
{
  const { page, ctx, calls } = await open("pitch.html", { fnError: "Enter your startup's website as a full link starting with https://" });
  for (const [s, v] of [["#sa-name","Ada"],["#sa-email","ada@test.dev"],["#sa-startup","Acme"],["#sa-ind","Health"],["#sa-loc","Boston"],["#sa-desc","S"],["#sa-prob","P"],["#sa-ai","A"]]) await page.fill(s, v);
  await page.selectOption("#sa-stage", "mvp"); await page.selectOption("#sa-demo", "yes");
  await page.check('input[name=looking_for][value=investors]'); await page.check('input[name=looking_for][value=media]');
  await page.check("input[name=presenter_terms]");
  await page.click("main form button[type=submit]");
  await page.waitForTimeout(150);
  const body = (await calls()).find(c => c[0] === "fn")?.[2] || {};
  ok(JSON.stringify(body.looking_for) === '["investors","media"]' && body.presenter_terms === true && body.media_consent === false && body.event_slug === "",
    "forms", `pitch payload: ${JSON.stringify(body)}`);
  ok(/full link/.test(await page.locator(".form-msg").textContent()), "forms", "server error message not shown");
  ok(await page.inputValue("#sa-name") === "Ada", "forms", "form wiped after an error");
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} CONNECTED-MODE BROWSER CHECKS PASSED (stand-in Supabase client)`);
