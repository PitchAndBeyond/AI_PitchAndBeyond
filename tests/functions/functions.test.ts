// Edge Function tests: full request → response, with a fake database client and fake Resend.
// Run: deno test --allow-env tests/functions/   (see scripts/test-functions.sh)
import { assert, assertEquals, assertFalse, assertMatch, assertStringIncludes, assertThrows } from "jsr:@std/assert@1";

Deno.env.set("ALLOWED_ORIGINS", "https://aipitch.test,https://www.aipitch.test");
Deno.env.delete("TURNSTILE_SECRET");

const { formHandler } = await import("../../supabase/functions/_shared/form.ts");
const { spec: startup } = await import("../../supabase/functions/submit-startup-application/handler.ts");
const { spec: investor } = await import("../../supabase/functions/submit-investor-interest/handler.ts");
const { spec: partner } = await import("../../supabase/functions/submit-partner-inquiry/handler.ts");
const { spec: contact } = await import("../../supabase/functions/submit-contact/handler.ts");
const { spec: vip } = await import("../../supabase/functions/join-vip-list/handler.ts");
const { spec: waitlist } = await import("../../supabase/functions/join-waitlist/handler.ts");
const { sendEmailsHandler, classify, quotaWait, idempotencyKey } = await import("../../supabase/functions/send-emails/handler.ts");
const { renderEmail, TEMPLATE_NAMES } = await import("../../supabase/functions/_shared/email-templates.ts");
const V = await import("../../supabase/functions/_shared/validate.ts");

// ---------- fake supabase-js client ----------
type Row = Record<string, unknown>;
class FakeDb {
  rpcs: [string, Row][] = [];
  inserts: [string, Row | Row[]][] = [];
  rateAllowed = true;
  rateError: unknown = null;
  duplicateTables = new Set<string>();
  rpcResults: Record<string, unknown> = {};
  // other tables read with .eq(<key column>, value).maybeSingle(), keyed by that first value
  tables: Record<string, Record<string, Row>> = {
    cities: {
      "new-york": { id: "city-nyc", name: "New York", slug: "new-york", show_on_roadmap: true },
      "denver": { id: "city-den", name: "Denver", slug: "denver", show_on_roadmap: false },
      // a country-level target, looked up by slug ("germany") or by country (eq("country_code", "DE") first)
      "germany": { id: "city-de", name: "Germany", slug: "germany", country_code: "DE", market_level: "country", show_on_roadmap: true },
      "DE": { id: "city-de", name: "Germany", slug: "germany", country_code: "DE", market_level: "country", show_on_roadmap: true },
    },
    platform_settings: {},
  };
  events: Record<string, Row> = {
    "2027-02-ai-agents": { id: "ev-2", city_id: "city-boston", theme: "AI Agents", planned_month: "2027-02-01",
      event_type: "AI Pitch Night", status: "planned", is_published: true },
    "2026-old": { id: "ev-old", city_id: "city-boston", theme: "Old", planned_month: "2026-01-01",
      event_type: "AI Pitch Night", status: "completed", is_published: true },
  };
  rpc(name: string, args: Row = {}) {
    this.rpcs.push([name, args]);
    if (name === "rate_limit_hit") return Promise.resolve({ data: this.rateError ? null : this.rateAllowed, error: this.rateError });
    return Promise.resolve({ data: this.rpcResults[name] ?? null, error: null });
  }
  from(table: string) {
    // deno-lint-ignore no-this-alias
    const db = this;
    let slug = "";
    return {
      select() { return this; },
      eq(_c: string, v: string) { if (!slug) slug = v; return this; },
      maybeSingle: () => Promise.resolve({
        data: (table === "events" ? db.events[slug] : db.tables[table]?.[slug]) ?? null, error: null }),
      insert(row: Row | Row[]) {
        db.inserts.push([table, row]);
        const dup = db.duplicateTables.has(table);
        const res = dup ? { data: null, error: { code: "23505" } } : { data: { id: `${table}-id` }, error: null };
        return {
          select: () => ({ single: () => Promise.resolve(res) }),
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok),
        };
      },
    };
  }
  inserted(table: string) { return this.inserts.filter(([t]) => t === table).map(([, r]) => r); }
  emails() { return this.rpcs.filter(([n]) => n === "enqueue_email").map(([, a]) => a); }
}

function run(spec: Parameters<typeof formHandler>[0], body: unknown, opts: { db?: FakeDb; human?: boolean; method?: string; origin?: string; raw?: string } = {}) {
  const db = opts.db ?? new FakeDb();
  const h = formHandler(spec, { db: () => db, verifyTurnstile: () => Promise.resolve(opts.human ?? true),
    stripe: () => { throw new Error("no stripe in form tests"); }, env: () => undefined });
  const req = new Request("https://fn.test/", {
    method: opts.method ?? "POST",
    headers: { "content-type": "application/json", origin: opts.origin ?? "https://aipitch.test", "cf-connecting-ip": "1.2.3.4" },
    body: (opts.method ?? "POST") === "POST" ? (opts.raw ?? JSON.stringify(body)) : undefined,
  });
  return h(req).then(async r => ({ status: r.status, body: await r.json().catch(() => null), headers: r.headers, db }));
}

const goodStartup = {
  founder_name: "Ada Lovelace", email: "ADA@Example.com", startup_name: "Acme AI", website_url: "https://acme.ai",
  linkedin_url: "https://www.linkedin.com/in/ada", industry: "Health", stage: "mvp", company_location: "Boston, MA",
  short_description: "Short", problem: "A problem", ai_application: "An AI use", demo_available: "yes",
  looking_for: ["investors", "feedback"], pitch_deck_url: "", presenter_terms: true, media_consent: false,
  event_slug: "2027-02-ai-agents", website: "",
};

