// Admin only: invite a door staff member (Supabase Auth invite email if they have no account yet) and grant
// event_staff for one event. The grant itself runs as the calling admin (their JWT), so the database checks
// is_admin() + MFA and writes audit_logs. The service role is used only to check for / invite the account.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { admin, cors, json } from "../_shared/http.ts";
import { email as emailField, Invalid } from "../_shared/validate.ts";
import type { Db } from "../_shared/form.ts";

export interface InviteDeps {
  db: () => Db;                                   // service role
  userDb: (authorization: string) => Db;          // acts as the caller
  env: (k: string) => string | undefined;
}
export const defaultInviteDeps: InviteDeps = {
  db: admin,
  userDb: authorization => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } }),
  env: k => Deno.env.get(k),
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function inviteHandler(deps: InviteDeps = defaultInviteDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
    const authorization = req.headers.get("authorization") ?? "";
    if (!/^Bearer \S+$/.test(authorization)) return json(req, { error: "Sign in as an administrator." }, 401);
    const me = deps.userDb(authorization);
    const { data: isAdmin } = await me.rpc("is_admin");
    if (isAdmin !== true) return json(req, { error: "Only administrators with two-step verification can add door staff." }, 403);

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json(req, { error: "Send the form as JSON." }, 400); }
    let email: string;
    try { email = emailField(body); } catch (e) { return json(req, { error: (e as Invalid).message }, 400); }
    const eventId = typeof body.event_id === "string" && UUID.test(body.event_id) ? body.event_id : null;
    if (!eventId) return json(req, { error: "Choose an event." }, 400);
    const expires = typeof body.expires_at === "string" && body.expires_at ? new Date(body.expires_at) : null;
    if (expires && isNaN(expires.getTime())) return json(req, { error: "Enter a valid expiry date." }, 400);

    const svc = deps.db();
    const { data: exists, error: exErr } = await svc.rpc("auth_user_exists", { p_email: email });
    if (exErr) { console.error(exErr); return json(req, { error: "Couldn't check the account. Try again." }, 500); }
    if (expires && expires.getTime() <= Date.now()) return json(req, { error: "The access expiry must be in the future." }, 400);
    let invited = false, invitedId: string | null = null;
    if (!exists) {
      const site = (deps.env("SITE_URL") ?? "").replace(/\/+$/, "");
      const { data: inv, error } = await svc.auth.admin.inviteUserByEmail(email, { redirectTo: `${site}/login.html` });
      if (error) {
        console.error("invite failed", error);
        return json(req, { error: "The invitation wasn't sent. Check the email address and try again." }, 502);
      }
      invited = true; invitedId = inv?.user?.id ?? null;
    }
    const { data, error } = await me.rpc("admin_grant_event_staff", { p_email: email, p_event: eventId, p_expires: expires?.toISOString() ?? null });
    if (error || !data) {
      // Don't leave an account behind for someone who got no access.
      if (invitedId) {
        const { error: delErr } = await svc.auth.admin.deleteUser(invitedId);
        if (delErr) console.error("invited account not removed", invitedId, delErr);
      }
      console.error("admin_grant_event_staff", error);
      // Messages the database writes for the administrator (expiry, unknown event) are safe to show; others are not.
      const known = error && ["22023", "P0002"].includes(String(error.code ?? ""));
      return json(req, { error: known ? String(error.message) : "Door staff access wasn't granted. Try again." }, 400);
    }
    return json(req, { ok: true, invited, expires_at: data.expires_at ?? null });
  };
}
