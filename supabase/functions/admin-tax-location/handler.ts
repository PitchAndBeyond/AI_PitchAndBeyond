// Admin only: create the Stripe Tax performance location (taxloc_…) for an event's venue, with the app's own Stripe
// key, and save it on the event. Ticket and presenter Checkout send it on the line item so admission tax follows
// where the event takes place. The caller must be an admin with MFA (is_admin() checked with their own token);
// the event is updated by set_event_tax_location() (service role only), which writes the audit log.
import { admin, cors, json } from "../_shared/http.ts";
import { callerId, type UserDb, userDbFromEnv } from "../_shared/auth.ts";
import { PaymentsNotConfigured, realStripe, type StripeApi, type TaxAddress } from "../_shared/stripe.ts";
import type { Db } from "../_shared/form.ts";

export interface TaxLocationDeps { db: () => Db; userDb: UserDb; stripe: () => StripeApi; testMode: () => boolean }
export const defaultTaxLocationDeps: TaxLocationDeps = {
  db: admin, userDb: userDbFromEnv, stripe: () => realStripe(),
  testMode: () => !/^(sk|rk)_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") ?? ""),
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class BadAddress extends Error {}
const str = (b: Record<string, unknown>, k: string, label: string, max: number, required = true) => {
  const v = typeof b[k] === "string" ? (b[k] as string).trim().replace(/\s+/g, " ") : "";
  if (!v && required) throw new BadAddress(`Enter the venue's ${label}.`);
  if (v.length > max || /[<>\u0000-\u001f]/.test(v)) throw new BadAddress(`Check the venue's ${label}.`);
  return v;
};
// Venue address in the format Stripe Tax expects (US: two-letter state and ZIP code).
export function venueAddress(b: Record<string, unknown>): TaxAddress {
  const country = str(b, "country", "country", 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new BadAddress("Choose the venue's country (two-letter code, e.g. US).");
  const a: TaxAddress = { line1: str(b, "line1", "street address", 200), line2: str(b, "line2", "address line 2", 200, false),
    city: str(b, "city", "city", 100), state: str(b, "state", "state", 60, country === "US").toUpperCase(),
    postal_code: str(b, "postal_code", "postal code", 20).toUpperCase(), country };
  if (country === "US" && !/^[A-Z]{2}$/.test(a.state)) throw new BadAddress("Use the two-letter state code, e.g. MA.");
  if (country === "US" && !/^\d{5}(-\d{4})?$/.test(a.postal_code)) throw new BadAddress("Enter a 5-digit ZIP code.");
  if (!a.line2) delete a.line2;
  return a;
}

export function taxLocationHandler(deps: TaxLocationDeps = defaultTaxLocationDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
    const me = await callerId(req, deps.userDb);
    if (!me) return json(req, { error: "Sign in as an administrator." }, 401);
    const { data: isAdmin } = await me.db.rpc("is_admin");
    if (isAdmin !== true) return json(req, { error: "Only administrators with two-step verification can do this." }, 403);

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json(req, { error: "Send the form as JSON." }, 400); }
    const eventId = typeof body.event_id === "string" && UUID.test(body.event_id) ? body.event_id : null;
    if (!eventId) return json(req, { error: "Choose an event." }, 400);
    let address: TaxAddress;
    try { address = venueAddress(body); } catch (e) {
      if (e instanceof BadAddress) return json(req, { error: e.message }, 400);
      throw e;
    }
    const svc = deps.db();
    const { data: ev } = await svc.from("events").select("id, venue_name").eq("id", eventId).maybeSingle();
    if (!ev) return json(req, { error: "Event not found." }, 404);

    let stripe: StripeApi;
    try { stripe = deps.stripe(); } catch (e) {
      if (e instanceof PaymentsNotConfigured) return json(req, { error: "Stripe isn't set up yet (STRIPE_SECRET_KEY)." }, 503);
      throw e;
    }
    let locationId: string;
    try {
      const description = ev.venue_name ? `${ev.venue_name}` : `Event ${eventId}`;
      // Same event + same address = same Stripe request (no duplicate locations on a double click).
      const key = `taxloc:${eventId}:${await sha256(JSON.stringify(address))}`;
      locationId = (await stripe.createTaxLocation(address, description, key)).id;
    } catch (e) {
      console.error("admin-tax-location: Stripe", e);
      // Stripe explains address problems (unsupported or invalid address) in its message; show that to the admin.
      const msg = (e as { type?: string; message?: string })?.type === "StripeInvalidRequestError" ? (e as Error).message : null;
      return json(req, { error: msg ? `Stripe didn't accept the address: ${msg}` : "Stripe couldn't create the location. Try again." }, 502);
    }
    const { error } = await svc.rpc("set_event_tax_location", { p_event: eventId, p_location: locationId,
      p_address: address, p_livemode: !deps.testMode(), p_actor: me.id });
    if (error) { console.error("set_event_tax_location", error); return json(req, { error: "The location wasn't saved. Try again." }, 500); }
    return json(req, { ok: true, location_id: locationId, address, livemode: !deps.testMode() });
  };
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}