// ---------- request pipeline ----------
Deno.test("emails: partner cost approval emails carry the amount, cost and event, never attendee details", () => {
  const pending = renderEmail("partner_cost_pending", { name: "Petra Partner", amount_cents: 8000, currency: "eur", category: "venue",
    description: "Venue rental <b>", event: "AI Pitch Night: Profitable (Berlin, Nov 2026)" }, "https://aipitchandbeyond.com");
  assertEquals(pending.subject, "A cost of €80.00 is waiting for your approval");
  assert(pending.html.includes("Venue rental (Venue rental &lt;b&gt;)") && pending.html.includes("https://aipitchandbeyond.com/partner.html"));
  assert(pending.text.includes("Event: AI Pitch Night: Profitable (Berlin, Nov 2026)."));
  const rejected = renderEmail("partner_cost_decided", { name: "Owner", decision: "rejected", reason: "Not agreed in advance", amount_cents: 3000,
    currency: "eur", description: "Ads", event: "Regional (not tied to one event)", partner: "Petra Partner" }, "https://aipitchandbeyond.com");
  assertEquals(rejected.subject, "Cost rejected: €30.00");
  assert(rejected.text.includes("Reason: Not agreed in advance") && rejected.html.includes("/admin/partner-finance.html"));
  const approved = renderEmail("partner_cost_decided", { decision: "approved", amount_cents: 3000, currency: "eur", description: "Ads",
    event: "E", partner: "Petra Partner" }, "https://aipitchandbeyond.com");
  assertEquals(approved.subject, "Cost approved: €30.00");
  assert(!approved.text.includes("Reason:"));
});

Deno.test("emails: partner welcome names the dashboard and MFA, shows a later start date, never an end date", () => {
  const now = renderEmail("partner_assigned", { name: "Petra <Partner>", starts_on: "2020-01-01", ends_on: "2030-12-31" }, "https://aipitchandbeyond.com");
  assertEquals(now.subject, "You're now an AI Pitch & Beyond European Managing Partner");
  assert(now.html.includes("Petra &lt;Partner&gt;") && now.html.includes("https://aipitchandbeyond.com/partner.html"));
  assert(now.text.includes("authenticator app") && !now.text.includes("Your access starts"));
  const later = renderEmail("partner_assigned", { name: "Petra", starts_on: "2099-03-01", ends_on: "2099-12-31" }, "https://aipitchandbeyond.com");
  assert(later.text.includes("Your access starts on March 1, 2099."));
  for (const r of [now, later]) assert(!/2030|2099-12|December 31|until|ends? on|expire/i.test(r.text + r.html), "no end date or expiry");
});

Deno.test("CORS: allowed origin echoed, others get the first allowed origin", async () => {
  const a = await run(contact, null, { method: "OPTIONS" });
  assertEquals(a.headers.get("access-control-allow-origin"), "https://aipitch.test");
  const b = await run(contact, null, { method: "OPTIONS", origin: "https://evil.test" });
  assertEquals(b.headers.get("access-control-allow-origin"), "https://aipitch.test");
});

Deno.test("Rejects non-POST, bad JSON, non-object JSON and oversize bodies", async () => {
  assertEquals((await run(contact, null, { method: "GET" })).status, 405);
  assertEquals((await run(contact, null, { raw: "{nope" })).status, 400);
  assertEquals((await run(contact, null, { raw: "[1,2]" })).status, 400);
  assertEquals((await run(contact, null, { raw: JSON.stringify({ message: "x".repeat(25_000) }) })).status, 413);
});

Deno.test("Honeypot: reports success but stores nothing and calls nothing", async () => {
  const r = await run(contact, { name: "Bot", email: "b@b.dev", topic: "general", message: "hi", website: "http://spam" });
  assertEquals(r.status, 200);
  assertEquals(r.db.inserts.length, 0);
  assertEquals(r.db.rpcs.length, 0);
});

Deno.test("Turnstile failure blocks before anything is saved", async () => {
  const r = await run(contact, { name: "A", email: "a@a.dev", topic: "general", message: "hi" }, { human: false });
  assertEquals(r.status, 400);
  assertEquals(r.db.inserts.length, 0);
});

Deno.test("Rate limit: 429 and nothing saved", async () => {
  const db = new FakeDb(); db.rateAllowed = false;
  const r = await run(contact, { name: "A", email: "a@a.dev", topic: "general", message: "hi" }, { db });
  assertEquals(r.status, 429);
  assertEquals(db.inserts.length, 0);
  assertEquals(db.rpcs[0][1].p_bucket, "contact:1.2.3.4");
});

Deno.test("Rate limit: a failing check refuses the submission (fails closed)", async () => {
  const db = new FakeDb(); db.rateError = { message: "db down" };
  const r = await run(contact, { name: "A", email: "a@a.dev", topic: "general", message: "hi" }, { db });
  assertEquals(r.status, 503);
  assertEquals(db.inserts.length, 0);
});

// ---------- startup applications ----------
Deno.test("Startup application: saved with server-set fields only, email queued once", async () => {
  const r = await run(startup, { ...goodStartup, status: "approved", user_id: "u-evil", city_id: "c-evil", price_cents: 0 });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  const [row] = r.db.inserted("startup_applications") as Row[];
  assertEquals(row.email, "ada@example.com");
  assertEquals(row.event_id, "ev-2");
  assertEquals(row.city_id, "city-boston");            // from the event, not the browser
  assertFalse("status" in row); assertFalse("user_id" in row); assertFalse("price_cents" in row);
  assert(typeof row.presenter_terms_accepted_at === "string");
  assertEquals(row.pitch_deck_url, null);
  const [mail] = r.db.emails();
  assertEquals(mail.p_dedupe_key, "startup_application:startup_applications-id");
  assertEquals(mail.p_template, "startup_application_received");
  assertEquals((mail.p_payload as Row).event_label, "AI Pitch Night: AI Agents (February 2027)");
  const consents = r.db.inserted("consent_records")[0] as Row[];
  assertEquals(consents.map(c => c.consent_type).sort(), ["media", "presenter_terms"]);
});

