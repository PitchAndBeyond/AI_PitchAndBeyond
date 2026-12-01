// POST { name, email, event_slug, category, interests?, marketing_consent?, website (honeypot), turnstile_token? }
import { eventLabel, findEvent, type FormSpec, insertOnce, queueEmail } from "../_shared/form.ts";
import { email, oneOf, text, yes } from "../_shared/validate.ts";

import { WAITLIST_CATEGORIES as CATEGORIES } from "../_shared/options.ts";

export const spec: FormSpec<{
  name: string; email: string; slug: string; category: string; interests: string | null; marketing: boolean;
}> = {
  name: "waitlist",
  rate: { max: 8, windowSeconds: 3600 },
  validate: b => ({
    name: text(b, "name", "your name", 120)!,
    email: email(b),
    category: oneOf(b, "category", CATEGORIES, "Choose how you're attending."),
    slug: text(b, "event_slug", "an event", 120)!,
    interests: text(b, "interests", "your interests", 300, false),
    marketing: yes(b, "marketing_consent"),
  }),
  async save(d, db) {
    const ev = (await findEvent(db, d.slug, true))!;
    const id = await insertOnce(db, "event_waitlist", {
      event_id: ev.id, name: d.name, email: d.email, category: d.category, interests: d.interests,
      marketing_consent: d.marketing,
    });
    if (!id) return { already: true };
    await db.from("consent_records").insert({ email: d.email, consent_type: "marketing", granted: d.marketing, source: "waitlist_form" });
    await queueEmail(db, `waitlist:${id}`, d.email, "waitlist_confirmation", { name: d.name, event_label: eventLabel(ev) });
    return {};
  },
};
