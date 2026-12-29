// Browser checks for the European Managing Partner pages: the partner dashboard (only the data groups the server
// returns, approve / reject with a required reason, receipts through signed URLs, MFA redirect, non-partners), the
// partner sign-in route and header link, Admin → Managing partners (VIP search, assign, locations, single events,
// data access + preset, revoke, audit log) and Admin → Partner finance (super admin only, costs, receipts, warnings,
// VAT, sponsorships, payouts). Stand-in Supabase client, production CSP. The database rules themselves are tested in
// tests/db/95_european_partner.test.sql. Run: node tests/browser/managing-partners.test.mjs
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
    signInWithPassword: async ({ email }) => { S.calls.push(["signIn", email]); S.session = { user: { id: "u1", email } }; return { data: {} }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    signUp: async (a) => { S.calls.push(["signUp", a]); return { data: { user: { id: "u1" }, session: null }, error: null }; },
    updateUser: async (a) => { S.calls.push(["updateUser", a]); return { data: {}, error: null }; },
    mfa: { listFactors: async () => ({ data: { totp: S.factors || [], all: S.factors || [] } }),
      challengeAndVerify: async ({ code }) => { S.calls.push(["verify", code]); S.aal = "aal2"; return { data: {} }; },
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1",
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal || "aal1") === "aal2" ? "totp" : "password", timestamp: 1 }] } }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    const e = (S.rpcError || {})[name]; if (e) return { data: null, error: e };
    return { data: next(S.rpc, name) ?? null, error: null }; },
  from: t => query(t),
  storage: { from: b => ({ upload: async (path, file, o) => { S.calls.push(["upload", b, path, o]); return { data: { path }, error: null }; },
    createSignedUrl: async (path, s) => { S.calls.push(["sign", b, path, s]); return { data: { signedUrl: "https://fake.supabase.co/storage/v1/object/sign/" + b + "/" + path }, error: null }; },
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
  await ctx.route("https://fake.supabase.co/**", r => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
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
const SESSION = { user: { id: "u1", email: "petra@test.dev", user_metadata: {} } };
const MFA = { session: SESSION, aal: "aal2" };
const rpcCalls = (calls, n) => calls().filter(c => c[0] === "rpc" && c[1] === n);
const ME = (groups) => ({ access: true, role: "european_partner", starts_on: "2026-09-01", ends_on: null, name: "Petra Partner",
  groups, locations: [{ name: "Berlin", country_code: "DE" }] });
const EV1 = { id: "ev1", title: "AI Pitch Night: Berlin launch", city: "Berlin", country_code: "DE", date: "2026-11-10", month: "2026-11-01", currency: "eur", has_taken_place: true };

{ // limited access: only tickets sold and event revenue are returned, so only those columns appear; nothing else is shown
  const { page, ctx, errors, calls } = await open("partner.html", { ...MFA, rpc: {
    my_partner_access: { role: "european_partner", mfa: true }, partner_me: ME(["tickets_sold", "event_revenue"]),
    partner_dashboard: { events: [{ ...EV1, tickets_sold: 120, revenue_cents: 360000 }],
      totals_by_month: [{ month: "2026-11-01", currency: "eur", tickets_sold: 120, revenue_cents: 360000 }],
      totals_to_date: [{ currency: "eur", tickets_sold: 120, revenue_cents: 360000 }] } } });
  const head = await page.locator("#pt-events thead").innerText();
  ok(/Tickets sold/.test(head) && /Event revenue/.test(head), "limited", `allowed columns shown: ${head}`);
  ok(!/Processing fees|VAT|Distributable|Partner share|Gross|Refunds|Shared/.test(head), "limited", `switched-off columns shown: ${head}`);
  ok(/€3,600\.00/.test(await page.locator("#pt-events tbody").innerText()), "limited", "event revenue in the event's currency (EUR)");
  ok(await page.locator("#pt-approve-sec").isHidden() && await page.locator("#pt-costs-sec").isHidden(), "limited", "cost sections hidden without Cost details");
  ok(await page.locator("#pt-payouts-sec").isHidden() && await page.locator("#pt-spons-sec").isHidden(), "limited", "payouts/sponsorships hidden");
  ok(rpcCalls(calls, "partner_costs_list").length === 0, "limited", "cost list requested without the permission");
  ok(/Berlin/.test(await page.locator("#pt-scope").innerText()), "limited", "assigned location listed");
  ok(errors.length === 0, "limited", errors.join(" | "));
  await ctx.close();
}
{ // nothing shared yet: a clear message, no figures
  const { page, ctx, errors } = await open("partner.html", { ...MFA, rpc: { my_partner_access: { role: "european_partner" },
    partner_me: ME([]), partner_dashboard: { events: [{ ...EV1 }] } } });
  ok(await page.locator("#pt-none").isVisible(), "none", "no-access notice shown");
  ok(await page.locator("#pt-totals-sec").isHidden() && await page.locator("#pt-months-sec").isHidden(), "none", "totals hidden");
  ok(!/€/.test(await page.locator("#pt-events").innerText()), "none", "no amounts shown");
  ok(errors.length === 0, "none", errors.join(" | "));
  await ctx.close();
}
const ALL = ["tickets_sold","gross_sales_refunds","event_revenue","processing_fees","vat","cost_details","profit_split","sponsorships","payouts","cost_approvals"];
const COSTS = [
  { id: "c1", event_id: "ev1", event: "Berlin launch", amount_cents: 50000, currency: "eur", category: "venue", description: "Hall rental", cost_type: "shared",
    incurred_by: "hq", status: "pending", submitted_at: "2026-11-12T10:00:00Z", submitted_by: "Owner", can_decide: true, receipt_path: "c1/1-hall.pdf" },
  { id: "c2", event_id: "ev1", event: "Berlin launch", amount_cents: 9000, currency: "eur", category: "printing", description: "Badges", cost_type: "shared",
    incurred_by: "hq", status: "pending", submitted_at: "2026-11-12T11:00:00Z", submitted_by: "Owner", can_decide: true, receipt_path: null },
  { id: "c3", event_id: null, event: "Regional", amount_cents: 2000, currency: "eur", category: "software", description: "Mailing tool", cost_type: "shared",
    incurred_by: "partner", status: "approved", submitted_at: "2026-11-01T11:00:00Z", can_decide: false, receipt_path: null } ];
{ // full access: every figure, totals, regional, sponsorships, payouts; approve, reject needs a reason, receipt via signed URL
  const full = { ...EV1, tickets_sold: 120, gross_sales_cents: 400000, refunds_cents: 20000, chargebacks_cents: 0, revenue_cents: 380000,
    processing_fees_cents: 11000, vat_rate_bp: 1900, vat_cents: 60672, approved_shared_costs_cents: 2000, sponsorships_cents: 0,
    shared_expenses_cents: 73672, distributable_profit_cents: 306328, partner_share_cents: 153164, hq_share_cents: 153164 };
  const { page, ctx, errors, calls } = await open("partner.html", { ...MFA, rpc: {
    my_partner_access: { role: "european_partner" }, partner_me: ME(ALL),
    partner_dashboard: { events: [full], totals_by_month: [{ month: "2026-11-01", currency: "eur", tickets_sold: 120, revenue_cents: 380000 }],
      totals_to_date: [{ currency: "eur", tickets_sold: 120, revenue_cents: 380000, partner_share_cents: 153164 }],
      regional: [{ currency: "eur", approved_shared_costs_cents: 2000, distributable_profit_cents: -2000, partner_share_cents: -1000 }],
      sponsorships: [{ id: "s1", sponsor: "Acme GmbH", event: "Berlin launch", amount_cents: 100000, currency: "eur", partner_share_cents: 50000, received_on: "2026-11-01" }],
      payouts: [{ id: "p1", event_id: "ev1", event: "Berlin launch", currency: "eur", due_on: "2026-11-24", total_cents: 153164, status: "scheduled",
        lines: [{ type: "event_share", description: "Partner share (50%) of Berlin launch", amount_cents: 153164 }] }] },
    partner_costs_list: COSTS, partner_decide_cost: { status: "approved" } } });
  const head = await page.locator("#pt-events thead").innerText();
  ok(["Processing fees", "VAT rate", "Distributable profit", "Partner share (50%)", "HQ share (50%)"].every(t => head.includes(t)), "full", `all columns: ${head}`);
  ok(/19%/.test(await page.locator("#pt-events tbody").innerText()), "full", "VAT rate shown");
  ok(await page.locator("#pt-regional-sec").isVisible() && /-€10\.00|−€10\.00|€-10\.00/.test(await page.locator("#pt-regional").innerText()), "full", `regional loss share: ${await page.locator("#pt-regional").innerText()}`);
  ok(/Acme GmbH/.test(await page.locator("#pt-spons").innerText()), "full", "sponsorship listed");
  ok(/€1,531\.64/.test(await page.locator("#pt-payouts").innerText()), "full", "payout listed");
  ok(await page.locator("#pt-approve .ep-approve").count() === 2, "full", "two pending costs to approve");
  ok(await page.locator("#pt-costs tbody tr").count() === 3, "full", "all visible costs listed");
  // reject without a reason: no call
  await page.click('[data-reject="c2"]'); await page.waitForTimeout(100);
  ok(rpcCalls(calls, "partner_decide_cost").length === 0, "full", "rejected without a reason");
  ok(/reason/.test(await page.locator("#pt-approve-msg").innerText()), "full", "reason prompt");
  await page.fill("#rj-c2", "Not part of this event"); await page.click('[data-reject="c2"]'); await page.waitForTimeout(200);
  let d = rpcCalls(calls, "partner_decide_cost");
  ok(d.length === 1 && d[0][2].p_cost === "c2" && d[0][2].p_approve === false && d[0][2].p_reason === "Not part of this event", "full", `reject call: ${JSON.stringify(d[0]?.[2])}`);
  await page.click('[data-approve="c1"]'); await page.waitForTimeout(200);
  d = rpcCalls(calls, "partner_decide_cost");
  ok(d.length === 2 && d[1][2].p_cost === "c1" && d[1][2].p_approve === true && d[1][2].p_reason === null, "full", `approve call: ${JSON.stringify(d[1]?.[2])}`);
  ok(rpcCalls(calls, "partner_dashboard").length >= 3, "full", "figures reloaded after each decision");
  const [popup] = await Promise.all([ctx.waitForEvent("page"), page.locator('#pt-costs [data-receipt="c1"]').click()]);
  const signed = calls().filter(c => c[0] === "sign");
  ok(signed.length === 1 && signed[0][1] === "partner-receipts" && signed[0][2] === "c1/1-hall.pdf" && signed[0][3] <= 60, "full", `signed receipt URL: ${JSON.stringify(signed)}`);
  await popup.close();
  ok(errors.length === 0, "full", errors.join(" | "));
  await ctx.close();
}
{ // the server refuses a decision: its message is shown
  const { page, ctx } = await open("partner.html", { ...MFA, rpc: { my_partner_access: { role: "european_partner" }, partner_me: ME(ALL),
    partner_dashboard: { events: [] }, partner_costs_list: [{ ...COSTS[0], can_decide: false }, COSTS[1]] },
    rpcError: { partner_decide_cost: { message: "You can't approve a cost you submitted" } } });
  ok(await page.locator('[data-approve="c1"]').count() === 0, "decide", "a cost the partner can't decide on has no buttons");
  await page.click('[data-approve="c2"]'); await page.waitForTimeout(150);
  ok(/can't approve/.test(await page.locator("#pt-approve-msg").innerText()), "decide", "server error shown");
  await ctx.close();
}
{ // partner without the authenticator code: sent to sign in; not a partner: a clear message; no session: sign in
  const a = await open("partner.html", { session: SESSION, aal: "aal1", rpc: { my_partner_access: { role: "european_partner" }, partner_me: { access: false } } });
  ok(/login\.html\?next=partner\.html/.test(a.page.url()), "mfa", `aal1 partner sent to sign in: ${a.page.url()}`);
  ok(rpcCalls(a.calls, "partner_dashboard").length === 0, "mfa", "dashboard requested without MFA");
  await a.ctx.close();
  const b = await open("partner.html", { ...MFA, rpc: { my_partner_access: { role: null }, partner_me: { access: false } } });
  ok(/managing partners/.test(await b.page.locator("#pt-status").innerText()) && await b.page.locator("#pt").isHidden(), "non-partner", "message shown, nothing else");
  ok(rpcCalls(b.calls, "partner_dashboard").length === 0, "non-partner", "dashboard requested");
  await b.ctx.close();
  const n = await open("partner.html", {});
  ok(/login\.html\?next=partner\.html/.test(n.page.url()), "signed-out", n.page.url());
  await n.ctx.close();
}
{ // header link only for partners
  const p = await open("index.html", { session: SESSION, rpc: { my_partner_access: { role: "european_partner" } } });
  ok(await p.page.locator('#site-nav a[href$="partner.html"]').count() === 1, "nav", "partner link shown to a partner");
  await p.ctx.close();
  const m = await open("index.html", { session: SESSION, rpc: { my_partner_access: { role: null } } });
  ok(await m.page.locator('#site-nav a[href$="partner.html"]').count() === 0, "nav", "partner link shown to a non-partner");
  await m.ctx.close();
}
{ // sign-in: a partner gets the authenticator-code step and then the partner dashboard
  const { page, ctx, errors } = await open("login.html", { rpc: { has_role: false, my_partner_access: { role: "european_partner" } }, factors: [{ id: "f1", status: "verified" }] });
  await ctx.route("**/partner.html", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Partner stand-in</title>" }));
  await page.fill("#li-email", "petra@test.dev"); await page.fill("#li-pass", "right-password");
  await page.click("#signin-form button[type=submit]");
  await page.locator("#verify-form").waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
  ok(await page.locator("#verify-form").isVisible(), "login", "partner asked for the authenticator code");
  await page.fill("#vf-code", "123456");
  await Promise.all([page.waitForURL(/partner\.html/, { timeout: 3000 }).catch(() => {}), page.click("#verify-form button[type=submit]")]);
  ok(/\/partner\.html$/.test(page.url()), "login", `partner lands on the dashboard: ${page.url()}`);
  ok(errors.length === 0, "login", errors.join(" | "));
  await ctx.close();
}

// ---------- Admin → Managing partners ----------
const CITIES = [{ id: "ci-ber", name: "Berlin", country_code: "DE", market_level: "city" }, { id: "ci-mun", name: "Munich", country_code: "DE", market_level: "city" },
  { id: "ci-sko", name: "Skopje", country_code: "MK", market_level: "city" }];
const EVENTS = [{ id: "ev1", theme: "Berlin launch", event_type: "AI Pitch Night", planned_month: "2026-11-01", city_id: "ci-ber" },
  { id: "ev2", theme: "Skopje preview", event_type: "AI Pitch Night", planned_month: "2027-02-01", city_id: "ci-sko" }];
const PERMS0 = Object.fromEntries(ALL.map(k => [k, false]));
const PARTNER = { id: "pa1", role: "european_partner", starts_on: "2026-09-01", ends_on: null, state: "active", person: { user_id: "u9", email: "petra@test.dev", name: "Petra Partner" },
  locations: [{ city_id: "ci-ber", name: "Berlin", country_code: "DE" }], overrides: [], events_visible: 1, permissions: PERMS0, pending_shared_costs: 2 };
const OTHER = { id: "pa2", role: "european_partner", starts_on: "2026-09-01", ends_on: null, state: "active", person: { user_id: "u8", email: "marko@test.dev", name: "Marko" },
  locations: [{ city_id: "ci-sko", name: "Skopje", country_code: "MK" }], overrides: [], events_visible: 1, permissions: PERMS0, pending_shared_costs: 0 };
{
  const { page, ctx, errors, calls } = await open("admin/managing-partners.html", { ...MFA, tables: { cities: CITIES, events: EVENTS }, rpc: {
    is_admin: true, admin_partners: [PARTNER, OTHER],
    admin_partner_candidates: [{ user_id: "u7", email: "vera@test.dev", name: "Vera VIP", vip_access: "active", has_open_assignment: false },
                               { user_id: "u9", email: "petra@test.dev", name: "Petra Partner", vip_access: "active", has_open_assignment: true }],
    admin_assign_partner: "pa3", admin_partner_audit: [{ at: "2026-12-01T10:00:00Z", action: "partner_permissions_changed", actor: "Ada Admin",
      before: { tickets_sold: false }, after: { tickets_sold: true } }] } });
  ok(await page.locator("#app").isVisible(), "mp", "page shown to an admin");
  ok(/2 cost\(s\) waiting, but Cost approvals is off/.test(await page.locator("#pa-list").innerText()), "mp", "warning for pending costs without approvals");
  // search + assign
  await page.fill("#find-q", "ve"); await page.click("#find-form button[type=submit]"); await page.waitForTimeout(150);
  ok(rpcCalls(calls, "admin_partner_candidates")[0]?.[2].p_query === "ve", "mp", "search sent");
  ok(/Already a partner/.test(await page.locator("#find-list").innerText()), "mp", "existing partner can't be picked twice");
  await page.click('[data-pick="u7"]'); await page.fill("#as-start", "2027-01-01"); await page.fill("#as-end", "2027-12-31");
  await page.click("#assign-form button[type=submit]"); await page.waitForTimeout(200);
  const as = rpcCalls(calls, "admin_assign_partner");
  ok(as.length === 1 && as[0][2].p_user === "u7" && as[0][2].p_starts === "2027-01-01" && as[0][2].p_ends === "2027-12-31", "mp", `assign: ${JSON.stringify(as[0]?.[2])}`);
  // manage the partner
  await page.click('[data-manage="pa1"]'); await page.waitForTimeout(200);
  ok(await page.locator('[data-city="ci-ber"]').isChecked(), "mp", "assigned city ticked");
  ok(await page.locator('[data-city="ci-sko"]').isDisabled(), "mp", "another partner's city can't be ticked");
  ok(/Ada Admin/.test(await page.locator("#pd-audit").innerText()) && /Data access changed/.test(await page.locator("#pd-audit").innerText()), "mp", "audit log shown");
  await page.click('[data-city="ci-mun"]'); await page.waitForTimeout(200);
  let loc = rpcCalls(calls, "admin_set_partner_location");
  ok(loc.length === 1 && loc[0][2].p_city === "ci-mun" && loc[0][2].p_assigned === true && loc[0][2].p_assignment === "pa1", "mp", `add location: ${JSON.stringify(loc[0]?.[2])}`);
  await page.click('[data-city="ci-ber"]'); await page.waitForTimeout(200);
  loc = rpcCalls(calls, "admin_set_partner_location");
  ok(loc.length === 2 && loc[1][2].p_city === "ci-ber" && loc[1][2].p_assigned === false, "mp", "remove location");
  // single event
  await page.selectOption("#ov-event", "ev2"); await page.selectOption("#ov-mode", "grant"); await page.click("#ov-form button[type=submit]"); await page.waitForTimeout(200);
  const ov = rpcCalls(calls, "admin_set_partner_event_access");
  ok(ov.length === 1 && ov[0][2].p_event === "ev2" && ov[0][2].p_mode === "grant", "mp", `event access: ${JSON.stringify(ov[0]?.[2])}`);
  // permissions: all off by default; saving sends all ten keys
  ok(await page.locator("#perm-form input[type=checkbox]:checked").count() === 0, "mp", "all data groups off by default");
  await page.check('#perm-form input[name="tickets_sold"]'); await page.check('#perm-form input[name="vat"]');
  await page.click("#perm-form button[type=submit]"); await page.waitForTimeout(200);
  const pe = rpcCalls(calls, "admin_set_partner_permissions");
  ok(pe.length === 1 && Object.keys(pe[0][2].p_permissions).length === 10 && pe[0][2].p_permissions.tickets_sold === true
     && pe[0][2].p_permissions.vat === true && pe[0][2].p_permissions.cost_approvals === false, "mp", `permissions: ${JSON.stringify(pe[0]?.[2])}`);
  await page.click("#preset-btn"); await page.waitForTimeout(200);
  const pr = rpcCalls(calls, "admin_apply_partner_preset");
  ok(pr.length === 1 && pr[0][2].p_preset === "european_partnership_model", "mp", "preset applied");
  // revoke (confirmed)
  page.once("dialog", d => d.accept());
  await page.fill("#rv-reason", "Contract ended"); await page.click("#revoke-form button[type=submit]"); await page.waitForTimeout(200);
  const rv = rpcCalls(calls, "admin_revoke_partner");
  ok(rv.length === 1 && rv[0][2].p_assignment === "pa1" && rv[0][2].p_reason === "Contract ended", "mp", `revoke: ${JSON.stringify(rv[0]?.[2])}`);
  ok(errors.length === 0, "mp", errors.join(" | "));
  await ctx.close();
}
{ // revoked partners can be deleted (confirmed); active ones have no Delete button; a refusal is shown
  const REV = { ...OTHER, id: "pa9", state: "revoked", revoked_at: "2026-12-29T10:00:00Z", revoke_reason: "Re-assigning", person: { user_id: "u5", email: "old@test.dev", name: "Old Partner" } };
  const { page, ctx, errors, calls } = await open("admin/managing-partners.html", { ...MFA, tables: { cities: CITIES, events: EVENTS },
    rpc: { is_admin: true, admin_partners: [PARTNER, REV], admin_partner_audit: [] },
    rpcError: {} });
  ok(await page.locator('[data-delete="pa1"]').count() === 0, "delete", "active partner has a Delete button");
  ok(await page.locator('#pa-list [data-delete="pa9"]').count() === 1, "delete", "revoked partner has a Delete button");
  await page.click('[data-manage="pa9"]'); await page.waitForTimeout(150);
  ok(await page.locator('#pa-detail [data-delete="pa9"]').isVisible(), "delete", "delete offered in the revoked partner's panel");
  page.once("dialog", d => d.dismiss());
  await page.click('#pa-list [data-delete="pa9"]'); await page.waitForTimeout(100);
  ok(rpcCalls(calls, "admin_delete_managing_partner").length === 0, "delete", "deleted without confirmation");
  page.once("dialog", d => d.accept());
  await page.click('#pa-detail [data-delete="pa9"]'); await page.waitForTimeout(200);
  const del = rpcCalls(calls, "admin_delete_managing_partner");
  ok(del.length === 1 && del[0][2].p_assignment === "pa9", "delete", `delete call: ${JSON.stringify(del[0]?.[2])}`);
  ok(/Old Partner was deleted/.test(await page.locator("#pa-msg").innerText()), "delete", "confirmation shown");
  ok(rpcCalls(calls, "admin_delete_partner").length === 0, "delete", "sponsor-partner delete function called");
  ok(errors.length === 0, "delete", errors.join(" | "));
  await ctx.close();
  const r = await open("admin/managing-partners.html", { ...MFA, tables: { cities: CITIES, events: EVENTS },
    rpc: { is_admin: true, admin_partners: [REV], admin_partner_audit: [] },
    rpcError: { admin_delete_managing_partner: { message: "This partner has costs, sponsorships or payouts on record, so they can't be deleted." } } });
  r.page.once("dialog", d => d.accept());
  await r.page.click('#pa-list [data-delete="pa9"]'); await r.page.waitForTimeout(200);
  ok(/can't be deleted/.test(await r.page.locator("#pa-msg").innerText()), "delete", "server refusal shown");
  await r.ctx.close();
}
{ // narrow screen: no horizontal page scroll
  const { page, ctx, errors } = await open("admin/managing-partners.html", { ...MFA, tables: { cities: CITIES, events: EVENTS }, rpc: { is_admin: true, admin_partners: [PARTNER], admin_partner_audit: [] } }, { width: 375, height: 800 });
  await page.click('[data-manage="pa1"]'); await page.waitForTimeout(150);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(over <= 1, "mp-mobile", `page scrolls sideways by ${over}px`);
  ok(errors.length === 0, "mp-mobile", errors.join(" | "));
  await ctx.close();
}
{ // not an admin
  const { page, ctx, calls } = await open("admin/managing-partners.html", { ...MFA, rpc: { is_admin: false } });
  ok(await page.locator("#app").isHidden() && rpcCalls(calls, "admin_partners").length === 0, "mp-denied", "page hidden from a non-admin");
  await ctx.close();
}

// ---------- Admin → Partner finance ----------
const FIN = { events: [{ id: "ev1", label: "Nov 2026 — Berlin launch", starts_at: "2026-11-10T18:00:00Z", has_taken_place: true, country_code: "DE",
    figures: { currency: "eur", tickets_sold: 120, revenue_cents: 380000, partner_share_cents: 153164, vat_rate_bp: null, vat_rate_missing: true, payments_without_fee: 1 },
    payout_id: null, pending_costs: 2 }],
  adjustments_preview: [{ currency: "eur", lines: [{ line_type: "revenue_adjustment", description: "Late refund", amount_cents: -630 }] }],
  sponsorships: [{ id: "s1", sponsor_name: "Acme GmbH", event_id: "ev1", event: "Berlin launch", amount_cents: 100000, currency: "eur", received_on: "2026-11-01", notes: null, settled_payout_id: null }],
  payouts: [{ id: "p1", event: "Munich test", currency: "eur", due_on: "2026-10-01", total_cents: 4200, status: "scheduled", reference: null, lines: [] }] };
const ACOSTS = { costs: COSTS.map(x => ({ ...x, assignment_id: "pa1", partner: "Petra Partner", created_at: "2026-11-12T09:00:00Z", settled: false, has_receipt: !!x.receipt_path })),
  warnings: [{ assignment_id: "pa1", partner: "Petra Partner", pending: 2, reason: "no_cost_approvals" }] };
{ // an admin who isn't a super admin sees a refusal and nothing else
  const { page, ctx, calls } = await open("admin/partner-finance.html", { ...MFA, rpc: { is_admin: true, is_super_admin: false } });
  ok(/super administrators only/.test(await page.locator("#admin-status").innerText()) && await page.locator("#app").isHidden(), "pf-denied", "refused");
  ok(rpcCalls(calls, "admin_partner_costs").length === 0 && rpcCalls(calls, "admin_partner_finance").length === 0, "pf-denied", "money data requested");
  await ctx.close();
}
{
  const { page, ctx, errors, calls } = await open("admin/partner-finance.html", { ...MFA, rpc: { is_admin: true, is_super_admin: true,
    admin_partners: [PARTNER], admin_partner_finance: FIN, admin_partner_costs: ACOSTS,
    admin_save_partner_cost: { id: "c9", status: "pending" }, admin_set_partner_cost_receipt: null,
    admin_partner_cost_versions: [{ version: 1, action: "created", at: "2026-11-12T09:00:00Z", by: "Owner", snapshot: { amount_cents: 50000, currency: "eur", status: "pending" } }],
    admin_save_partner_sponsorship: "s2", admin_create_partner_payout: "p2" } });
  ok(await page.locator("#app").isVisible(), "pf", "page shown to a super admin");
  ok(/Cost approvals data group is off/.test(await page.locator("#warnings").innerText()), "pf", "pending-without-approvals warning");
  ok(await page.locator("#cost-list tbody tr").count() === 3, "pf", "costs listed");
  ok(/VAT rate not set/.test(await page.locator("#fig-list").innerText()) && /without a Stripe fee/.test(await page.locator("#fig-list").innerText()), "pf", "figure checks shown");
  ok(await page.locator('[data-po-event="ev1"]').isDisabled(), "pf", "payout blocked until the VAT rate is set");
  ok(/Late refund/.test(await page.locator("#po-preview").innerText()), "pf", "adjustment preview");
  // event currency fills in and locks the cost currency
  await page.selectOption("#co-event", "ev1");
  ok(await page.inputValue("#co-currency") === "EUR" && await page.locator("#co-currency").evaluate(e => e.readOnly), "pf", "event currency used");
  await page.fill("#co-amount", "123.45"); await page.selectOption("#co-category", "catering"); await page.fill("#co-desc", "Coffee for speakers");
  await page.setInputFiles("#co-receipt", { name: "Rechnung März.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await page.click('#cost-form button[data-submit="1"]'); await page.waitForTimeout(250);
  const sv = rpcCalls(calls, "admin_save_partner_cost");
  ok(sv.length === 1 && sv[0][2].p_amount_cents === 12345 && sv[0][2].p_currency === "eur" && sv[0][2].p_event === "ev1" && sv[0][2].p_submit === true
     && sv[0][2].p_cost_type === "shared" && sv[0][2].p_incurred_by === "hq" && sv[0][2].p_assignment === "pa1" && sv[0][2].p_cost === null, "pf", `save cost: ${JSON.stringify(sv[0]?.[2])}`);
  const up = calls().filter(c => c[0] === "upload");
  ok(up.length === 1 && up[0][1] === "partner-receipts" && /^c9\/\d+-Rechnung-Marz\.pdf$/.test(up[0][2]), "pf", `receipt stored under the cost id: ${JSON.stringify(up[0])}`);
  const rc = rpcCalls(calls, "admin_set_partner_cost_receipt");
  ok(rc.length === 1 && rc[0][2].p_cost === "c9" && rc[0][2].p_path === up[0]?.[2], "pf", "receipt attached");
  ok(/partner was asked to approve/.test(await page.locator("#cost-form .form-msg").innerText()), "pf", "confirmation");
  // edit an existing cost: the form is filled, the save carries the id
  await page.click('[data-cost-edit="c1"]');
  ok(await page.inputValue("#co-amount") === "500.00" && await page.inputValue("#co-desc") === "Hall rental", "pf", "edit form filled");
  await page.fill("#co-amount", "480"); await page.click('#cost-form button[data-submit="0"]'); await page.waitForTimeout(200);
  const sv2 = rpcCalls(calls, "admin_save_partner_cost")[1];
  ok(sv2?.[2].p_cost === "c1" && sv2[2].p_amount_cents === 48000 && sv2[2].p_submit === false, "pf", `edit cost: ${JSON.stringify(sv2?.[2])}`);
  // history
  await page.click('[data-cost-versions="c1"]'); await page.waitForTimeout(150);
  ok(/Cost history/.test(await page.locator("#cost-versions").innerText()), "pf", "history shown");
  // delete (confirmed) removes the receipt object too
  page.once("dialog", d => d.accept());
  await page.click('[data-cost-del="c1"]'); await page.waitForTimeout(200);
  ok(rpcCalls(calls, "admin_delete_partner_cost")[0]?.[2].p_cost === "c1", "pf", "delete");
  ok(calls().some(c => c[0] === "remove" && c[1] === "partner-receipts" && c[2][0] === "c1/1-hall.pdf"), "pf", "receipt removed");
  // VAT
  await page.fill('[data-vat-rate="ev1"]', "19"); await page.click('[data-vat-save="ev1"]'); await page.waitForTimeout(150);
  const vat = rpcCalls(calls, "admin_set_event_finance");
  ok(vat[0]?.[2].p_vat_rate_bp === 1900 && vat[0][2].p_currency === "eur", "pf", `VAT: ${JSON.stringify(vat[0]?.[2])}`);
  // sponsorship
  await page.selectOption("#sp-event", ""); await page.fill("#sp-currency", "EUR");
  await page.fill("#sp-name", "Beta AG"); await page.fill("#sp-amount", "250"); await page.click("#sp-form button[type=submit]"); await page.waitForTimeout(150);
  const sp = rpcCalls(calls, "admin_save_partner_sponsorship");
  ok(sp[0]?.[2].p_amount_cents === 25000 && sp[0][2].p_sponsor === "Beta AG" && sp[0][2].p_event === null && sp[0][2].p_currency === "eur", "pf", `sponsorship: ${JSON.stringify(sp[0]?.[2])}`);
  // adjustments-only payout + record a payment (reference required for a positive amount)
  page.once("dialog", d => d.accept());
  await page.click('[data-po-adj="eur"]'); await page.waitForTimeout(150);
  const po = rpcCalls(calls, "admin_create_partner_payout");
  ok(po[0]?.[2].p_event === null && po[0][2].p_currency === "eur", "pf", `payout: ${JSON.stringify(po[0]?.[2])}`);
  ok(await page.locator('[data-po-pay="p1"] input[name="reference"]').evaluate(e => e.required), "pf", "reference required for a positive payout");
  await page.fill('[data-po-pay="p1"] input[name="reference"]', "SEPA-001"); await page.click('[data-po-pay="p1"] button'); await page.waitForTimeout(150);
  const paid = rpcCalls(calls, "admin_mark_partner_payout_paid");
  ok(paid[0]?.[2].p_payout === "p1" && paid[0][2].p_reference === "SEPA-001", "pf", `paid: ${JSON.stringify(paid[0]?.[2])}`);
  ok(errors.length === 0, "pf", errors.join(" | "));
  await ctx.close();
}

{ // phone width: the partner dashboard and the finance page don't scroll sideways (tables scroll inside their frame)
  for (const [path, state] of [["partner.html", { ...MFA, rpc: { my_partner_access: { role: "european_partner" }, partner_me: ME(ALL),
      partner_dashboard: { events: [{ ...EV1, tickets_sold: 1, revenue_cents: 1, partner_share_cents: 1 }], totals_to_date: [{ currency: "eur", tickets_sold: 1 }], totals_by_month: [] },
      partner_costs_list: COSTS } }],
    ["admin/partner-finance.html", { ...MFA, rpc: { is_admin: true, is_super_admin: true, admin_partners: [PARTNER], admin_partner_finance: FIN, admin_partner_costs: ACOSTS } }]]) {
    const { page, ctx, errors } = await open(path, state, { width: 375, height: 800 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(over <= 1, "mobile", `${path} scrolls sideways by ${over}px`);
    ok(errors.length === 0, "mobile", `${path}: ${errors.join(" | ")}`);
    await ctx.close();
  }
}

await browser.close(); server.close();
if (failures.length) { console.error(`managing-partners: ${failures.length} of ${checks} checks failed\n - ` + failures.join("\n - ")); process.exit(1); }
console.log(`managing-partners: all ${checks} checks passed`);