Deno.test("Startup application: validation errors", async () => {
  const cases: [Row, RegExp][] = [
    [{ presenter_terms: false }, /presenter terms/],
    [{ website_url: "javascript:alert(1)" }, /https:\/\//],
    [{ website_url: "http://acme.ai" }, /https:\/\//],
    [{ linkedin_url: "https://evil.com/in/ada" }, /LinkedIn/],
    [{ stage: "unicorn" }, /stage/],
    [{ looking_for: [] }, /at least one/],
    [{ looking_for: ["money"] }, /looking for/],
    [{ email: "not-an-email" }, /valid email/],
    [{ short_description: "x".repeat(281) }, /under 280/],
    [{ problem: "   " }, /problem/],
    [{ event_slug: "2026-old" }, /isn't taking/],
    [{ event_slug: "no-such-event" }, /isn't taking/],
  ];
  for (const [patch, re] of cases) {
    const r = await run(startup, { ...goodStartup, ...patch });
    assertEquals(r.status, 400, JSON.stringify(patch));
    assertMatch(r.body.error, re);
    assertEquals(r.db.inserted("startup_applications").length, 0);
  }
});

Deno.test("Startup application: no event = any event, Boston default city from the database", async () => {
  const r = await run(startup, { ...goodStartup, event_slug: "" });
  const [row] = r.db.inserted("startup_applications") as Row[];
  assertEquals(row.event_id, null);
  assertFalse("city_id" in row);
});

Deno.test("Duplicate submission: success response, no second email", async () => {
  const db = new FakeDb(); db.duplicateTables.add("startup_applications");
  const r = await run(startup, goodStartup, { db });
  assertEquals(r.status, 200);
  assertEquals(r.body.already, true);
  assertEquals(db.emails().length, 0);
});

// ---------- other forms ----------
Deno.test("Investor registration: quick check only; old-form, admission and status fields ignored", async () => {
  const r = await run(investor, { name: "Ivy", email: "ivy@fund.vc", investor_confirmed: true, event_slug: "2027-02-ai-agents",
    organization: "Ivy Fund", category: "angel", preferred_stages: ["mvp"], accredited: true, complimentary_admission: true, status: "approved" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  const [row] = r.db.inserted("investor_interests") as Row[];
  assertEquals(row.investor_confirmed, true);
  for (const k of ["organization", "category", "preferred_stages", "accredited", "complimentary_admission", "status"]) assertFalse(k in row, k);
  assertEquals(r.db.emails()[0].p_template, "investor_interest_received");
  // the confirmation is required, and must be a real true (not a string)
  assertEquals((await run(investor, { name: "I", email: "i@i.dev" })).status, 400);
  assertEquals((await run(investor, { name: "I", email: "i@i.dev", investor_confirmed: "true" })).status, 400);
  assertEquals((await run(investor, { email: "i@i.dev", investor_confirmed: true })).status, 400);
});

Deno.test("Partner inquiry: saved and confirmation queued", async () => {
  const r = await run(partner, { name: "Pat", company: "Venue Co", email: "pat@venue.co", partnership_interest: "founding_venue",
    contributions: ["venue", "refreshments"], city: "Boston", message: "We have a space." });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals((r.db.inserted("partner_inquiries")[0] as Row).contributions, ["venue", "refreshments"]);
  assertEquals(r.db.emails()[0].p_dedupe_key, "partner_inquiry:partner_inquiries-id");
  assertEquals((await run(partner, { name: "P", company: "C", email: "p@p.dev", partnership_interest: "owner" })).status, 400);
});

const goodCityPartner = {
  partnership_interest: "city_partner", name: "Nia Park", email: "NIA@Example.com",
  linkedin_url: "https://www.linkedin.com/in/nia", country: "US", preferred_city: "new-york", professional_role: "Community lead",
  experience: "", events_experience: "Ran 12 meetups", community_experience: "", marketing_experience: "",
  motivation: "Build the NYC founder scene.", weekly_availability: "5_10", message: "", website: "",
};

Deno.test("City Partner: saved with the server-resolved city; applicant email; no admin email when unset", async () => {
  const r = await run(partner, { ...goodCityPartner, status: "approved", preferred_city_id: "city-evil", role: "city_manager",
    company: "Ignored", city_id: "c-evil" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  const [row] = r.db.inserted("partner_inquiries") as Row[];
  assertEquals(row.partnership_interest, "city_partner");
  assertEquals(row.preferred_city_id, "city-nyc");      // looked up from the slug, never from the browser
  assertEquals(row.email, "nia@example.com");
  assertEquals(row.company, null);
  assertEquals(row.experience, null);                   // optional, blank → null
  for (const k of ["status", "role", "city_id", "kind", "city_slug", "preferred_city"]) assertFalse(k in row, k);
  const mails = r.db.emails();
  assertEquals(mails.length, 1);
  assertEquals(mails[0].p_template, "city_partner_application_received");
  assertEquals(mails[0].p_dedupe_key, "city_partner:partner_inquiries-id");
  assertEquals((mails[0].p_payload as Row).city, "New York");
});

Deno.test("City Partner: admin notification goes only to the configured address", async () => {
  const db = new FakeDb();
  db.tables.platform_settings.partner_notify_email = { value: "team@aipitch.test" };
  const r = await run(partner, { ...goodCityPartner, preferred_city: "other", other_city: "Denver, CO" }, { db });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  const row = r.db.inserted("partner_inquiries")[0] as Row;
  assertEquals(row.preferred_city_id, null);
  assertEquals(row.other_city, "Denver, CO");
  const [mine, admin] = r.db.emails();
  assertEquals(mine.p_to, "nia@example.com");
  assertEquals(admin.p_to, "team@aipitch.test");
  assertEquals(admin.p_template, "city_partner_application_admin");
  assertEquals(admin.p_dedupe_key, "city_partner_admin:partner_inquiries-id");
  assertEquals((admin.p_payload as Row).availability, "5–10 hours a week");
  assertFalse("email" in (admin.p_payload as Row));     // contact details stay in the dashboard
});

Deno.test("City Partner: duplicate open application reports success without new emails", async () => {
  const db = new FakeDb(); db.duplicateTables.add("partner_inquiries");
  const r = await run(partner, goodCityPartner, { db });
  assertEquals(r.status, 200);
  assertEquals(r.db.emails().length, 0);
});

Deno.test("City Partner: validation", async () => {
  const cases: [Row, RegExp][] = [
    [{ linkedin_url: "" }, /LinkedIn/],
    [{ linkedin_url: "https://evil.test/in/nia" }, /LinkedIn/],
    [{ preferred_city: "" }, /city/],
    [{ preferred_city: "denver" }, /from the list/],         // exists but not on the roadmap
    [{ preferred_city: "atlantis" }, /from the list/],
    [{ preferred_city: "../x" }, /from the list/],
    [{ preferred_city: "other", other_city: "" }, /name of your city/],
    [{ professional_role: "" }, /current role/],
    [{ motivation: "" }, /why you want/],
    [{ motivation: "x".repeat(2001) }, /under 2000/],
    [{ weekly_availability: "full_time" }, /availability/],
    [{ name: "" }, /full name/],
    [{ email: "nope" }, /email/],
  ];
  for (const [patch, re] of cases) {
    const r = await run(partner, { ...goodCityPartner, ...patch });
    assertEquals(r.status, 400, JSON.stringify(patch));
    assertMatch(String((r.body as Row).error), re);
    assertEquals(r.db.inserts.length, 0);
  }
});

Deno.test("City Partner (international): country targets, other countries, preselected markets", async () => {
  // Germany is a country-level target: a typed city is kept and the application is linked to the Germany target
  let r = await run(partner, { ...goodCityPartner, country: "DE", preferred_city: "", other_city: "Munich" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  let row = r.db.inserted("partner_inquiries")[0] as Row;
  assertEquals([row.preferred_city_id, row.other_city, row.country_code], ["city-de", "Munich", "DE"]);
  assertEquals((r.db.emails()[0].p_payload as Row).city, "Munich (Germany)");
  // the homepage roadmap link preselects the market by slug; the city is optional there
  r = await run(partner, { ...goodCityPartner, country: "DE", preferred_city: "germany", other_city: "" });
  row = r.db.inserted("partner_inquiries")[0] as Row;
  assertEquals([row.preferred_city_id, row.other_city, row.country_code], ["city-de", null, "DE"]);
  assertEquals((r.db.emails()[0].p_payload as Row).city, "Germany");
  // a listed country without a roadmap market: the typed city is required, no market link
  r = await run(partner, { ...goodCityPartner, country: "FR", preferred_city: "other", other_city: "Paris" });
  row = r.db.inserted("partner_inquiries")[0] as Row;
  assertEquals([row.preferred_city_id, row.other_city, row.country_code], [null, "Paris", "FR"]);
  assertEquals((r.db.emails()[0].p_payload as Row).city, "Paris, France");
  // a roadmap CITY ignores a typed city
  r = await run(partner, { ...goodCityPartner, other_city: "Brooklyn" });
  assertEquals((r.db.inserted("partner_inquiries")[0] as Row).other_city, null);
  // an older cached form without a country field: the country comes from the market
  const { country: _c, ...old } = goodCityPartner;
  r = await run(partner, old);
  assertEquals(r.status, 200);
  assertEquals((r.db.inserted("partner_inquiries")[0] as Row).country_code, "US");
  // refused: unlisted country, market in another country, no city where one is needed, no country at all
  for (const [patch, re] of [[{ country: "RU" }, /from the list/], [{ country: "DE", preferred_city: "new-york" }, /selected country/],
    [{ country: "FR", preferred_city: "", other_city: "" }, /name of your city/], [{ country: "", preferred_city: "other", other_city: "Rome" }, /country/],
    [{ country: "" , preferred_city: "" }, /country/]] as [Row, RegExp][]) {
    const x = await run(partner, { ...goodCityPartner, ...patch });
    assertEquals(x.status, 400, JSON.stringify(patch));
    assertMatch(String((x.body as Row).error), re);
    assertEquals(x.db.inserts.length, 0);
  }
});

Deno.test("Country list: Edge Function options, migration 33 and the map data agree", async () => {
  const O = await import("../../supabase/functions/_shared/options.ts");
  const M = await import("../../public/assets/js/world-map-data.js");
  const sql = await Deno.readTextFile(new URL("../../supabase/migrations/20261201000033_international_roadmap.sql", import.meta.url));
  const body = sql.slice(sql.indexOf("create or replace function public.roadmap_country_info"), sql.indexOf("-- ---------- 2."));
  const fromSql = Object.fromEntries([...body.matchAll(/\('([A-Z]{2})','([^']+)','(united_states|europe)','([^']+)'\)/g)]
    .map(([, c, name, region]) => [c, { name, region }]));
  assertEquals(fromSql, O.COUNTRIES);
  assertEquals(Object.fromEntries(Object.entries(M.COUNTRIES as Record<string, Row>).map(([c, v]) => [c, { name: v.name, region: v.region }])), O.COUNTRIES);
  for (const [c, v] of Object.entries(M.COUNTRIES as Record<string, Row>)) {
    assert(c === "US" || String(v.d).startsWith("M"), `${c} has a map shape`);
    assert(Array.isArray(v.at) && v.at.length === 2, `${c} has a marker anchor`);
  }
});

Deno.test("City Partner emails never promise acceptance, pay or equity", () => {
  const a = renderEmail("city_partner_application_received", { name: "Nia", city: "New York" }, "https://aipitch.test");
  assertStringIncludes(a.text, "doesn't make you a City Partner");
  for (const bad of [/accepted/i, /congratulations/i, /equity/i, /salary/i, /commission/i, /%/]) assertFalse(bad.test(a.text), String(bad));
  const b = renderEmail("city_partner_application_admin", { name: "<b>Nia</b>", city: "New York", role: "Lead", availability: "5–10" }, "https://aipitch.test");
  assertFalse(b.html.includes("<b>Nia</b>"));
  assertStringIncludes(b.text, "/admin/partners.html");
});

Deno.test("Contact: saved, confirmation to the sender, summary-only team notice; message required", async () => {
  const r = await run(contact, { name: "Cal", email: "cal@x.dev", topic: "accessibility", message: "Is the venue step-free?" });
  assertEquals(r.status, 200);
  assertEquals(r.db.inserted("contact_messages").length, 1);
  const [mail] = r.db.emails();
  assertEquals([mail.p_template, mail.p_to, mail.p_dedupe_key], ["contact_message_received", "cal@x.dev", "contact:contact_messages-id"]);
  assertFalse(JSON.stringify(mail.p_payload).includes("step-free"), "the message is never echoed");
  const team = r.db.rpcs.filter(([n]) => n === "queue_team_notification").map(([, a]) => a);
  assertEquals(team, [{ p_dedupe_key: "team_contact:contact_messages-id", p_payload: { kind: "contact_message", name: "Cal", topic: "accessibility" } }]);
  assertFalse(JSON.stringify(team).includes("cal@x.dev"), "no contact details in the team notice");
  const c = renderEmail("contact_message_received", { name: "Cal", topic: "accessibility" }, "https://a.test");
  assertEquals(c.subject, "We received your message");
  // a duplicate submission sends nothing again
  const db = new FakeDb(); db.duplicateTables.add("contact_messages");
  const d = await run(contact, { name: "Cal", email: "cal@x.dev", topic: "general", message: "hi" }, { db });
  assertEquals(d.status, 200);
  assertEquals(db.emails().length, 0);
  assertEquals(db.rpcs.filter(([n]) => n === "queue_team_notification").length, 0);
  assertEquals((await run(contact, { name: "Cal", email: "cal@x.dev", topic: "general", message: "" })).status, 400);
});

const goodInvestor = { name: "Ivy", email: "ivy@fund.vc", investor_confirmed: true, event_slug: "2027-02-ai-agents" };
const goodPartner = { name: "Pat", company: "Venue Co", email: "pat@venue.co", partnership_interest: "founding_venue",
  contributions: ["venue"], city: "Boston", message: "We have a space." };

Deno.test("Team notices: each public form queues one summary-only notice; a queue failure never fails the form", async () => {
  const team = (db: FakeDb) => db.rpcs.filter(([n]) => n === "queue_team_notification").map(([, a]) => a as Row);
  let r = await run(startup, goodStartup);
  assertEquals(r.status, 200);
  let [t] = team(r.db);
  assertMatch(String(t.p_dedupe_key), /^team_startup:/);
  assertEquals((t.p_payload as Row).kind, "startup_application");
  assertFalse(JSON.stringify(t.p_payload).includes(String(goodStartup.email)));
  r = await run(investor, goodInvestor);
  [t] = team(r.db);
  assertEquals([(t.p_payload as Row).kind, String(t.p_dedupe_key).startsWith("team_investor:")], ["investor_interest", true]);
  assertFalse(JSON.stringify(t.p_payload).includes(String(goodInvestor.email)));
  r = await run(partner, goodPartner);
  [t] = team(r.db);
  assertEquals([(t.p_payload as Row).kind, String(t.p_dedupe_key).startsWith("team_partner:")], ["partner_inquiry", true]);
  assertFalse(JSON.stringify(t.p_payload).includes(String(goodPartner.email)));
  // City Partner applications keep their own admin email, not a second notice
  r = await run(partner, goodCityPartner);
  assertEquals(team(r.db).length, 0);
  // the notice is best-effort
  const db = new FakeDb();
  const orig = db.rpc.bind(db);
  db.rpc = (name: string, args: Row = {}) => name === "queue_team_notification"
    ? (db.rpcs.push([name, args]), Promise.resolve({ data: null, error: { message: "down" } })) : orig(name, args);
  const quiet = console.error; console.error = () => {};
  try { assertEquals((await run(contact, { name: "A", email: "a@a.dev", topic: "general", message: "hi" }, { db })).status, 200); }
  finally { console.error = quiet; }
});

Deno.test("team_new_submission renders every kind with the right admin page and no unknown kinds", () => {
  const cases: [Row, string, string][] = [
    [{ kind: "startup_application", name: "Ann", startup_name: "Acme", event_label: "E" }, "New pitch application: Acme", "/admin/index.html"],
    [{ kind: "investor_interest", name: "Ivo", event_label: "E" }, "New investor registration", "/admin/index.html"],
    [{ kind: "partner_inquiry", name: "Pat", company: "Co", interest: "event_sponsor" }, "New partner inquiry: Co", "/admin/index.html"],
    [{ kind: "contact_message", name: "Cal", topic: "accessibility" }, "New contact message", "/admin/index.html"],
    [{ kind: "member_report", reason: "harassment" }, "New member report", "/admin/vip.html"],
  ];
  for (const [p, subject, path] of cases) {
    const r = renderEmail("team_new_submission", p, "https://a.test");
    assertStringIncludes(r.subject, subject);
    assertStringIncludes(r.text, `https://a.test${path}`);
    assertStringIncludes(r.text, "team notifications");
  }
  assertThrows(() => renderEmail("team_new_submission", { kind: "nope" }, "https://a.test"));
  const x = renderEmail("team_new_submission", { kind: "contact_message", name: "<b>x</b>", topic: "general" }, "https://a.test");
  assertFalse(x.html.includes("<b>x</b>"));
});

Deno.test("vip_payment_failed states the 7-day grace and what happens after", () => {
  const r = renderEmail("vip_payment_failed", {}, "https://a.test");
  assertStringIncludes(r.text, "7 days after the end of your paid month");
  assertStringIncludes(r.text, "your access ends until you pay or subscribe again");
});

Deno.test("VIP list: interest only, consent recorded, no trial fields", async () => {
  const r = await run(vip, { name: "Vic", email: "vic@x.dev", marketing_consent: true, trial_days: 90, status: "active" });
  assertEquals(r.status, 200);
  const [row] = r.db.inserted("vip_interest") as Row[];
  assertFalse("trial_days" in row); assertFalse("status" in row);
  assertEquals((r.db.inserted("consent_records")[0] as Row).granted, true);
});

Deno.test("Waitlist: event required, confirmation queued with dedupe key", async () => {
  assertEquals((await run(waitlist, { name: "W", email: "w@x.dev", category: "attendee" })).status, 400);
  const r = await run(waitlist, { name: "W", email: "w@x.dev", category: "attendee", event_slug: "2027-02-ai-agents" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.db.emails()[0].p_dedupe_key, "waitlist:event_waitlist-id");
  const db = new FakeDb(); db.duplicateTables.add("event_waitlist");
  const d = await run(waitlist, { name: "W", email: "w@x.dev", category: "attendee", event_slug: "2027-02-ai-agents" }, { db });
  assertEquals(d.body.already, true);
  assertEquals(db.emails().length, 0);
});

// ---------- validation helpers ----------
Deno.test("Validators: strip control chars, de-duplicate lists", () => {
  assertEquals(V.text({ a: "hi\u0000there\n" }, "a", "a", 50), "hithere");
  assertEquals(V.many({ a: ["x", "x"] }, "a", ["x"] as const, "bad"), ["x"]);
  assertThrows(() => V.httpsUrl({ u: "https://localhost" }, "u", "a link"), V.Invalid);
});

// ---------- email templates ----------
Deno.test("Templates: every template renders, payload is escaped, text has no HTML", () => {
  for (const t of TEMPLATE_NAMES) {
    const X = "<script>x</script>";
    const fields = ["name", "startup_name", "event_label", "organization", "company", "event_when", "venue", "venue_address",
      "city", "ticket_kind", "deadline", "complimentary_until", "period_end", "description", "event", "partner"];
    const payload: Record<string, unknown> = Object.fromEntries(fields.map(f => [f, X]));
    Object.assign(payload, { ticket_path: "/ticket.html?t=abc", pay_path: "/presenter-pay.html?p=abc", event_path: "/event.html?e=x",
      amount_cents: 2900, price_cents: 5900, currency: "usd", reason: t === "ticket_cancelled" ? "event_cancelled" : undefined, paid: true,
      days_left: 7, access: "complimentary", ends: "period_end", dashboard_path: "/dashboard.html", issues: [{ level: "error", text: X }],
      kind: t === "team_new_submission" ? "partner_inquiry" : undefined, topic: "general", interest: X,
      count: 2, paid_on: X, reference: X, status: "suspended", ga_rate_cents: 500, presenter_rate_cents: 1000 });
    const r = renderEmail(t, payload, "https://aipitch.test/");
    assert(r.subject.length > 0 && !r.subject.includes("\n"), t);
    assertFalse(r.html.includes("<script>x"), t);
    assertStringIncludes(r.html, "&lt;script&gt;", t);
    assertFalse(/<[a-z]/i.test(r.text.replaceAll(X, "")), t);
    assertFalse(/undefined|NaN|\[object/.test(r.text), `${t}: ${r.text}`);
  }
  assertThrows(() => renderEmail("nope", {}, "https://x.test"));
  const refund = renderEmail("ticket_cancelled", { reason: "refunded", amount_cents: 2900, currency: "usd", event_label: "E" }, "https://a.test");
  assertStringIncludes(refund.text, "$29.00");
  const tk = renderEmail("ticket_confirmation", { name: "Ann", event_label: "E", ticket_kind: "General admission", ticket_path: "/ticket.html?t=TOK" }, "https://a.test/");
  assertStringIncludes(tk.text, "https://a.test/ticket.html?t=TOK");
});

Deno.test("ops_alert lists the issues and links to Admin → Operations; footers give the right reason", () => {
  const r = renderEmail("ops_alert", { issues: [{ code: "email_stalled", level: "error", text: "3 emails <overdue>" },
    { code: "usage_db", level: "warning", text: "Database at 82%" }] }, "https://a.test");
  assertMatch(r.subject, /2 items need attention \(action needed\)/);
  assertStringIncludes(r.text, "Action needed: 3 emails <overdue>");
  assertStringIncludes(r.html, "3 emails &lt;overdue&gt;");
  assertStringIncludes(r.text, "https://a.test/admin/operations.html");
  assertStringIncludes(r.text, "operations alerts");
  assertStringIncludes(renderEmail("ticket_confirmation", {}, "https://a.test").text, "ticket or presenter booking");
  assertStringIncludes(renderEmail("vip_welcome", {}, "https://a.test").html, "member of the Beyond Network");
  assertStringIncludes(renderEmail("waitlist_confirmation", {}, "https://a.test").text, "submitted a form");
  // footer location: the company is in Appleton, Wisconsin (events still take place in Boston)
  const w = renderEmail("waitlist_confirmation", {}, "https://a.test").html;
  assertStringIncludes(w, "Appleton, Wisconsin");
  assert(!w.includes("Boston, Massachusetts"));
});

Deno.test("Templates match the database CHECK list", async () => {
  // The latest migration that rewrites the template CHECK list must contain every template, and vice versa.
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const files = [...Deno.readDirSync(dir)].map(e => e.name).filter(n => n.endsWith(".sql")).sort();
  let sql = "";
  for (const f of files) { const t = Deno.readTextFileSync(new URL(f, dir)); if (t.includes("add constraint email_outbox_template_check")) sql = t; }
  const check = sql.slice(sql.indexOf("add constraint email_outbox_template_check"));
  const listed = [...check.slice(0, check.indexOf(";")).matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort();
  assertEquals(listed, [...TEMPLATE_NAMES].sort());
});

// ---------- send-emails worker ----------
const SECRET = "s".repeat(32);
function worker(responses: (number | Error | [number, Row])[], db = new FakeDb(), env: Row = {}) {
  const sent: { headers: Headers; body: Row }[] = [];
  const sleeps: number[] = [];
  const fetchFake = (_u: string | URL | Request, init?: RequestInit) => {
    const next = responses.shift()!;
    sent.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    if (next instanceof Error) return Promise.reject(next);
    const [status, body] = Array.isArray(next) ? next : [next, { id: `re_${next}` }];
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  const allEnv: Row = { EMAIL_CRON_SECRET: SECRET, RESEND_API_KEY: "re_test", EMAIL_FROM: "AI Pitch & Beyond <hi@aipitch.test>", SITE_URL: "https://aipitch.test", ...env };
  const h = sendEmailsHandler({ db: () => db, fetch: fetchFake as typeof fetch, env: k => allEnv[k] as string | undefined,
    sleep: ms => { sleeps.push(ms); return Promise.resolve(); }, now: () => new Date("2027-01-15T18:30:00Z") });
  return { h, db, sent, sleeps };
}
const call = (h: (r: Request) => Promise<Response>, secret = SECRET) =>
  h(new Request("https://fn.test/", { method: "POST", headers: { "x-cron-secret": secret } }));

Deno.test("send-emails: refuses wrong secret and unconfigured secret", async () => {
  assertEquals((await call(worker([]).h, "wrong")).status, 401);
  assertEquals((await call(worker([], new FakeDb(), { EMAIL_CRON_SECRET: "short" }).h, "short")).status, 500);
  assertEquals((await worker([]).h(new Request("https://fn.test/"))).status, 405);
});

Deno.test("send-emails: sent / permanent / retry / network error are recorded correctly", async () => {
  const db = new FakeDb();
  const mk = (n: number) => ({ id: `m${n}`, dedupe_key: `k${n}`, to_email: `p${n}@x.dev`, template: "waitlist_confirmation", payload: { name: "P", event_label: "E" } });
  db.rpcResults.claim_emails = [mk(1), mk(2), mk(3), mk(4), { ...mk(5), template: "bogus" }];
  const { h, sent } = worker([200, 422, 503, new Error("ECONNRESET")], db);
  const r = await (await call(h)).json();
  assertEquals(r, { ok: true, sent: 1, retry: 2, failed: 2, deferred: 0 });
  assertEquals(sent[0].headers.get("idempotency-key"), "k1");
  assertEquals(sent[0].body.to, ["p1@x.dev"]);
  assert(typeof sent[0].body.text === "string" && typeof sent[0].body.html === "string");
  const marks = db.rpcs.filter(([n]) => n.startsWith("mark_email"));
  assertEquals(marks.map(([n, a]) => [n, a.p_id, a.p_permanent]), [
    ["mark_email_sent", "m1", undefined],
    ["mark_email_failed", "m2", true],
    ["mark_email_failed", "m3", false],
    ["mark_email_failed", "m4", false],
    ["mark_email_failed", "m5", true],
  ]);
  assertEquals(sent.length, 4); // the unrenderable email never reached Resend
});

Deno.test("send-emails: Resend daily quota defers this email and the rest of the batch, without using attempts", async () => {
  const db = new FakeDb();
  const mk = (n: number) => ({ id: `m${n}`, dedupe_key: `k${n}`, to_email: `p${n}@x.dev`, template: "waitlist_confirmation", payload: { name: "P", event_label: "E" } });
  db.rpcResults.claim_emails = [mk(1), mk(2), mk(3)];
  const { h, sent, sleeps } = worker([200, [429, { name: "daily_quota_exceeded", message: "quota" }]], db);
  assertEquals(await (await call(h)).json(), { ok: true, sent: 1, retry: 0, failed: 0, deferred: 2 });
  assertEquals(sent.length, 2, "nothing sent after the quota was reached");
  assertEquals(sleeps, [550], "sends are paced under Resend's rate limit");
  const deferred = db.rpcs.filter(([n]) => n === "mark_email_deferred");
  assertEquals(deferred.map(([, a]) => [a.p_id, a.p_until]), [["m2", "2027-01-16T00:05:00.000Z"], ["m3", "2027-01-16T00:05:00.000Z"]]);
  assertFalse(db.rpcs.some(([n]) => n === "mark_email_failed"));
  const beat = db.rpcs.find(([n]) => n === "email_worker_heartbeat")![1].p_result as Row;
  assertEquals([beat.ok, beat.deferred, beat.quota_until], [true, 2, "2027-01-16T00:05:00.000Z"]);
});

Deno.test("send-emails: rate limit and monthly quota waits; idempotency key per administrator retry", () => {
  const now = new Date("2027-01-31T23:59:00Z");
  assertEquals(quotaWait(200, {}, now), null);
  assertEquals(quotaWait(500, {}, now), null);
  assertEquals(quotaWait(429, { name: "rate_limit_exceeded" }, now), { until: new Date("2027-02-01T00:00:00Z"), stopBatch: false });
  assertEquals(quotaWait(429, { name: "monthly_quota_exceeded" }, now)?.until.toISOString(), "2027-02-01T00:05:00.000Z");
  assertEquals(quotaWait(429, { name: "daily_quota_exceeded" }, new Date("2027-12-31T10:00:00Z"))?.until.toISOString(), "2028-01-01T00:05:00.000Z");
  assertEquals(idempotencyKey({ dedupe_key: "k" }), "k");
  assertEquals(idempotencyKey({ dedupe_key: "k", send_generation: 0 }), "k");
  assertEquals(idempotencyKey({ dedupe_key: "k", send_generation: 2 }), "k:r2");
});

Deno.test("send-emails: a misconfigured worker records why (after the secret check), and claims nothing", async () => {
  const db = new FakeDb();
  const { h, sent } = worker([], db, { RESEND_API_KEY: undefined });
  assertEquals((await call(h)).status, 500);
  assertEquals(sent.length, 0);
  assertEquals(db.rpcs.map(([n]) => n), ["email_worker_heartbeat"]);
  assertEquals((db.rpcs[0][1].p_result as Row).ok, false);
  const db2 = new FakeDb();
  await call(worker([], db2, { RESEND_API_KEY: undefined }).h, "wrong");
  assertEquals(db2.rpcs.length, 0, "an unauthenticated caller cannot write the heartbeat");
});

Deno.test("Resend status classification", () => {
  assertEquals([200, 201, 400, 401, 403, 409, 422, 429, 500, 503].map(classify),
    ["sent", "sent", "permanent", "permanent", "permanent", "retry", "permanent", "retry", "retry", "retry"]);
});

// ---------- consistency: server allow-lists ↔ database CHECKs ↔ HTML form options ----------
Deno.test("Allowed values match the migration CHECKs and the HTML forms", async () => {
  const O = await import("../../supabase/functions/_shared/options.ts");
  const sql = await Deno.readTextFile(new URL("../../supabase/migrations/20261201000002_launch_forms.sql", import.meta.url));
  const core = await Deno.readTextFile(new URL("../../supabase/migrations/20261201000001_core.sql", import.meta.url));
  const m29 = await Deno.readTextFile(new URL("../../supabase/migrations/20261201000029_expansion_roadmap_city_partners.sql", import.meta.url));
  const quoted = (list: readonly string[]) => list.map(v => `'${v}'`).join(",");
  assertStringIncludes(m29, quoted([...O.PARTNER_INTERESTS, "city_partner"]), "city_partner partnership_interest CHECK");
  for (const [name, list] of Object.entries(O)) {
    if (name === "COUNTRIES" || name === "COUNTRY_CODES") continue;   // checked in "Country list: …"
    const src = name === "WAITLIST_CATEGORIES" ? core : name === "WEEKLY_AVAILABILITY" ? m29 : sql;
    assertStringIncludes(src, quoted(list as readonly string[]), `${name} not identical in migration`);
  }
  const html = (f: string) => Deno.readTextFile(new URL(`../../public/${f}`, import.meta.url));
  const values = (h: string, name: string) => {
    const sel = h.match(new RegExp(`<select[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`))?.[1] ?? "";
    const opts = [...sel.matchAll(/<option value="([^"]*)"/g)].map(m => m[1]).filter(Boolean);
    const boxes = [...h.matchAll(new RegExp(`name="${name}" value="([^"]+)"`, "g"))].map(m => m[1]);
    return [...opts, ...boxes];
  };
  const cases: [string, string, readonly string[]][] = [
    ["pitch.html", "stage", O.STAGES], ["pitch.html", "looking_for", O.LOOKING_FOR],
    ["partners.html", "partnership_interest", O.PARTNER_INTERESTS], ["partners.html", "contributions", O.CONTRIBUTIONS],
    ["contact.html", "topic", O.CONTACT_TOPICS],
    ["partners.html", "weekly_availability", O.WEEKLY_AVAILABILITY], ["index.html", "category", O.WAITLIST_CATEGORIES],
  ];
  // Still accepted by the server and the database (older cached pages), deliberately no longer offered on the form:
  // venue partnerships are arranged privately.
  const NOT_ON_FORM: Record<string, string[]> = { partnership_interest: ["founding_venue"], contributions: ["venue"] };
  // The City Partner form (partners.html#city-partner) sends its type as a hidden field.
  const HIDDEN: Record<string, string[]> = { partnership_interest: ["city_partner"] };
  for (const [file, field, allowed] of cases) {
    const v = values(await html(file), field);
    const expected = [...allowed.filter(x => !(NOT_ON_FORM[field] || []).includes(x)), ...(HIDDEN[field] || [])];
    assertEquals([...v].sort(), [...expected].sort(), `${file} ${field}`);
  }
});

// ---------- Affiliate Program ----------
const { spec: affiliateClick } = await import("../../supabase/functions/affiliate-click/handler.ts");
Deno.test("affiliate-click: counts the visit; a token only with consent; bad codes refused; no Turnstile needed", async () => {
  let db = new FakeDb(); db.rpcResults.affiliate_record_click = { ok: true, token: "t".repeat(32), expires_at: "2027-01-16T00:00:00Z" };
  let r = await run(affiliateClick, { ref: "AbCdEfGh23", consent: true }, { db });
  assertEquals(r.status, 200);
  assertEquals(r.body, { ok: true, valid: true, token: "t".repeat(32), expires_at: "2027-01-16T00:00:00Z" });
  assertEquals(db.rpcs.find(([n]) => n === "affiliate_record_click")![1], { p_code: "AbCdEfGh23", p_consent: true, p_ip: "1.2.3.4" });
  db = new FakeDb(); db.rpcResults.affiliate_record_click = { ok: true, token: null };
  r = await run(affiliateClick, { ref: "AbCdEfGh23", consent: "yes" }, { db });   // only a real true counts as consent
  assertEquals(db.rpcs.find(([n]) => n === "affiliate_record_click")![1].p_consent, false);
  assertEquals(r.body, { ok: true, valid: true });
  db = new FakeDb(); db.rpcResults.affiliate_record_click = { ok: false };
  r = await run(affiliateClick, { ref: "Unknown123", consent: true }, { db });
  assertEquals(r.body, { ok: true, valid: false });
  for (const ref of ["short", "AbCdEfGh23!", "../../etc12", 1234567890, null]) {
    const x = await run(affiliateClick, { ref, consent: true });
    assertEquals(x.status, 400, String(ref));
    assertEquals(x.db.rpcs.filter(([n]) => n === "affiliate_record_click").length, 0);
  }
  // Turnstile isn't asked for (no visible form); the rate limit still applies
  r = await run(affiliateClick, { ref: "AbCdEfGh23", consent: true }, { human: false });
  assertEquals(r.status, 200);
  db = new FakeDb(); db.rateAllowed = false;
  assertEquals((await run(affiliateClick, { ref: "AbCdEfGh23", consent: true }, { db })).status, 429);
});

Deno.test("Pitch application: a referral token is attached to the application (commission only if approved and paid)", async () => {
  const tok = "Abc_DEF-1234567890abcdefghijklmnopqrstu";
  let r = await run(startup, { ...goodStartup, ref_token: tok });
  assertEquals(r.status, 200);
  assertEquals(r.db.rpcs.find(([n]) => n === "affiliate_attach")![1],
    { p_token: tok, p_user: null, p_reservation: null, p_application: "startup_applications-id" });
  assertFalse("ref" in (r.db.inserted("startup_applications")[0] as Row), "token not stored on the row");
  r = await run(startup, { ...goodStartup, ref_token: "bad token" });
  assertEquals(r.db.rpcs.filter(([n]) => n === "affiliate_attach").length, 0);
  r = await run(startup, goodStartup);
  assertEquals(r.db.rpcs.filter(([n]) => n === "affiliate_attach").length, 0);
});

Deno.test("Affiliate emails: amounts, no buyer details, opt-out note on optional ones", () => {
  const e = renderEmail("affiliate_commission_earned", { name: "Ava", ticket_kind: "General Admission", event_label: "AI Pitch Night: X",
    city: "Boston", amount_cents: 500, currency: "usd" }, "https://a.test");
  assertEquals(e.subject, "You earned $5.00 in commission");
  assertStringIncludes(e.text, "turn off these emails");
  const a = renderEmail("affiliate_activated", { name: "Ava", ga_rate_cents: 500, presenter_rate_cents: 1000 }, "https://a.test");
  assertStringIncludes(a.text, "$5.00 for each General Admission ticket and $10.00 for each presenter ticket");
  assertStringIncludes(a.text, "https://a.test/affiliate.html");
  assertStringIncludes(a.text, "affiliate account");
  assertStringIncludes(renderEmail("affiliate_commissions_available", { count: 1, amount_cents: 1000 }, "https://a.test").text, "One commission totalling $10.00 is now available");
  assertStringIncludes(renderEmail("affiliate_payout_recorded", { amount_cents: 2500, paid_on: "January 5, 2027", reference: "TRX-1" }, "https://a.test").text,
    "payout of $25.00 on January 5, 2027 (reference TRX-1)");
  assertEquals(renderEmail("affiliate_status_changed", { status: "suspended" }, "https://a.test").subject, "Your affiliate account has been suspended");
  assertEquals(renderEmail("affiliate_status_changed", { status: "deactivated" }, "https://a.test").subject, "Your affiliate account has been closed");
});
