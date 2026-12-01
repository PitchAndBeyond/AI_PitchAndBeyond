// POST { event_slug, ticket_type_id, website (honeypot), turnstile_token? } → { ok, url }
// Price, availability and sales window come from the database. One ticket per checkout.
import { type FormSpec } from "../_shared/form.ts";
import { Invalid, text } from "../_shared/validate.ts";
import { checkoutParams, sessionExpiry } from "../_shared/stripe.ts";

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
  return { slug, ticketTypeId: tt };
};

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "checkout",
  rate: { max: 10, windowSeconds: 3600 },
  validate,
  async save(d, db, deps) {
    const stripe = deps.stripe();   // fails fast (503) if payments aren't configured
    const site = deps.env("SITE_URL") ?? "";
    const { data: ev } = await db.from("events").select("id, is_published").eq("slug", d.slug).maybeSingle();
    if (!ev?.is_published) throw new Invalid(REASONS.not_found);
    const { data: r, error } = await db.rpc("reserve_ticket", { p_event: ev.id, p_type: d.ticketTypeId });
    if (error) throw error;
    if (!r.ok) throw new Invalid(REASONS[r.reason] ?? REASONS.not_found);
    // Stripe needs ≥30 min; sessionExpiry() asks for 31. The hold is then extended past it (below).
    const expiresAt = sessionExpiry(new Date(Date.now() + r.hold_minutes * 60_000));
    try {
      const session = await stripe.createCheckoutSession(checkoutParams({
        kind: "ticket", reservationId: r.reservation_id, productName: `${r.ticket_name}: ${r.event_label}`,
        description: "One ticket. Held for you while you check out.", priceCents: r.price_cents, currency: r.currency,
        siteUrl: site, expiresAt,
        cancelPath: `/checkout-cancel.html?e=${encodeURIComponent(r.event_slug)}`,
        allowPromotionCodes: true, collectAttendeeName: true,
      }), `checkout:${r.reservation_id}`);
      const { error: attachErr } = await db.rpc("attach_checkout_session", { p_reservation: r.reservation_id, p_session: session.id });
      if (attachErr) throw attachErr;
      // Keep the seat held until the Stripe page itself expires (+2 min), so nobody pays after their hold lapsed.
      const { error: extErr } = await db.rpc("extend_hold_to_session", { p_reservation: r.reservation_id, p_session_expires: expiresAt.toISOString() });
      if (extErr) console.error("extend_hold_to_session failed; the late-payment safety net still applies", extErr);
      return { response: { url: session.url } };
    } catch (e) {
      await db.rpc("release_reservation", { p_reservation: r.reservation_id });   // give the seat back
      throw e;
    }
  },
};
