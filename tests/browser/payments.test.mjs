// Browser checks for the payments & check-in pages, with a stand-in Supabase client (same approach as
// connected.test.mjs) and the production CSP. The camera test feeds Chromium's fake webcam a video of a real
// ticket QR code, so the vendored scanner, its blob: worker and the CSP are exercised for real.
// Run: node tests/browser/payments.test.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const qrcode = require(join(PUBLIC, "assets/vendor/qrcode-generator-1.4.4/qrcode.js"));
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

// Generic stand-in client. window.__fake: { rpc: {name: value | [values…]}, fn: {...}, tables: {...}, session, aal }.
const FAKE = `
const S = window.__fake; S.calls = { push: c => window.__record(JSON.parse(JSON.stringify(c))) };
const next = (m, k) => { const v = m[k]; return Array.isArray(v) && v.__seq ? v.shift() : (Array.isArray(v) && v[0] === "__seq" ? (v.length > 2 ? v.splice(1,1)[0] : v[1]) : v); };
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, neq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: (S.tables[t] || [])[0] ?? null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: S.tables[t] || [], error: null }).then(ok, bad); } }; return q; }
export function createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => ({}),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal,
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal) === "aal2" ? "totp" : "password", timestamp: 1 }] } }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    if (S.offline) throw new TypeError("Failed to fetch");
    const err = (S.rpcError || {})[name]; if (err) return { data: null, error: { message: err } };
    return { data: next(S.rpc, name) ?? null, error: null }; },
  from: t => query(t),
  functions: { invoke: async (name, { body }) => { S.calls.push(["fn", name, body]);
    const e = (S.fnError || {})[name]; if (e) return { error: { message: "x", context: { json: async () => ({ error: e }) } } };
    return { data: next(S.fn, name) ?? { ok: true } }; } },
}; }`;

const EV = { id: "e1", slug: "2027-01-ai-beyond-the-hype", planned_month: "2027-01-01", event_type: "AI Pitch Night", theme: "AI Beyond the Hype",
  city_name: "Boston, Massachusetts", starts_at: "2027-01-22T23:00:00Z", venue_name: "Test Hall", time_label: "6:00–9:00 PM", logistics_published: true, status: "registration_open",
  registration_status: "open", timezone: "America/New_York", sales_state: "on_sale",
  ticket_types: [{ id: "tt-ga", name: "General Admission", kind: "general", price_cents: 2900, planned_standard_cents: 4900, state: "on_sale" }] };
const TOKEN = "TkTkTkTkTkTkTkTkTkTkTkTkTkTkTkT1";

const failures = []; let checks = 0;
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };

