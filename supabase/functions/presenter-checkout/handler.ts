// POST { token } → { ok, url }. Creates a fresh Checkout session for an approved presenter until the deadline.
import { type FormSpec } from "../_shared/form.ts";
import { Invalid, text } from "../_shared/validate.ts";
import { checkoutParams, sessionExpiry } from "../_shared/stripe.ts";

export const REASONS: Record<string, string> = {
  paid: "This presenter fee has already been paid. Check your email for your ticket.",
  expired: "The payment deadline for this slot has passed. Reply to your approval email and we'll let you know if a slot is still available.",
  not_found: "This payment link isn't valid. Check you copied the whole link from the email.",
  not_ready: "Presenter payment for this event isn't available yet. Please try again later or reply to your approval email.",
};

const validate = (b: Record<string, unknown>) => {
  const token = text(b, "token", "the payment link", 64)!;
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) throw new Invalid(REASONS.not_found);
  return { token };
};

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "presenter_checkout",
  rate: { max: 10, windowSeconds: 3600 },
  validate,
  async save(d, db, deps) {
    const stripe = deps.stripe();
    const { data: p, error } = await db.rpc("begin_presenter_checkout", { p_token: d.token });
    if (error) throw error;
    if (!p.ok) throw new Invalid(REASONS[p.reason] ?? REASONS.not_found);
    // Stripe Tax needs the venue's performance location (Admin → Event → Stripe Tax location).
    const { data: taxLocationId, error: taxErr } = await db.rpc("checkout_tax_location", { p_reservation: p.reservation_id });
    if (taxErr) throw taxErr;
    if (!taxLocationId) {
      console.error(`presenter-checkout: reservation ${p.reservation_id} has no Stripe Tax performance location`);
      throw new Invalid(REASONS.not_ready);
    }
    const session = await stripe.createCheckoutSession(checkoutParams({
      kind: "presenter", reservationId: p.reservation_id, applicationId: p.application_id,
      productName: `Startup presenter: ${p.event_label}`, description: `Presenter slot for ${p.startup_name}`,
      priceCents: p.price_cents, currency: p.currency, siteUrl: deps.env("SITE_URL") ?? "",
      expiresAt: sessionExpiry(new Date(p.deadline)), customerEmail: p.email,
      cancelPath: `/presenter-pay.html?p=${encodeURIComponent(d.token)}`,
      allowPromotionCodes: false, collectAttendeeName: false, taxLocationId,
    }), `presenter:${p.reservation_id}:${Math.floor(Date.now() / 600_000)}`);   // a new session at most every 10 min
    const { error: attachErr } = await db.rpc("attach_checkout_session", { p_reservation: p.reservation_id, p_session: session.id, p_email: p.email });
    if (attachErr) throw attachErr;
    return { response: { url: session.url } };
  },
};
