// Investor interest (spec §17). No accreditation question; complimentary admission is an admin decision.
import { eventLabel, findEvent, type FormSpec, insertOnce, queueEmail } from "../_shared/form.ts";
import { email, linkedin, many, oneOf, text } from "../_shared/validate.ts";
import { INVESTOR_CATEGORIES as CATEGORIES, STAGES } from "../_shared/options.ts";

const validate = (b: Record<string, unknown>) => ({
  name: text(b, "name", "your name", 120)!,
  email: email(b),
  organization: text(b, "organization", "your company or investment organization", 160)!,
  linkedin_url: linkedin(b),
  category: oneOf(b, "category", CATEGORIES, "Choose the option that best describes you."),
  investment_interests: text(b, "investment_interests", "your investment interests", 500, false),
  preferred_stages: many(b, "preferred_stages", STAGES, "Choose valid startup stages."),
  slug: text(b, "event_slug", "an event", 120, false),
});

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "investor_interest",
  rate: { max: 5, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    const ev = await findEvent(db, d.slug);
    const { slug: _slug, ...fields } = d;
    const id = await insertOnce(db, "investor_interests", {
      ...fields, event_id: ev?.id ?? null, ...(ev ? { city_id: ev.city_id } : {}),
    });
    if (!id) return { already: true };
    await queueEmail(db, `investor_interest:${id}`, d.email, "investor_interest_received",
      { name: d.name, organization: d.organization, event_label: eventLabel(ev) });
    return {};
  },
};
