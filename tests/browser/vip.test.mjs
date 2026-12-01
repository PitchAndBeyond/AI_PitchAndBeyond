// Browser checks for the VIP Club / Beyond Network pages with a stand-in Supabase client and the production CSP.
// (Database rules themselves are tested in tests/db/98_vip.test.sql.) Run: node tests/browser/vip.test.mjs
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
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: (S.tables[t] || [])[0] ?? null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: S.tables[t] || [], error: null }).then(ok, bad); } }; return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => { S.calls.push(["signOut"]); return {}; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    signUp: async (a) => { S.calls.push(["signUp", a]); return { data: { user: { id: "u1" }, session: null }, error: null }; },
    updateUser: async (a) => { S.calls.push(["updateUser", a]); return { data: {}, error: null }; },
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1" } }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    const e = (S.rpcError || {})[name]; if (e) return { data: null, error: e };
    return { data: next(S.rpc, name) ?? null, error: null }; },
  from: t => query(t),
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
  await ctx.route("**/assets/vendor/supabase-js-2.45.4/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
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
const SESSION = { user: { id: "u1", email: "ann@example.org", user_metadata: {} } };
const OFFER = [{ key: "vip_offer", value: { complimentary_until: "2027-06-01", monthly_price_cents: 499, timezone: "America/New_York" } }];
const UNTIL = "2027-06-01T04:00:00+00:00";
const mem = m => ({ id: m.id || "p1", full_name: "Ann Able", linkedin_url: "https://www.linkedin.com/in/ann-able/", seeking: ["investors"], offering: ["mentorship"], note: null, ...m });

// ---------- vip.html: new visitor registration ----------
{
  const { page, ctx, errors, calls } = await open("vip.html", { tables: { public_settings: OFFER, network_categories: [] } });
  const hero = await page.locator(".hero").innerText();
  ok(/Beyond Network/.test(hero) && /Discover people\. Build relationships\. Create opportunities\./.test(hero), "vip", "headline + tagline");
  ok(/Join FREE until June 1, 2027\. Then just \$4\.99\/month\./.test(hero.replace(/\s+/g, " ")), "vip", `offer text: ${hero}`);
  ok(/No credit card required\. No commitment\./.test(hero), "vip", "no card message");
  ok(/More than an event\. A network of opportunities\./.test(await page.locator("main").innerText()), "vip", "closing tagline");
  ok(await page.locator("#vj-seeking input").count() === 11 && await page.locator("#vj-offering input").count() === 15, "vip", "tag lists");
  for (const forbidden of ["title", "company", "industry", "bio", "phone", "website"])
    ok(await page.locator(`#join-form [name*="${forbidden}"]`).count() === 0, "vip", `form asks for ${forbidden}`);
  // validation: nothing submitted without tags / with a company page
  await page.fill("#vj-name", "Ann Able"); await page.fill("#vj-email", "ann@example.org"); await page.fill("#vj-pass", "long-enough-password");
  await page.fill("#vj-li", "https://www.linkedin.com/in/ann-able"); await page.check('#join-form [name="consent"]');
  await page.click("#join-form button[type=submit]");
  ok(!calls().some(c => c[0] === "signUp"), "vip", "submitted without any tags");
  await page.check('#vj-seeking input[value="investors"]', { force: true }); await page.check('#vj-offering input[value="mentorship"]', { force: true });
  await page.fill("#vj-li", "https://www.linkedin.com/company/acme");
  await page.click("#join-form button[type=submit]");
  ok(!calls().some(c => c[0] === "signUp"), "vip", "submitted with a company LinkedIn URL");
  await page.fill("#vj-li", "linkedin.com/in/ann-able");
  await page.click("#join-form button[type=submit]"); await page.waitForTimeout(200);
  const su = calls().find(c => c[0] === "signUp")?.[1];
  ok(su?.email === "ann@example.org" && su?.options?.emailRedirectTo?.endsWith("/dashboard.html"), "vip", `sign-up call: ${JSON.stringify(su)}`);
  ok(JSON.stringify(su?.options?.data?.vip) === JSON.stringify({ full_name: "Ann Able", linkedin_url: "linkedin.com/in/ann-able", seeking: ["investors"], offering: ["mentorship"], note: "", consent: true }), "vip", "answers stored on the account");
  ok(/confirmation link/.test(await page.locator("#join-status").textContent()), "vip", "check-your-email message");
  ok(errors.length === 0, "vip", errors.join(" | "));
  await ctx.close();
}
// ---------- vip.html: existing account (no email/password, prefilled) ----------
{
  const { page, ctx, rpc } = await open("vip.html", { session: SESSION, rpc: { my_vip: { access: "none", prefill: { full_name: "Eve Existing", linkedin_url: "https://www.linkedin.com/in/eve/" } }, vip_join: { ok: true } } });
  ok(await page.locator("#vj-email").isHidden() && await page.locator("#vj-pass").isHidden(), "vip-existing", "asks again for email/password");
  ok(await page.inputValue("#vj-name") === "Eve Existing" && await page.inputValue("#vj-li") === "https://www.linkedin.com/in/eve/", "vip-existing", "not prefilled");
  await page.check('#vj-seeking input[value="cofounders"]', { force: true }); await page.check('#vj-offering input[value="investment"]', { force: true });
  await page.check('#join-form [name="consent"]');
  await Promise.all([page.waitForURL(/dashboard\.html/).catch(() => {}), page.click("#join-form button[type=submit]")]);
  const j = rpc("vip_join")[0]?.[2];
  ok(j?.p_full_name === "Eve Existing" && JSON.stringify(j?.p_seeking) === '["cofounders"]' && j?.p_consent === true, "vip-existing", `vip_join: ${JSON.stringify(j)}`);
  await ctx.close();
  const m = await open("vip.html", { session: SESSION, rpc: { my_vip: { access: "complimentary", profile: { full_name: "Eve" } } } });
  ok(/already a member/.test(await m.page.locator("#join-status").textContent()) && await m.page.locator("#join-form").isHidden(), "vip-existing", "member sees dashboard link");
  await m.ctx.close();
}

// ---------- dashboard ----------
const base = { complimentary_until: UNTIL, price_cents: 499, listed: true, profile: { full_name: "Ann Able", linkedin_url: "https://www.linkedin.com/in/ann-able/",
  seeking: ["investors"], offering: ["mentorship"], note: null, directory_consent: true, email_reminders: true }, prefill: {} };
{
  const { page, ctx, errors, calls } = await open("dashboard.html", { session: SESSION,
    rpc: { my_vip: { ...base, access: "complimentary" }, directory_suggestions: [mem({ full_name: "Cy Payer", they_offer: ["investment"], they_want: [] })], my_tickets: [] },
    fn: { "vip-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_vip" } } });
  const card = await page.locator("#membership").innerText();
  ok(card.includes("Your VIP membership is complimentary until June 1, 2027."), "dashboard", `promo sentence: ${card}`);
  ok(await page.locator('#membership a[href="network.html"]').count() === 1, "dashboard", "Browse the Beyond Network");
  ok(/Cy Payer/.test(await page.locator("#suggestions").innerText()) && /Can help with/.test(await page.locator("#suggestions").innerText()), "dashboard", "suggested connections");
  ok(await page.inputValue("#pf-li") === "https://www.linkedin.com/in/ann-able/", "dashboard", "edit LinkedIn");
  ok(/No tickets yet/.test(await page.locator("#tickets").innerText()), "dashboard", "tickets empty state");
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click('#membership button[data-act="subscribe"]')]);
  ok(calls().some(c => c[0] === "fn" && c[1] === "vip-checkout"), "dashboard", "subscribe → vip-checkout");
  ok(errors.length === 0, "dashboard", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("dashboard.html", { session: SESSION, rpc: { my_vip: { ...base, access: "expired", listed: false }, my_tickets: [] } });
  const card = await page.locator("#membership").innerText();
  ok(/complimentary period has ended/.test(card) && /Subscribe for \$4\.99\/month/.test(card), "dashboard-expired", card);
  ok(await page.locator('#membership a[href="network.html"]').count() === 0, "dashboard-expired", "expired member offered the directory");
  ok(await page.locator("#prefs-form").isVisible() && await page.locator("#pw-form").isVisible(), "dashboard-expired", "account still manageable");
  await ctx.close();
}
{
  const { page, ctx, calls } = await open("dashboard.html", { session: SESSION, rpc: { my_vip: { ...base, access: "active", subscription_status: "active", current_period_end: "2027-07-01T04:00:00Z", has_customer: true }, my_tickets: [] },
    fn: { "vip-portal": { ok: true, url: "https://billing.stripe.com/p/session_x" } } });
  ok(/renews July 1, 2027/.test(await page.locator("#membership").innerText()), "dashboard-active", "renewal date");
  await Promise.all([page.waitForURL(/billing\.stripe\.com/), page.click('#membership button[data-act="portal"]')]);
  ok(calls().some(c => c[1] === "vip-portal"), "dashboard-active", "manage subscription → vip-portal");
  await ctx.close();
}
{ // finishing a registration started before email verification
  const s = { user: { ...SESSION.user, user_metadata: { vip: { full_name: "New Member", linkedin_url: "linkedin.com/in/new-member", seeking: ["mentors_advisors"], offering: ["software_development"], note: "", consent: true } } } };
  const { page, ctx, rpc, calls } = await open("dashboard.html", { session: s, rpc: { my_vip: ["__seq", { access: "none", prefill: {} }, { ...base, access: "complimentary" }], vip_join: { ok: true }, my_tickets: [] } });
  ok(rpc("vip_join")[0]?.[2]?.p_full_name === "New Member", "dashboard-pending", "pending registration completed");
  ok(calls().some(c => c[0] === "updateUser" && c[1]?.data?.vip === null), "dashboard-pending", "stored answers cleared");
  ok(/Welcome to the Beyond Network/.test(await page.locator("#membership").innerText()), "dashboard-pending", "welcome");
  await ctx.close();
}
{
  const { page, ctx } = await open("dashboard.html", {});
  ok(/login\.html\?next=dashboard\.html/.test(page.url()), "dashboard", "signed-out visitors go to sign-in");
  await ctx.close();
}

