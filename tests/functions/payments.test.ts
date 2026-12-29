// Payment Edge Functions: create-checkout, presenter-checkout, stripe-webhook, resend-tickets, admin-invite-staff.
// Stripe API calls are faked; webhook SIGNATURES are verified with the real Stripe SDK and a test secret.
import { assert, assertEquals, assertFalse, assertMatch, assertStringIncludes, assertThrows } from "jsr:@std/assert@1";
import Stripe from "npm:stripe@23.4.0";
import type { StripeApi, StripeEvent } from "../../supabase/functions/_shared/stripe.ts";

Deno.env.set("ALLOWED_ORIGINS", "https://aipitch.test");
Deno.env.delete("TURNSTILE_SECRET");
const { formHandler } = await import("../../supabase/functions/_shared/form.ts");
const { spec: checkout } = await import("../../supabase/functions/create-checkout/handler.ts");
const { spec: presenter } = await import("../../supabase/functions/presenter-checkout/handler.ts");
const { spec: resend } = await import("../../supabase/functions/resend-tickets/handler.ts");
const { webhookHandler } = await import("../../supabase/functions/stripe-webhook/handler.ts");
const { inviteHandler } = await import("../../supabase/functions/admin-invite-staff/handler.ts");
const S = await import("../../supabase/functions/_shared/stripe.ts");

type Row = Record<string, any>;
// ---------- fakes ----------
class FakeDb {
  calls: [string, Row][] = [];
  results: Record<string, any> = {};
  errors: Record<string, any> = {};
  events: Record<string, Row> = { "2027-01-ai": { id: "ev-1", is_published: true, stripe_tax_location_id: "taxloc_test123" },
    "2027-02-notax": { id: "ev-2", is_published: true, stripe_tax_location_id: null } };
  rpc(name: string, args: Row = {}) {
    this.calls.push([name, args]);
    if (this.errors[name]) return Promise.resolve({ data: null, error: this.errors[name] });
    let r = this.results[name];
    if (typeof r === "function") r = r(args);
    if (Array.isArray(r) && name !== "admin_list_event_staff") r = r.shift();
    if (name === "rate_limit_hit" && r === undefined) r = true;
    if (name === "webhook_begin" && r === undefined) r = true;
    return Promise.resolve({ data: r ?? null, error: null });
  }
  from(_t: string) {
    let slug = "";
    const q = { select: () => q, eq: (_c: string, v: string) => { slug = v; return q; },
      maybeSingle: () => Promise.resolve({ data: this.events[slug] ?? null, error: null }) };
    return q;
  }
  named(n: string) { return this.calls.filter(([c]) => c === n).map(([, a]) => a); }
}
class FakeStripe implements StripeApi {
  sessions: { params: Row; key: string }[] = [];
  refunds: { pi: string; key: string; metadata: Row }[] = [];
  fail = false;
  verify: (raw: string, sig: string) => Promise<StripeEvent> = raw => Promise.resolve(JSON.parse(raw));
  createCheckoutSession(params: Row, key: string) {
    if (this.fail) return Promise.reject(new Error("stripe down"));
    this.sessions.push({ params, key });
    return Promise.resolve({ id: `cs_test_${this.sessions.length}`, url: `https://checkout.stripe.com/c/pay/cs_test_${this.sessions.length}` });
  }
  // Set feeFx to simulate a charge in another currency (fee in USD with Stripe's exchange rate).
  feeFx: { currency: string; rate: number | null } | null = null;
  getPaymentDetails(_pi: string) {
    return Promise.resolve({ chargeId: "ch_1", feeCents: 117, ...(this.feeFx ? { feeCurrency: this.feeFx.currency, exchangeRate: this.feeFx.rate } : {}) });
  }
  refund(pi: string, key: string, metadata: Row) { this.refunds.push({ pi, key, metadata }); return Promise.resolve({ id: "re_1" }); }
  verifyWebhook(raw: string, sig: string) { return this.verify(raw, sig); }
  customers: Row[] = []; portals: string[] = []; cancelled: string[] = [];
  createCustomer(params: Row, key: string) { this.customers.push({ ...params, key }); return Promise.resolve({ id: "cus_new" }); }
  createPortalSession(customer: string, _url: string) { this.portals.push(customer); return Promise.resolve({ url: "https://billing.stripe.com/p/session_1" }); }
  cancelSubscription(id: string) { this.cancelled.push(id); return Promise.resolve(); }
  subRefunds: { id: string; key: string }[] = [];
  refundLatestSubscriptionPayment(id: string, key: string) { this.subRefunds.push({ id, key }); return Promise.resolve({ id: "re_sub" }); }
  invoiceByPi: Record<string, string> = {};
  invoiceForPaymentIntent(pi: string) { return Promise.resolve(this.invoiceByPi[pi] ?? null); }
  taxLocations: { address: Row; description: string; key: string }[] = [];
  createTaxLocation(address: Row, description: string, key: string) {
    if (this.fail) return Promise.reject(Object.assign(new Error("The address is not supported by Stripe Tax"), { type: "StripeInvalidRequestError" }));
    this.taxLocations.push({ address, description, key }); return Promise.resolve({ id: "taxloc_new1" });
  }
}
const env = (k: string) => ({ SITE_URL: "https://aipitch.test" } as Row)[k];

function post(spec: any, body: unknown, db = new FakeDb(), stripe: StripeApi | (() => StripeApi) = new FakeStripe()) {
  const h = formHandler(spec, { db: () => db, verifyTurnstile: () => Promise.resolve(true),
    stripe: typeof stripe === "function" ? stripe : () => stripe, env });
  return h(new Request("https://fn.test/", { method: "POST", headers: { "content-type": "application/json", origin: "https://aipitch.test", "cf-connecting-ip": "9.9.9.9" },
    body: JSON.stringify(body) })).then(async r => ({ status: r.status, body: await r.json(), db }));
}
const TT = "11111111-2222-3333-4444-555555555555";
const RES = { ok: true, reservation_id: "res-1", price_cents: 2900, currency: "usd", ticket_name: "General Admission",
  event_slug: "2027-01-ai", hold_minutes: 30, event_label: "AI Pitch Night: AI Beyond the Hype" };

