// Pitch Your Startup application (spec §16). No payment at this stage; the database sets status 'submitted'.
import { attachReferral, eventLabel, findEvent, type FormSpec, insertOnce, notifyTeam, queueEmail, recordConsent, refToken } from "../_shared/form.ts";
import { email, httpsUrl, Invalid, linkedin, many, oneOf, text, yes } from "../_shared/validate.ts";

import { LOOKING_FOR, STAGES } from "../_shared/options.ts";

const validate = (b: Record<string, unknown>) => {
  if (!yes(b, "presenter_terms")) throw new Invalid("Agree to the presenter terms to apply.");
  return {
    founder_name: text(b, "founder_name", "your name", 120)!,
    email: email(b),
    startup_name: text(b, "startup_name", "your startup's name", 120)!,
    website_url: httpsUrl(b, "website_url", "your startup's website"),
    linkedin_url: linkedin(b),
    industry: text(b, "industry", "your industry", 80)!,
    stage: oneOf(b, "stage", STAGES, "Choose your startup's stage."),
    company_location: text(b, "company_location", "where your company is based", 120)!,
    short_description: text(b, "short_description", "a short description", 280)!,
    problem: text(b, "problem", "the problem you're solving", 1500)!,
    ai_application: text(b, "ai_application", "how your product uses AI", 1500)!,
    demo_available: oneOf(b, "demo_available", ["yes", "no", "not_sure"] as const, "Tell us whether you can show a live demo."),
    looking_for: many(b, "looking_for", LOOKING_FOR, "Choose at least one thing you're looking for.", 1),
    pitch_deck_url: httpsUrl(b, "pitch_deck_url", "the pitch deck link"),
    media_consent: yes(b, "media_consent"),
    slug: text(b, "event_slug", "an event", 120, false),
    ref: refToken(b),
  };
};

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "startup_application",
  rate: { max: 5, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    const ev = await findEvent(db, d.slug);
    const { slug: _slug, ref, ...fields } = d;
    const id = await insertOnce(db, "startup_applications", {
      ...fields, event_id: ev?.id ?? null, ...(ev ? { city_id: ev.city_id } : {}),
      presenter_terms_accepted_at: new Date().toISOString(),
    });
    if (!id) return { already: true };
    // A referral within its 15 days stays with the application: a commission follows only if it's approved and paid.
    await attachReferral(db, ref, { application: id });
    await recordConsent(db, [
      { email: d.email, consent_type: "presenter_terms", granted: true, source: "startup_application" },
      { email: d.email, consent_type: "media", granted: d.media_consent, source: "startup_application" },
    ]);
    await queueEmail(db, `startup_application:${id}`, d.email, "startup_application_received",
      { name: d.founder_name, startup_name: d.startup_name, event_label: eventLabel(ev) });
    await notifyTeam(db, `team_startup:${id}`,
      { kind: "startup_application", name: d.founder_name, startup_name: d.startup_name, event_label: eventLabel(ev) });
    return {};
  },
};
