// Allowed values for form fields. Must match the CHECK constraints in supabase/migrations/*_launch_forms.sql
// and the <option> values in the public HTML forms.
export const STAGES = ["idea", "prototype", "mvp", "early_revenue", "growth"] as const;
export const LOOKING_FOR = ["feedback", "customers", "investors", "partners", "talent", "mentors", "media"] as const;
export const INVESTOR_CATEGORIES = ["angel", "venture_capital", "corporate", "accelerator", "other"] as const;
// "founding_venue" and contribution "venue" are no longer offered on the public form (venue partnerships are arranged
// privately) but stay accepted, matching the database CHECK and older cached pages.
export const PARTNER_INTERESTS = ["founding_venue", "event_sponsor", "monthly", "quarterly", "strategic"] as const;
// City Partner applications (partnership_interest = "city_partner") have their own form on partners.html#city-partner.
export const WEEKLY_AVAILABILITY = ["under_5", "5_10", "10_20", "20_plus"] as const;
export const CONTRIBUTIONS = ["cash", "venue", "equipment", "refreshments", "marketing", "other"] as const;
export const CONTACT_TOPICS = ["general", "events", "pitching", "investors", "vip", "partnerships", "media", "accessibility", "privacy", "other"] as const;
export const WAITLIST_CATEGORIES = ["attendee", "founder", "investor", "professional"] as const;