// ---------- network (directory) ----------
const page1 = { total: 14, page: 1, page_size: 12, members: [mem({ full_name: "<img src=x onerror=alert(1)>", id: "x1" }), ...Array.from({ length: 11 }, (_, i) => mem({ id: `m${i}`, full_name: `Member ${i}` }))] };
const page2 = { total: 14, page: 2, page_size: 12, members: [mem({ id: "m12", full_name: "Member 12" }), mem({ id: "m13", full_name: "Member 13", is_me: true })] };
{
  const { page, ctx, errors, rpc } = await open("network.html", { session: SESSION, rpc: { directory_search: ["__seq", page1, page2, { total: 0, page: 1, page_size: 12, members: [] }], directory_suggestions: [] } }, { width: 390, height: 844 });
  ok(await page.locator(".member").count() === 12, "network", "first page");
  ok(await page.locator(".member img").count() === 0 && (await page.locator(".member").first().innerText()).includes("<img src=x"), "network", "names escaped");
  const a = page.locator(".member a.member__cta").first();
  ok(await a.getAttribute("target") === "_blank" && /noopener/.test(await a.getAttribute("rel")) && /linkedin\.com\/in\//.test(await a.getAttribute("href")), "network", "Connect on LinkedIn link");
  ok(!/@/.test(await page.locator("#members").innerText()), "network", "email shown");
  ok(await page.locator(".avatar").first().innerText() !== "", "network", "initials avatar");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "network", "horizontal scroll on a phone");
  await page.click("#next"); await page.waitForTimeout(150);
  ok(rpc("directory_search")[1]?.[2]?.p_page === 2 && /Page 2 of 2/.test(await page.locator("#pageinfo").innerText()) && await page.locator("#next").isDisabled(), "network", "pagination");
  await page.fill("#nf-q", "zz"); await page.locator('#filters details').first().click();
  await page.check('#filters input[name="f_seeking"][value="investors"]', { force: true });
  await page.click("#filters button[type=submit]"); await page.waitForTimeout(150);
  const q = rpc("directory_search")[2]?.[2];
  ok(q?.p_query === "zz" && JSON.stringify(q?.p_seeking) === '["investors"]' && q?.p_page === 1, "network", `filters: ${JSON.stringify(q)}`);
  ok(/No members match/.test(await page.locator("#members").innerText()), "network", "empty state");
  ok(errors.length === 0, "network", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("network.html", { session: SESSION, rpcError: { directory_search: { code: "42501", message: "The Beyond Network is for active VIP members." } } });
  ok(await page.locator("#net").isHidden() && /for active VIP members/.test(await page.locator("#net-status").innerText()), "network-denied", "no access message, nothing shown");
  await ctx.close();
  const r = await open("network.html", { session: SESSION, rpcError: { directory_search: { code: "54000", message: "Too many" } } });
  ok(/viewed a lot of profiles/.test(await r.page.locator("#members").innerText()), "network-limited", "rate limit message");
  await r.ctx.close();
}

// ---------- admin VIP page ----------
{
  const members = [{ user_id: "u2", full_name: "Bob Builder", email: "bob@example.org", linkedin_url: "https://www.linkedin.com/in/bob/", access: "complimentary", listed: true,
    joined_at: "2026-12-01T12:00:00Z", subscription_status: null, seeking: ["investors"], offering: ["=cmd"], note: null, directory_consent: true, hidden_by_admin: false }];
  const { page, ctx, rpc, errors } = await open("admin/vip.html", { session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_vip_members: members,
    admin_vip_stats: { by_access: { complimentary: 1 }, listed: 1, growth: [{ month: "2026-12", joined: 1 }], revenue: { collected_cents: 499, paid_invoices: 1, failed_invoices: 0 },
      offer: { complimentary_until: "2027-06-01", monthly_price_cents: 499 } }, admin_update_vip_offer: {} },
    tables: { public_settings: [], network_categories: [{ kind: "seeking", key: "investors", label: "Investors", position: 10, is_active: true, matches: ["investment"] }] } });
  ok(/Bob Builder/.test(await page.locator("#m-table").innerText()) && /bob@example\.org/.test(await page.locator("#m-table").innerText()), "admin-vip", "members list");
  page.once("dialog", d => d.accept("Spam"));
  await page.click('button[data-suspend="u2"]'); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_vip_set_suspended")[0]?.[2]) === JSON.stringify({ p_user: "u2", p_suspended: true, p_reason: "Spam" }), "admin-vip", "suspend");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#m-csv")]);
  const csv = await readFile(await dl.path(), "utf8");
  ok(/bob@example\.org/.test(csv) && csv.includes(`"'=cmd"`), "admin-vip", "CSV export (formula-safe)");
  await page.click("#t-offer");
  ok(await page.inputValue("#of-until") === "2027-06-01" && await page.inputValue("#of-price") === "4.99", "admin-vip", "offer prefilled");
  await page.fill("#of-price", "6.5"); await page.click("#offer-form button[type=submit]"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_update_vip_offer")[0]?.[2]) === JSON.stringify({ p_complimentary_until: "2027-06-01", p_monthly_price_cents: 650 }), "admin-vip", "offer saved in cents");
  await page.click("#t-stats");
  ok(/\$4\.99/.test(await page.locator("#s-revenue").innerText()), "admin-vip", "collected revenue");
  ok(errors.length === 0, "admin-vip", errors.join(" | "));
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} VIP BROWSER CHECKS PASSED (stand-in Supabase client)`);