// ---------- create-checkout ----------
Deno.test("create-checkout: price from the database, one ticket, promo codes, attendee name, policy links", async () => {
  const db = new FakeDb(); db.results.reserve_ticket = RES; const stripe = new FakeStripe();
  const r = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT, price_cents: 1, quantity: 9, unit_amount: 1 }, db, stripe);
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.url, "https://checkout.stripe.com/c/pay/cs_test_1");
  assertEquals(db.named("reserve_ticket")[0], { p_event: "ev-1", p_type: TT });
  const { params: p, key } = stripe.sessions[0];
  assertEquals(key, "checkout:res-1");
  assertEquals(p.line_items, [{ quantity: 1, price_data: { currency: "usd", unit_amount: 2900, tax_behavior: "inclusive",
    product_data: { name: "General Admission: AI Pitch Night: AI Beyond the Hype", description: "One ticket. Held for you while you check out.",
      tax_details: { tax_code: "txcd_50013001", performance_location: "taxloc_test123" } } } }]);
  assertEquals(p.automatic_tax, { enabled: true });
  assertEquals(p.integration_identifier, "aipb_ticket");
  assertEquals(p.allow_promotion_codes, true);
  assertEquals(p.custom_fields[0].key, "attendee_name");
  assertStringIncludes(p.custom_text.submit.message, "[Terms of Service](https://aipitch.test/terms.html)");
  assertStringIncludes(p.custom_text.submit.message, "[Refund Policy](https://aipitch.test/refunds.html)");
  assertEquals(p.metadata, { app: "aipb", kind: "ticket", reservation_id: "res-1" });
  assertEquals(p.payment_intent_data.metadata.app, "aipb");
  assertEquals(p.success_url, "https://aipitch.test/checkout-success.html?session_id={CHECKOUT_SESSION_ID}");
  const ttl = p.expires_at - Date.now() / 1000;
  assert(ttl >= 30 * 60 && ttl <= 32 * 60, `Stripe needs ≥30 min; got ${ttl}s`);
  assertEquals(db.named("attach_checkout_session")[0], { p_reservation: "res-1", p_session: "cs_test_1" });
  const ext = db.named("extend_hold_to_session")[0];
  assertEquals(ext?.p_reservation, "res-1");
  assertEquals(Math.floor(new Date(ext.p_session_expires).getTime() / 1000), p.expires_at, "hold extended to the session expiry sent to Stripe");
});

Deno.test("create-checkout: sold out / not open / closed / bad input → clear messages, no Stripe call", async () => {
  for (const [reason, re] of [["sold_out", /sold out/], ["not_open", /aren't on sale/], ["closed", /closed/]] as const) {
    const db = new FakeDb(); db.results.reserve_ticket = { ok: false, reason }; const stripe = new FakeStripe();
    const r = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT }, db, stripe);
    assertEquals(r.status, 400); assertMatch(r.body.error, re); assertEquals(stripe.sessions.length, 0);
  }
  assertEquals((await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: "x' or 1=1" })).status, 400);
  assertEquals((await post(checkout, { event_slug: "nope", ticket_type_id: TT })).status, 400);
  // No Stripe Tax performance location for the venue yet: no seat held, no Stripe call.
  const db = new FakeDb(); db.results.reserve_ticket = RES; const stripe = new FakeStripe();
  const r = await post(checkout, { event_slug: "2027-02-notax", ticket_type_id: TT }, db, stripe);
  assertEquals(r.status, 400); assertMatch(r.body.error, /aren't on sale/);
  assertEquals(db.named("reserve_ticket").length, 0); assertEquals(stripe.sessions.length, 0);
});

Deno.test("create-checkout: Stripe failure gives the seat back; missing/live keys refused", async () => {
  const db = new FakeDb(); db.results.reserve_ticket = RES; const stripe = new FakeStripe(); stripe.fail = true;
  const r = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT }, db, stripe);
  assertEquals(r.status, 500);
  assertEquals(db.named("release_reservation")[0], { p_reservation: "res-1" });
  const notSet = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT }, new FakeDb(), () => S.realStripe(() => undefined));
  assertEquals(notSet.status, 503);
  assertThrows(() => S.assertTestModeKey("sk_live_123", undefined), S.PaymentsNotConfigured);
  assertThrows(() => S.assertTestModeKey("pk_test_123", undefined), S.PaymentsNotConfigured);
  S.assertTestModeKey("sk_test_123", undefined);
  S.assertTestModeKey("rk_test_123", undefined);
  S.assertTestModeKey("sk_live_123", "true");   // only with an explicit switch (documented for later)
});

Deno.test("Stripe session expiry is kept between 30 minutes and 24 hours", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  assertEquals(S.sessionExpiry(new Date(now.getTime() + 15 * 60_000), now).getTime(), now.getTime() + 31 * 60_000);
  assertEquals(S.sessionExpiry(new Date(now.getTime() + 5 * 86_400_000), now).getTime(), now.getTime() + 23.5 * 3_600_000);
});

