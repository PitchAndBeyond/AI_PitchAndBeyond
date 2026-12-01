// Partnership inquiry (spec §24).
import { type FormSpec, insertOnce, queueEmail } from "../_shared/form.ts";
import { email, many, oneOf, text } from "../_shared/validate.ts";

import { CONTRIBUTIONS, PARTNER_INTERESTS as INTERESTS } from "../_shared/options.ts";

const validate = (b: Record<string, unknown>) => ({
  name: text(b, "name", "your name", 120)!,
  company: text(b, "company", "your company", 160)!,
  email: email(b),
  partnership_interest: oneOf(b, "partnership_interest", INTERESTS, "Choose the kind of partnership you're interested in."),
  city: text(b, "city", "your city", 120, false),
  contributions: many(b, "contributions", CONTRIBUTIONS, "Choose valid contribution types."),
  proposed_contribution: text(b, "proposed_contribution", "your proposed contribution", 1000, false),
  message: text(b, "message", "your message", 3000, false),
});

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "partner_inquiry",
  rate: { max: 5, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    const id = await insertOnce(db, "partner_inquiries", d);
    if (!id) return { already: true };
    await queueEmail(db, `partner_inquiry:${id}`, d.email, "partner_inquiry_received", { name: d.name, company: d.company });
    return {};
  },
};
