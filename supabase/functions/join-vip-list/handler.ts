// VIP Club founding member list. Interest only: no trial, no payment, no account created.
import { type FormSpec, insertOnce } from "../_shared/form.ts";
import { email, linkedin, text, yes } from "../_shared/validate.ts";

const validate = (b: Record<string, unknown>) => ({
  name: text(b, "name", "your name", 120)!,
  email: email(b),
  linkedin_url: linkedin(b),
  professional_title: text(b, "professional_title", "your title", 120, false),
  interests: text(b, "interests", "your interests", 300, false),
  marketing_consent: yes(b, "marketing_consent"),
});

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "vip_list",
  rate: { max: 8, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    const id = await insertOnce(db, "vip_interest", d);
    if (!id) return { already: true };
    await db.from("consent_records").insert({ email: d.email, consent_type: "marketing", granted: d.marketing_consent, source: "vip_list_form" });
    return {};
  },
};
