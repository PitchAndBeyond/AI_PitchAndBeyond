// POST (signed in) { confirm: "DELETE" } → deletes the caller's own account. Cancels an active membership
// subscription first (no further charges), records an audit entry, then removes the Supabase Auth user; profile,
// membership and networking profile are removed by ON DELETE CASCADE. Event tickets keep their (email-only) record.
import { cors, json } from "../_shared/http.ts";
import { callerId } from "../_shared/auth.ts";
import { defaultVipDeps, type VipDeps } from "../vip-checkout/handler.ts";

export function deleteAccountHandler(deps: VipDeps = defaultVipDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
    const me = await callerId(req, deps.userDb);
    if (!me) return json(req, { error: "Sign in first." }, 401);
    let body: Record<string, unknown> = {};
    try { body = await req.json(); } catch { /* handled below */ }
    if (body.confirm !== "DELETE") return json(req, { error: 'Type DELETE to confirm.' }, 400);
    const svc = deps.db();
    const { data: ctx, error } = await svc.rpc("account_deletion_context", { p_user: me.id });
    if (error) { console.error(error); return json(req, { error: "Couldn't delete the account. Try again." }, 500); }
    if (ctx.is_admin) return json(req, { error: "Administrator accounts can't be deleted here. Ask another super administrator to remove your admin role first." }, 403);
    if (ctx.subscription_id) {
      try { await deps.stripe().cancelSubscription(ctx.subscription_id); } catch (e) {
        console.error("cancel before delete", e);
        return json(req, { error: "We couldn't cancel your subscription, so your account wasn't deleted. Try again or contact us." }, 502);
      }
    }
    await svc.rpc("record_account_deletion", { p_user: me.id });
    const { error: delErr } = await svc.auth.admin.deleteUser(me.id);
    if (delErr) { console.error(delErr); return json(req, { error: "Couldn't delete the account. Contact us." }, 500); }
    return json(req, { ok: true });
  };
}
