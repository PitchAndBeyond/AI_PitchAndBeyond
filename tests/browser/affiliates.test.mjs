// Browser checks for the affiliate program: referral link + consent prompt (cookie only after "Allow", first referral
// wins, "No thanks" sets nothing), the referral token on checkout, the affiliate-only nav link, the affiliate portal
// (stats, links, transactions without buyer data, CSV, payouts, email toggle, suspended state), Admin → Affiliates
// (super admin vs admin, assign, payout, reverse, flags) and the event finance report. Stand-in Supabase client,
// production CSP. Run: node tests/browser/affiliates.test.mjs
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
const seq = (...v) => ["__seq", ...v];
const SESSION = { user: { id: "u1", email: "aff@test.dev", user_metadata: {} } };
const EV = { id: "e1", slug: "2027-01-ai-beyond-the-hype", planned_month: "2027-01-01", event_type: "AI Pitch Night", theme: "AI Beyond the Hype",
  city_name: "Boston, Massachusetts", city_slug: "boston", starts_at: "2027-01-22T23:00:00Z", venue_name: "Test Hall", time_label: "6:00–9:00 PM",
  logistics_published: true, status: "registration_open", registration_status: "open", timezone: "America/New_York", sales_state: "on_sale",
  ticket_types: [{ id: "tt-ga", name: "General Admission", kind: "general", price_cents: 2900, planned_standard_cents: 4900, state: "on_sale" }] };
const TABLES = { public_events: [EV], public_settings: [], network_categories: [] };
const TOK = "TkTkTkTkTkTkTkTkTkTkTkTkTkTkTkTkTkTk";
const CODE = "AbCdEfGh23";
const in15 = () => new Date(Date.now() + 15 * 86400e3).toISOString();
const cookie = async ctx => (await ctx.cookies()).find(c => c.name === "aipb_ref");
const fnCalls = (calls, n) => calls().filter(c => c[0] === "fn" && c[1] === n);

