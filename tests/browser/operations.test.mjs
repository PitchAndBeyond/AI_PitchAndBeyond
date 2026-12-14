// Browser checks for Admin → Operations (Phase A): access, issues, email delivery and quota meters, delivery log
// (filters, paging, retry/cancel), scheduled jobs, Stripe webhooks and payments, usage warnings, alert settings, escaping,
// phone layout. Stand-in Supabase client, production CSP. Run: node tests/browser/operations.test.mjs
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
  await ctx.route("https://www.youtube-nocookie.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>YouTube player stand-in</title>" }));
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
const SESSION = { user: { id: "a1", email: "admin@test.dev", user_metadata: {} } };
const NOW = new Date().toISOString();
const HEALTH = {
  checked_at: NOW,
  email: { pending: 3, overdue: 2, sending: 0, failed: 1, failed_7d: 1, sent_today: 85, sent_month: 400, limit_daily: 100, limit_monthly: 3000,
    worker: { at: NOW, ok: true, sent: 4, retry: 0, failed: 0, deferred: 2, quota_until: "2027-01-16T00:05:00Z" } },
  webhooks: { last_received: NOW, received_7d: 12, failing: 1, waiting: 0, livemode: 0,
    recent_failures: [{ id: "evt_1", type: "charge.refunded", attempts: 3, received_at: NOW, error: "No payment for pi_A yet" }] },
  payments: { paid_7d: 5, failed_7d: 1, expired_7d: 2, processing: 0, refund_pending: 0, livemode: 0, missing_fee: 0,
    refunds_owed: 1, refunds_owed_cents: 2900, disputes_open: 1, vip_failed_30d: 0 },
  events: { undated_past: 0, completed: 1, upcoming_dated: 2 },
  usage: { db_bytes: 450 * 1048576, db_limit_mb: 500, storage_bytes: 12 * 1048576, storage_limit_mb: 1024, auth_users: 40, auth_limit: 50000, edge_calls_limit: 500000 },
  cron: { available: true, http: { last_status: 200, last_at: NOW, non_2xx_24h: 0 }, jobs: [
    { name: "send-emails", scheduled: true, schedule: "* * * * *", active: true, last_status: "succeeded", last_start: NOW, runs_24h: 1440, failures_24h: 0 },
    { name: "event-reminders", scheduled: true, schedule: "0 * * * *", active: true, last_status: "failed", last_message: "ERROR: <boom>", last_start: NOW, runs_24h: 24, failures_24h: 2 },
    { name: "retention", scheduled: false, failures_24h: 0, runs_24h: 0 }] },
  issues: [
    { code: "email_stalled", level: "error", text: "2 email(s) have been waiting more than 15 minutes." },
    { code: "usage_db", level: "warning", text: "Database size is 450 MB of 500 MB." },
    { code: "cron_missing", level: "error", text: "Scheduled job(s) missing: retention" }],
  settings: { alerts: { email: "ops@test.dev", enabled: true },
    limits: { email_daily: 100, email_monthly: 3000, db_mb: 500, storage_mb: 1024, auth_users: 50000, edge_calls_monthly: 500000 } },
};
const ROW = (i, o = {}) => ({ id: `00000000-0000-0000-0000-00000000000${i}`, to_email: `p${i}@test.dev`, template: "waitlist_confirmation", status: "failed",
  attempts: 6, max_attempts: 6, next_attempt_at: NOW, last_error: "HTTP 422: invalid", sent_at: null, created_at: NOW, scrubbed: false, ...o });
const OUTBOX = { total: 75, rows: [ROW(1), ROW(2, { to_email: '<img src=x onerror="window.__xss=1">@test.dev', status: "pending", attempts: 0 }),
  ROW(3, { status: "sent", sent_at: NOW, last_error: null, scrubbed: true })] };
const ADMIN = (rpc = {}) => ({ session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_ops_health: HEALTH, admin_email_outbox: OUTBOX,
  admin_email_action: 1, admin_set_ops_settings: { ok: true }, admin_team_notify_email: "team@test.dev",
  admin_set_team_notify_email: { ok: true }, ...rpc } });

