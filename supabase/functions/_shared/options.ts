// Allowed values for form fields. Must match the CHECK constraints in supabase/migrations/*_launch_forms.sql
// and the <option> values in the public HTML forms.
export const STAGES = ["idea", "prototype", "mvp", "early_revenue", "growth"] as const;
export const LOOKING_FOR = ["feedback", "customers", "investors", "partners", "talent", "mentors", "media"] as const;
export const INVESTOR_CATEGORIES = ["angel", "venture_capital", "corporate", "accelerator", "other"] as const;
// The public sponsor inquiry form was replaced by the founding sponsorship section on partners.html (inquiries go to
// the contact form). These values stay accepted, matching the database CHECK, older inquiries and cached pages.
export const PARTNER_INTERESTS = ["founding_venue", "event_sponsor", "monthly", "quarterly", "strategic"] as const;
// City Partner applications (partnership_interest = "city_partner") have their own form on partners.html#city-partner.
export const WEEKLY_AVAILABILITY = ["under_5", "5_10", "10_20", "20_plus"] as const;
export const CONTRIBUTIONS = ["cash", "venue", "equipment", "refreshments", "marketing", "other"] as const;
export const CONTACT_TOPICS = ["general", "events", "pitching", "investors", "vip", "partnerships", "media", "accessibility", "privacy", "other"] as const;
export const WAITLIST_CATEGORIES = ["attendee", "founder", "investor", "professional"] as const;
// Countries for the international roadmap and the City Partner form (code → name, region). Must match
// roadmap_country_info() in supabase/migrations/20261201000033_international_roadmap.sql and COUNTRIES in
// public/assets/js/world-map-data.js (tests/functions/functions.test.ts checks all three).
export const COUNTRIES: Record<string, { name: string; region: "united_states" | "europe" }> = {
  US: { name: "United States", region: "united_states" },
  AL: { name: "Albania", region: "europe" }, AT: { name: "Austria", region: "europe" },
  BA: { name: "Bosnia and Herzegovina", region: "europe" }, BE: { name: "Belgium", region: "europe" },
  BG: { name: "Bulgaria", region: "europe" }, BY: { name: "Belarus", region: "europe" },
  CH: { name: "Switzerland", region: "europe" }, CY: { name: "Cyprus", region: "europe" },
  CZ: { name: "Czechia", region: "europe" }, DE: { name: "Germany", region: "europe" },
  DK: { name: "Denmark", region: "europe" }, EE: { name: "Estonia", region: "europe" },
  ES: { name: "Spain", region: "europe" }, FI: { name: "Finland", region: "europe" },
  FR: { name: "France", region: "europe" }, GB: { name: "United Kingdom", region: "europe" },
  GR: { name: "Greece", region: "europe" }, HR: { name: "Croatia", region: "europe" },
  HU: { name: "Hungary", region: "europe" }, IE: { name: "Ireland", region: "europe" },
  IS: { name: "Iceland", region: "europe" }, IT: { name: "Italy", region: "europe" },
  LT: { name: "Lithuania", region: "europe" }, LU: { name: "Luxembourg", region: "europe" },
  LV: { name: "Latvia", region: "europe" }, MD: { name: "Moldova", region: "europe" },
  ME: { name: "Montenegro", region: "europe" }, MK: { name: "North Macedonia", region: "europe" },
  MT: { name: "Malta", region: "europe" }, NL: { name: "Netherlands", region: "europe" },
  NO: { name: "Norway", region: "europe" }, PL: { name: "Poland", region: "europe" },
  PT: { name: "Portugal", region: "europe" }, RO: { name: "Romania", region: "europe" },
  RS: { name: "Serbia", region: "europe" }, SE: { name: "Sweden", region: "europe" },
  SI: { name: "Slovenia", region: "europe" }, SK: { name: "Slovakia", region: "europe" },
  UA: { name: "Ukraine", region: "europe" }, XK: { name: "Kosovo", region: "europe" },
};
export const COUNTRY_CODES = Object.keys(COUNTRIES);