{ // referral link: visit counted, prompt shown, "Allow" stores the token for 15 days, checkout carries it, first referral wins
  const { page, ctx, errors, calls } = await open(`event.html?e=${EV.slug}&ref=${CODE}`, { tables: TABLES,
    fn: { "affiliate-click": seq({ valid: true }, { valid: true, token: TOK, expires_at: in15() }, { valid: true }),
          "create-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_1" } } });
  const url = new URL(page.url());
  ok(!url.searchParams.has("ref") && url.searchParams.get("e") === EV.slug, "ref", `ref removed from the address, event kept: ${page.url()}`);
  const first = fnCalls(calls, "affiliate-click");
  ok(first.length === 1 && first[0][2].ref === CODE && first[0][2].consent === false, "ref", `visit counted without consent: ${JSON.stringify(first)}`);
  ok(await page.locator(".ref-consent").isVisible(), "ref", "consent prompt shown");
  ok(!(await cookie(ctx)), "ref", "cookie set before consent");
  ok(/privacy\.html#cookies/.test(await page.locator(".ref-consent a").getAttribute("href")), "ref", "prompt links to the cookie notice");
  await page.click("[data-ref-allow]"); await page.waitForTimeout(200);
  const all = fnCalls(calls, "affiliate-click");
  ok(all.length === 2 && all[1][2].consent === true, "ref", "consent sent to the server");
  const ck = await cookie(ctx);
  ok(ck?.value === TOK, "ref", `cookie value: ${ck?.value}`);
  const days = (ck.expires * 1000 - Date.now()) / 86400e3;
  ok(days > 14.9 && days <= 15.01, "ref", `cookie lasts 15 days (${days.toFixed(2)})`);
  ok(ck.sameSite === "Lax" && ck.path === "/", "ref", `cookie flags ${ck.sameSite} ${ck.path}`);
  ok(/saved for 15 days/.test(await page.locator(".ref-consent__msg").innerText()), "ref", "confirmation");
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click("form.buy button")]);
  const co = fnCalls(calls, "create-checkout");
  ok(co.length === 1 && co[0][2].ref_token === TOK, "ref", `checkout carries the referral token: ${JSON.stringify(co[0]?.[2])}`);
  ok(!("price_cents" in co[0][2]) && !("affiliate" in co[0][2]), "ref", "checkout body carries no commission or price field");
  // a second affiliate's link: the visit is counted but the first referral is kept and nobody is asked again
  const p2 = await ctx.newPage(); await p2.goto(BASE + "index.html?ref=ZzZzZzZz99", { waitUntil: "networkidle" }); await p2.waitForTimeout(200);
  ok(await p2.locator(".ref-consent").count() === 0, "ref", "prompt shown although a referral is already saved");
  ok((await cookie(ctx))?.value === TOK, "ref", "first referral replaced");
  ok(errors.length === 0, "ref", errors.join(" | "));
  await ctx.close();
}
{ // "No thanks": no cookie, nothing on checkout, not asked again this visit
  const { page, ctx, calls } = await open(`event.html?e=${EV.slug}&ref=${CODE}`, { tables: TABLES,
    fn: { "affiliate-click": { valid: true }, "create-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_2" } } });
  await page.click("[data-ref-decline]"); await page.waitForTimeout(100);
  ok(!(await cookie(ctx)), "decline", "cookie set after No thanks");
  ok(fnCalls(calls, "affiliate-click").every(c => c[2].consent === false), "decline", "consent sent after No thanks");
  await page.goto(BASE + `event.html?e=${EV.slug}&ref=${CODE}`, { waitUntil: "networkidle" }); await page.waitForTimeout(200);
  ok(await page.locator(".ref-consent").count() === 0, "decline", "asked again in the same visit");
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click("form.buy button")]);
  ok(!("ref_token" in fnCalls(calls, "create-checkout")[0][2]), "decline", "checkout sent a referral without consent");
  await ctx.close();
}
{ // inactive or malformed links: no prompt; a malformed code never reaches the server
  const { page, ctx } = await open(`index.html?ref=${CODE}`, { tables: TABLES, fn: { "affiliate-click": { valid: false } } });
  ok(await page.locator(".ref-consent").count() === 0, "invalid", "prompt for an inactive link");
  await ctx.close();
  const bad = await open(`index.html?ref=${encodeURIComponent("<x>'1")}`, { tables: TABLES });
  ok(fnCalls(bad.calls, "affiliate-click").length === 0 && !new URL(bad.page.url()).searchParams.has("ref"), "invalid", "malformed code sent or kept");
  await bad.ctx.close();
}
{ // a forged cookie is sent as-is but proves nothing (the server re-checks); a malformed cookie is never sent
  const { page, ctx, calls } = await open(`event.html?e=${EV.slug}`, { tables: TABLES, fn: { "create-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_3" } } });
  await ctx.addCookies([{ name: "aipb_ref", value: "short<script>", url: BASE }]);
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click("form.buy button")]);
  ok(!("ref_token" in fnCalls(calls, "create-checkout")[0][2]), "cookie", "malformed cookie sent");
  await ctx.close();
}
{ // the pitch application form carries the referral (presenter commission is decided later, only on payment)
  const src = await readFile(join(PUBLIC, "pitch.html"), "utf8");
  ok(/<form[^>]*data-fn="submit-startup-application"[^>]*data-ref/.test(src) || /<form[^>]*data-ref[^>]*data-fn="submit-startup-application"/.test(src), "pitch", "pitch form has data-ref");
}

