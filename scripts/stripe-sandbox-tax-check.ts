// Stripe sandbox check for Stripe Tax on event admission (TEST keys only: realStripe() refuses live keys).
// Runs the app's own code: creates a performance location (createTaxLocation), creates ticket, presenter and VIP
// Checkout Sessions with checkoutParams()/vipCheckoutParams(), reads the ticket session's computed tax and checks
// that taxability_reason isn't "not_collecting", then expires every session it created. Nothing is paid or charged.
//
//   STRIPE_SECRET_KEY=sk_test_... deno run --allow-net --allow-env --allow-read scripts/stripe-sandbox-tax-check.ts
//
// The address below is a sandbox test location (Boston City Hall), not an event venue.
import Stripe from "npm:stripe@23.2.0";
import { checkoutParams, INTEGRATION_ID, realStripe, TAX, vipCheckoutParams } from "../supabase/functions/_shared/stripe.ts";

const key = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const app = realStripe();                                     // throws unless the key is a test key
const sdk = new Stripe(key, { apiVersion: "2026-11-18.endive", httpClient: Stripe.createFetchHttpClient() });
const run = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;   // unique per run (idempotency keys)
let failed = false;
const fail = (m: string): never => { failed = true; throw new Error(`FAIL ${m}`); };
const ok = (m: string) => console.log(`ok   ${m}`);

const settings = await sdk.tax.settings.retrieve();
if (settings.livemode) fail("live mode");
ok(`Stripe Tax settings: status=${settings.status}, default tax_behavior=${settings.defaults.tax_behavior}`);
const regs = await sdk.tax.registrations.list({ status: "active" });
ok(`active registrations: ${regs.data.map(r => `${r.country}${r.country_options.us?.state ? "-" + r.country_options.us.state : ""} ${r.country_options.us?.type ?? ""}`).join(", ") || "none"}`);

// 1. performance location (same request → same location: idempotency key per address)
const loc = await app.createTaxLocation({ line1: "1 City Hall Sq", city: "Boston", state: "MA", postal_code: "02201", country: "US" },
  "Sandbox test location (not an event venue)", "sandbox-check:taxloc:boston-city-hall:v1");
if (!/^taxloc_/.test(loc.id)) fail(`tax location id ${loc.id}`);
ok(`performance location ${loc.id}`);

const created: string[] = [];
const base = { siteUrl: "https://aipitchandbeyond.com", expiresAt: new Date(Date.now() + 35 * 60_000), currency: "usd",
  taxLocationId: loc.id, cancelPath: "/events.html" };
