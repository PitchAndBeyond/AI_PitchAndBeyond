// POST (signed in) → { url } for a Stripe Checkout subscription. The member is identified from their session, never
// from the body. Price and first-charge date come from the database. One live subscription per member.
import { admin, cors, json } from "../_shared/http.ts";
import { callerId, type UserDb, userDbFromEnv } from "../_shared/auth.ts";
import { PaymentsNotConfigured, realStripe, type StripeApi, vipCheckoutParams } from "../_shared/stripe.ts";
import type { Db } from "../_shared/form.ts";

export interface VipDeps { db: () => Db; userDb: UserDb; stripe: () => StripeApi; env: (k: string) => string | undefined }
export const defaultVipDeps: VipDeps = { db: admin, userDb: userDbFromEnv, stripe: () => realStripe(), env: k => Deno.env.get(k) };

const REASONS: Record<string, [number, string]> = {
  not_member: [400, "Join the VIP Club first."],
  suspended: [403, "Your membership is suspended. Contact us if you think this is a mistake."],
  unverified: [403, "Confirm your email address first (check your inbox for the verification link)."],
  already_subscribed: [409, "You already have a membership subscription. Manage it from your dashboard."],
};

export function vipCheckoutHandler(deps: VipDeps = defaultVipDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
    const me = await callerId(req, deps.userDb);
    if (!me) return json(req, { error: "Sign in to subscribe." }, 401);
    const svc = deps.db();
    const { data: allowed } = await svc.rpc("rate_limit_hit", { p_bucket: `vip_checkout:${me.id}`, p_max: 10, p_window_seconds: 3600 });
    if (allowed === false) return json(req, { error: "Too many attempts. Try again in an hour." }, 429);
    const { data: c, error } = await svc.rpc("vip_checkout_context", { p_user: me.id });
    if (error) { console.error(error); return json(req, { error: "Couldn't start checkout. Try again." }, 500); }
    if (!c.ok) { const [code, msg] = REASONS[c.reason] ?? [400, "Couldn't start checkout."]; return json(req, { error: msg }, code); }
    let stripe: StripeApi;
    try { stripe = deps.stripe(); } catch (e) {
      if (e instanceof PaymentsNotConfigured) return json(req, { error: "Membership payments aren't set up yet. Please try again later." }, 503);
      throw e;
    }
    try {
      let customer = c.customer_id as string | null;
      if (!customer) {
        customer = (await stripe.createCustomer({ email: c.email, ...(c.name ? { name: c.name } : {}),
          metadata: { app: "aipb", user_id: me.id } }, `vip_customer:${me.id}`)).id;
        await svc.rpc("vip_set_customer", { p_user: me.id, p_customer: customer });
      }
      const trialEnd = c.trial_end ? new Date(c.trial_end) : null;
      const label = trialEnd
        ? trialEnd.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" })
        : "today";
      const session = await stripe.createCheckoutSession(vipCheckoutParams({ userId: me.id, customerId: customer!,
        priceCents: c.price_cents, currency: c.currency, siteUrl: deps.env("SITE_URL") ?? "", trialEnd, firstChargeLabel: label }),
        `vip_checkout:${me.id}:${Math.floor(Date.now() / 600_000)}`);
      return json(req, { ok: true, url: session.url });
    } catch (e) {
      console.error("vip-checkout", e);
      return json(req, { error: "Couldn't start checkout. Try again in a minute." }, 502);
    }
  };
}
