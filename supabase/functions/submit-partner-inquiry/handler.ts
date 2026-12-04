// Partnership inquiry (spec §24) and City Partner applications (2027 expansion roadmap).
// One form endpoint, one table: a City Partner application is a partner_inquiries row with
// partnership_interest = 'city_partner'. Status, notes and roles are never taken from the browser.
import { type Db, type FormSpec, insertOnce, queueEmail } from "../_shared/form.ts";
import { email, Invalid, linkedin, many, oneOf, text } from "../_shared/validate.ts";

import { CONTRIBUTIONS, PARTNER_INTERESTS as INTERESTS, WEEKLY_AVAILABILITY } from "../_shared/options.ts";

type Body = Record<string, unknown>;

const sponsor = (b: Body) => ({
  kind: "sponsor" as const,
  name: text(b, "name", "your name", 120)!,
  company: text(b, "company", "your company", 160)!,
  email: email(b),
  partnership_interest: oneOf(b, "partnership_interest", INTERESTS, "Choose the kind of partnership you're interested in."),
  city: text(b, "city", "your city", 120, false),
  contributions: many(b, "contributions", CONTRIBUTIONS, "Choose valid contribution types."),
  proposed_contribution: text(b, "proposed_contribution", "your proposed contribution", 1000, false),
  message: text(b, "message", "your message", 3000, false),
});

const cityPartner = (b: Body) => {
  const city = text(b, "preferred_city", "the city you'd like to lead", 80)!;
  const other = city === "other" ? text(b, "other_city", "the name of your city", 120)! : null;
  if (city !== "other" && !/^[a-z0-9-]{2,80}$/.test(city)) throw new Invalid("Choose a city from the list.");
  return {
    kind: "city_partner" as const,
    name: text(b, "name", "your full name", 120)!,
    email: email(b),
    linkedin_url: linkedin(b, "linkedin_url", true)!,
    city_slug: city === "other" ? null : city,
    other_city: other,
    professional_role: text(b, "professional_role", "your current role", 160)!,
    experience: text(b, "experience", "your relevant experience", 2000, false),
    events_experience: text(b, "events_experience", "your events experience", 2000, false),
    community_experience: text(b, "community_experience", "your community experience", 2000, false),
    marketing_experience: text(b, "marketing_experience", "your marketing experience", 2000, false),
    motivation: text(b, "motivation", "why you want to lead AI Pitch & Beyond in your city", 2000)!,
    weekly_availability: oneOf(b, "weekly_availability", WEEKLY_AVAILABILITY, "Choose your weekly availability."),
    message: text(b, "message", "additional information", 3000, false),
  };
};

const validate = (b: Body) => b.partnership_interest === "city_partner" ? cityPartner(b) : sponsor(b);
type Data = ReturnType<typeof validate>;

// A roadmap city, looked up server-side: the browser only ever sends a slug.
async function roadmapCity(db: Db, slug: string) {
  const { data } = await db.from("cities").select("id, name, slug, show_on_roadmap").eq("slug", slug).maybeSingle();
  if (!data || !data.show_on_roadmap) throw new Invalid("Choose a city from the list.");
  return data as { id: string; name: string };
}

// Where new applications are announced. Private setting; empty = no admin email (the application is still saved).
async function notifyAddress(db: Db): Promise<string | null> {
  const { data } = await db.from("platform_settings").select("value").eq("key", "partner_notify_email").maybeSingle();
  const v = typeof data?.value === "string" ? data.value.trim() : "";
  return v || null;
}

const AVAILABILITY_LABEL: Record<string, string> = {
  under_5: "Under 5 hours a week", "5_10": "5–10 hours a week", "10_20": "10–20 hours a week", "20_plus": "20+ hours a week",
};

async function saveCityPartner(d: Extract<Data, { kind: "city_partner" }>, db: Db) {
  const city = d.city_slug ? await roadmapCity(db, d.city_slug) : null;
  const cityName = city?.name ?? d.other_city!;
  const { kind: _k, city_slug: _s, ...fields } = d;
  const id = await insertOnce(db, "partner_inquiries", {
    ...fields, partnership_interest: "city_partner", company: null, preferred_city_id: city?.id ?? null,
  });
  if (!id) return { already: true }; // an open application for this city already exists for this email
  await queueEmail(db, `city_partner:${id}`, d.email, "city_partner_application_received", { name: d.name, city: cityName });
  const to = await notifyAddress(db);
  if (to) {
    await queueEmail(db, `city_partner_admin:${id}`, to, "city_partner_application_admin", {
      name: d.name, city: cityName, role: d.professional_role, availability: AVAILABILITY_LABEL[d.weekly_availability],
    });
  }
  return {};
}

export const spec: FormSpec<Data> = {
  name: "partner_inquiry",
  rate: { max: 5, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    if (d.kind === "city_partner") return saveCityPartner(d, db);
    const { kind: _k, ...row } = d;
    const id = await insertOnce(db, "partner_inquiries", row);
    if (!id) return { already: true };
    await queueEmail(db, `partner_inquiry:${id}`, d.email, "partner_inquiry_received", { name: d.name, company: d.company });
    return {};
  },
};
