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
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, neq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: (S.tables[t] || [])[0] ?? null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: S.tables[t] || [], error: null }).then(ok, bad); } }; return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => { S.calls.push(["signOut"]); return {}; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    signUp: async (a) => { S.calls.push(["signUp", a]); return { data: { user: { id: "u1" }, session: null }, error: null }; },
    updateUser: async (a) => { S.calls.push(["updateUser", a]); return { data: {}, error: null }; },
    signInWithOAuth: async (a) => { S.calls.push(["signInWithOAuth", a]); return { data: {}, error: S.oauthError || null }; },
    linkIdentity: async (a) => { S.calls.push(["linkIdentity", a]); return { data: {}, error: S.linkError || null }; },
    unlinkIdentity: async (i) => { S.calls.push(["unlinkIdentity", i]); return { data: {}, error: null }; },
    getUserIdentities: async () => ({ data: { identities: S.identities || [{ provider: "email", id: "e1" }] }, error: null }),
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1",
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal || "aal1") === "aal2" ? "totp" : "password", timestamp: 1 }] } }),
      listFactors: async () => ({ data: { totp: S.factors || [], all: S.factors || [] }, error: null }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    const e = (S.rpcError || {})[name]; if (e) return { data: null, error: e };
    return { data: next(S.rpc, name) ?? null, error: null }; },
  from: t => query(t),
  storage: { from: b => ({
    upload: async (path, file, o) => { S.calls.push(["upload", b, path, o]); return { data: { path }, error: null }; },
    remove: async (paths) => { S.calls.push(["remove", b, paths]); return { data: [], error: null }; },
    createSignedUrls: async (paths, ttl) => { S.calls.push(["sign", b, paths, ttl]);
      return { data: paths.map(p => ({ path: p, signedUrl: "https://fake.supabase.co/storage/v1/object/sign/" + b + "/" + p + "?token=t" })), error: null }; } }) },
  functions: { invoke: async (name, { body }) => { S.calls.push(["fn", name, body]);
    const e = (S.fnError || {})[name]; if (e) return { error: { message: "x", context: { json: async () => ({ error: e }) } } };
    return { data: next(S.fn, name) ?? { ok: true } }; } },
}; } };`;

const failures = []; let checks = 0;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };
const browser = await chromium.launch();
async function open(path, state, viewport = { width: 1280, height: 900 }){
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const recorded = [];
  await ctx.exposeBinding("__record", (_s, c) => { recorded.push(c); });
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  // Supabase public Auth settings (decides whether "Continue with LinkedIn" is shown): provider off unless a test turns it on.
  await ctx.route("**/auth/v1/settings", r => r.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ external: { email: true, linkedin_oidc: Boolean(state?.linkedin) } }) }));
  // "next" saved by login.html before the LinkedIn round trip (set once, before the page's scripts run).
  if (state?.sessionNext) await ctx.addInitScript(n => { if (!sessionStorage.getItem("__t")) { sessionStorage.setItem("__t", "1"); sessionStorage.setItem("aipb_next", n); } }, state.sessionNext);
  // Signed URLs for uploaded member photos (private bucket) → a real image.
  if (state?.storageImg) await ctx.route("https://fake.supabase.co/storage/**", r => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  // LinkedIn's image host (directory photos): a real image or a broken/expired link, per test.
  if (state?.licdn) await ctx.route("https://media.licdn.com/**", r => state.licdn === 200
    ? r.fulfill({ status: 200, contentType: "image/png", body: PNG }) : r.fulfill({ status: 404, body: "" }));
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
  await page.fill("#vj-li", "https://www.linkedin.com/in/ann-able"); await page.check('#join-form [name="consent"]'); await page.check('#join-form [name="guidelines"]');
  await page.click("#join-form button[type=submit]");
  ok(!calls().some(c => c[0] === "signUp"), "vip", "submitted without any tags");
  await page.check('#vj-seeking input[value="investors"]', { force: true }); await page.check('#vj-offering input[value="mentorship"]', { force: true });
  await page.fill("#vj-li", "https://www.linkedin.com/company/acme");
  await page.click("#join-form button[type=submit]");
  ok(!calls().some(c => c[0] === "signUp"), "vip", "submitted with a company LinkedIn URL");
  await page.fill("#vj-li", "linkedin.com/in/ann-able");
  await page.click("#vj-optional summary"); await page.fill("#vj-headline", "Founder, AI health startup");
  await page.click("#join-form button[type=submit]"); await page.waitForTimeout(200);
  const su = calls().find(c => c[0] === "signUp")?.[1];
  ok(su?.email === "ann@example.org" && su?.options?.emailRedirectTo?.endsWith("/dashboard.html"), "vip", `sign-up call: ${JSON.stringify(su)}`);
  ok(JSON.stringify(su?.options?.data?.vip) === JSON.stringify({ full_name: "Ann Able", linkedin_url: "linkedin.com/in/ann-able", seeking: ["investors"], offering: ["mentorship"], note: "", headline: "Founder, AI health startup", consent: true, guidelines: true }), "vip", "answers stored on the account");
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
  await page.check('#join-form [name="consent"]'); await page.check('#join-form [name="guidelines"]');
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
    rpc: { my_vip: { ...base, access: "complimentary" }, my_vip_extras: { guidelines_accepted: true, public_id: "11111111-1111-1111-1111-111111111111" }, directory_suggestions: [mem({ full_name: "Cy Payer", they_offer: ["investment"], they_want: [] })], my_tickets: [] },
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
{ // Smart Connections: consent off by default, saved through vip_set_event_matching; co-attendees labelled (escaped)
  const { page, ctx, errors, calls } = await open("dashboard.html", { session: SESSION,
    rpc: { my_vip: { ...base, access: "complimentary" }, my_vip_extras: { guidelines_accepted: true, event_matching: false, public_id: "11111111-1111-1111-1111-111111111111" },
      directory_suggestions: [mem({ full_name: "Bo Attendee", they_offer: [], they_want: [], attending: "AI <b>Meets</b> Business" }),
                              mem({ full_name: "Cy Payer", they_offer: ["investment"], they_want: [] })], vip_set_event_matching: { ok: true }, my_tickets: [] } });
  ok(!(await page.locator("#match-section").isHidden()) && !(await page.isChecked("#match-on")), "smart-connections", "consent shown, off by default");
  await page.check("#match-on"); await page.waitForTimeout(150);
  ok(JSON.stringify(calls().find(c => c[1] === "vip_set_event_matching")?.[2]) === JSON.stringify({ p_on: true }), "smart-connections", "consent saved");
  ok(/Saved\. Members going to the same/.test(await page.locator("#match-msg").innerText()), "smart-connections", "saved message");
  const sug = await page.locator("#suggestions").innerText();
  ok(/Also going to AI <b>Meets<\/b> Business/.test(sug) && await page.locator("#suggestions .member__why b").count() === 0, "smart-connections", `attending label: ${sug}`);
  ok(sug.indexOf("Bo Attendee") < sug.indexOf("Cy Payer") && await page.locator("#suggestions .member").count() === 2, "smart-connections", "database order kept, max 3");
  ok(errors.length === 0, "smart-connections", errors.join(" | "));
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

// ---------- LinkedIn: sign-in, account linking, headline, photo ----------
const LI_SESSION = { user: { id: "u9", email: "lia@example.org", user_metadata: {}, app_metadata: { provider: "linkedin_oidc" }, identities: [{ provider: "linkedin_oidc", id: "li1" }] } };
{ // provider off (current production state): no LinkedIn button anywhere
  for (const path of ["vip.html", "login.html"]) {
    const { page, ctx, errors } = await open(path, {});
    const btn = page.locator("#li-join-btn, #li-login-btn"), st = page.locator("#li-join-status, #li-login-status");
    ok(await btn.isVisible() && await btn.isDisabled() && /Continue with LinkedIn/.test(await btn.innerText()), "linkedin-off", `${path}: LinkedIn button must stay visible but disabled while the provider is off`);
    ok(/isn't switched on yet/.test(await st.innerText()) && /LinkedIn \(OIDC\) provider/.test(await st.innerText()), "linkedin-off", `${path}: missing configuration explained`);
    const first = await page.evaluate(() => { const li = document.querySelector("#li-join-btn, #li-login-btn"), em = document.querySelector("#vj-email, #li-email");
      return !!(li.compareDocumentPosition(em) & Node.DOCUMENT_POSITION_FOLLOWING); });
    ok(first, "linkedin-off", `${path}: LinkedIn comes before email`);
    ok(errors.length === 0, "linkedin-off", `${path}: ${errors.join(" | ")}`);
    await ctx.close();
  }
}
{ // vip.html: Continue with LinkedIn
  const { page, ctx, calls, errors } = await open("vip.html", { linkedin: true }, { width: 390, height: 844 });
  ok(await page.locator("#li-join-btn").isVisible() && /Continue with LinkedIn/.test(await page.locator("#li-join-btn").innerText()), "linkedin-join", "button shown");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "linkedin-join", "horizontal scroll on a phone");
  await page.click("#li-join-btn"); await page.waitForTimeout(100);
  const o = calls().find(c => c[0] === "signInWithOAuth")?.[1];
  ok(o?.provider === "linkedin_oidc" && /^http:\/\/localhost:\d+\/vip\.html$/.test(o?.options?.redirectTo), "linkedin-join", `OAuth call: ${JSON.stringify(o)}`);
  ok(errors.length === 0, "linkedin-join", errors.join(" | "));
  await ctx.close();
}
{ // back from LinkedIn: name prefilled, no email/password, finish with link + headline + preferences
  const { page, ctx, rpc } = await open("vip.html", { linkedin: true, session: LI_SESSION,
    rpc: { my_vip: { access: "none", profile: null, linkedin: { connected: true, photo_url: "https://media.licdn.com/dms/image/lia" }, prefill: { full_name: "Lia Lambert" } }, vip_join: { ok: true } } });
  ok(await page.inputValue("#vj-name") === "Lia Lambert", "linkedin-return", "name from LinkedIn");
  ok(await page.locator("#vj-email").isHidden() && await page.locator("#vj-pass").isHidden() && await page.locator("#li-join").isHidden(), "linkedin-return", "asked for email/password again");
  ok(/Signed in with LinkedIn as lia@example\.org/.test(await page.locator("#join-status").innerText()), "linkedin-return", "status");
  ok(await page.inputValue("#vj-li") === "" && await page.locator("#vj-li").getAttribute("required") !== null, "linkedin-return", "profile link still required");
  await page.fill("#vj-li", "https://www.linkedin.com/in/lia-lambert"); await page.click("#vj-optional summary"); await page.fill("#vj-headline", "Founder & CEO, Genomics AI");
  await page.check('#vj-seeking input[value="investors"]', { force: true }); await page.check('#vj-offering input[value="ai_technical"]', { force: true });
  await page.check('#join-form [name="consent"]'); await page.check('#join-form [name="guidelines"]');
  ok(await page.locator("#vj-headline").getAttribute("maxlength") === "160", "linkedin-return", "headline limit");
  await Promise.all([page.waitForURL(/dashboard\.html/).catch(() => {}), page.click("#join-form button[type=submit]")]);
  const j = rpc("vip_join")[0]?.[2];
  ok(j?.p_headline === "Founder & CEO, Genomics AI" && j?.p_full_name === "Lia Lambert" && j?.p_linkedin === "https://www.linkedin.com/in/lia-lambert", "linkedin-return", `vip_join: ${JSON.stringify(j)}`);
  await ctx.close();
}
{ // cancelled at LinkedIn
  const { page, ctx } = await open("vip.html#error=access_denied&error_description=The+user+cancelled", { linkedin: true });
  ok(/cancelled\. Nothing was changed/.test(await page.locator("#join-status").innerText()), "linkedin-cancel", "cancel message");
  await ctx.close();
}
{ // directory: headline under the name, LinkedIn photo (CSP allows media.licdn.com), initials otherwise
  const list = { total: 3, page: 1, page_size: 12, members: [
    mem({ id: "a", full_name: "Lia Lambert", headline: "Founder <b>&</b> CEO", photo_url: "https://media.licdn.com/dms/image/lia" }),
    mem({ id: "b", full_name: "Ned Noble", headline: null, photo_url: "https://evil.example/x.png" }),
    mem({ id: "c", full_name: "Ola Olsen", photo_url: "javascript:alert(1)" })] };
  const { page, ctx, errors, rpc } = await open("network.html", { licdn: 200, session: SESSION, rpc: { directory_search: list, directory_suggestions: [] } }, { width: 390, height: 844 });
  const lia = page.locator(".member").nth(0);
  ok(await lia.locator("img.avatar--photo").count() === 1 && await lia.locator("img.avatar--photo").getAttribute("src") === "https://media.licdn.com/dms/image/lia", "linkedin-dir", "LinkedIn photo shown");
  ok(await lia.locator("img.avatar--photo").getAttribute("alt") === "", "linkedin-dir", "decorative photo alt");
  ok(await lia.locator(".member__name + .member__headline").innerText() === "Founder <b>&</b> CEO", "linkedin-dir", "headline under the name, escaped");
  ok(await page.locator(".member").nth(1).locator("img").count() === 0 && await page.locator(".member").nth(1).locator(".avatar").innerText() === "NN", "linkedin-dir", "non-LinkedIn photo refused");
  ok(await page.locator(".member").nth(2).locator("img").count() === 0, "linkedin-dir", "javascript: photo refused");
  ok(await page.locator(".member").nth(1).locator(".member__headline").count() === 0, "linkedin-dir", "empty headline rendered");
  ok(!errors.some(e => /Content Security Policy/i.test(e)), "linkedin-dir", `CSP blocked: ${errors.join(" | ")}`);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "linkedin-dir", "horizontal scroll on a phone");
  ok(/headline/i.test(await page.locator('label[for="nf-q"]').innerText()), "linkedin-dir", "search label mentions headline");
  await page.fill("#nf-q", "genomics"); await page.click("#filters button[type=submit]"); await page.waitForTimeout(150);
  ok(rpc("directory_search").at(-1)?.[2]?.p_query === "genomics", "linkedin-dir", "headline search sent");
  await ctx.close();
}
{ // expired / blocked LinkedIn photo falls back to initials
  const list = { total: 1, page: 1, page_size: 12, members: [mem({ id: "a", full_name: "Lia Lambert", photo_url: "https://media.licdn.com/dms/image/expired" })] };
  const o = await open("network.html", { licdn: 404, session: SESSION, rpc: { directory_search: list, directory_suggestions: [] } });
  ok(await o.page.locator(".member img").count() === 0 && await o.page.locator(".member .avatar").innerText() === "LL", "linkedin-dir", "initials fallback for a broken photo");
  await o.ctx.close();
}
{ // dashboard: not connected → Connect LinkedIn (links to THIS account), headline editing
  const { page, ctx, calls, rpc, errors } = await open("dashboard.html", { linkedin: true, session: SESSION,
    rpc: { my_vip: { ...base, access: "complimentary", profile: { ...base.profile, headline: "Angel investor" }, linkedin: { connected: false, photo_url: null } },
           directory_suggestions: [], my_tickets: [], vip_update_profile: { ok: true, listed: true } } });
  ok(await page.inputValue("#pf-headline") === "Angel investor", "linkedin-dash", "headline prefilled");
  ok(await page.locator("#pf-photo-row").isHidden(), "linkedin-dash", "photo option without LinkedIn");
  ok(await page.locator("#li-connect").isVisible() && await page.locator("#li-disconnect").isHidden(), "linkedin-dash", "connect button");
  await page.fill("#pf-headline", "  Partner, Seed Fund "); await page.click("#prefs-form button[type=submit]"); await page.waitForTimeout(150);
  const u = rpc("vip_update_profile")[0]?.[2];
  ok(u?.p_headline === "Partner, Seed Fund" && u?.p_show_photo === null && u?.p_linkedin === "https://www.linkedin.com/in/ann-able/", "linkedin-dash", `update: ${JSON.stringify(u)}`);
  await page.fill("#pf-headline", ""); await page.click("#prefs-form button[type=submit]"); await page.waitForTimeout(150);
  ok(rpc("vip_update_profile")[1]?.[2]?.p_headline === "", "linkedin-dash", "clearing sends an empty headline");
  await page.click("#li-connect"); await page.waitForTimeout(100);
  const l = calls().find(c => c[0] === "linkIdentity")?.[1];
  ok(l?.provider === "linkedin_oidc" && /\/dashboard\.html$/.test(l?.options?.redirectTo), "linkedin-dash", `linkIdentity: ${JSON.stringify(l)}`);
  ok(!calls().some(c => c[0] === "signInWithOAuth" || c[0] === "signUp"), "linkedin-dash", "connecting created a sign-in/sign-up");
  ok(errors.length === 0, "linkedin-dash", errors.join(" | "));
  await ctx.close();
}
{ // manual linking switched off in Supabase: clear message
  const { page, ctx } = await open("dashboard.html", { linkedin: true, session: SESSION, linkError: { message: "Manual linking is disabled" },
    rpc: { my_vip: { ...base, access: "complimentary", linkedin: { connected: false } }, my_tickets: [] } });
  await page.click("#li-connect"); await page.waitForTimeout(100);
  ok(/isn't switched on yet/.test(await page.locator("#li-msg").innerText()) && await page.locator("#li-connect").isEnabled(), "linkedin-dash", "manual linking off message");
  await ctx.close();
}
{ // connected (email + LinkedIn): photo preference, disconnect
  const ids = [{ provider: "email", id: "e1" }, { provider: "linkedin_oidc", id: "li1", identity_id: "i-li" }];
  const { page, ctx, calls, rpc } = await open("dashboard.html", { linkedin: true, session: SESSION, identities: ids,
    rpc: { my_vip: { ...base, access: "complimentary", profile: { ...base.profile, show_photo: true }, linkedin: { connected: true, photo_url: "https://media.licdn.com/x" } },
           my_tickets: [], vip_update_profile: { ok: true, listed: true } } });
  ok(await page.locator("#pf-photo-row").isVisible() && await page.isChecked('#prefs-form [name="show_photo"]'), "linkedin-connected", "photo option");
  ok(/Connected/.test(await page.locator("#li-state").innerText()) && await page.locator("#li-connect").isHidden(), "linkedin-connected", "state");
  await page.uncheck('#prefs-form [name="show_photo"]'); await page.click("#prefs-form button[type=submit]"); await page.waitForTimeout(150);
  ok(rpc("vip_update_profile")[0]?.[2]?.p_show_photo === false, "linkedin-connected", "photo preference saved");
  await Promise.all([page.waitForEvent("load").catch(() => {}), page.click("#li-disconnect")]);
  ok(calls().find(c => c[0] === "unlinkIdentity")?.[1]?.provider === "linkedin_oidc", "linkedin-connected", "disconnect unlinks the LinkedIn identity");
  const cleared = calls().find(c => c[0] === "updateUser")?.[1]?.data || {};
  ok(cleared.picture === null && cleared.full_name === null && cleared.given_name === null && !("vip" in cleared) && !("first_name" in cleared),
     "linkedin-connected", "disconnect clears LinkedIn claims from user metadata: " + JSON.stringify(cleared));
  await ctx.close();
}
{ // LinkedIn-only account: can't remove its only sign-in method
  const { page, ctx } = await open("dashboard.html", { linkedin: true, session: LI_SESSION, identities: [{ provider: "linkedin_oidc", id: "li1" }],
    rpc: { my_vip: { ...base, access: "complimentary", linkedin: { connected: true } }, my_tickets: [] } });
  ok(await page.locator("#li-disconnect").isHidden() && /only way to sign in/.test(await page.locator("#li-state").innerText()), "linkedin-only", "no disconnect");
  await ctx.close();
}
{ // LinkedIn account already used by another account here
  const { page, ctx } = await open("dashboard.html#error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked+to+another+user",
    { linkedin: true, session: SESSION, rpc: { my_vip: { ...base, access: "complimentary", linkedin: { connected: false } }, my_tickets: [] } });
  ok(/already connected to another account/.test(await page.locator("#li-msg").innerText()), "linkedin-dup", "duplicate LinkedIn message");
  await ctx.close();
}
{ // provider off, not connected: no LinkedIn section
  const { page, ctx } = await open("dashboard.html", { session: SESSION, rpc: { my_vip: { ...base, access: "complimentary", linkedin: { connected: false } }, my_tickets: [] } });
  ok(await page.locator("#li-box").isVisible() && await page.locator("#li-connect").isDisabled()
     && /Connect LinkedIn Account/.test(await page.locator("#li-connect").innerText())
     && /isn't switched on yet/.test(await page.locator("#li-state").innerText()) && /LinkedIn \(OIDC\) provider/.test(await page.locator("#li-state").innerText()), "linkedin-dash-off", "provider off: disabled Connect LinkedIn Account + explanation");
  await ctx.close();
}
{ // login.html: Continue with LinkedIn keeps "next" through the round trip; admins still need MFA afterwards
  const { page, ctx, calls } = await open("login.html?next=network.html", { linkedin: true });
  ok(await page.locator("#li-login-btn").isVisible() && /two accounts/.test(await page.locator("#li-login").innerText()), "linkedin-login", "button + duplicate-account hint");
  await page.click("#li-login-btn"); await page.waitForTimeout(100);
  const o = calls().find(c => c[0] === "signInWithOAuth")?.[1];
  ok(o?.provider === "linkedin_oidc" && /\/login\.html$/.test(o?.options?.redirectTo), "linkedin-login", `OAuth call: ${JSON.stringify(o)}`);
  ok(await page.evaluate(() => sessionStorage.getItem("aipb_next")) === "network.html", "linkedin-login", "next kept");
  await ctx.close();
  const back = await open("login.html", { linkedin: true, sessionNext: "network.html", session: LI_SESSION, rpc: { has_role: false, directory_search: { total: 0, page: 1, page_size: 12, members: [] } } });
  await back.page.waitForURL(/network\.html/, { timeout: 3000 }).catch(() => {});
  ok(/network\.html/.test(back.page.url()), "linkedin-login", `member returned to next: ${back.page.url()}`);
  await back.ctx.close();
  const bad = await open("login.html", { linkedin: true, sessionNext: "https://evil.example/x", session: LI_SESSION, rpc: { has_role: false } });
  await bad.page.waitForURL(/dashboard\.html/, { timeout: 3000 }).catch(() => {});
  ok(/dashboard\.html/.test(bad.page.url()), "linkedin-login", `unsafe next followed: ${bad.page.url()}`);
  await bad.ctx.close();
  const adm = await open("login.html", { linkedin: true, session: LI_SESSION, aal: "aal1", factors: [{ id: "f1", status: "verified" }],
    rpc: { has_role: true } });
  ok(!/admin\//.test(adm.page.url()) && await adm.page.locator("#verify-form").isVisible(), "linkedin-login", `LinkedIn sign-in skipped admin MFA: ${adm.page.url()} ${adm.errors.join("|")} ${JSON.stringify(adm.calls())}`);
  await adm.ctx.close();
}

// ---------- Member cards: photo / initials, headline, report menu; guidelines; uploaded photo; moderation ----------
const PUB = "11111111-1111-1111-1111-111111111111";
{
  const members = { total: 4, page: 1, page_size: 12, members: [
    mem({ id: "a1", full_name: "Lia LinkedIn", headline: "Founder & CEO, Genomics AI", photo_url: "https://media.licdn.com/dms/image/lia", note: "SECRET NOTE" }),
    mem({ id: "b2", full_name: "Ula Upload", headline: "Angel investor", photo_path: PUB + "/photo-1.webp" }),
    mem({ id: "c3", full_name: "Ira Initials", headline: null }),
    mem({ id: "d4", full_name: "Me Myself", is_me: true })] };
  const { page, ctx, errors, rpc, calls } = await open("network.html", { session: SESSION, licdn: 200, storageImg: true, rpc: { directory_search: members, directory_suggestions: [], report_member: { ok: true } } }, { width: 390, height: 844 });
  await page.waitForTimeout(300);
  const cards = page.locator("#members .member");
  ok(await cards.nth(0).locator("img.avatar--photo").getAttribute("src") === "https://media.licdn.com/dms/image/lia", "cards", "LinkedIn photo");
  ok((await cards.nth(1).locator("img.avatar--photo").getAttribute("src") || "").startsWith("https://fake.supabase.co/storage/v1/object/sign/member-photos/" + PUB), "cards", "uploaded photo (signed URL)");
  ok(calls().some(c => c[0] === "sign" && c[1] === "member-photos" && c[3] === 3600), "cards", "signed URLs requested");
  ok(await cards.nth(2).locator("img").count() === 0 && await cards.nth(2).locator(".avatar").innerText() === "II", "cards", "initials fallback");
  ok(await cards.nth(0).locator(".member__name + .member__headline").innerText() === "Founder & CEO, Genomics AI", "cards", "headline under the name");
  ok(!/SECRET NOTE/.test(await page.locator("#members").innerText()), "cards", "note shown on the simplified card");
  ok(await cards.nth(3).locator(".member__menu").count() === 0 && await cards.nth(0).locator(".member__menu").count() === 1, "cards", "report menu (not on own card)");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "cards", "horizontal scroll on a phone");
  // report flow
  await cards.nth(1).locator(".member__menu summary").click();
  await cards.nth(1).locator("button[data-report]").click();
  ok(await page.locator("dialog.report-dialog").isVisible() && /Ula Upload/.test(await page.locator("#report-h").innerText()), "report", "dialog");
  const reasons = await page.locator('dialog [name="reason"]').evaluateAll(rs => rs.map(r => r.parentElement.textContent.trim()));
  ok(JSON.stringify(reasons) === JSON.stringify(["Spam or unsolicited sales messages", "Harassment or inappropriate behavior", "Fake profile or scam", "Other"]), "report", `reasons ${reasons}`);
  await page.click('dialog button[type="submit"]');
  ok(/Choose a reason/.test(await page.locator("dialog .form-msg").innerText()) && rpc("report_member").length === 0, "report", "reason required");
  await page.check('dialog [name="reason"][value="spam"]'); await page.fill("#report-details", "Mass sales DMs");
  await page.click('dialog button[type="submit"]'); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("report_member")[0]?.[2]) === JSON.stringify({ p_member: "b2", p_reason: "spam", p_details: "Mass sales DMs" }), "report", `call ${JSON.stringify(rpc("report_member")[0]?.[2])}`);
  ok(/review this report/.test(await page.locator("dialog .form-msg").innerText()), "report", "confirmation");
  ok(errors.length === 0, "cards", errors.join(" | "));
  await ctx.close();
}
{ // existing member must accept the community guidelines before browsing
  const { page, ctx, rpc } = await open("network.html", { session: SESSION,
    rpcError: { directory_search: { code: "P0001", message: "Accept the community guidelines to continue." } }, rpc: { vip_accept_guidelines: { ok: true } } });
  const box = page.locator(".guidelines-box");
  ok(await box.isVisible() && (await box.innerText()).includes("Beyond Network is built on trust, collaboration and meaningful professional connections."), "guidelines", "box + wording");
  ok(await page.locator("#net").isHidden() && await page.locator("#gl-accept").isDisabled(), "guidelines", "directory hidden; button disabled until agreed");
  await page.check("#gl-agree");
  await Promise.all([page.waitForEvent("load").catch(() => {}), page.click("#gl-accept")]);
  ok(rpc("vip_accept_guidelines").length === 1, "guidelines", "accepted");
  await ctx.close();
}
{ // registration: guidelines agreement required
  const { page, ctx, calls } = await open("vip.html", { tables: { public_settings: OFFER, network_categories: [] } });
  const txt = await page.locator(".guidelines-agree").innerText();
  ok(txt.includes("Members must respect professional boundaries and must not engage in spam, unsolicited mass messaging, aggressive sales tactics, harassment, fraud or unauthorized collection of member information. Violations may result in membership suspension or termination."), "vip-guidelines", "exact wording");
  await page.fill("#vj-name", "Ann Able"); await page.fill("#vj-email", "ann@example.org"); await page.fill("#vj-pass", "correct-horse-battery");
  await page.fill("#vj-li", "linkedin.com/in/ann-able");
  await page.check('#vj-seeking input[value="investors"]', { force: true }); await page.check('#vj-offering input[value="mentorship"]', { force: true });
  await page.check('#join-form [name="consent"]');
  await page.click("#join-form button[type=submit]"); await page.waitForTimeout(150);
  ok(!calls().some(c => c[0] === "signUp"), "vip-guidelines", "registered without agreeing");
  await ctx.close();
}
{ // dashboard: warning notice, guidelines prompt, photo upload / replace / remove
  const pr = { ...base.profile, full_name: "Ann Able" };
  const { page, ctx, rpc, calls, errors } = await open("dashboard.html", { session: SESSION, storageImg: true,
    rpc: { my_vip: { ...base, profile: pr, access: "complimentary", linkedin: { connected: false } }, my_tickets: [],
           my_vip_extras: { guidelines_accepted: false, warning_note: "Please stop <b>mass</b> messaging.", public_id: PUB, photo_path: PUB + "/photo-old.webp" },
           vip_set_photo: { ok: true, previous: PUB + "/photo-old.webp" } } }, { width: 390, height: 844 });
  const notes = await page.locator("#member-notices").innerText();
  ok(/A note from the Beyond Network team/.test(notes) && notes.includes("Please stop <b>mass</b> messaging."), "dash-moderation", "warning shown, escaped");
  ok(await page.locator("#member-notices .guidelines-box").isVisible(), "dash-moderation", "guidelines prompt");
  ok(await page.locator("#sug-section").isHidden(), "dash-moderation", "suggestions before accepting");
  ok((await page.locator("#pf-photo-field img.avatar--photo").getAttribute("src") || "").includes("photo-old.webp") && await page.locator("#pf-photo-remove").isVisible(), "dash-photo", "current photo");
  await page.setInputFiles("#pf-photo", { name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(1048577) });
  ok(/up to 1 MB/.test(await page.locator("#pf-photo-msg").innerText()) && !calls().some(c => c[0] === "upload"), "dash-photo", "size limit");
  await page.setInputFiles("#pf-photo", { name: "me.webp", mimeType: "image/webp", buffer: PNG });
  await page.waitForTimeout(250);
  const up = calls().find(c => c[0] === "upload");
  ok(up?.[1] === "member-photos" && new RegExp(`^${PUB}/photo-[a-z0-9]+\\.webp$`).test(up?.[2]) && up?.[3]?.upsert === false, "dash-photo", `upload ${JSON.stringify(up)}`);
  ok(rpc("vip_set_photo")[0]?.[2]?.p_path === up?.[2] && calls().some(c => c[0] === "remove" && c[2]?.[0] === PUB + "/photo-old.webp"), "dash-photo", "set + old file removed");
  ok(/Photo saved/.test(await page.locator("#pf-photo-msg").innerText()), "dash-photo", "saved message");
  await page.click("#pf-photo-remove"); await page.waitForTimeout(150);
  ok(rpc("vip_set_photo")[1]?.[2]?.p_path === null && await page.locator("#pf-photo-field img").count() === 0, "dash-photo", "removed → initials");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "dash-photo", "horizontal scroll on a phone");
  ok(errors.length === 0, "dash-moderation", errors.join(" | "));
  await ctx.close();
}

{ // connected member: Sync LinkedIn profile, own-card preview with LinkedIn photo + headline under the name
  const ids = [{ provider: "email", id: "e1" }, { provider: "linkedin_oidc", id: "li1" }];
  const pr = { ...base.profile, full_name: "Erin Existing", headline: "Founder, AI health startup", show_photo: true };
  const { page, ctx, calls, errors } = await open("dashboard.html", { linkedin: true, licdn: 200, session: SESSION, identities: ids,
    rpc: { my_vip: { ...base, profile: pr, access: "complimentary", linkedin: { connected: true, photo_url: "https://media.licdn.com/dms/image/v2/erin" } },
           my_vip_extras: { guidelines_accepted: true, public_id: PUB, photo_path: null }, my_tickets: [], directory_suggestions: [] } }, { width: 390, height: 844 });
  const card = page.locator("#my-card-preview .member");
  ok(await card.locator("img.avatar--photo").getAttribute("src") === "https://media.licdn.com/dms/image/v2/erin", "my-card", "LinkedIn photo on own card");
  ok(await card.locator(".member__name + .member__headline").innerText() === "Founder, AI health startup", "my-card", "headline under the name");
  const hs = await card.locator(".member__headline").evaluate(el => { const c = getComputedStyle(el), n = getComputedStyle(el.previousElementSibling); return [parseFloat(c.fontSize) < parseFloat(n.fontSize), c.color !== n.color]; });
  ok(hs[0] && hs[1], "my-card", "headline smaller + muted");
  ok(await page.locator("#my-card-hint").isHidden(), "my-card", "hint shown for a complete profile");
  ok(await page.locator("#pf-photo-field img.avatar--photo").getAttribute("src") === "https://media.licdn.com/dms/image/v2/erin", "my-card", "LinkedIn photo in the photo field");
  ok(await page.locator("#li-sync").isVisible() && /Connected/.test(await page.locator("#li-state").innerText()), "li-sync", "Sync button");
  await page.click("#li-sync"); await page.waitForTimeout(100);
  const o = calls().filter(c => c[0] === "signInWithOAuth").at(-1)?.[1];
  ok(o?.provider === "linkedin_oidc" && /\/dashboard\.html$/.test(o?.options?.redirectTo), "li-sync", `sync call ${JSON.stringify(o)}`);
  ok(errors.length === 0, "my-card", errors.join(" | "));
  await ctx.close();
}
{ // existing member without headline/photo: tips; connected but LinkedIn shared no photo
  const pr = { ...base.profile, full_name: "Ned NoPhoto", headline: null };
  const { page, ctx } = await open("dashboard.html", { linkedin: true, session: SESSION, identities: [{ provider: "email" }, { provider: "linkedin_oidc", id: "x" }],
    rpc: { my_vip: { ...base, profile: pr, access: "complimentary", linkedin: { connected: true, photo_url: null } },
           my_vip_extras: { guidelines_accepted: true, public_id: PUB }, my_tickets: [] } });
  const hint = await page.locator("#my-card-hint").innerText();
  ok(/Add your professional headline/.test(hint) && /Sync LinkedIn profile/.test(hint), "my-card-tips", hint);
  ok(await page.locator("#my-card-preview .avatar").innerText() === "NN", "my-card-tips", "initials fallback");
  ok(/didn't share a profile photo/.test(await page.locator("#li-state").innerText()), "my-card-tips", "explains missing LinkedIn photo");
  await ctx.close();
}

// ---------- admin VIP page ----------
{
  const members = [{ user_id: "u2", full_name: "Bob Builder", email: "bob@example.org", linkedin_url: "https://www.linkedin.com/in/bob/", access: "complimentary", listed: true,
    joined_at: "2026-12-01T12:00:00Z", subscription_status: null, seeking: ["investors"], offering: ["=cmd"], note: null, directory_consent: true, hidden_by_admin: false,
    headline: "Builder of things", linkedin_connected: true }];
  const { page, ctx, rpc, errors } = await open("admin/vip.html", { session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_vip_members: members,
    admin_vip_stats: { by_access: { complimentary: 1 }, listed: 1, growth: [{ month: "2026-12", joined: 1 }], revenue: { collected_cents: 499, paid_invoices: 1, failed_invoices: 0 },
      offer: { complimentary_until: "2027-06-01", monthly_price_cents: 499 } }, admin_update_vip_offer: {},
      admin_vip_profile_health: { profiles: 4, with_headline: 3, linkedin_connected: 1, linkedin_photo: 1, uploaded_photo: 1, shown_with_photo: 2, guidelines_accepted: 4 } },
    tables: { public_settings: [], network_categories: [{ kind: "seeking", key: "investors", label: "Investors", position: 10, is_active: true, matches: ["investment"] }] } });
  ok(/Bob Builder/.test(await page.locator("#m-table").innerText()) && /bob@example\.org/.test(await page.locator("#m-table").innerText()), "admin-vip", "members list");
  page.once("dialog", d => d.accept("Spam"));
  await page.click('button[data-suspend="u2"]'); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_vip_set_suspended")[0]?.[2]) === JSON.stringify({ p_user: "u2", p_suspended: true, p_reason: "Spam" }), "admin-vip", "suspend");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#m-csv")]);
  const csv = await readFile(await dl.path(), "utf8");
  ok(/bob@example\.org/.test(csv) && csv.includes(`"'=cmd"`), "admin-vip", "CSV export (formula-safe)");
  ok(/Headline/.test(csv) && /Builder of things/.test(csv) && /LinkedIn connected/.test(csv), "admin-vip", "CSV headline + LinkedIn connected");
  ok(/Builder of things/.test(await page.locator("#m-table").innerHTML()), "admin-vip", "headline in member details");
  await page.click("#t-offer");
  ok(await page.inputValue("#of-until") === "2027-06-01" && await page.inputValue("#of-price") === "4.99", "admin-vip", "offer prefilled");
  await page.fill("#of-price", "6.5"); await page.click("#offer-form button[type=submit]"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_update_vip_offer")[0]?.[2]) === JSON.stringify({ p_complimentary_until: "2027-06-01", p_monthly_price_cents: 650 }), "admin-vip", "offer saved in cents");
  await page.click("#t-stats");
  ok(/\$4\.99/.test(await page.locator("#s-revenue").innerText()), "admin-vip", "collected revenue");
  ok(/LinkedIn sign-in is OFF/.test(await page.locator("#s-linkedin").innerText()) && /LinkedIn \(OIDC\) is not enabled/.test(await page.locator("#s-linkedin").innerText()), "admin-vip", "LinkedIn provider status for admins");
  ok(/With headline\s*3/.test(await page.locator("#s-health").innerText()) && /LinkedIn photo\s*1/.test(await page.locator("#s-health").innerText()), "admin-vip", "profile completeness");
  ok(errors.length === 0, "admin-vip", errors.join(" | "));
  await ctx.close();
}
{ // admin: reports tab (no automatic action; each decision is an explicit RPC)
  const reports = [{ id: "r1", created_at: "2026-12-02T12:00:00Z", reason: "spam", details: "Mass <i>sales</i> DMs", status: "open", admin_note: null,
    reported_id: "u9", reported_name: "Sam Spammer", reported_email: "sam@example.org", reported_linkedin: "https://www.linkedin.com/in/sam/", reported_access: "complimentary",
    reported_open_reports: 2, reporter_name: "Rita Reporter", reporter_email: "rita@example.org" }];
  const { page, ctx, rpc, errors } = await open("admin/vip.html", { session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_vip_members: [],
    admin_vip_stats: { by_access: {}, listed: 0, growth: [], revenue: { collected_cents: 0, paid_invoices: 0, failed_invoices: 0 }, offer: { complimentary_until: "2027-06-01", monthly_price_cents: 499 } },
    admin_member_reports: reports, admin_handle_report: { ok: true, status: "warned" } }, tables: { public_settings: [], network_categories: [] } });
  ok(await page.locator("#r-count").innerText() === "1", "admin-reports", "open count badge");
  await page.click("#t-reports");
  const t = await page.locator("#r-table").innerText();
  ok(/Sam Spammer/.test(t) && /Rita Reporter/.test(t) && /Spam or unsolicited sales/.test(t) && /2 open reports/.test(t), "admin-reports", t.slice(0, 200));
  ok(await page.locator('#r-table button[data-act]').count() === 5, "admin-reports", "five actions");
  page.once("dialog", d => d.accept("Please stop sending sales messages."));
  await page.click('#r-table button[data-act="warn"]'); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_handle_report")[0]?.[2]) === JSON.stringify({ p_report: "r1", p_action: "warn", p_note: "Please stop sending sales messages." }), "admin-reports", "warn call");
  page.once("dialog", d => d.dismiss());
  await page.click('#r-table button[data-act="suspend"]'); await page.waitForTimeout(100);
  ok(rpc("admin_handle_report").length === 1, "admin-reports", "cancelled prompt still acted");
  ok(errors.length === 0, "admin-reports", errors.join(" | "));
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} VIP BROWSER CHECKS PASSED (stand-in Supabase client)`);
