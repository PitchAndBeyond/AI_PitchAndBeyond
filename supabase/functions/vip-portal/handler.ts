// POST (signed in) → { url } for the Stripe Customer Portal (update card, see invoices, cancel).
import { cors, json } from "../_shared/http.ts";
import { callerId } from "../_shared/auth.ts";
import { PaymentsNotConfigured } from "../_shared/stripe.ts";
import { defaultVipDeps, type VipDeps } from "../vip-checkout/handler.ts";

export function vipPortalHandler(deps: VipDeps = defaultVipDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
    const me = await callerId(req, deps.userDb);
    if (!me) return json(req, { error: "Sign in first." }, 401);
    // Read the caller's own membership with THEIR session (Row Level Security: own row only).
    const { data: m } = await me.db.from("vip_memberships").select("stripe_customer_id").eq("user_id", me.id).maybeSingle();
    if (!m?.stripe_customer_id) return json(req, { error: "There's no subscription to manage yet." }, 404);
    try {
      const p = await deps.stripe().createPortalSession(m.stripe_customer_id, `${(deps.env("SITE_URL") ?? "").replace(/\/+$/, "")}/dashboard.html`);
      return json(req, { ok: true, url: p.url });
    } catch (e) {
      if (e instanceof PaymentsNotConfigured) return json(req, { error: "Membership payments aren't set up yet." }, 503);
      console.error("vip-portal", e);
      return json(req, { error: "Couldn't open subscription management. Try again in a minute." }, 502);
    }
  };
}