// Fake webcam: a Y4M video whose frames show the QR code for TOKEN (white background, black modules).
async function qrVideo(text){
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), W = 640, H = 480, cell = 10, size = (n + 8) * cell, ox = (W - size) / 2, oy = (H - size) / 2;
  const Y = Buffer.alloc(W * H, 255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c))
    for (let y = 0; y < cell; y++) Y.fill(0, (oy + (r + 4) * cell + y) * W + ox + (c + 4) * cell, (oy + (r + 4) * cell + y) * W + ox + (c + 5) * cell);
  const UV = Buffer.alloc(W * H / 2, 128);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), Y, UV]);
  const file = join(await mkdtemp(join(tmpdir(), "qrcam-")), "qr.y4m");
  await writeFile(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(20).fill(frame)]));
  return file;
}
const camFile = await qrVideo(TOKEN);
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${camFile}`] });

async function open(path, state, viewport = { width: 1280, height: 900 }){
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, permissions: ["camera"] });
  const recorded = [];
  await ctx.exposeBinding("__record", (_src, c) => { recorded.push(c); });
  // Stand in for the vendored supabase-js (a classic script that defines window.supabase).
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript",
    body: FAKE.replace("export function createClient()", "window.supabase = { createClient }; function createClient()") }));

  // Supabase public Auth settings (decides whether "Continue with LinkedIn" is shown): provider off unless a test turns it on.
  await ctx.route("**/auth/v1/settings", r => r.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ external: { email: true, linkedin_oidc: Boolean(state?.linkedin) } }) }));
  await ctx.route("https://checkout.stripe.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Stripe Checkout</title>" }));
  await ctx.addInitScript(s => { window.__fake = s; }, { rpc: {}, fn: {}, tables: { public_events: [EV], public_settings: [] }, session: null, aal: "aal1", ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to fetch|net::ERR/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  return { page, ctx, errors, calls: async () => recorded };
}
const seq = (...v) => ["__seq", ...v];

// ---------- event page: buy button only when on sale; checkout redirect; sold out / closed ----------
{
  const { page, ctx, errors, calls } = await open("event.html?e=2027-01-ai-beyond-the-hype", { fn: { "create-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_1" } } });
  ok(await page.locator("form.buy button").textContent() === "Get your ticket", "event", "Get your ticket button missing when on sale");
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click("form.buy button")]);
  const fn = (await calls()).find(c => c[0] === "fn");
  ok(fn?.[1] === "create-checkout" && JSON.stringify(fn[2]) === JSON.stringify({ event_slug: EV.slug, ticket_type_id: "tt-ga", website: "", turnstile_token: "" }),
    "event", `checkout payload must not carry a price: ${JSON.stringify(fn)}`);
  ok(errors.length === 0, "event", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open("event.html?e=2027-01-ai-beyond-the-hype", { fn: { "create-checkout": { ok: true, url: "https://evil.example/phish" } } });
  await page.click("form.buy button"); await page.waitForTimeout(200);
  ok(page.url().startsWith(BASE), "event", "followed a non-Stripe checkout URL");
  ok(/couldn't start/.test(await page.locator("form.buy .form-msg").textContent()), "event", "bad URL message");
  await ctx.close();
}
for (const [state, expectBtn, expectText] of [["sold_out", "Join the waitlist", /sold out/i], ["closed", null, /closed/i], ["waitlist", "Join the waitlist", /once the date and venue/]]) {
  const ev = { ...EV, sales_state: state, ticket_types: [{ ...EV.ticket_types[0], state }] };
  const { page, ctx } = await open("event.html?e=2027-01-ai-beyond-the-hype", { tables: { public_events: [ev], public_settings: [] } });
  ok(await page.locator("form.buy").count() === 0, `event-${state}`, "buy form shown when not on sale");
  const primary = await page.locator(".ticket .btn--primary").first().textContent().catch(() => null);
  ok(expectBtn ? primary === expectBtn : !/Get your ticket/.test(primary || ""), `event-${state}`, `primary button: ${primary}`);
  ok(expectText.test(await page.locator(".ticket__stub").textContent()), `event-${state}`, "stub note");
  await ctx.close();
}

// ---------- VIP event price: shown by viewer; the checkout request never carries a price or membership claim ----------
const BCEV = { ...EV, id: "e2", slug: "2027-04-find-your-next-collaborator", planned_month: "2027-04-01", event_type: "Beyond Connections", theme: "Find Your Next Co-Founder",
  ticket_types: [{ id: "tt-bc", name: "General Admission", kind: "general", price_cents: 2900, vip_price_cents: 1900, state: "on_sale" }] };
const BC_URL = "event.html?e=2027-04-find-your-next-collaborator";
const VERIFIED = { user: { id: "u1", email: "vip@test.dev", email_confirmed_at: "2026-12-01T00:00:00Z" } };
{
  const { page, ctx, errors, calls } = await open(BC_URL, { tables: { public_events: [BCEV], public_settings: [] }, session: VERIFIED,
    rpc: { my_vip: { access: "complimentary" } }, fn: { "create-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_v", vip: { applied: true } } } });
  const stub = await page.locator(".ticket__stub").innerText();
  ok(/\$29/.test(stub) && /Standard price/.test(stub) && /\$19/.test(stub) && /Your VIP price/.test(stub) && /Applied automatically at checkout/.test(stub), "vip-price", `VIP viewer stub: ${stub}`);
  ok(await page.locator(".vip-price-line--yours").count() === 1, "vip-price", "VIP price highlighted");
  ok(JSON.stringify(await page.locator("form.buy input").evaluateAll(els => els.map(e => e.name))) === JSON.stringify(["event_slug", "ticket_type_id", "website"]),
    "vip-price", "the buy form carries no price or membership field");
  // A visitor can still edit the page and add fields; the request goes out, and create-checkout ignores everything but
  // the event and ticket type (tests/functions/payments.test.ts: forged token / body tricks → standard price).
  await page.evaluate(() => { const f = document.querySelector("form.buy");
    f.insertAdjacentHTML("beforeend", '<input type="hidden" name="price_cents" value="1"><input type="hidden" name="vip" value="true">');
    document.querySelector(".price").textContent = "$1"; });
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click("form.buy button")]);
  const fn = (await calls()).find(c => c[0] === "fn")?.[2] || {};
  ok(fn.event_slug === BCEV.slug && fn.ticket_type_id === "tt-bc", "vip-price", `checkout payload ${JSON.stringify(fn)}`);
  ok(errors.length === 0, "vip-price", errors.join(" | "));
  await ctx.close();
}
for (const [label, state, expectText, link] of [
  ["signed-out", { session: null }, /VIP member price/, "login.html?next=event.html%3Fe%3D2027-04-find-your-next-collaborator"],
  ["member", { session: VERIFIED, rpc: { my_vip: { access: "none" } } }, /Join the VIP Club to unlock it/, "vip.html#join"],
  ["expired", { session: VERIFIED, rpc: { my_vip: { access: "expired" } } }, /Join the VIP Club/, "vip.html#join"],
  ["suspended", { session: VERIFIED, rpc: { my_vip: { access: "suspended" } } }, /Join the VIP Club/, "vip.html#join"],
  ["unverified", { session: { user: { id: "u2", email: "u@test.dev", email_confirmed_at: null } }, rpc: { my_vip: { access: "complimentary" } } }, /Verify your email/, "dashboard.html"]]) {
  const { page, ctx, errors } = await open(BC_URL, { tables: { public_events: [BCEV], public_settings: [] }, ...state });
  const stub = await page.locator(".ticket__stub").innerText();
  ok(expectText.test(stub) && /\$19/.test(stub) && !/Your VIP price/.test(stub), `vip-price-${label}`, `stub: ${stub}`);
  ok(await page.locator(`.ticket__stub a[href="${link}"]`).count() === 1, `vip-price-${label}`, `link ${link}`);
  ok(errors.length === 0, `vip-price-${label}`, errors.join(" | "));
  await ctx.close();
}
{ // the sign-in link returns to the selected event
  const { page, ctx } = await open(BC_URL, { tables: { public_events: [BCEV], public_settings: [] }, session: null });
  await page.click('.ticket__stub a[href^="login.html"]'); await page.waitForURL(/login\.html/);
  ok(new URL(page.url()).searchParams.get("next") === "event.html?e=2027-04-find-your-next-collaborator", "vip-price", "next param");
  await ctx.close();
}

// ---------- ticket page ----------
{
  const t = { attendee_name: "Ana <b>Attendee</b>", ticket_kind: "General admission", status: "valid", checked_in: false, event_status: "registration_open",
    event_type: "AI Pitch Night", theme: "AI Beyond the Hype", event_label: "AI Pitch Night: AI Beyond the Hype", event_when: "Friday, January 22, 2027 · 6:00–9:00 PM",
    venue: "Test Hall", venue_address: "1 Main St", slug: EV.slug };
  const { page, ctx, errors } = await open(`ticket.html?t=${TOKEN}`, { rpc: { get_ticket: t } }, { width: 390, height: 844 });
  await page.locator("#qr svg").waitFor({ timeout: 3000 }).catch(() => {});
  ok(await page.locator("#qr svg").count() === 1, "ticket", "QR not drawn");
  ok((await page.locator("h1").textContent()) === "AI Beyond the Hype", "ticket", "event in h1");
  ok((await page.locator(".facts").textContent()).includes("Ana <b>Attendee</b>"), "ticket", "name not escaped/shown");
  ok(await page.locator(".facts b").count() === 0, "ticket", "HTML injected");
  ok(await page.locator('meta[name="referrer"][content="no-referrer"]').count() === 1, "ticket", "no-referrer meta");
  ok(/noindex/.test(await page.locator('meta[name="robots"]').getAttribute("content")), "ticket", "noindex");
  // decode the drawn QR: it must contain exactly the token and nothing else
  const decoded = await page.evaluate(async () => {
    const svg = document.querySelector("#qr svg");
    const img = new Image(); img.src = "data:image/svg+xml;base64," + btoa(new XMLSerializer().serializeToString(svg));
    await img.decode();
    const { default: QrScanner } = await import("/assets/vendor/qr-scanner-1.4.2/qr-scanner.min.js");
    return (await QrScanner.scanImage(img, { returnDetailedScanResult: true })).data;
  }).catch(e => `error: ${e}`);
  ok(decoded === TOKEN, "ticket", `QR content should be only the token, got: ${decoded}`);
  ok(errors.length === 0, "ticket", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open(`ticket.html?t=${TOKEN}`, { rpc: { get_ticket: { attendee_name: "R", ticket_kind: "General admission", status: "refunded", event_status: "registration_open", theme: "T", event_when: "", venue: "", slug: "x" } } });
  ok(await page.locator("#qr").count() === 0 && /refunded/.test(await page.locator("#ticket").textContent()), "ticket", "refunded ticket must not show a QR");
  await ctx.close();
}
{
  const { page, ctx, calls } = await open("ticket.html", {});
  ok(/Lost it/.test(await page.locator("#ticket").textContent()), "ticket", "no-token explanation");
  await page.fill("#rs-email", "me@test.dev"); await page.click("#resend button[type=submit]"); await page.waitForTimeout(150);
  ok((await calls()).some(c => c[1] === "resend-tickets" && c[2].email === "me@test.dev"), "ticket", "resend call");
  ok(/If there are tickets for that email/.test(await page.locator("#resend .form-msg").textContent()), "ticket", "neutral resend message");
  await ctx.close();
}

// ---------- checkout success: polls until the webhook confirms; never confirms itself ----------
{
  const { page, ctx, calls } = await open("checkout-success.html?session_id=cs_test_abcdefghijklmnop",
    { rpc: { checkout_status: seq({ status: "pending" }, { status: "pending" }, { status: "confirmed", email: "buyer@test.dev" }) } });
  await page.waitForFunction(() => document.getElementById("cs-title").textContent === "You're going!", null, { timeout: 8000 }).catch(() => {});
  ok(/on its way to buyer@test.dev/.test(await page.locator("#cs-text").textContent()), "success", "confirmed message with email");
  const rpcs = (await calls()).filter(c => c[0] === "rpc").map(c => c[1]);
  ok(rpcs.every(n => n === "checkout_status") && rpcs.length >= 3, "success", `success page made other calls: ${rpcs}`);
  await ctx.close();
}
{
  const { page, ctx } = await open("checkout-success.html?session_id=cs_test_abcdefghijklmnop", { rpc: { checkout_status: { status: "refunded", email: "x@test.dev" } } });
  await page.waitForTimeout(300);
  ok(/refunded/.test(await page.locator("#cs-text").textContent()), "success", "refunded message");
  await ctx.close();
}

// ---------- presenter payment ----------
{
  const pp = { startup_name: "Beacon AI", status: "payable", deadline: "2027-01-10T22:00:00Z", price_cents: 5900, event_label: "AI Pitch Night: AI Beyond the Hype", event_when: "Jan 22", venue: "Test Hall" };
  const { page, ctx, calls } = await open(`presenter-pay.html?p=${"P".repeat(32)}`, { rpc: { get_presenter_payment: pp }, fn: { "presenter-checkout": { ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_p" } } });
  ok((await page.locator("#pp").textContent()).includes("$59"), "presenter", "price shown");
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click("#pp button[type=submit]")]);
  ok((await calls()).some(c => c[1] === "presenter-checkout" && c[2].token === "P".repeat(32)), "presenter", "checkout call");
  await ctx.close();
  const exp = await open(`presenter-pay.html?p=${"P".repeat(32)}`, { rpc: { get_presenter_payment: { ...pp, status: "expired" } } });
  ok(/deadline/.test(await exp.page.locator("#pp").textContent()) && await exp.page.locator("#pp form").count() === 0, "presenter", "expired: no pay button");
  await exp.ctx.close();
}

// ---------- admin event page ----------
const OVERVIEW = { capacity: 60, sold_paid: 10, sold_presenter: 2, sold_comp: 3, checked_in: 4, presenter_held: 2, checkout_held: 1, seats_taken: 18,
  waitlist: 7, waitlist_not_emailed: 7, sales_state: "waitlist", registration_status: "waitlist", status: "coming_soon",
  missing: ["Venue permission for paid events not confirmed"], revenue: { gross_cents: 34900, refunded_cents: 2900, fee_cents: 1500, net_cents: 30500, payments: 12, payments_missing_fee: 1 } };
const ADMIN = { session: {}, aal: "aal2", tables: { events: [{ ...EV, venue_commercial_ok: false, capacity: 60, ends_at: null }], public_settings: [] } };
{
  const { page, ctx, errors, calls } = await open(`admin/event.html?e=${EV.slug}`, { ...ADMIN, rpc: { is_admin: true, admin_event_overview: OVERVIEW,
    admin_event_attendees: [{ ticket_id: "t1", attendee_name: "=CMD()", email: "a@test.dev", ticket_kind: "General admission", source: "paid", status: "valid", checked_in_at: null, created_at: "2026-12-01T12:00:00Z", paid_cents: 2900 }],
    admin_list_event_staff: [], admin_update_event_details: { ok: true, missing: [] }, admin_issue_comp_ticket: { ok: true },
    admin_cancel_event: [{ ticket_id: "t1", attendee_name: "A", email: "a@test.dev", amount_cents: 2900, stripe_payment_intent_id: "pi_123" }] },
    fn: { "admin-invite-staff": { ok: true, invited: true, expires_at: "2027-01-24T05:00:00Z" } } });
  const stats = await page.locator("#stats").textContent();
  ok(/15 of 60 sold/.test(stats) && /10 paid · 2 presenter · 3 complimentary/.test(stats), "admin-event", `seat stats: ${stats}`);
  ok(!/Capacity/.test(await page.locator("#readiness").innerText()), "admin-event", "capacity must not be in the sales checklist");
  ok(/leave blank for no limit/.test(await page.locator('label[for="d-cap"]').innerText()), "admin-event", "capacity label");
  ok(/Presenter seats held\s*2/.test(await page.locator("#stats div:nth-child(2)").innerText()), "admin-event", "presenter holds shown separately");
  ok(/Net collected\s*\$305\.00/.test(await page.locator("#revenue").innerText()), "admin-event", "net collected");
  ok(/never projected/i.test(await page.locator("#app").innerText()), "admin-event", "collected-not-projected label");
  ok(await page.locator("#open-sales").isDisabled(), "admin-event", "open sales enabled despite missing items");
  ok(/Venue permission for paid events not confirmed/.test(await page.locator("#readiness").innerText()), "admin-event", "checklist item");
  await page.fill("#d-start", "2027-01-22T18:00"); await page.check("#d-ok"); await page.click("#details-form button[type=submit]"); await page.waitForTimeout(150);
  const det = (await calls()).find(c => c[1] === "admin_update_event_details")?.[2];
  ok(det?.p_starts === "2027-01-22T18:00" && det?.p_venue_ok === true && det?.p_capacity === 60, "admin-event", `details payload ${JSON.stringify(det)}`);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#att-csv")]);
  const csv = await readFile(await dl.path(), "utf8");
  ok(csv.includes(`"'=CMD()"`) && csv.includes('"29.00"'), "admin-event", "attendee CSV (formula-safe, paid amount)");
  await page.click("button[data-resend]"); await page.waitForTimeout(100);
  ok((await calls()).some(c => c[1] === "admin_resend_ticket" && c[2].p_ticket === "t1"), "admin-event", "resend ticket");
  await page.fill("#c-name", "Helen"); await page.fill("#c-email", "helen@test.dev"); await page.selectOption("#c-kind", "helper");
  await page.click("#comp-form button[type=submit]"); await page.waitForTimeout(150);
  ok(JSON.stringify((await calls()).find(c => c[1] === "admin_issue_comp_ticket")?.[2]) === JSON.stringify({ p_event: "e1", p_name: "Helen", p_email: "helen@test.dev", p_kind: "helper" }), "admin-event", "comp payload");
  await page.fill("#s-email", "door@test.dev"); await page.fill("#s-exp", "2027-01-23T23:59"); await page.click("#staff-form button[type=submit]"); await page.waitForTimeout(150);
  const inv = (await calls()).find(c => c[1] === "admin-invite-staff")?.[2];
  ok(inv?.email === "door@test.dev" && inv?.expires_at === "2027-01-24T04:59:00.000Z", "admin-event", `invite payload ${JSON.stringify(inv)}`);
  await page.fill("#x-name", "AI Beyond the Hype"); await page.click("#cancel-form button[type=submit]"); await page.waitForTimeout(200);
  ok(/pi_123/.test(await page.locator("#refund-list").innerText()), "admin-event", "refund list after cancel");
  ok(errors.length === 0, "admin-event", errors.join(" | "));
  await ctx.close();
}

{ // theme and ticket prices: dollars in the form, cents to the audited admin functions; invalid input never sent
  const { page, ctx, errors, calls } = await open(`admin/event.html?e=${EV.slug}`, { ...ADMIN,
    tables: { events: [{ ...EV, venue_commercial_ok: true, capacity: null }], public_settings: [],
      ticket_types: [{ id: "tt-ga", name: "General Admission", kind: "general", price_cents: 4900, vip_price_cents: 3900 },
                     { id: "tt-pr", name: "Startup Presenter", kind: "presenter", price_cents: 9900, vip_price_cents: null }] },
    rpc: { is_admin: true, admin_event_overview: { ...OVERVIEW, capacity: null, missing: [] }, admin_event_attendees: [], admin_list_event_staff: [] } });
  const row = page.locator('tr[data-type="tt-ga"]');
  ok(await row.locator('[name="price"]').inputValue() === "49" && await row.locator('[name="vip"]').inputValue() === "39", "admin-prices", "prices shown in dollars");
  ok(await page.locator('tr[data-type="tt-pr"] [name="vip"]').inputValue() === "", "admin-prices", "no VIP price → blank");
  await row.locator('[name="price"]').fill("45.50"); await row.locator('[name="vip"]').fill("35");
  await row.locator("[data-save-price]").click(); await page.waitForTimeout(150);
  const pr = (await calls()).filter(c => c[1] === "admin_update_ticket_prices");
  ok(JSON.stringify(pr[0]?.[2]) === JSON.stringify({ p_type: "tt-ga", p_price_cents: 4550, p_vip_price_cents: 3500 }), "admin-prices", `payload ${JSON.stringify(pr[0])}`);
  ok(/Saved General Admission prices/.test(await page.locator("#prices-msg").innerText()), "admin-prices", "saved message");
  await row.locator('[name="vip"]').fill("60"); await row.locator("[data-save-price]").click(); await page.waitForTimeout(100);
  ok((await calls()).filter(c => c[1] === "admin_update_ticket_prices").length === 1 && /at least \$0\.50 and no higher/.test(await page.locator("#prices-msg").innerText()), "admin-prices", "VIP above standard rejected in the page");
  await row.locator('[name="vip"]').fill(""); await row.locator("[data-save-price]").click(); await page.waitForTimeout(150);
  ok((await calls()).filter(c => c[1] === "admin_update_ticket_prices")[1]?.[2].p_vip_price_cents === null, "admin-prices", "blank VIP price → null");
  ok(await page.locator("#th-theme").inputValue() === EV.theme, "admin-theme", "theme prefilled");
  await page.fill("#th-theme", "AI Meets Business"); await page.click("#theme-form button[type=submit]"); await page.waitForTimeout(150);
  ok(JSON.stringify((await calls()).find(c => c[1] === "admin_set_event_theme")?.[2]) === JSON.stringify({ p_event: "e1", p_theme: "AI Meets Business" }), "admin-theme", "theme payload");
  ok(errors.length === 0, "admin-prices", errors.join(" | "));
  await ctx.close();
}
{ // no capacity set: "X sold", "No limit", details saved with capacity null
  const { page, ctx, calls } = await open(`admin/event.html?e=${EV.slug}`, { ...ADMIN, tables: { events: [{ ...EV, venue_commercial_ok: true, capacity: null }], public_settings: [] },
    rpc: { is_admin: true, admin_event_overview: { ...OVERVIEW, capacity: null, missing: [] }, admin_event_attendees: [], admin_list_event_staff: [],
      admin_update_event_details: { ok: true, missing: [] } } });
  const stats = await page.locator("#stats").innerText();
  ok(/15 sold/.test(stats) && !/of/.test(stats.split("\n")[1]) && /No limit/.test(stats), "admin-event-nocap", `stats: ${stats}`);
  ok(await page.locator("#open-sales").isEnabled(), "admin-event-nocap", "open sales should be allowed without capacity");
  await page.click("#details-form button[type=submit]"); await page.waitForTimeout(150);
  ok((await calls()).find(c => c[1] === "admin_update_event_details")?.[2].p_capacity === null, "admin-event-nocap", "blank capacity sent as null");
  await ctx.close();
}
{ // Phase A: the ticket sales end is prefilled (saving the form no longer clears it); refunds owed listed on a cancelled event
  const { page, ctx, calls, errors } = await open(`admin/event.html?e=${EV.slug}`, { ...ADMIN,
    tables: { events: [{ ...EV, timezone: "America/New_York", venue_commercial_ok: true, capacity: null, starts_at: "2027-01-21T23:00:00Z" }], public_settings: [],
      ticket_types: [{ id: "tt-ga", kind: "general", name: "General Admission", price_cents: 2900, sales_end: "2027-01-21T22:00:00Z" }] },
    rpc: { is_admin: true, admin_event_overview: { ...OVERVIEW, capacity: null, missing: [] }, admin_event_attendees: [], admin_list_event_staff: [],
      admin_update_event_details: { ok: true, missing: [] } } });
  ok(await page.locator("#d-salesend").inputValue() === "2027-01-21T17:00", "admin-sales-end", `prefilled: ${await page.locator("#d-salesend").inputValue()}`);
  await page.click("#details-form button[type=submit]"); await page.waitForTimeout(150);
  ok((await calls()).find(c => c[1] === "admin_update_event_details")?.[2].p_sales_end === "2027-01-21T17:00", "admin-sales-end", "kept when saving");
  ok(await page.locator("#refunds-due").innerText() === "", "admin-refunds-due", "nothing shown for an event that isn't cancelled");
  ok(!(await calls()).some(c => c[1] === "admin_refunds_due"), "admin-refunds-due", "not asked for a live event");
  ok(errors.length === 0, "admin-sales-end", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx, errors } = await open(`admin/event.html?e=${EV.slug}`, { ...ADMIN,
    tables: { events: [{ ...EV, status: "cancelled", venue_commercial_ok: true, capacity: null }], public_settings: [], ticket_types: [] },
    rpc: { is_admin: true, admin_event_overview: { ...OVERVIEW, capacity: null, missing: [] }, admin_event_attendees: [], admin_list_event_staff: [],
      admin_refunds_due: [{ event_id: "e1", payment_id: "p1", kind: "ticket", attendee_name: "<b>Ann</b>", email: "ann@test.dev", amount_due_cents: 2900,
        stripe_payment_intent_id: "pi_owed", payment_status: "paid" }] } });
  const t = await page.locator("#refunds-due").innerText();
  ok(/Refunds still to make/.test(t) && /pi_owed/.test(t) && /\$29\.00/.test(t) && /<b>Ann<\/b>/.test(t), "admin-refunds-due", t);
  ok(await page.locator("#refunds-due b").count() === 0, "admin-refunds-due", "name escaped");
  ok(errors.length === 0, "admin-refunds-due", errors.join(" | "));
  await ctx.close();
}
{ // events list wording
  const row = { id: "e1", slug: EV.slug, event_type: "AI Pitch Night", theme: "T", planned_month: "2027-01-01", starts_at: null, status: "planned",
    registration_status: "waitlist", sales_state: "waitlist", sold: 3, presenter_held: 0, net_cents: 0 };
  const { page, ctx } = await open("admin/events.html", { ...ADMIN, rpc: { is_admin: true, admin_event_list: [{ ...row, capacity: null }, { ...row, slug: "b", capacity: 40 }] } });
  const txt = await page.locator("#table").innerText();
  ok(/3 sold/.test(txt) && /3 of 40 sold/.test(txt), "admin-events", `list wording: ${txt}`);
  await ctx.close();
}

// ---------- check-in: staff see only their event; names + types; three colours; offline banner; real camera scan ----------
const STAFF = { session: {}, aal: "aal2", rpc: { is_admin: false, has_role: true,
  my_checkin_events: [{ id: "e1", slug: EV.slug, label: "AI Pitch Night: AI Beyond the Hype", starts_at: new Date().toISOString(), timezone: "America/New_York", status: "registration_open" }],
  staff_counts: { checked_in: 4, sold: 40 },
  staff_search: [{ ticket_id: "t9", attendee_name: "Val Valid", ticket_kind: "General admission", status: "valid", checked_in_at: null }],
  check_in_ticket: seq({ result: "ok", attendee_name: "Cam Scanned", ticket_kind: "General admission", checked_in_at: new Date().toISOString() },
    { result: "already", attendee_name: "Val Valid", ticket_kind: "General admission", checked_in_at: "2027-01-22T23:12:00Z" },
    { result: "invalid", reason: "wrong_event", other_event: "AI Pitch Night: AI Agents (February 19)", attendee_name: "Fay", ticket_kind: "General admission" }) } };
{
  const { page, ctx, errors, calls } = await open(`admin/check-in.html`, STAFF, { width: 390, height: 844 });
  ok(await page.locator("#admin-nav").isHidden(), "checkin", "door staff see admin navigation");
  ok((await page.locator("#count").textContent()) === "4 of 40 checked in", "checkin", "count");
  // real camera scan of the fake webcam QR → token sent → green
  await page.click("#scan-toggle");
  await page.locator(".result--ok").waitFor({ timeout: 8000 }).catch(() => {});
  const scan = (await calls()).find(c => c[1] === "check_in_ticket")?.[2];
  ok(scan?.p_token === TOKEN && scan?.p_event === "e1", "checkin", `camera scan → token: ${JSON.stringify(scan)}`);
  ok(/Checked in\s*Cam Scanned/.test(await page.locator("#result").innerText()), "checkin", "green result");
  await page.click("#scan-toggle");
  // manual search: name only (the result row has no email), then yellow
  await page.fill("#search", "val@"); await page.waitForTimeout(400);
  ok(/Val Valid/.test(await page.locator("#matches").innerText()) && !/@/.test(await page.locator("#matches").innerText()), "checkin", "search shows name, never email");
  await page.click("#matches button[data-ticket]"); await page.waitForTimeout(150);
  ok(await page.locator(".result--warn").count() === 1 && /Already checked in/.test(await page.locator("#result").innerText()), "checkin", "yellow result");
  await page.click("#matches button[data-ticket]"); await page.waitForTimeout(150);
  ok(await page.locator(".result--bad").count() === 1 && /AI Agents \(February 19\)/.test(await page.locator("#result").innerText()), "checkin", "red wrong-event result");
  // offline banner
  await ctx.setOffline(true); await page.waitForTimeout(150);
  ok(await page.locator("#offline").isVisible(), "checkin", "offline banner not shown");
  await ctx.setOffline(false); await page.waitForTimeout(150);
  ok(await page.locator("#offline").isHidden(), "checkin", "offline banner stuck");
  ok(errors.length === 0, "checkin", errors.join(" | "));
  await ctx.close();
}
{ // Stripe Tax location: none yet → says so; the form posts the address to admin-tax-location; existing one shown + prefilled
  const base = { ...ADMIN, rpc: { is_admin: true, admin_event_overview: { ...OVERVIEW, capacity: null, missing: [] }, admin_event_attendees: [], admin_list_event_staff: [] } };
  let { page, ctx, calls, errors } = await open(`admin/event.html?e=${EV.slug}`, { ...base,
    tables: { events: [{ ...EV, venue_commercial_ok: true, capacity: null, stripe_tax_location_id: null }], public_settings: [] },
    fn: { "admin-tax-location": { ok: true, location_id: "taxloc_new1" } } });
  ok(/Not created yet/.test(await page.locator("#taxloc-state").innerText()), "admin-taxloc", "missing location stated");
  ok(await page.locator("#tl-country").inputValue() === "US", "admin-taxloc", "country defaults to US");
  await page.click("#taxloc-form button[type=submit]"); await page.waitForTimeout(100);
  ok(!(await calls()).some(c => c[1] === "admin-tax-location"), "admin-taxloc", "empty form not sent");
  await page.fill("#tl-line1", "1 City Hall Sq"); await page.fill("#tl-city", "Boston"); await page.fill("#tl-state", "MA"); await page.fill("#tl-zip", "02201");
  await page.click("#taxloc-form button[type=submit]"); await page.waitForTimeout(200);
  const sent = (await calls()).find(c => c[1] === "admin-tax-location")?.[2];
  ok(JSON.stringify(sent) === JSON.stringify({ event_id: "e1", line1: "1 City Hall Sq", line2: "", city: "Boston", state: "MA", postal_code: "02201", country: "US" }),
    "admin-taxloc", `payload ${JSON.stringify(sent)}`);
  ok(/taxloc_new1 saved/.test(await page.locator("#taxloc-form .form-msg").innerText()), "admin-taxloc", "saved message");
  ok(errors.length === 0, "admin-taxloc", errors.join(" | "));
  await ctx.close();
  ({ page, ctx, errors } = await open(`admin/event.html?e=${EV.slug}`, { ...base, tables: { events: [{ ...EV, venue_commercial_ok: true, capacity: null,
    stripe_tax_location_id: "taxloc_abc123", stripe_tax_location_livemode: false,
    stripe_tax_location_address: { line1: "1 City Hall Sq", city: "Boston", state: "MA", postal_code: "02201", country: "US" } }], public_settings: [] } }));
  const st = await page.locator("#taxloc-state").innerText();
  ok(/taxloc_abc123/.test(st) && /1 City Hall Sq, Boston, MA 02201, US/.test(st) && /test mode/.test(st), "admin-taxloc", `state: ${st}`);
  ok(await page.locator("#tl-zip").inputValue() === "02201", "admin-taxloc", "form prefilled with the saved address");
  ok(errors.length === 0, "admin-taxloc", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx } = await open(`admin/check-in.html`, { ...STAFF, rpc: { ...STAFF.rpc, my_checkin_events: [] } }, { width: 390, height: 844 });
  ok(/may have expired/.test(await page.locator("#admin-status").textContent()) && await page.locator("#app").isHidden(), "checkin", "expired staff message");
  await ctx.close();
}
{
  const { page, ctx } = await open(`admin/check-in.html`, { ...STAFF, aal: "aal1" });
  ok(page.url().includes("login.html"), "checkin", "aal1 staff must go to sign-in for MFA");
  await ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} PAYMENT & CHECK-IN BROWSER CHECKS PASSED (stand-in Supabase client, fake webcam)`);