{ // not an administrator: nothing loads
  const { page, ctx, rpc } = await open("admin/operations.html", { session: SESSION, aal: "aal2", rpc: { is_admin: false } });
  ok(await page.locator("#app").isHidden(), "access", "app shown to a non-admin");
  ok(/doesn't have admin access/.test(await page.locator("#admin-status").innerText()), "access", "message");
  ok(rpc("admin_ops_health").length === 0 && rpc("admin_email_outbox").length === 0, "access", "health requested for a non-admin");
  await ctx.close();
}
{ // without MFA: sent away to sign in again, nothing requested
  const { page, ctx, rpc } = await open("admin/operations.html", { session: SESSION, aal: "aal1", rpc: { is_admin: true } });
  ok(!/operations\.html/.test(page.url()) && rpc("admin_ops_health").length === 0, "access", `MFA redirect: ${page.url()}`);
  await ctx.close();
}

{ // the full page
  const { page, ctx, errors, rpc, calls } = await open("admin/operations.html", ADMIN());
  ok(await page.locator("#app").isVisible(), "page", "app visible");
  ok(await page.locator('.admin-nav a[href="operations.html"][aria-current="page"]').count() === 1, "page", "nav current");
  const issues = await page.locator("#ops-issues").innerText();
  ok(/3 things need attention/.test(issues) && /Action needed/.test(issues) && /Warning/.test(issues) && /retention/.test(issues), "issues", issues);
  const email = await page.locator("#ops-email").innerText();
  ok(/Sent today\s*85\s*of 100 a day/.test(email) && /2 overdue/.test(email), "email", email);
  ok(await page.locator('#ops-email-meters .ops-meter[data-level="near"]').count() === 1, "email", "85% of the daily limit is flagged");
  ok(await page.locator('#ops-email-meters progress').first().getAttribute("value") === "85", "email", "meter value");
  ok(/2 waiting for the limit/.test(await page.locator("#ops-worker").innerText()) && /Sending resumes/.test(await page.locator("#ops-worker").innerText()), "email", "worker status");
  const cron = await page.locator("#ops-cron").innerText();
  ok(/Not scheduled/.test(await page.locator('tr[data-job="retention"]').innerText()), "cron", cron);
  ok(/ERROR: <boom>/.test(await page.locator('tr[data-job="event-reminders"]').innerText()), "cron", "failure message shown as text");
  ok(/HTTP 200/.test(await page.locator("#ops-http").innerText()), "cron", "pg_net status");
  const pay = await page.locator("#ops-payments").innerText();
  ok(/Refunds owed\s*1\s*\$29\.00/.test(pay) && /Open disputes\s*1/.test(pay), "payments", pay);
  ok(/charge\.refunded/.test(await page.locator("#ops-webhooks").innerText()), "payments", "failed webhook listed");
  const usage = await page.locator("#ops-usage").innerText();
  ok(/Database 450 MB of 500 MB \(90%\)/.test(usage) && /Getting close/.test(usage), "usage", usage);
  ok(/Not measurable from the database/.test(usage) && /Supabase/.test(usage), "usage", "Edge Function calls not invented");
  ok(await page.locator("#os-email").inputValue() === "ops@test.dev" && await page.locator("#os-ed").inputValue() === "100", "settings", "prefilled");

  // delivery log
  ok(JSON.stringify(rpc("admin_email_outbox")[0]?.[2]) === JSON.stringify({ p_status: "attention", p_search: null, p_limit: 50, p_offset: 0 }), "outbox", `first query ${JSON.stringify(rpc("admin_email_outbox")[0])}`);
  ok(/Showing 1–3 of 75 emails/.test(await page.locator("#ob-summary").innerText()), "outbox", "summary");
  ok(await page.locator("#ob-table img").count() === 0 && !(await page.evaluate(() => window.__xss)), "outbox", "recipient escaped");
  ok(/Contents removed/.test(await page.locator("#ob-table").innerText()), "outbox", "scrubbed marked");
  ok(await page.locator("#ob-retry").isDisabled() && await page.locator("#ob-cancel").isDisabled(), "outbox", "buttons disabled with nothing selected");
  await page.locator("#ob-table input[data-id]").first().check();
  await page.click("#ob-retry"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_email_action")[0]?.[2]) === JSON.stringify({ p_action: "retry", p_ids: ["00000000-0000-0000-0000-000000000001"] }), "outbox", `retry ${JSON.stringify(rpc("admin_email_action")[0])}`);
  ok(/1 email queued to send again/.test(await page.locator("#ob-msg").innerText()), "outbox", "retry message");
  await page.check("#ob-all");
  page.once("dialog", d => d.accept());
  await page.click("#ob-cancel"); await page.waitForTimeout(150);
  ok(rpc("admin_email_action")[1]?.[2].p_action === "cancel" && rpc("admin_email_action")[1]?.[2].p_ids.length === 3, "outbox", "cancel all on the page");
  ok(/Emails already sent can't be cancelled/.test(await page.locator("#ob-msg").innerText()), "outbox", "partial cancel explained");
  await page.selectOption("#ob-status", "failed"); await page.waitForTimeout(150);
  ok(rpc("admin_email_outbox").at(-1)?.[2].p_status === "failed", "outbox", "filter");
  await page.fill("#ob-q", "p1@"); await page.waitForTimeout(500);
  ok(rpc("admin_email_outbox").at(-1)?.[2].p_search === "p1@", "outbox", "search");
  await page.click("#ob-next"); await page.waitForTimeout(150);
  ok(rpc("admin_email_outbox").at(-1)?.[2].p_offset === 50, "outbox", "next page");
  ok(!(await calls()).some(c => JSON.stringify(c).includes("payload")), "outbox", "payload never requested");

  // settings
  ok(await page.inputValue("#os-team") === "team@test.dev", "settings", "team notice address loaded");
  await page.fill("#os-team", " contact@test.dev ");
  await page.fill("#os-email", "alerts@test.dev"); await page.fill("#os-ed", "90");
  await page.click("#ops-settings button[type=submit]"); await page.waitForTimeout(150);
  const s = rpc("admin_set_ops_settings")[0]?.[2];
  ok(s?.p_alert_email === "alerts@test.dev" && s.p_alerts_enabled === true && s.p_limits.email_daily === 90 && s.p_limits.edge_calls_monthly === 500000, "settings", JSON.stringify(s));
  ok(rpc("admin_set_team_notify_email")[0]?.[2].p_email === "contact@test.dev", "settings", "team notice address saved after the settings");
  ok(/Saved/.test(await page.locator("#ops-settings .form-msg").innerText()), "settings", "saved message");
  await page.fill("#os-ed", ""); await page.click("#ops-settings button[type=submit]"); await page.waitForTimeout(100);
  ok(rpc("admin_set_ops_settings").length === 1, "settings", "empty limit not sent");
  ok(await page.locator("#app [style]").count() === 0, "csp", "no inline styles");
  ok(errors.length === 0, "page", errors.join(" | "));
  await ctx.close();
}

{ // all clear, pg_cron not enabled yet, settings error shown
  const clear = { ...HEALTH, issues: [], cron: { available: false, jobs: [] }, webhooks: { ...HEALTH.webhooks, failing: 0, recent_failures: [] } };
  const { page, ctx, errors, rpc } = await open("admin/operations.html", { session: SESSION, aal: "aal2",
    rpc: { is_admin: true, admin_ops_health: clear, admin_email_outbox: { total: 0, rows: [] } },
    rpcError: { admin_set_ops_settings: { message: "Enter a valid email address for alerts, or leave it empty." } } });
  ok(/No problems found/.test(await page.locator("#ops-issues").innerText()), "clear", "all clear message");
  ok(/not enabled yet/.test(await page.locator("#ops-cron").innerText()), "clear", "pg_cron missing explained");
  ok(/No emails match/.test(await page.locator("#ob-table").innerText()), "clear", "empty log");
  ok(await page.locator("#ops-webhooks").innerText() === "", "clear", "no failure table");
  await page.click("#ops-settings button[type=submit]"); await page.waitForTimeout(150);
  ok(/valid email address/.test(await page.locator("#ops-settings .form-msg").innerText()), "clear", "database error shown");
  ok(rpc("admin_set_team_notify_email").length === 0, "clear", "team address not saved when the settings fail");
  ok(errors.length === 0, "clear", errors.join(" | "));
  await ctx.close();
}

for (const width of [320, 390, 768]) { // phone and tablet: no sideways scrolling of the page (tables scroll inside their frame)
  const { page, ctx } = await open("admin/operations.html", ADMIN(), { width, height: 900 });
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= width, `layout-${width}`, `page is ${sw}px wide`);
  await ctx.close();
}

{ // every admin page links to Operations
  for (const p of ["index", "events", "vip", "partners", "media", "check-in"]) {
    const html = await readFile(join(PUBLIC, `admin/${p}.html`), "utf8");
    ok(/<nav class="admin-nav"[^>]*>.*href="operations\.html">Operations<\/a><\/nav>/.test(html), "nav", `${p}.html`);
  }
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} OPERATIONS BROWSER CHECKS PASSED (stand-in Supabase client)`);
