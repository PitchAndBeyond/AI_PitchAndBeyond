// POST { event_slug, ticket_type_id, ref_token?, website (honeypot), turnstile_token? } → { ok, url, vip }
// Price, availability and sales window come from the database. One ticket per checkout.
// VIP price: automatic for a signed-in member with access. The caller is identified from their OWN access token
// (Authorization header), and apply_vip_price() re-checks membership in the database. Nothing in the request body
// (price, member flag, email) is ever used for pricing.
import { attachReferral, type FormSpec, refToken } from "../_shared/form.ts";
import { Invalid, text } from "../_shared/validate.ts";
import { checkoutParams, sessionExpiry } from "../_shared/stripe.ts";
import { callerId, userDbFromEnv } from "../_shared/auth.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const REASONS: Record<string, string> = {
  sold_out: "Sorry, this event just sold out. Join the waitlist to hear if seats open up.",
  not_open: "Tickets for this event aren't on sale yet. Join the waitlist to hear when they are.",
  closed: "Ticket sales for this event have closed.",
  not_found: "That ticket isn't available. Refresh the page and try again.",
};

const validate = (b: Record<string, unknown>) => {
  const slug = text(b, "event_slug", "an event", 120)!;
  const tt = text(b, "ticket_type_id", "a ticket", 40)!;
  if (!UUID.test(tt)) throw new Invalid(REASONS.not_found);
  return { slug, ticketTypeId: tt, ref: refToken(b) };
};

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "checkout",
  rate: { max: 10, windowSeconds: 3600 },
  validate,
  async save(d, db, deps, req) {
    const stripe = deps.stripe();   // fails fast (503) if payments aren't configured
    const site = deps.env("SITE_URL") ?? "";
    const { data: ev } = await db.from("events").select("id, is_published, stripe_tax_location_id").eq("slug", d.slug).maybeSingle();
    if (!ev?.is_published) throw new Invalid(REASONS.not_found);
    // Stripe Tax needs the venue's performance location; without it no ticket is sold (event_sales_readiness lists it).
    if (!ev.stripe_tax_location_id) {
      console.error(`create-checkout: event ${ev.id} has no Stripe Tax performance location`);
      throw new Invalid(REASONS.not_open);
    }
    const { data: r, error } = await db.rpc("reserve_ticket", { p_event: ev.id, p_type: d.ticketTypeId });
    if (error) throw error;
    if (!r.ok) throw new Invalid(REASONS[r.reason] ?? REASONS.not_found);
    // Signed in? Let the database decide the VIP price (falls back to the standard price for everyone else).
    const caller = req ? await callerId(req, deps.userDb ?? userDbFromEnv).catch(() => null) : null;
    let vip: { applied: boolean; price_cents?: number; email?: string } = { applied: false };
    if (caller) {
      const { data: v, error: vErr } = await db.rpc("apply_vip_price", { p_reservation: r.reservation_id, p_user: caller.id });
      if (vErr) { await db.rpc("release_reservation", { p_reservation: r.reservation_id }); throw vErr; }
      if (v?.applied) vip = v;
    }
    // Affiliate referral (validated in the database: real click, within 15 days, active affiliate, not their own purchase).
    await attachReferral(db, d.ref, { reservation: r.reservation_id }, caller?.id ?? null);
    const priceCents = vip.applied ? vip.price_cents! : r.price_cents;
    // Stripe needs ≥30 min; sessionExpiry() asks for 31. The hold is then extended past it (below).
    const expiresAt = sessionExpiry(new Date(Date.now() + r.hold_minutes * 60_000));
    try {
      const session = await stripe.createCheckoutSession(checkoutParams({
        kind: "ticket", reservationId: r.reservation_id, productName: `${r.ticket_name}: ${r.event_label}`,
        description: vip.applied ? "One VIP member ticket for your own admission. Held for you while you check out."
          : "One ticket. Held for you while you check out.", priceCents, currency: r.currency,
        siteUrl: site, expiresAt,
        cancelPath: `/checkout-cancel.html?e=${encodeURIComponent(r.event_slug)}`,
        // VIP: the member's verified email is fixed in Stripe, and promotion codes can't be stacked on the VIP price.
        allowPromotionCodes: !vip.applied, collectAttendeeName: true, customerEmail: vip.applied ? vip.email : undefined,
        taxLocationId: ev.stripe_tax_location_id,
      }), `checkout:${r.reservation_id}`);
      const { error: attachErr } = await db.rpc("attach_checkout_session", { p_reservation: r.reservation_id, p_session: session.id,
        ...(vip.applied ? { p_email: vip.email } : {}) });
      if (attachErr) throw attachErr;
      // Keep the seat held until the Stripe page itself expires (+2 min), so nobody pays after their hold lapsed.
      const { error: extErr } = await db.rpc("extend_hold_to_session", { p_reservation: r.reservation_id, p_session_expires: expiresAt.toISOString() });
      if (extErr) console.error("extend_hold_to_session failed; the late-payment safety net still applies", extErr);
      return { response: { url: session.url, vip: vip.applied } };
    } catch (e) {
      await db.rpc("release_reservation", { p_reservation: r.reservation_id });   // give the seat back
      throw e;
    }
  },
};