{ // nav: "Affiliate portal" only for affiliates; never in the public navigation
  const yes = await open("index.html", { tables: TABLES, session: SESSION, rpc: { has_role: true } });
  ok(await yes.page.locator('a[href="affiliate.html"]').count() === 1, "nav", "affiliate link missing for an affiliate");
  await yes.ctx.close();
  const no = await open("index.html", { tables: TABLES, session: SESSION, rpc: { has_role: false } });
  ok(await no.page.locator('a[href="affiliate.html"]').count() === 0, "nav", "affiliate link shown to a non-affiliate");
  await no.ctx.close();
  const anon = await open("index.html", { tables: TABLES });
  ok(await anon.page.locator('a[href="affiliate.html"]').count() === 0, "nav", "affiliate link shown to a visitor");
  ok(await anon.page.locator('footer a[href="affiliate-terms.html"]').count() === 1, "nav", "terms link in the footer");
  await anon.ctx.close();
}

// ---------- portal ----------
const ME = { status: "active", notify_transactions: true, ga_rate_cents: 500, presenter_rate_cents: 1000, attribution_days: 15, hold_days: 30,
  links: [{ code: CODE, kind: "site", campaign: null, is_active: true, clicks: 12 },
          { code: "EvEvEvEv22", kind: "event", campaign: "linkedin_jan", is_active: true, event_slug: EV.slug, event_label: 'AI Pitch Night: <img src=x onerror="window.__xss=1">', clicks: 3 }] };
const STATS = { pending_cents: 1500, available_cents: 1000, available_commissions_cents: 1000, unsettled_adjustments_cents: 0, paid_cents: 500, earned_cents: 3000,
  clicks: 15, purchases: 6, general_sold: 5, presenter_sold: 1, conversion_rate: 40, period_earned_cents: 3500,
  by_event: [{ label: "AI Pitch Night: AI Beyond the Hype", tickets: 6, earned_cents: 3500 }], by_city: [{ label: "Boston", tickets: 6, earned_cents: 3500 }],
  by_campaign: [{ label: "linkedin_jan", tickets: 2, earned_cents: 1000 }] };
const TX = { total: 2, rows: [
  { purchased_at: "2026-12-10T15:00:00Z", event: "AI Pitch Night: AI Beyond the Hype", city: "Boston", ticket_type: "General Admission", quantity: 1, amount_cents: 500, currency: "usd", status: "pending", campaign: "=HYPERLINK(1)" },
  { purchased_at: "2026-12-09T15:00:00Z", event: "AI Pitch Night: AI Beyond the Hype", city: "Boston", ticket_type: "Presenter ticket", quantity: 1, amount_cents: 1000, currency: "usd", status: "reversed", campaign: null }] };
const PORTAL = (me = ME, rpc = {}) => ({ tables: TABLES, session: SESSION, rpc: { has_role: true, my_affiliate: me, affiliate_portal_stats: STATS,
  affiliate_portal_transactions: TX, affiliate_portal_payouts: [{ paid_on: "2026-12-01", amount_cents: 500, currency: "usd", reference: "ACH-1" }],
  affiliate_create_link: "NeWnEwNeW1", affiliate_set_notifications: null, affiliate_set_link_active: null, ...rpc } });

