// POST { ref, consent } → { ok, valid, token?, expires_at? }
// A visitor opened a link with ?ref=CODE. The visit is counted; only with the visitor's consent is a token issued for
// the 15-day first-party cookie. The database checks the link and the affiliate; the IP is only hashed (fraud review).
import { type FormSpec } from "../_shared/form.ts";
import { clientIp } from "../_shared/http.ts";
import { Invalid } from "../_shared/validate.ts";

const validate = (b: Record<string, unknown>) => {
  if (typeof b.ref !== "string" || !/^[A-Za-z0-9]{10}$/.test(b.ref)) throw new Invalid("That referral link isn't valid.");
  return { ref: b.ref, consent: b.consent === true };
};

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "affiliate_click",
  rate: { max: 60, windowSeconds: 3600 },
  skipTurnstile: true,   // sent by a small consent prompt, not a form; nothing is unlocked by it
  validate,
  async save(d, db, _deps, req) {
    const { data, error } = await db.rpc("affiliate_record_click", { p_code: d.ref, p_consent: d.consent, p_ip: clientIp(req) });
    if (error) throw error;
    if (!data?.ok) return { response: { valid: false } };
    return { response: { valid: true, ...(data.token ? { token: data.token, expires_at: data.expires_at } : {}) } };
  },
};
