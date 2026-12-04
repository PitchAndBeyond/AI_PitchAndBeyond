// Thin, testable wrapper around the Stripe SDK. Test mode only unless ALLOW_LIVE_PAYMENTS=true is set
// deliberately (see SETUP.md "Switching to live mode").
import Stripe from "npm:stripe@17.7.0";

export interface StripeApi {
  createCheckoutSession(params: Record<string, unknown>, idempotencyKey: string): Promise<{ id: string; url: string | null }>;
  // Payment intent with latest_charge.balance_transaction expanded (for the Stripe fee).
  getPaymentDetails(paymentIntentId: string): Promise<{ chargeId: string | null; feeCents: number | null }>;
  refund(paymentIntentId: string, idempotencyKey: string, metadata: Record<string, string>): Promise<{ id: string }>;
  verifyWebhook(rawBody: string, signature: string): Promise<StripeEvent>;
  // VIP membership
  createCustomer(params: { email: string; name?: string; metadata: Record<string, string> }, idempotencyKey: string): Promise<{ id: string }>;
  createPortalSession(customer: string, returnUrl: string): Promise<{ url: string }>;
  // Cancelling twice is harmless (Stripe redelivers events; an already cancelled subscription is left alone).
  cancelSubscription(subscriptionId: string): Promise<void>;
  // Refunds the subscription's latest paid invoice unless it is already refunded; null when there is nothing to refund.
  refundLatestSubscriptionPayment(subscriptionId: string, idempotencyKey: string): Promise<{ id: string } | null>;
}
export interface StripeEvent { id: string; type: string; livemode: boolean; data: { object: Record<string, any> } }

export class PaymentsNotConfigured extends Error {}

export function assertTestModeKey(key: string | undefined, allowLive: string | undefined) {
  if (!key) throw new PaymentsNotConfigured("STRIPE_SECRET_KEY is not set");
  const live = /^(sk|rk)_live_/.test(key);
  if (live && allowLive !== "true") throw new PaymentsNotConfigured("Live Stripe key refused: this stage runs in test mode only");
  if (!live && !/^(sk|rk)_test_/.test(key)) throw new PaymentsNotConfigured("STRIPE_SECRET_KEY doesn't look like a Stripe secret key");
}

export function realStripe(env: (k: string) => string | undefined = k => Deno.env.get(k)): StripeApi {
  const key = env("STRIPE_SECRET_KEY");
  assertTestModeKey(key, env("ALLOW_LIVE_PAYMENTS"));
  const stripe = new Stripe(key!, { apiVersion: "2024-12-18.acacia" as Stripe.LatestApiVersion, httpClient: Stripe.createFetchHttpClient() });
  const crypto = Stripe.createSubtleCryptoProvider();
  return {
    async createCheckoutSession(params, idempotencyKey) {
      const s = await stripe.checkout.sessions.create(params as Stripe.Checkout.SessionCreateParams, { idempotencyKey });
      return { id: s.id, url: s.url };
    },
    async getPaymentDetails(pi) {
      const p = await stripe.paymentIntents.retrieve(pi, { expand: ["latest_charge.balance_transaction"] });
      const charge = p.latest_charge as Stripe.Charge | null;
      const bt = charge?.balance_transaction as Stripe.BalanceTransaction | null | undefined;
      return { chargeId: charge?.id ?? null, feeCents: bt && typeof bt === "object" ? bt.fee : null };
    },
    async refund(pi, idempotencyKey, metadata) {
      const r = await stripe.refunds.create({ payment_intent: pi, reason: "requested_by_customer", metadata }, { idempotencyKey });
      return { id: r.id };
    },
    async createCustomer(params, idempotencyKey) {
      const c = await stripe.customers.create(params, { idempotencyKey });
      return { id: c.id };
    },
    async createPortalSession(customer, returnUrl) {
      const p = await stripe.billingPortal.sessions.create({ customer, return_url: returnUrl });
      return { url: p.url };
    },
    async cancelSubscription(id) {
      const sub = await stripe.subscriptions.retrieve(id);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") return;
      await stripe.subscriptions.cancel(id);
    },
    async refundLatestSubscriptionPayment(id, idempotencyKey) {
      const sub = await stripe.subscriptions.retrieve(id, { expand: ["latest_invoice.payment_intent.latest_charge"] });
      const inv = sub.latest_invoice as (Stripe.Invoice & { payment_intent?: Stripe.PaymentIntent | string | null }) | null;
      if (!inv || typeof inv !== "object" || inv.status !== "paid" || !inv.amount_paid) return null;
      const pi = inv.payment_intent;
      if (!pi || typeof pi !== "object") return null;
      const charge = pi.latest_charge as Stripe.Charge | string | null;
      if (charge && typeof charge === "object" && (charge.refunded || charge.amount_refunded >= charge.amount)) return null;
      const r = await stripe.refunds.create({ payment_intent: pi.id, reason: "duplicate",
        metadata: { app: "aipb", reason: "duplicate_subscription", subscription: id } }, { idempotencyKey });
      return { id: r.id };
    },
    async verifyWebhook(raw, sig) {
      const secret = env("STRIPE_WEBHOOK_SECRET");
      if (!secret) throw new PaymentsNotConfigured("STRIPE_WEBHOOK_SECRET is not set");
      return await stripe.webhooks.constructEventAsync(raw, sig, secret, undefined, crypto) as unknown as StripeEvent;
    },
  };
}

