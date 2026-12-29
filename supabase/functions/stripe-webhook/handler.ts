// Stripe webhook. Verifies the signature against the RAW body, records every event id (duplicates ignored),
// and is the ONLY place a ticket gets confirmed. Answers non-2xx when it can't finish so Stripe retries
// (that also covers events arriving before the data they refer to).
import { admin } from "../_shared/http.ts";
import { type PaymentDetails, realStripe, type StripeApi, type StripeEvent } from "../_shared/stripe.ts";
import type { Db } from "../_shared/form.ts";

export interface WebhookDeps { db: () => Db; stripe: () => StripeApi }
export const defaultWebhookDeps: WebhookDeps = { db: admin, stripe: () => realStripe() };

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function rpc(db: Db, fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message ?? JSON.stringify(error)}`);
  return data;
}

const ours = (o: Record<string, any>) => o?.metadata?.app === "aipb";

async function confirmSession(db: Db, stripe: StripeApi, s: Record<string, any>, livemode: boolean) {
  const pi: string | null = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? null;
  const details: PaymentDetails = pi ? await stripe.getPaymentDetails(pi) : { chargeId: null, feeCents: null };
  const name = (s.custom_fields ?? []).find((f: any) => f.key === "attendee_name")?.text?.value ?? s.customer_details?.name ?? null;
  const args = {
    p_session: s.id, p_payment_intent: pi, p_charge: details.chargeId, p_amount_total: s.amount_total ?? 0,
    p_discount: s.total_details?.amount_discount ?? 0, p_fee: details.feeCents, p_currency: s.currency ?? "usd",
    p_email: s.customer_details?.email ?? s.customer_email ?? null, p_name: name, p_livemode: livemode,
  };
  let r = await rpc(db, "confirm_checkout", args);
  if (r.result === "unknown" && s.metadata?.reservation_id) {
    // The session was created but attaching it failed: attach now from Stripe's metadata, then retry once.
    await rpc(db, "attach_checkout_session", { p_reservation: s.metadata.reservation_id, p_session: s.id, p_email: args.p_email });
    r = await rpc(db, "confirm_checkout", args);
  }
  if (r.result === "unknown") throw new Error(`No payment record for session ${s.id}`);
  // Sales tax Stripe collected, for the event finance report (prices are tax-inclusive).
  if (["confirmed", "already"].includes(r.result) && typeof s.total_details?.amount_tax === "number") {
    await rpc(db, "record_payment_tax", { p_session: s.id, p_tax: s.total_details.amount_tax });
  }
  // The fee's currency and Stripe's exchange rate, so partner figures can convert the fee into the event's currency.
  if (["confirmed", "already"].includes(r.result) && details.feeCurrency) {
    await rpc(db, "record_payment_fee_details", { p_session: s.id, p_fee_currency: details.feeCurrency,
      p_exchange_rate: details.exchangeRate ?? null });
  }
  if (r.result === "refund_required") {
    if ((s.amount_total ?? 0) > 0 && pi) {
      const refund = await stripe.refund(pi, `autorefund:${s.id}`, { app: "aipb", reason: r.reason ?? "late_payment" });
      await rpc(db, "record_auto_refund", { p_session: s.id, p_refund_id: refund.id });
    } else {
      await rpc(db, "record_auto_refund", { p_session: s.id, p_refund_id: "none" });
    }
  }
  return r.result as string;
}

// ---------- VIP membership subscriptions ----------
// Field locations differ between Stripe API versions (the endpoint's version is chosen in the Stripe dashboard),
// so read both the classic and the newer shapes.
const periodEnd = (sub: Record<string, any>): string | null => {
  const t = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return t ? new Date(t * 1000).toISOString() : null;
};
const invoiceSub = (inv: Record<string, any>): string | null =>
  (typeof inv.subscription === "string" ? inv.subscription : inv.subscription?.id) ??
  inv.parent?.subscription_details?.subscription ?? null;
const invoiceIsOurs = (inv: Record<string, any>) =>
  inv.subscription_details?.metadata?.app === "aipb" || inv.parent?.subscription_details?.metadata?.app === "aipb" ||
  (inv.lines?.data ?? []).some((l: any) => l.metadata?.app === "aipb");

// A member who deleted their account: nothing to update, so the event is acknowledged instead of retried for days.
async function memberDeleted(db: Db, userId: unknown): Promise<boolean> {
  if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)) return false;
  return (await rpc(db, "vip_user_deleted", { p_user: userId })) === true;
}
const invoiceUser = (inv: Record<string, any>) =>
  inv.subscription_details?.metadata?.user_id ?? inv.parent?.subscription_details?.metadata?.user_id ?? null;

async function applySubscription(db: Db, stripe: StripeApi, sub: Record<string, any>, eventCreated: number) {
  const r = await rpc(db, "vip_apply_subscription", {
    p_user: sub.metadata?.user_id ?? null, p_customer: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    p_subscription: sub.id, p_status: sub.status, p_period_end: periodEnd(sub),
    p_cancel_at_period_end: !!sub.cancel_at_period_end, p_event_at: new Date(eventCreated * 1000).toISOString(),
  });
  if (r.result === "unknown_member") {
    if (await memberDeleted(db, sub.metadata?.user_id)) {
      // The account is gone: stop future billing (the member can no longer cancel it themselves).
      if (!["canceled", "incomplete_expired"].includes(sub.status)) await stripe.cancelSubscription(sub.id);
      return "deleted_member";
    }
    throw new Error(`No VIP membership for subscription ${sub.id} yet`);   // retry later
  }
  if (r.result === "duplicate") {
    // Never bill a member twice: the existing subscription is kept, the duplicate is cancelled and its payment refunded.
    await stripe.refundLatestSubscriptionPayment(sub.id, `dupsub-refund:${sub.id}`);
    await stripe.cancelSubscription(sub.id);
    return "duplicate_cancelled";
  }
  return r.result as string;
}

export async function handleEvent(event: StripeEvent, db: Db, stripe: StripeApi): Promise<string> {
  const o = event.data.object;
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return o.metadata?.app === "aipb" && o.metadata?.kind === "vip" ? await applySubscription(db, stripe, o, (event as any).created ?? 0) : "ignored";
    case "invoice.paid":
    case "invoice.payment_failed": {
      if (!invoiceIsOurs(o)) return "ignored";
      const r = await rpc(db, "vip_record_invoice", { p_invoice: o.id, p_subscription: invoiceSub(o),
        p_customer: typeof o.customer === "string" ? o.customer : o.customer?.id, p_amount_paid: o.amount_paid ?? 0,
        p_currency: o.currency ?? "usd", p_status: event.type === "invoice.paid" ? "paid" : "failed",
        p_period_start: o.period_start ? new Date(o.period_start * 1000).toISOString() : null,
        p_period_end: o.period_end ? new Date(o.period_end * 1000).toISOString() : null });
      if (r.result === "unknown_member") {
        if (await memberDeleted(db, invoiceUser(o))) return "deleted_member";
        throw new Error(`No VIP membership for invoice ${o.id} yet`);
      }
      return r.result;
    }
    case "checkout.session.completed":
      if (!ours(o)) return "ignored";
      if (o.mode === "subscription") return "subscription_checkout";   // state arrives via customer.subscription.*
      if (o.payment_status === "unpaid") {   // async payment method: money not received yet
        return (await rpc(db, "mark_checkout_processing", { p_session: o.id,
          p_payment_intent: typeof o.payment_intent === "string" ? o.payment_intent : null,
          p_email: o.customer_details?.email ?? null })).result;
      }
      return await confirmSession(db, stripe, o, event.livemode);
    case "checkout.session.async_payment_succeeded":
      return ours(o) ? await confirmSession(db, stripe, o, event.livemode) : "ignored";
    case "checkout.session.async_payment_failed":
      return ours(o) ? (await rpc(db, "fail_checkout", { p_session: o.id, p_status: "failed" })).result : "ignored";
    case "checkout.session.expired":
      return ours(o) ? (await rpc(db, "fail_checkout", { p_session: o.id, p_status: "expired" })).result : "ignored";
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      // Every dispute on the account is recorded (admin-only); it is linked to a ticket payment when one matches.
      const r = await rpc(db, "record_dispute", { p_dispute: o.id,
        p_charge: typeof o.charge === "string" ? o.charge : o.charge?.id ?? null,
        p_payment_intent: typeof o.payment_intent === "string" ? o.payment_intent : o.payment_intent?.id ?? null,
        p_amount: o.amount ?? 0, p_currency: o.currency ?? "usd", p_reason: o.reason ?? null, p_status: o.status ?? "unknown",
        p_livemode: event.livemode });
      // Dispute fees (and their reversal when won) are in the dispute's balance transactions: kept for partner figures.
      const bts = Array.isArray(o.balance_transactions) ? o.balance_transactions.filter((b: any) => b && typeof b === "object") : [];
      if (bts.length) {
        await rpc(db, "record_dispute_fee", { p_dispute: o.id,
          p_fee: bts.reduce((n: number, b: any) => n + (Number.isInteger(b.fee) ? b.fee : 0), 0),
          p_fee_currency: bts[0].currency ?? null, p_exchange_rate: bts[0].exchange_rate ?? null });
      }
      return `dispute_${r.result}`;
    }
    case "charge.refunded": {
      if (!ours(o)) {
        // VIP membership payments are invoice charges without our metadata: record refunds made in the Stripe dashboard.
        // Endpoints on API 2025-03-31.basil or later (e.g. 2026-12-16.endive) send charges without `invoice`:
        // find it through the invoice's payments instead.
        const pi = typeof o.payment_intent === "string" ? o.payment_intent : o.payment_intent?.id;
        const inv = (typeof o.invoice === "string" ? o.invoice : o.invoice?.id) ?? (pi ? await stripe.invoiceForPaymentIntent(pi) : null);
        if (!inv) return "ignored";
        const r = await rpc(db, "vip_record_invoice_refund", { p_invoice: inv, p_amount_refunded: o.amount_refunded ?? 0 });
        return r.result === "recorded" ? "vip_refund_recorded" : "ignored";
      }
      const r = await rpc(db, "record_refund", { p_payment_intent: o.payment_intent, p_charge: o.id, p_amount_refunded: o.amount_refunded });
      if (r.result === "unknown") throw new Error(`No payment for ${o.payment_intent} yet`);   // retry later
      return r.result;
    }
    default:
      return "ignored";
  }
}

export function webhookHandler(deps: WebhookDeps = defaultWebhookDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
    const raw = await req.text();                       // must be the exact bytes Stripe signed
    const sig = req.headers.get("stripe-signature") ?? "";
    let stripe: StripeApi, event: StripeEvent;
    try {
      stripe = deps.stripe();
      event = await stripe.verifyWebhook(raw, sig);
    } catch (e) {
      console.error("webhook rejected", String(e));
      return reply({ error: "Invalid signature" }, 400);
    }
    const db = deps.db();
    const fresh = await rpc(db, "webhook_begin", { p_id: event.id, p_type: event.type, p_livemode: event.livemode });
    if (!fresh) return reply({ received: true, duplicate: true });
    try {
      const result = await handleEvent(event, db, stripe);
      await rpc(db, "webhook_finish", { p_id: event.id });
      return reply({ received: true, result });
    } catch (e) {
      console.error(`webhook ${event.type} ${event.id} failed`, String(e));
      await db.rpc("webhook_finish", { p_id: event.id, p_error: String(e) });
      return reply({ error: "Processing failed; Stripe will retry" }, 500);
    }
  };
}