{ // signed out: sent to sign in
  const { page, ctx } = await open("affiliate.html", { tables: TABLES });
  ok(/login\.html\?next=affiliate\.html/.test(page.url()), "portal", `signed-out redirect: ${page.url()}`);
  await ctx.close();
}
{ // a member who isn't an affiliate
  const { page, ctx, rpc } = await open("affiliate.html", { tables: TABLES, session: SESSION, rpc: { my_affiliate: null } });
  ok(await page.locator("#aff").isHidden() && /isn't part of the affiliate program/.test(await page.locator("#aff-status").innerText()), "portal", "non-affiliate message");
  ok(rpc("affiliate_portal_stats").length === 0 && rpc("affiliate_portal_transactions").length === 0, "portal", "data requested for a non-affiliate");
  await ctx.close();
}
{ // an active affiliate
  const { page, ctx, errors, rpc } = await open("affiliate.html", PORTAL());
  const bal = await page.locator("#aff-balances").innerText();
  ok(/Total earned\s*\$30\.00/.test(bal) && /Pending\s*\$15\.00/.test(bal) && /Available\s*\$10\.00/.test(bal) && /Paid out\s*\$5\.00/.test(bal), "portal", `balances: ${bal}`);
  const st = await page.locator("#aff-stats").innerText();
  ok(/Link visits\s*15/.test(st) && /Tickets sold\s*6/.test(st) && /General Admission\s*5/.test(st) && /Presenter tickets\s*1/.test(st) && /Conversion rate\s*40%/.test(st), "portal", `stats: ${st}`);
  ok(/\$5\.00 per paid General Admission ticket and \$10\.00 per paid presenter ticket/.test(await page.locator("#aff-rules").innerText()), "portal", "rates explained");
  ok(/linkedin_jan/.test(await page.locator("#by-campaign").innerText()) && /Boston/.test(await page.locator("#by-city").innerText()), "portal", "breakdowns");
  const urls = await page.locator(".aff-url code").allInnerTexts();
  ok(urls[0] === `https://aipitchandbeyond.com/?ref=${CODE}` && urls[1] === `https://aipitchandbeyond.com/event.html?e=${EV.slug}&ref=EvEvEvEv22`, "portal", `link URLs: ${urls}`);
  ok(!urls.some(u => /u1|aff@test/.test(u)), "portal", "link exposes the user");
  ok(await page.evaluate(() => window.__xss) === undefined && await page.locator("#aff-links img").count() === 0, "portal", "event label not escaped");
  // transactions: no buyer data columns
  const head = await page.locator("#aff-tx thead").innerText();
  ok(/Date/.test(head) && /Commission/.test(head) && !/Email|Name|Buyer|Card/i.test(head), "portal", `transaction columns: ${head}`);
  ok(/Reversed/.test(await page.locator("#aff-tx").innerText()), "portal", "status shown");
  // CSV
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#tx-csv")]);
  const csv = await readFile(await dl.path(), "utf8");
  ok(/^Date,Event,City,Ticket type,Quantity,Commission \(USD\),Status,Campaign/.test(csv) && /'=HYPERLINK/.test(csv) && /,5\.00,Pending,/.test(csv), "portal", `csv: ${csv.slice(0, 300)}`);
  ok(/ACH-1/.test(await page.locator("#aff-payouts").innerText()), "portal", "payout history");
  // date filter
  await page.fill("#af-from", "2026-12-01"); await page.fill("#af-to", "2026-12-31"); await page.click("#aff-period button[type=submit]"); await page.waitForTimeout(100);
  const last = rpc("affiliate_portal_stats").at(-1)[2];
  ok(last.p_from === "2026-12-01" && last.p_to === "2026-12-31", "portal", `period sent: ${JSON.stringify(last)}`);
  // create a link
  await page.selectOption("#lk-kind", "event"); await page.fill("#lk-camp", "newsletter-1"); await page.click("#link-form button[type=submit]"); await page.waitForTimeout(100);
  const cl = rpc("affiliate_create_link")[0]?.[2];
  ok(cl?.p_kind === "event" && cl.p_event_slug === EV.slug && cl.p_campaign === "newsletter-1" && cl.p_city_slug === null, "portal", `create link: ${JSON.stringify(cl)}`);
  await page.fill("#lk-camp", "Bad Name!"); await page.click("#link-form button[type=submit]"); await page.waitForTimeout(50);
  ok(rpc("affiliate_create_link").length === 1, "portal", "invalid campaign sent");
  // email preference
  await page.click("#aff-notify"); await page.waitForTimeout(100);
  ok(rpc("affiliate_set_notifications")[0]?.[2].p_on === false, "portal", "notifications off");
  ok(errors.length === 0, "portal", errors.join(" | "));
  await ctx.close();
}
{ // suspended: banner, no link creation
  const { page, ctx } = await open("affiliate.html", PORTAL({ ...ME, status: "suspended" }));
  ok(/suspended/.test(await page.locator("#aff-banner").innerText()), "portal-suspended", "banner");
  ok(await page.locator("#link-form").isHidden() && await page.locator("[data-toggle]").count() === 0, "portal-suspended", "link tools shown");
  await ctx.close();
}
for (const width of [360, 768]) { // phone and tablet layout
  const { page, ctx } = await open("affiliate.html", PORTAL(), { width, height: 800 });
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= width, `portal-${width}`, `page is ${sw}px wide`);
  await ctx.close();
}

// ---------- admin ----------
const AFFS = [{ id: "a1", email: "aff@test.dev", name: "Ana <b>Lee</b>", status: "active", status_reason: null, has_role: true, ga_rate_cents: null, presenter_rate_cents: 1200,
  activated_at: "2026-12-01T12:00:00Z", clicks: 15, tickets: 6, revenue_cents: 20000, open_flags: 1, pending_cents: 1500, available_cents: 1000,
  available_commissions_cents: 1000, unsettled_adjustments_cents: 0, paid_cents: 500, earned_cents: 3000 }];
const COMM = { total: 2, rows: [
  { id: "c1", affiliate_id: "a1", affiliate_email: "aff@test.dev", earned_at: "2026-12-10T15:00:00Z", event: "AI Pitch Night: AI Beyond the Hype", city: "Boston", kind: "general",
    amount_cents: 500, ticket_revenue_cents: 2900, status: "pending", campaign: null, link_code: CODE, stripe_payment_intent_id: "pi_1" },
  { id: "c2", affiliate_id: "a1", affiliate_email: "aff@test.dev", earned_at: "2026-12-09T15:00:00Z", event: "AI Pitch Night: AI Beyond the Hype", city: "Boston", kind: "presenter",
    amount_cents: 1000, ticket_revenue_cents: 5900, status: "reversed", reversal_reason: "refunded", paid_at: null, campaign: null, link_code: CODE, stripe_payment_intent_id: "pi_2" }] };
const ADM = (super_ = true, rpc = {}) => ({ tables: TABLES, session: SESSION, aal: "aal2", rpc: { is_admin: true,
  admin_affiliate_settings: { ga_rate_cents: 500, presenter_rate_cents: 1000, attribution_days: 15, hold_days: 30, can_edit: super_ },
  admin_affiliate_overview: { affiliates_active: 1, revenue_cents: 20000, commission_cents: 3000, pending_cents: 1500, available_cents: 1000, paid_cents: 500, clicks_30d: 15, open_flags: 1, outstanding_cents: 2500 },
  admin_affiliates: AFFS, admin_affiliate_commissions: COMM, admin_affiliate_payouts: [{ id: "p1", affiliate_id: "a1", affiliate_email: "aff@test.dev", amount_cents: 500, paid_on: "2026-12-01", reference: "ACH-1", notes: "wire", created_at: "2026-12-01T12:00:00Z" }],
  admin_affiliate_flags: [{ id: "f1", affiliate_id: "a1", affiliate_email: "aff@test.dev", kind: "self_referral", details: { ticket_id: "t1" }, created_at: "2026-12-10T12:00:00Z" }],
  admin_affiliate_links: ME.links, admin_assign_affiliate: "a2", admin_record_payout: "p2", admin_update_commission: null, admin_resolve_affiliate_flag: null,
  admin_set_affiliate_settings: null, admin_set_affiliate_status: null, ...rpc } });

{ // not an admin / no MFA: nothing loads
  const { page, ctx, rpc } = await open("admin/affiliates.html", { tables: TABLES, session: SESSION, aal: "aal2", rpc: { is_admin: false } });
  ok(await page.locator("#app").isHidden() && rpc("admin_affiliates").length === 0, "admin-access", "non-admin");
  await ctx.close();
  const m = await open("admin/affiliates.html", { tables: TABLES, session: SESSION, aal: "aal1", rpc: { is_admin: true } });
  ok(m.rpc("admin_affiliates").length === 0 && !/affiliates\.html/.test(m.page.url()), "admin-access", "no MFA");
  await m.ctx.close();
}
{ // a regular admin: can review, can't change rates or assign the role
  const { page, ctx } = await open("admin/affiliates.html", ADM(false));
  ok(await page.locator("#s-ga").isDisabled() && await page.locator("#assign-form").isHidden(), "admin-regular", "super-admin tools shown");
  await page.click("button[data-open=a1]"); await page.waitForTimeout(100);
  ok(await page.locator('form[data-act="rates"]').count() === 0 && await page.locator('form[data-act="revoke"]').count() === 0, "admin-regular", "rates/revoke shown");
  ok(await page.locator('form[data-act="status"]').count() === 1, "admin-regular", "status change missing");
  await ctx.close();
}
{ // super admin
  const { page, ctx, errors, rpc } = await open("admin/affiliates.html", ADM(true));
  page.on("dialog", d => d.type() === "prompt" ? d.accept("Customer refunded outside Stripe") : d.accept());
  const ov = await page.locator("#ov").innerText();
  ok(/Commission expense\s*\$30\.00/.test(ov) && /Outstanding\s*\$25\.00/.test(ov), "admin", `overview: ${ov}`);
  ok(await page.locator("#aff-list b").count() === 0, "admin", "affiliate name not escaped");
  ok(/\$5\.00 \(default\)/.test(await page.locator("#aff-list").innerText()) && /\$12\.00/.test(await page.locator("#aff-list").innerText()), "admin", "rates shown");
  await page.fill("#as-email", "new@test.dev"); await page.click("#assign-form button"); await page.waitForTimeout(100);
  ok(rpc("admin_assign_affiliate")[0]?.[2].p_email === "new@test.dev", "admin", "assign");
  await page.fill("#s-ga", "7.5"); await page.click("#set-form button"); await page.waitForTimeout(100);
  const s = rpc("admin_set_affiliate_settings")[0]?.[2];
  ok(s?.p_ga_rate_cents === 750 && s.p_presenter_rate_cents === 1000 && s.p_hold_days === 30, "admin", `settings: ${JSON.stringify(s)}`);
  await page.click("button[data-open=a1]"); await page.waitForTimeout(100);
  ok(/ref=EvEvEvEv22/.test(await page.locator("#aff-detail").innerText()), "admin", "links listed");
  await page.fill("#d-ref", "ACH-2"); await page.click('form[data-act="payout"] button[type=submit]'); await page.waitForTimeout(150);
  const po = rpc("admin_record_payout")[0]?.[2];
  ok(po?.p_affiliate === "a1" && po.p_expected_cents === 1000 && po.p_reference === "ACH-2" && /^\d{4}-\d\d-\d\d$/.test(po.p_paid_on), "admin", `payout: ${JSON.stringify(po)}`);
  await page.click('button[data-cm="c1"]'); await page.waitForTimeout(100);
  const rv = rpc("admin_update_commission")[0]?.[2];
  ok(rv?.p_commission === "c1" && rv.p_action === "reverse" && /refunded/.test(rv.p_reason), "admin", `reverse: ${JSON.stringify(rv)}`);
  ok(await page.locator('button[data-cm="c2"][data-act="reinstate"]').count() === 1, "admin", "reinstate offered for an unpaid reversal");
  await page.click('button[data-flag="f1"]'); await page.waitForTimeout(100);
  ok(rpc("admin_resolve_affiliate_flag")[0]?.[2].p_flag === "f1", "admin", "flag resolved");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#cm-csv")]);
  const csv = await readFile(await dl.path(), "utf8");
  ok(/Commission \(USD\)/.test(csv) && /"5\.00"/.test(csv) && /pi_1/.test(csv), "admin", `commission csv: ${csv.slice(0, 200)}`);
  ok(errors.length === 0, "admin", errors.join(" | "));
  await ctx.close();
}
{ // every admin page links to Affiliates
  for (const p of ["index", "events", "vip", "partners", "media", "check-in", "operations", "affiliates"]) {
    const html = await readFile(join(PUBLIC, `admin/${p}.html`), "utf8");
    ok(/<nav class="admin-nav"[^>]*>.*href="affiliates\.html"[^>]*>Affiliates<\/a>.*<\/nav>/.test(html), "admin-nav", `${p}.html`);
  }
}

// ---------- event finance ----------
{
  const FIN = { paid_tickets: 12, gross_collected_cents: 40000, refunded_cents: 2900, sales_tax_cents: 2000, payments_without_tax_record: 1,
    ticket_revenue_cents: 35100, affiliate_revenue_cents: 8700, affiliate_commission_cents: 1500, stripe_fees_cents: 1400, payments_without_fee_record: 0,
    other_expenses_cents: 10000, net_before_partner_shares_cents: 22200,
    expenses: [{ id: "x1", category: "venue", description: "<b>Room</b>", amount_cents: 10000, incurred_on: "2027-01-10" }] };
  const OV = { capacity: null, sold_paid: 12, sold_presenter: 0, sold_comp: 0, checked_in: 0, presenter_held: 0, checkout_held: 0, seats_taken: 12, waitlist: 0,
    waitlist_not_emailed: 0, sales_state: "on_sale", registration_status: "open", status: "registration_open", missing: [],
    revenue: { gross_cents: 40000, refunded_cents: 2900, fee_cents: 1400, net_cents: 35700, payments: 12, payments_missing_fee: 0 } };
  const { page, ctx, errors, rpc } = await open(`admin/event.html?e=${EV.slug}`, { tables: { ...TABLES, events: [{ ...EV, capacity: null, ends_at: null }] },
    session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_event_overview: OV, admin_event_attendees: [], admin_list_event_staff: [],
      admin_event_finance: FIN, admin_add_event_expense: "x2", admin_delete_event_expense: null } });
  page.on("dialog", d => d.accept());
  const f = await page.locator("#finance").innerText();
  ok(/Ticket revenue\s*\$351\.00/.test(f) && /Affiliate-generated revenue\s*\$87\.00/.test(f) && /Affiliate commissions\s*\$15\.00/.test(f)
    && /Payment processing fees\s*\$14\.00/.test(f) && /Other event expenses\s*\$100\.00/.test(f) && /Net event profit\s*\$222\.00/.test(f), "finance", `finance: ${f}`);
  ok(/no sales tax record/.test(await page.locator("#finance-notes").innerText()), "finance", "tax note");
  ok(await page.locator("#expenses b").count() === 0, "finance", "expense description not escaped");
  await page.selectOption("#x-cat", "catering"); await page.fill("#x-desc", "Coffee"); await page.fill("#x-amt", "45.5"); await page.click("#expense-form button"); await page.waitForTimeout(100);
  const add = rpc("admin_add_event_expense")[0]?.[2];
  ok(add?.p_event === "e1" && add.p_category === "catering" && add.p_amount_cents === 4550 && add.p_incurred_on === null, "finance", `add expense: ${JSON.stringify(add)}`);
  await page.click('button[data-expense="x1"]'); await page.waitForTimeout(100);
  ok(rpc("admin_delete_event_expense")[0]?.[2].p_expense === "x1", "finance", "delete expense");
  ok(errors.length === 0, "finance", errors.join(" | "));
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`${failures.length} of ${checks} checks failed:\n` + failures.map(f => " - " + f).join("\n")); process.exit(1); }
console.log(`ALL AFFILIATE BROWSER CHECKS PASSED (${checks})`);