// Shared Checkout settings. The price always comes from the database (unit_amount), never from the browser.
export function checkoutParams(o: {
  kind: "ticket" | "presenter"; reservationId: string; applicationId?: string; productName: string; description: string;
  priceCents: number; currency: string; siteUrl: string; expiresAt: Date; customerEmail?: string; cancelPath: string;
  allowPromotionCodes: boolean; collectAttendeeName: boolean;
}): Record<string, unknown> {
  const site = o.siteUrl.replace(/\/+$/, "");
  const metadata: Record<string, string> = { app: "aipb", kind: o.kind, reservation_id: o.reservationId,
    ...(o.applicationId ? { application_id: o.applicationId } : {}) };
  return {
    mode: "payment",
    line_items: [{ quantity: 1, price_data: { currency: o.currency, unit_amount: o.priceCents,
      product_data: { name: o.productName.slice(0, 250), description: o.description.slice(0, 500) } } }],
    allow_promotion_codes: o.allowPromotionCodes,
    ...(o.collectAttendeeName ? { custom_fields: [{ key: "attendee_name", type: "text",
      label: { type: "custom", custom: "Attendee full name" }, text: { minimum_length: 2, maximum_length: 120 } }] } : {}),
    custom_text: { submit: { message: `By paying you agree to our [Terms of Service](${site}/terms.html) and [Refund Policy](${site}/refunds.html).` } },
    ...(o.customerEmail ? { customer_email: o.customerEmail } : {}),
    client_reference_id: o.reservationId,
    metadata,
    payment_intent_data: { metadata, description: o.productName.slice(0, 250) },
    expires_at: Math.floor(o.expiresAt.getTime() / 1000),
    success_url: `${site}/checkout-success.html?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}${o.cancelPath}`,
  };
}

// Stripe requires a session to stay open 30 minutes to 24 hours.
export function sessionExpiry(wanted: Date, now = new Date()): Date {
  const min = now.getTime() + 31 * 60_000, max = now.getTime() + 23.5 * 3_600_000;
  return new Date(Math.min(Math.max(wanted.getTime(), min), max));
}

// VIP membership subscription Checkout. Price from the database; first charge on the complimentary end date when
// subscribing during the promotion (trial_end), otherwise immediately. Explicit authorization text above the button.
export function vipCheckoutParams(o: {
  userId: string; customerId: string; priceCents: number; currency: string; siteUrl: string;
  trialEnd: Date | null; firstChargeLabel: string;
}): Record<string, unknown> {
  const site = o.siteUrl.replace(/\/+$/, "");
  const metadata = { app: "aipb", kind: "vip", user_id: o.userId };
  const price = (o.priceCents / 100).toFixed(2);
  return {
    mode: "subscription",
    customer: o.customerId,
    line_items: [{ quantity: 1, price_data: { currency: o.currency, unit_amount: o.priceCents, recurring: { interval: "month" },
      product_data: { name: "AI Pitch & Beyond VIP Club (Beyond Network)" } } }],
    subscription_data: { metadata, ...(o.trialEnd ? { trial_end: Math.floor(o.trialEnd.getTime() / 1000) } : {}) },
    payment_method_collection: "always",
    custom_text: { submit: { message:
      `By subscribing you authorize AI Pitch & Beyond to charge $${price} per month, starting ${o.firstChargeLabel}, until you cancel. ` +
      `Cancel anytime from your dashboard. [Membership Terms](${site}/membership-terms.html) · [Terms of Service](${site}/terms.html)` } },
    client_reference_id: o.userId,
    metadata,
    success_url: `${site}/dashboard.html?vip=subscribed`,
    cancel_url: `${site}/dashboard.html?vip=checkout-cancelled`,
  };
}
