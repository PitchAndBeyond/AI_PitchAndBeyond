// Investor registration: a quick check (name, email, "I'm an investor"), no questionnaire and no accreditation
// question. Investors attend with a General Admission ticket; complimentary admission is a private admin decision.
// Fields from the old, longer form are ignored (never trusted from the browser).
import { eventLabel, findEvent, type FormSpec, insertOnce, notifyTeam, queueEmail } from "../_shared/form.ts";
import { email, Invalid, text, yes } from "../_shared/validate.ts";

const validate = (b: Record<string, unknown>) => {
  const d = { name: text(b, "name", "your name", 120)!, email: email(b), slug: text(b, "event_slug", "an event", 120, false) };
  if (!yes(b, "investor_confirmed")) throw new Invalid("Confirm that you're an investor.");
  return { ...d, investor_confirmed: true as const };
};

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
      { name: d.name, event_label: eventLabel(ev) });
    await notifyTeam(db, `team_investor:${id}`, { kind: "investor_interest", name: d.name, event_label: eventLabel(ev) });
    return {};
  },
};