// ---------- presenter-checkout ----------
Deno.test("presenter-checkout: founder email prefilled, no promo codes, deadline respected, reasons", async () => {
  const db = new FakeDb(); const stripe = new FakeStripe();
  db.results.begin_presenter_checkout = { ok: true, reservation_id: "pres-1", price_cents: 5900, currency: "usd",
    email: "bea@test.dev", founder_name: "Bea", startup_name: "Beacon", deadline: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    application_id: "app-1", event_label: "AI Pitch Night: X" };
  db.results.checkout_tax_location = "taxloc_venue9";
  const tok = "A".repeat(32);
  const r = await post(presenter, { token: tok }, db, stripe);
  assertEquals(r.status, 200, JSON.stringify(r.body));
  const p = stripe.sessions[0].params;
  assertEquals(db.named("checkout_tax_location")[0], { p_reservation: "pres-1" });
  assertEquals(p.automatic_tax, { enabled: true });
  assertEquals(p.integration_identifier, "aipb_presenter");
  assertEquals(p.line_items[0].price_data.product_data.tax_details, { tax_code: "txcd_50013001", performance_location: "taxloc_venue9" });
  assertEquals(p.line_items[0].price_data.tax_behavior, "inclusive");
  assertEquals(p.customer_email, "bea@test.dev");
  assertEquals(p.allow_promotion_codes, false);
  assertFalse("custom_fields" in p);
  assertEquals(p.line_items[0].price_data.unit_amount, 5900);
  assertEquals(p.metadata.kind, "presenter");
  assertEquals(p.cancel_url, `https://aipitch.test/presenter-pay.html?p=${tok}`);
  for (const [reason, re] of [["paid", /already been paid/], ["expired", /deadline/], ["not_found", /isn't valid/]] as const) {
    const d = new FakeDb(); d.results.begin_presenter_checkout = { ok: false, reason };
    const x = await post(presenter, { token: tok }, d);
    assertEquals(x.status, 400); assertMatch(x.body.error, re);
  }
  assertEquals((await post(presenter, { token: "short" })).status, 400);
});

// ---------- resend-tickets ----------
Deno.test("resend-tickets: same response with or without tickets; per-email limit is silent", async () => {
  const a = new FakeDb(); a.results.queue_ticket_resend = 2;
  const b = new FakeDb(); b.results.queue_ticket_resend = 0;
  const c = new FakeDb(); c.results.rate_limit_hit = [true, false];
  const ra = await post(resend, { email: "Has@Tickets.dev" }, a);
  const rb = await post(resend, { email: "none@tickets.dev" }, b);
  const rc = await post(resend, { email: "spam@tickets.dev" }, c);
  assertEquals([ra.status, rb.status, rc.status], [200, 200, 200]);
  assertEquals(ra.body, rb.body); assertEquals(rb.body, rc.body);
  assertEquals(a.named("queue_ticket_resend")[0], { p_email: "has@tickets.dev" });
  assertEquals(c.named("queue_ticket_resend").length, 0);
  assertEquals(c.named("rate_limit_hit")[1].p_bucket, "resend_email:spam@tickets.dev");
});

// ---------- stripe-webhook ----------
const WHSEC = "whsec_test_secret_for_unit_tests";
const sdk = new Stripe("sk_test_dummy", { httpClient: Stripe.createFetchHttpClient() });
async function signed(payload: Row, opts: { secret?: string; timestamp?: number; tamper?: boolean } = {}) {
  const raw = JSON.stringify(payload);
  const header = await sdk.webhooks.generateTestHeaderStringAsync({ payload: raw, secret: opts.secret ?? WHSEC,
    timestamp: opts.timestamp, cryptoProvider: Stripe.createSubtleCryptoProvider() });
  return new Request("https://fn.test/", { method: "POST", headers: { "stripe-signature": header },
    body: opts.tamper ? raw.replace("2900", "1") : raw });
}
function hook(db: FakeDb, fake = new FakeStripe()) {
  const real = S.realStripe(k => ({ STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: WHSEC } as Row)[k]);
  fake.verify = (raw, sig) => real.verifyWebhook(raw, sig);   // real signature check
  return { h: webhookHandler({ db: () => db, stripe: () => fake }), fake };
}
const completed = (extra: Row = {}) => ({ id: "evt_1", type: "checkout.session.completed", livemode: false, data: { object: {
  id: "cs_test_A", payment_status: "paid", payment_intent: "pi_A", amount_total: 2900, currency: "usd",
  total_details: { amount_discount: 0 }, customer_details: { email: "buyer@test.dev", name: "Card Holder" },
  custom_fields: [{ key: "attendee_name", text: { value: "Ana Attendee" } }], metadata: { app: "aipb", kind: "ticket", reservation_id: "res-1" }, ...extra } } });

Deno.test("webhook: signature verified on the raw body (valid / tampered / stale / wrong secret / missing)", async () => {
  const db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" };
  const { h } = hook(db);
  assertEquals((await h(await signed(completed()))).status, 200);
  assertEquals((await h(await signed(completed(), { tamper: true }))).status, 400);
  assertEquals((await h(await signed(completed(), { timestamp: Math.floor(Date.now() / 1000) - 3600 }))).status, 400);
  assertEquals((await h(await signed(completed(), { secret: "whsec_other" }))).status, 400);
  assertEquals((await h(new Request("https://fn.test/", { method: "POST", body: JSON.stringify(completed()) }))).status, 400);
  assertEquals(db.named("confirm_checkout").length, 1, "only the valid delivery was processed");
});

Deno.test("webhook: completed → confirm with attendee name, buyer email, discount and Stripe fee; finished", async () => {
  const db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" };
  const { h } = hook(db);
  const r = await h(await signed(completed({ amount_total: 1450, total_details: { amount_discount: 1450 } })));
  assertEquals(r.status, 200);
  assertEquals(db.named("confirm_checkout")[0], { p_session: "cs_test_A", p_payment_intent: "pi_A", p_charge: "ch_1",
    p_amount_total: 1450, p_discount: 1450, p_fee: 117, p_currency: "usd", p_email: "buyer@test.dev", p_name: "Ana Attendee", p_livemode: false });
  assertEquals(db.named("webhook_finish")[0], { p_id: "evt_1" });
});

Deno.test("webhook: duplicate delivery is acknowledged and ignored", async () => {
  const db = new FakeDb(); db.results.webhook_begin = false;
  const { h } = hook(db);
  const r = await h(await signed(completed()));
  assertEquals(r.status, 200); assertEquals((await r.json()).duplicate, true);
  assertEquals(db.named("confirm_checkout").length, 0);
});

Deno.test("webhook: late payment with no seat → automatic refund (idempotent key) + notice", async () => {
  const db = new FakeDb(); db.results.confirm_checkout = { result: "refund_required", reason: "sold_out" };
  const { h, fake } = hook(db);
  assertEquals((await h(await signed(completed()))).status, 200);
  assertEquals(fake.refunds, [{ pi: "pi_A", key: "autorefund:cs_test_A", metadata: { app: "aipb", reason: "sold_out" } }]);
  assertEquals(db.named("record_auto_refund")[0], { p_session: "cs_test_A", p_refund_id: "re_1" });
});

Deno.test("webhook: async payments, expiry, unknown session recovered from metadata, foreign events ignored", async () => {
  let db = new FakeDb(); db.results.mark_checkout_processing = { result: "holding" };
  let { h } = hook(db);
  await h(await signed(completed({ payment_status: "unpaid" })));
  assertEquals(db.named("mark_checkout_processing")[0].p_session, "cs_test_A");
  assertEquals(db.named("confirm_checkout").length, 0);

  db = new FakeDb(); db.results.fail_checkout = { result: "recorded" }; ({ h } = hook(db));
  await h(await signed({ ...completed(), type: "checkout.session.async_payment_failed" }));
  await h(await signed({ ...completed(), id: "evt_2", type: "checkout.session.expired" }));
  assertEquals(db.named("fail_checkout").map(a => a.p_status), ["failed", "expired"]);

  db = new FakeDb(); db.results.confirm_checkout = [{ result: "unknown" }, { result: "confirmed" }]; ({ h } = hook(db));
  assertEquals((await h(await signed(completed()))).status, 200);
  assertEquals(db.named("attach_checkout_session")[0].p_reservation, "res-1");

  db = new FakeDb(); ({ h } = hook(db));
  const r = await h(await signed(completed({ metadata: { app: "something-else" } })));
  assertEquals((await r.json()).result, "ignored");
  assertEquals(db.named("confirm_checkout").length, 0);
});

Deno.test("webhook: charge.refunded recorded; unknown payment → 500 so Stripe retries; errors not marked processed", async () => {
  const refunded = { id: "evt_r", type: "charge.refunded", livemode: false, data: { object: { id: "ch_1", payment_intent: "pi_A",
    amount_refunded: 2900, metadata: { app: "aipb" } } } };
  let db = new FakeDb(); db.results.record_refund = { result: "ticket_cancelled" };
  let { h } = hook(db);
  assertEquals((await h(await signed(refunded))).status, 200);
  assertEquals(db.named("record_refund")[0], { p_payment_intent: "pi_A", p_charge: "ch_1", p_amount_refunded: 2900 });

  db = new FakeDb(); db.results.record_refund = { result: "unknown" }; ({ h } = hook(db));
  assertEquals((await h(await signed(refunded))).status, 500);
  assertMatch(db.named("webhook_finish")[0].p_error, /No payment/);

  db = new FakeDb(); db.errors.confirm_checkout = { message: "db down" }; ({ h } = hook(db));
  assertEquals((await h(await signed(completed()))).status, 500);
  assert(db.named("webhook_finish")[0].p_error, "failure recorded, event left unprocessed for retry");
});

// ---------- admin-invite-staff ----------
function invite(body: Row, opts: { auth?: string; isAdmin?: boolean; exists?: boolean; grantError?: string; grantCode?: string; inviteError?: string } = {}) {
  const svc = new FakeDb() as FakeDb & { auth: any }; const me = new FakeDb();
  svc.results.auth_user_exists = opts.exists ?? false;
  const invites: Row[] = []; const deleted: string[] = [];
  svc.auth = { admin: {
    inviteUserByEmail: (email: string, o: Row) => { invites.push({ email, ...o });
      return Promise.resolve(opts.inviteError ? { data: null, error: { message: opts.inviteError } } : { data: { user: { id: "new-user" } }, error: null }); },
    deleteUser: (id: string) => { deleted.push(id); return Promise.resolve({ error: null }); } } };
  me.results.is_admin = opts.isAdmin ?? true;
  if (opts.grantError) me.errors.admin_grant_event_staff = { message: opts.grantError, code: opts.grantCode ?? "22023" };
  else me.results.admin_grant_event_staff = { expires_at: "2027-01-24T05:00:00Z" };
  let usedAuth = "";
  const h = inviteHandler({ db: () => svc, userDb: a => { usedAuth = a; return me; }, env });
  return h(new Request("https://fn.test/", { method: "POST", headers: { origin: "https://aipitch.test", ...(opts.auth === "" ? {} : { authorization: opts.auth ?? "Bearer jwt-of-admin" }) },
    body: JSON.stringify(body) })).then(async r => ({ status: r.status, body: await r.json(), invites, me, usedAuth, deleted }));
}
const EV = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
Deno.test("admin-invite-staff: admin + MFA only; invites new people; grant runs as the admin", async () => {
  assertEquals((await invite({ email: "d@x.dev", event_id: EV }, { auth: "" })).status, 401);
  assertEquals((await invite({ email: "d@x.dev", event_id: EV }, { isAdmin: false })).status, 403);
  assertEquals((await invite({ email: "nope", event_id: EV })).status, 400);
  assertEquals((await invite({ email: "d@x.dev", event_id: "x" })).status, 400);
  const r = await invite({ email: "Door@X.dev", event_id: EV });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.invited, true);
  assertEquals(r.invites, [{ email: "door@x.dev", redirectTo: "https://aipitch.test/login.html" }]);
  assertEquals(r.usedAuth, "Bearer jwt-of-admin");
  assertEquals(r.me.named("admin_grant_event_staff")[0], { p_email: "door@x.dev", p_event: EV, p_expires: null });
  const again = await invite({ email: "door@x.dev", event_id: EV, expires_at: "2027-01-25T12:00:00Z" }, { exists: true });
  assertEquals(again.body.invited, false); assertEquals(again.invites.length, 0);
  assertEquals(again.me.named("admin_grant_event_staff")[0].p_expires, "2027-01-25T12:00:00.000Z");
  const refused = await invite({ email: "d@x.dev", event_id: EV }, { exists: true, grantError: "The access expiry must be in the future." });
  assertEquals(refused.status, 400); assertMatch(refused.body.error, /future/);
  // a new person invited, then the grant fails: the invited account is removed, internal errors aren't shown
  const rolled = await invite({ email: "new@x.dev", event_id: EV }, { grantError: "permission denied for table event_staff", grantCode: "42501" });
  assertEquals(rolled.status, 400); assertEquals(rolled.deleted, ["new-user"]);
  assertFalse(rolled.body.error.includes("permission denied"));
  const past = await invite({ email: "new@x.dev", event_id: EV, expires_at: "2020-01-01T00:00:00Z" });
  assertEquals(past.status, 400); assertEquals(past.invites.length, 0, "checked before anyone is invited");
  const bad = await invite({ email: "new@x.dev", event_id: EV }, { inviteError: "Database error: secret internals" });
  assertEquals(bad.status, 502); assertFalse(bad.body.error.includes("internals"));
});

// ======================= VIP membership functions =======================
const { vipCheckoutHandler } = await import("../../supabase/functions/vip-checkout/handler.ts");
const { vipPortalHandler } = await import("../../supabase/functions/vip-portal/handler.ts");
const { deleteAccountHandler } = await import("../../supabase/functions/delete-account/handler.ts");
const UID = "11111111-aaaa-bbbb-cccc-000000000001";
function userDb(memberRow: Row | null = null) {
  const me = new FakeDb() as FakeDb & { auth: any };
  me.auth = { getUser: (t: string) => Promise.resolve(t === "good-token" ? { data: { user: { id: UID } }, error: null } : { data: null, error: { message: "bad jwt" } }) };
  if (memberRow) me.events[UID] = memberRow;   // FakeDb.from(..).eq(.., UID).maybeSingle() → this row
  return me;
}
function vipCall(handler: any, opts: { token?: string; body?: Row; ctx?: Row; stripe?: any; member?: Row | null; svcExtra?: (s: any) => void } = {}) {
  const svc = new FakeDb() as FakeDb & { auth: any };
  const deleted: string[] = [];
  svc.auth = { admin: { deleteUser: (id: string) => { deleted.push(id); return Promise.resolve({ error: null }); } } };
  if (opts.ctx) { svc.results.vip_checkout_context = opts.ctx; svc.results.account_deletion_context = opts.ctx; }
  opts.svcExtra?.(svc);
  const stripe = opts.stripe ?? new FakeStripe();
  const me = userDb(opts.member ?? null);
  const h = handler({ db: () => svc, userDb: () => me, stripe: typeof stripe === "function" ? stripe : () => stripe,
    env: (k: string) => ({ SITE_URL: "https://aipitch.test" } as Row)[k] });
  return h(new Request("https://fn.test/", { method: "POST", headers: { origin: "https://aipitch.test", "content-type": "application/json",
    ...(opts.token === undefined ? { authorization: "Bearer good-token" } : opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    body: JSON.stringify(opts.body ?? {}) })).then(async (r: Response) => ({ status: r.status, body: await r.json(), svc, me, stripe, deleted }));
}
const PROMO = "2027-06-01T04:00:00.000Z";

Deno.test("vip-checkout: needs a session; member identified from the session, not the body", async () => {
  assertEquals((await vipCall(vipCheckoutHandler, { token: "" })).status, 401);
  assertEquals((await vipCall(vipCheckoutHandler, { token: "forged" })).status, 401);
  const r = await vipCall(vipCheckoutHandler, { body: { user_id: "attacker", price_cents: 1 },
    ctx: { ok: true, email: "ann@x.dev", name: "Ann", customer_id: null, price_cents: 499, currency: "usd", trial_end: PROMO } });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.svc.named("vip_checkout_context")[0], { p_user: UID });
  assertEquals(r.stripe.customers[0], { email: "ann@x.dev", name: "Ann", metadata: { app: "aipb", user_id: UID }, key: `vip_customer:${UID}` });
  assertEquals(r.svc.named("vip_set_customer")[0], { p_user: UID, p_customer: "cus_new" });
  const p = r.stripe.sessions[0].params;
  assertEquals(p.mode, "subscription");
  assertEquals(p.customer, "cus_new");
  assertEquals(p.line_items[0].price_data.unit_amount, 499);
  assertEquals(p.line_items[0].price_data.recurring, { interval: "month" });
  assertEquals(p.subscription_data, { metadata: { app: "aipb", kind: "vip", user_id: UID }, trial_end: Math.floor(Date.parse(PROMO) / 1000) });
  assertMatch(p.custom_text.submit.message, /authorize AI Pitch & Beyond to charge \$4\.99 per month, starting June 1, 2027, until you cancel/);
  assertEquals(p.payment_method_collection, "always");
  assertEquals(p.success_url, "https://aipitch.test/dashboard.html?vip=subscribed");
  // Stripe Tax: by the member's billing address, saved on their customer; listed price includes any tax.
  assertEquals(p.automatic_tax, { enabled: true });
  assertEquals(p.customer_update, { address: "auto" });
  assertEquals(p.integration_identifier, "aipb_vip");
  assertEquals(p.line_items[0].price_data.tax_behavior, "inclusive");
  assertFalse("tax_details" in p.line_items[0].price_data.product_data, "membership is taxed where the member is, not at a venue");
});

Deno.test("vip-checkout: after the promotion bills today; refusals; not configured", async () => {
  const r = await vipCall(vipCheckoutHandler, { ctx: { ok: true, email: "a@x.dev", customer_id: "cus_old", price_cents: 700, currency: "usd", trial_end: null } });
  const p = r.stripe.sessions[0].params;
  assertFalse("trial_end" in p.subscription_data);
  assertMatch(p.custom_text.submit.message, /\$7\.00 per month, starting today/);
  assertEquals(r.stripe.customers.length, 0, "existing customer reused");
  for (const [reason, code] of [["already_subscribed", 409], ["not_member", 400], ["suspended", 403], ["unverified", 403]] as const)
    assertEquals((await vipCall(vipCheckoutHandler, { ctx: { ok: false, reason } })).status, code, reason);
  assertEquals((await vipCall(vipCheckoutHandler, { ctx: { ok: true, email: "a@x.dev", price_cents: 500, currency: "usd" },
    stripe: () => S.realStripe(() => undefined) })).status, 503);
  assertEquals((await vipCall(vipCheckoutHandler, { svcExtra: s => { s.results.rate_limit_hit = false; } })).status, 429);
});

Deno.test("vip-portal: own customer only; nothing to manage → 404", async () => {
  assertEquals((await vipCall(vipPortalHandler, { member: null })).status, 404);
  const r = await vipCall(vipPortalHandler, { member: { stripe_customer_id: "cus_mine" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.url, "https://billing.stripe.com/p/session_1");
  assertEquals(r.stripe.portals, ["cus_mine"]);
  assertEquals((await vipCall(vipPortalHandler, { token: "" })).status, 401);
});

Deno.test("delete-account: confirmation, admins refused, subscription cancelled before deletion", async () => {
  assertEquals((await vipCall(deleteAccountHandler, { body: {} })).status, 400);
  assertEquals((await vipCall(deleteAccountHandler, { body: { confirm: "DELETE" }, ctx: { is_admin: true } })).status, 403);
  const r = await vipCall(deleteAccountHandler, { body: { confirm: "DELETE" }, ctx: { is_admin: false, subscription_id: "sub_1" } });
  assertEquals(r.status, 200);
  assertEquals(r.stripe.cancelled, ["sub_1"]);
  assertEquals(r.deleted, [UID]);
  assertEquals(r.svc.named("record_account_deletion")[0], { p_user: UID });
  const failing = new FakeStripe(); failing.cancelSubscription = () => Promise.reject(new Error("stripe down"));
  const f = await vipCall(deleteAccountHandler, { body: { confirm: "DELETE" }, ctx: { is_admin: false, subscription_id: "sub_1" }, stripe: failing });
  assertEquals(f.status, 502); assertEquals(f.deleted, [], "account kept when the subscription couldn't be cancelled");
});

Deno.test("webhook: disputes recorded (created/updated/closed), idempotent; failures retried", async () => {
  const dispute = (type: string, status: string) => ({ id: `evt_${type}`, type, livemode: false, data: { object: {
    id: "dp_1", charge: "ch_1", payment_intent: "pi_A", amount: 2900, currency: "usd", reason: "fraudulent", status } } });
  let db = new FakeDb(); db.results.record_dispute = [{ result: "recorded", linked: "payment" }, { result: "updated", linked: "payment" }];
  let { h } = hook(db);
  assertEquals((await (await h(await signed(dispute("charge.dispute.created", "needs_response")))).json()).result, "dispute_recorded");
  assertEquals((await (await h(await signed(dispute("charge.dispute.closed", "lost")))).json()).result, "dispute_updated");
  assertEquals(db.named("record_dispute")[0], { p_dispute: "dp_1", p_charge: "ch_1", p_payment_intent: "pi_A", p_amount: 2900,
    p_currency: "usd", p_reason: "fraudulent", p_status: "needs_response", p_livemode: false });
  db = new FakeDb(); db.errors.record_dispute = { message: "db down" }; ({ h } = hook(db));
  assertEquals((await h(await signed(dispute("charge.dispute.updated", "under_review")))).status, 500);
});

Deno.test("webhook: dispute fees from the balance transactions are recorded (European partner figures)", async () => {
  const db = new FakeDb(); db.results.record_dispute = { result: "recorded", linked: "payment" };
  const { h } = hook(db);
  const ev = { id: "evt_dfee", type: "charge.dispute.created", livemode: false, data: { object: {
    id: "dp_2", charge: "ch_1", payment_intent: "pi_A", amount: 5000, currency: "eur", reason: "fraudulent", status: "needs_response",
    balance_transactions: [{ id: "txn_1", fee: 1500, currency: "usd", exchange_rate: 1.08 }, { id: "txn_2", fee: -1500, currency: "usd", exchange_rate: 1.08 }] } } };
  assertEquals((await (await h(await signed(ev))).json()).result, "dispute_recorded");
  assertEquals(db.named("record_dispute_fee"), [{ p_dispute: "dp_2", p_fee: 0, p_fee_currency: "usd", p_exchange_rate: 1.08 }]);
  // no balance transactions yet: nothing recorded
  const db2 = new FakeDb(); db2.results.record_dispute = { result: "recorded", linked: "payment" };
  const { h: h2 } = hook(db2);
  await h2(await signed({ ...ev, id: "evt_dfee2", data: { object: { ...ev.data.object, balance_transactions: [] } } }));
  assertEquals(db2.named("record_dispute_fee").length, 0);
});

Deno.test("webhook: refunds of VIP invoice charges made in the Stripe dashboard are recorded", async () => {
  const ev = (o: Row) => ({ id: "evt_vr", type: "charge.refunded", livemode: false, data: { object: { id: "ch_9", amount_refunded: 499, ...o } } });
  let db = new FakeDb(); db.results.vip_record_invoice_refund = { result: "recorded" };
  let { h } = hook(db);
  assertEquals((await (await h(await signed(ev({ invoice: "in_1" })))).json()).result, "vip_refund_recorded");
  assertEquals(db.named("vip_record_invoice_refund")[0], { p_invoice: "in_1", p_amount_refunded: 499 });
  db = new FakeDb(); db.results.vip_record_invoice_refund = { result: "unknown" }; ({ h } = hook(db));
  assertEquals((await (await h(await signed(ev({ invoice: "in_other" })))).json()).result, "ignored", "someone else's invoice");
  db = new FakeDb(); ({ h } = hook(db));
  assertEquals((await (await h(await signed(ev({})))).json()).result, "ignored");
  assertEquals(db.named("record_refund").length + db.named("vip_record_invoice_refund").length, 0);
});

Deno.test("webhook: VIP subscription events (both Stripe API shapes), duplicates, invoices, foreign events", async () => {
  const sub = (extra: Row = {}) => ({ id: "evt_s", type: "customer.subscription.updated", livemode: false, created: 1800000000, data: { object: {
    id: "sub_1", customer: "cus_1", status: "active", cancel_at_period_end: true, metadata: { app: "aipb", kind: "vip", user_id: UID },
    items: { data: [{ current_period_end: 1801000000 }] }, ...extra } } });
  let db = new FakeDb(); db.results.vip_apply_subscription = { result: "applied" };
  let { h, fake } = hook(db);
  assertEquals((await h(await signed(sub()))).status, 200);
  assertEquals(db.named("vip_apply_subscription")[0], { p_user: UID, p_customer: "cus_1", p_subscription: "sub_1", p_status: "active",
    p_period_end: new Date(1801000000 * 1000).toISOString(), p_cancel_at_period_end: true, p_event_at: new Date(1800000000 * 1000).toISOString() });
  db = new FakeDb(); db.results.vip_apply_subscription = { result: "applied" }; ({ h } = hook(db));
  await h(await signed(sub({ current_period_end: 1802000000, items: undefined })));   // classic shape
  assertEquals(db.named("vip_apply_subscription")[0].p_period_end, new Date(1802000000 * 1000).toISOString());
  db = new FakeDb(); db.results.vip_apply_subscription = { result: "duplicate", keep: "sub_0" }; ({ h, fake } = hook(db));
  assertEquals((await (await h(await signed(sub()))).json()).result, "duplicate_cancelled");
  assertEquals(fake.cancelled, ["sub_1"]);
  assertEquals(fake.subRefunds, [{ id: "sub_1", key: "dupsub-refund:sub_1" }], "the duplicate's payment is refunded once");
  db = new FakeDb(); db.results.vip_apply_subscription = { result: "unknown_member" }; db.results.vip_user_deleted = false; ({ h } = hook(db));
  assertEquals((await h(await signed(sub()))).status, 500, "retry until the membership exists");
  // a member who deleted their account: acknowledged (no endless retries) and future billing stopped
  db = new FakeDb(); db.results.vip_apply_subscription = { result: "unknown_member" }; db.results.vip_user_deleted = true; ({ h, fake } = hook(db));
  assertEquals((await (await h(await signed(sub()))).json()).result, "deleted_member");
  assertEquals(db.named("vip_user_deleted")[0], { p_user: UID });
  assertEquals(fake.cancelled, ["sub_1"]);
  db = new FakeDb(); db.results.vip_apply_subscription = { result: "unknown_member" }; db.results.vip_user_deleted = true; ({ h, fake } = hook(db));
  await h(await signed(sub({ status: "canceled" })));
  assertEquals(fake.cancelled, [], "an already cancelled subscription is not cancelled again");
  db = new FakeDb(); db.results.vip_apply_subscription = { result: "unknown_member" }; ({ h } = hook(db));
  assertEquals((await h(await signed(sub({ metadata: { app: "aipb", kind: "vip", user_id: "not-a-uuid" } })))).status, 500);
  assertEquals(db.named("vip_user_deleted").length, 0, "no lookup for a malformed user id");
  db = new FakeDb(); ({ h } = hook(db));
  await h(await signed(sub({ metadata: { app: "someone-else" } })));
  assertEquals(db.named("vip_apply_subscription").length, 0);
  // invoices: newer API shape (parent.subscription_details)
  db = new FakeDb(); db.results.vip_record_invoice = { result: "recorded" }; ({ h } = hook(db));
  const inv = { id: "evt_i", type: "invoice.payment_failed", livemode: false, data: { object: { id: "in_1", customer: "cus_1", amount_paid: 0,
    currency: "usd", period_start: 1800000000, period_end: 1802600000,
    parent: { subscription_details: { subscription: "sub_1", metadata: { app: "aipb", kind: "vip" } } } } } };
  assertEquals((await h(await signed(inv))).status, 200);
  assertEquals(db.named("vip_record_invoice")[0].p_status, "failed");
  assertEquals(db.named("vip_record_invoice")[0].p_subscription, "sub_1");
  db = new FakeDb(); ({ h } = hook(db));
  await h(await signed({ ...inv, data: { object: { ...inv.data.object, parent: null } } }));
  assertEquals(db.named("vip_record_invoice").length, 0, "foreign invoice ignored");
  db = new FakeDb(); db.results.vip_record_invoice = { result: "unknown_member" }; db.results.vip_user_deleted = true; ({ h } = hook(db));
  const invDel = { ...inv, data: { object: { ...inv.data.object, parent: { subscription_details: { subscription: "sub_1",
    metadata: { app: "aipb", kind: "vip", user_id: UID } } } } } };
  assertEquals((await (await h(await signed(invDel))).json()).result, "deleted_member");
  // subscription checkout completion never goes through ticket confirmation
  db = new FakeDb(); ({ h } = hook(db));
  const res = await h(await signed(completed({ mode: "subscription", metadata: { app: "aipb", kind: "vip", user_id: UID } })));
  assertEquals((await res.json()).result, "subscription_checkout");
  assertEquals(db.named("confirm_checkout").length, 0);
});

// ---------- create-checkout: automatic VIP price (server-side only) ----------
function postAs(token: string | null, body: Row, db: FakeDb, stripe: FakeStripe) {
  const h = formHandler(checkout, { db: () => db, verifyTurnstile: () => Promise.resolve(true), stripe: () => stripe, env,
    userDb: () => userDb() });
  return h(new Request("https://fn.test/", { method: "POST", headers: { "content-type": "application/json", origin: "https://aipitch.test",
    "cf-connecting-ip": "9.9.9.9", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }))
    .then(async r => ({ status: r.status, body: await r.json() }));
}
const BC_RES = { ...RES, price_cents: 2900, event_label: "Beyond Connections: AI Meets Business" };

Deno.test("create-checkout VIP: signed-in member → database VIP price, own email locked, no promo stacking", async () => {
  const db = new FakeDb(); db.results.reserve_ticket = BC_RES;
  db.results.apply_vip_price = { applied: true, price_cents: 1900, list_price_cents: 2900, discount_cents: 1000, email: "vip@x.dev" };
  const stripe = new FakeStripe();
  const r = await postAs("good-token", { event_slug: "2027-01-ai", ticket_type_id: TT }, db, stripe);
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.vip, true);
  assertEquals(db.named("apply_vip_price")[0], { p_reservation: "res-1", p_user: UID });   // id from the verified token
  const p = stripe.sessions[0].params;
  assertEquals(p.line_items[0].price_data.unit_amount, 1900);
  assertEquals(p.customer_email, "vip@x.dev");
  assertEquals(p.allow_promotion_codes, false);
  assertEquals(db.named("attach_checkout_session")[0], { p_reservation: "res-1", p_session: "cs_test_1", p_email: "vip@x.dev" });
});

Deno.test("create-checkout VIP: forged token, signed out or body tricks → standard price, no eligibility check", async () => {
  for (const token of [null, "forged-token"]) {
    const db = new FakeDb(); db.results.reserve_ticket = BC_RES;
    db.results.apply_vip_price = { applied: true, price_cents: 1, email: "attacker@x.dev" };   // must never be asked
    const stripe = new FakeStripe();
    const r = await postAs(token, { event_slug: "2027-01-ai", ticket_type_id: TT, vip: true, price_cents: 1, vip_price_cents: 1,
      user_id: UID, email: "attacker@x.dev" }, db, stripe);
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertEquals(db.named("apply_vip_price").length, 0);
    assertEquals(stripe.sessions[0].params.line_items[0].price_data.unit_amount, 2900);
    assertEquals(stripe.sessions[0].params.allow_promotion_codes, true);
    assertEquals("customer_email" in stripe.sessions[0].params, false);
    assertEquals(r.body.vip, false);
  }
});

Deno.test("create-checkout VIP: signed in but not eligible (expired/suspended/already used) → standard price", async () => {
  const db = new FakeDb(); db.results.reserve_ticket = BC_RES;
  db.results.apply_vip_price = { applied: false, price_cents: 2900, reason: "not_member" };
  const stripe = new FakeStripe();
  const r = await postAs("good-token", { event_slug: "2027-01-ai", ticket_type_id: TT }, db, stripe);
  assertEquals(r.status, 200);
  assertEquals(db.named("apply_vip_price").length, 1);
  assertEquals(stripe.sessions[0].params.line_items[0].price_data.unit_amount, 2900);
  assertEquals(r.body.vip, false);
});

// ---------- Stripe API 2026-12-16.endive shapes ----------
Deno.test("webhook: VIP refund on an endive-shaped charge (no `invoice`) is found through the invoice's payments", async () => {
  const db = new FakeDb(); db.results.vip_record_invoice_refund = { result: "recorded" };
  const fake = new FakeStripe(); fake.invoiceByPi.pi_V = "in_7";
  const { h } = hook(db, fake);
  const ev = { id: "evt_endive", type: "charge.refunded", livemode: false, data: { object: { id: "ch_7", payment_intent: "pi_V", amount_refunded: 499 } } };
  assertEquals((await (await h(await signed(ev))).json()).result, "vip_refund_recorded");
  assertEquals(db.named("vip_record_invoice_refund")[0], { p_invoice: "in_7", p_amount_refunded: 499 });
  // A charge that paid no invoice (and isn't ours) is left alone.
  const db2 = new FakeDb(); const { h: h2 } = hook(db2, new FakeStripe());
  const other = { ...ev, id: "evt_other", data: { object: { id: "ch_8", payment_intent: "pi_X", amount_refunded: 100 } } };
  assertEquals((await (await h2(await signed(other))).json()).result, "ignored");
  assertEquals(db2.named("vip_record_invoice_refund").length, 0);
});

Deno.test("SDK pinned to API 2026-12-16.endive; Checkout params carry tax and integration settings", () => {
  const src = Deno.readTextFileSync(new URL("../../supabase/functions/_shared/stripe.ts", import.meta.url));
  assertStringIncludes(src, 'npm:stripe@23.4.0');
  assertStringIncludes(src, 'apiVersion: "2026-12-16.endive"');
  const p = S.checkoutParams({ kind: "ticket", reservationId: "r", productName: "x", description: "y", priceCents: 100, currency: "usd",
    siteUrl: "https://a.test", expiresAt: new Date(Date.now() + 3600_000), cancelPath: "/", allowPromotionCodes: true,
    collectAttendeeName: false, taxLocationId: "taxloc_abc123" }) as Row;
  assertEquals(p.automatic_tax, { enabled: true });
  assertEquals(p.line_items[0].price_data.product_data.tax_details.performance_location, "taxloc_abc123");
});

Deno.test("presenter-checkout: no Stripe Tax location for the venue → clear message, no Stripe call", async () => {
  const db = new FakeDb(); const stripe = new FakeStripe();
  db.results.begin_presenter_checkout = { ok: true, reservation_id: "pres-2", price_cents: 5900, currency: "usd", email: "b@t.dev",
    deadline: new Date(Date.now() + 86_400_000).toISOString(), application_id: "app-2", event_label: "X", startup_name: "S" };
  const r = await post(presenter, { token: "B".repeat(32) }, db, stripe);
  assertEquals(r.status, 400); assertMatch(r.body.error, /isn't available yet/);
  assertEquals(stripe.sessions.length, 0);
});

// ---------- admin-tax-location ----------
const { taxLocationHandler, venueAddress } = await import("../../supabase/functions/admin-tax-location/handler.ts");
const EVID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
function taxCall(opts: { token?: string; admin?: boolean; body?: Row; stripe?: FakeStripe; event?: Row | null; saveError?: Row } = {}) {
  const svc = new FakeDb(); const stripe = opts.stripe ?? new FakeStripe();
  svc.events = opts.event === null ? {} : { [EVID]: opts.event ?? { id: EVID, venue_name: "Sandbox Hall" } };
  if (opts.saveError) svc.errors.set_event_tax_location = opts.saveError;
  const me = userDb(); me.results.is_admin = opts.admin ?? true;
  const h = taxLocationHandler({ db: () => svc, userDb: () => me, stripe: () => stripe, testMode: () => true });
  const body = opts.body ?? { event_id: EVID, line1: "1 City Hall Sq", city: "Boston", state: "ma", postal_code: "02201", country: "us" };
  return h(new Request("https://fn.test/", { method: "POST", headers: { origin: "https://aipitch.test", "content-type": "application/json",
    ...(opts.token === "" ? {} : { authorization: `Bearer ${opts.token ?? "good-token"}` }) }, body: JSON.stringify(body) }))
    .then(async (r: Response) => ({ status: r.status, body: await r.json(), svc, me, stripe }));
}

Deno.test("admin-tax-location: admin with MFA creates the location in Stripe and saves it via the service-role function", async () => {
  const r = await taxCall();
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.location_id, "taxloc_new1");
  const addr = { line1: "1 City Hall Sq", city: "Boston", state: "MA", postal_code: "02201", country: "US" };
  assertEquals(r.stripe.taxLocations[0].address, addr);
  assertEquals(r.stripe.taxLocations[0].description, "Sandbox Hall");
  assertMatch(r.stripe.taxLocations[0].key, new RegExp(`^taxloc:${EVID}:[0-9a-f]{24}$`));
  assertEquals(r.svc.named("set_event_tax_location")[0], { p_event: EVID, p_location: "taxloc_new1", p_address: addr, p_livemode: false, p_actor: UID });
  // same event + address → same idempotency key (a double click can't create two locations)
  assertEquals((await taxCall()).stripe.taxLocations[0].key, r.stripe.taxLocations[0].key);
});

Deno.test("admin-tax-location: signed out, forged, non-admin, bad input, unknown event, Stripe refusal", async () => {
  for (const o of [{ token: "" }, { token: "forged" }]) {
    const r = await taxCall(o); assertEquals(r.status, 401); assertEquals(r.stripe.taxLocations.length, 0);
  }
  const na = await taxCall({ admin: false }); assertEquals(na.status, 403); assertEquals(na.stripe.taxLocations.length, 0);
  assertEquals((await taxCall({ body: { event_id: "x", line1: "a", city: "b", state: "MA", postal_code: "02201", country: "US" } })).status, 400);
  const zip = await taxCall({ body: { event_id: EVID, line1: "a", city: "b", state: "MA", postal_code: "2201", country: "US" } });
  assertEquals(zip.status, 400); assertMatch(zip.body.error, /ZIP/);
  const st = await taxCall({ body: { event_id: EVID, line1: "a", city: "b", state: "Massachusetts", postal_code: "02201", country: "US" } });
  assertEquals(st.status, 400); assertMatch(st.body.error, /two-letter state/);
  const missing = await taxCall({ event: null }); assertEquals(missing.status, 404); assertEquals(missing.stripe.taxLocations.length, 0);
  const s = new FakeStripe(); s.fail = true;
  const bad = await taxCall({ stripe: s }); assertEquals(bad.status, 502); assertMatch(bad.body.error, /didn't accept the address: The address is not supported/);
  assertEquals(bad.svc.named("set_event_tax_location").length, 0);
  const se = await taxCall({ saveError: { message: "db down" } }); assertEquals(se.status, 500);
  assertThrows(() => venueAddress({ line1: "<script>", city: "b", state: "MA", postal_code: "02201", country: "US" }));
  assertEquals(venueAddress({ line1: " 5  Main St ", line2: "", city: "Paris", state: "", postal_code: "75001", country: "fr" }),
    { line1: "5 Main St", city: "Paris", state: "", postal_code: "75001", country: "FR" });
});

// ---------- Affiliate Program: referral attribution at checkout, sales tax for the finance report ----------
const REF = "Abc_DEF-1234567890abcdefghijklmnopqrstu";   // shape of a click token (validated again in the database)
Deno.test("create-checkout: a referral token is attached server-side with the verified caller; bad or missing tokens are not sent", async () => {
  let db = new FakeDb(); db.results.reserve_ticket = RES; db.results.affiliate_attach = "attached";
  let r = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT, ref_token: REF }, db);
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(db.named("affiliate_attach"), [{ p_token: REF, p_user: null, p_reservation: "res-1", p_application: null }]);
  // signed in: the user id comes from their own token (self-referrals are refused in the database)
  db = new FakeDb(); db.results.reserve_ticket = BC_RES;
  const res = await postAs("good-token", { event_slug: "2027-01-ai", ticket_type_id: TT, ref_token: REF, user_id: "someone-else" }, db, new FakeStripe());
  assertEquals(res.status, 200);
  assertEquals(db.named("affiliate_attach")[0].p_user, UID);
  for (const bad of ["short", "x".repeat(65), "has spaces in it but is long enough to pass ok", 12345, null]) {
    db = new FakeDb(); db.results.reserve_ticket = RES;
    r = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT, ref_token: bad }, db);
    assertEquals(r.status, 200);
    assertEquals(db.named("affiliate_attach").length, 0, String(bad));
  }
  // a failing attribution never blocks the purchase
  db = new FakeDb(); db.results.reserve_ticket = RES; db.errors.affiliate_attach = { message: "db down" };
  const quiet = console.error; console.error = () => {};
  try { r = await post(checkout, { event_slug: "2027-01-ai", ticket_type_id: TT, ref_token: REF }, db); } finally { console.error = quiet; }
  assertEquals(r.status, 200);
  assertEquals(db.named("attach_checkout_session").length, 1);
  // the price never depends on the referral
  assertEquals(db.named("reserve_ticket")[0], { p_event: "ev-1", p_type: TT });
});

Deno.test("webhook: the Stripe fee's currency and exchange rate are recorded; a failure makes Stripe retry", async () => {
  let db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" };
  let { h, fake } = hook(db);
  fake.feeFx = { currency: "usd", rate: 1.0812 };
  assertEquals((await h(await signed(completed()))).status, 200);
  assertEquals(db.named("record_payment_fee_details"), [{ p_session: "cs_test_A", p_fee_currency: "usd", p_exchange_rate: 1.0812 }]);
  db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" };
  ({ h } = hook(db));
  await h(await signed(completed()));   // fee currency unknown → nothing recorded
  assertEquals(db.named("record_payment_fee_details").length, 0);
  db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" }; db.errors.record_payment_fee_details = { message: "db down" };
  ({ h, fake } = hook(db)); fake.feeFx = { currency: "usd", rate: null };
  const quiet = console.error; console.error = () => {};
  let r: Response;
  try { r = await h(await signed(completed())); } finally { console.error = quiet; }
  assertEquals(r.status, 500);
});

Deno.test("webhook: Stripe's sales tax is recorded for the finance report; a failure makes Stripe retry", async () => {
  let db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" };
  let { h } = hook(db);
  let r = await h(await signed(completed({ total_details: { amount_discount: 0, amount_tax: 213 } })));
  assertEquals(r.status, 200);
  assertEquals(db.named("record_payment_tax"), [{ p_session: "cs_test_A", p_tax: 213 }]);
  db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" };
  ({ h } = hook(db));
  await h(await signed(completed()));   // no tax reported → nothing recorded
  assertEquals(db.named("record_payment_tax").length, 0);
  db = new FakeDb(); db.results.confirm_checkout = { result: "confirmed" }; db.errors.record_payment_tax = { message: "db down" };
  ({ h } = hook(db));
  const quiet = console.error; console.error = () => {};
  try { r = await h(await signed(completed({ total_details: { amount_discount: 0, amount_tax: 213 } }))); } finally { console.error = quiet; }
  assertEquals(r.status, 500);
});
