// "Resend my ticket": POST { email }. Same response whether or not tickets exist; only that address is emailed.
import { type FormSpec } from "../_shared/form.ts";
import { email } from "../_shared/validate.ts";

export const spec: FormSpec<{ email: string }> = {
  name: "resend_tickets",
  rate: { max: 5, windowSeconds: 3600 },
  validate: b => ({ email: email(b) }),
  async save(d, db) {
    const { data: allowed } = await db.rpc("rate_limit_hit", { p_bucket: `resend_email:${d.email}`, p_max: 3, p_window_seconds: 3600 });
    if (allowed === false) return {};     // silently: the visitor sees the same message either way
    const { error } = await db.rpc("queue_ticket_resend", { p_email: d.email });
    if (error) throw error;
    return {};
  },
};