try {
  // 2. ticket Checkout exactly as create-checkout builds it
  const ticket = await app.createCheckoutSession(checkoutParams({ ...base, kind: "ticket", reservationId: `sandbox-${run}`,
    productName: "General Admission: Sandbox tax check", description: "One ticket. Held for you while you check out.",
    priceCents: 2900, allowPromotionCodes: true, collectAttendeeName: true }), `sandbox-check:ticket:${run}`);
  created.push(ticket.id);
  const s = await sdk.checkout.sessions.retrieve(ticket.id, { expand: ["line_items.data.taxes"] });
  if (!s.automatic_tax.enabled) fail("automatic_tax not enabled on the session");
  if (s.integration_identifier !== INTEGRATION_ID.ticket) fail(`integration_identifier ${s.integration_identifier}`);
  ok(`ticket session ${s.id}: automatic_tax.status=${s.automatic_tax.status}, integration_identifier=${s.integration_identifier}`);
  ok(`amount_subtotal=${s.amount_subtotal} amount_total=${s.amount_total} amount_tax=${s.total_details?.amount_tax}`);
  // Checkout computes tax once it has the buyer's billing address (the buyer types it on the Stripe page). To read the
  // result without a browser, repeat the same ticket session for a sandbox customer who already has an address.
  const buyer = await app.createCustomer({ email: "sandbox-buyer@example.com", name: "Sandbox buyer",
    metadata: { app: "aipb-sandbox-check" } }, "sandbox-check:buyer:v1");
  await sdk.customers.update(buyer.id, { address: { line1: "100 Cambridge St", city: "Boston", state: "MA", postal_code: "02114", country: "US" } });
  const params = checkoutParams({ ...base, kind: "ticket", reservationId: `sandbox-b-${run}`,
    productName: "General Admission: Sandbox tax check", description: "One ticket. Held for you while you check out.",
    priceCents: 2900, allowPromotionCodes: true, collectAttendeeName: true }) as Record<string, unknown>;
  const withBuyer = await app.createCheckoutSession({ ...params, customer: buyer.id }, `sandbox-check:ticket-buyer:${run}`);
  created.push(withBuyer.id);
  const b = await sdk.checkout.sessions.retrieve(withBuyer.id, { expand: ["line_items.data.taxes"] });
  ok(`ticket session with buyer address ${b.id}: automatic_tax.status=${b.automatic_tax.status}, amount_total=${b.amount_total}, amount_tax=${b.total_details?.amount_tax}`);
  const li = b.line_items!.data[0];
  const taxes = (li as unknown as { taxes?: { amount: number; taxability_reason: string; rate?: { jurisdiction?: string; tax_type?: string } }[] }).taxes ?? [];
  if (!taxes.length) fail("no tax lines computed on the ticket line item");
  for (const t of taxes) ok(`ticket tax line: taxability_reason=${t.taxability_reason} amount=${t.amount} jurisdiction=${t.rate?.jurisdiction ?? "-"} type=${t.rate?.tax_type ?? "-"}`);
  if (taxes.some(t => t.taxability_reason === "not_collecting")) fail("taxability_reason is not_collecting");
  if (b.amount_total !== 2900) fail(`listed price changed: amount_total ${b.amount_total} (tax_behavior ${TAX.behavior})`);
  ok("ticket: taxability_reason is not 'not_collecting'; buyer pays the listed price");

  // 3. presenter Checkout: same tax settings
  const pres = await app.createCheckoutSession(checkoutParams({ ...base, kind: "presenter", reservationId: `sandbox-p-${run}`,
    applicationId: "sandbox", productName: "Startup presenter: Sandbox tax check", description: "Presenter slot",
    priceCents: 5900, customerEmail: "sandbox-presenter@example.com", allowPromotionCodes: false, collectAttendeeName: false }),
    `sandbox-check:presenter:${run}`);
  created.push(pres.id);
  const p = await sdk.checkout.sessions.retrieve(pres.id, { expand: ["line_items.data.taxes"] });
  if (!p.automatic_tax.enabled || p.integration_identifier !== INTEGRATION_ID.presenter) fail("presenter session settings");
  ok(`presenter session ${p.id}: automatic_tax=${p.automatic_tax.enabled}, integration_identifier=${p.integration_identifier}`);

  // 4. VIP subscription Checkout: accepted with automatic_tax + customer_update (tax is computed once the member enters an address)
  const cus = await app.createCustomer({ email: "sandbox-vip@example.com", name: "Sandbox VIP check", metadata: { app: "aipb-sandbox-check" } },
    "sandbox-check:vip-customer:v1");
  const vip = await app.createCheckoutSession(vipCheckoutParams({ userId: "00000000-0000-0000-0000-000000000000", customerId: cus.id,
    priceCents: 499, currency: "usd", siteUrl: base.siteUrl, trialEnd: null, firstChargeLabel: "today" }), `sandbox-check:vip:${run}`);
  created.push(vip.id);
  const v = await sdk.checkout.sessions.retrieve(vip.id);
  // customer_update is a create-only setting (not returned on the session): Stripe accepting the session is the check.
  if (!v.automatic_tax.enabled || v.integration_identifier !== INTEGRATION_ID.vip) fail("VIP session tax settings");
  ok(`VIP session ${v.id}: accepted with customer_update.address=auto; automatic_tax=${v.automatic_tax.enabled} (${v.automatic_tax.status}), integration_identifier=${v.integration_identifier}`);
} catch (e) {
  console.error(failed ? (e as Error).message : e);
  failed = true;
} finally {
  for (const id of created) await sdk.checkout.sessions.expire(id).catch(e => console.error(`could not expire ${id}: ${e.message}`));
  if (created.length) ok(`expired ${created.length} sandbox session(s); nothing was paid`);
}
if (failed) Deno.exit(1);
console.log("STRIPE SANDBOX TAX CHECK PASSED");
