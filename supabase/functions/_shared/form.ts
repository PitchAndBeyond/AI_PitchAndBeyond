// One request pipeline for every public form:
// OPTIONS/POST only → size limit → JSON → honeypot → validation → Turnstile → rate limit → save.
// Each form only supplies validate() and save(). Prices, roles, user IDs and statuses are never read
// from the browser: save() builds the row itself, and the database applies defaults.
import { admin, clientIp, cors, json, verifyTurnstile } from "./http.ts";
import { type Body, Invalid } from "./validate.ts";
import { PaymentsNotConfigured, realStripe, type StripeApi } from "./stripe.ts";

// deno-lint-ignore no-explicit-any
export type Db = any; // supabase-js client (or a test double with the same calls)

export interface FormSpec<T> {
  name: string;                                   // also the rate-limit bucket prefix
  rate: { max: number; windowSeconds: number };
  skipTurnstile?: boolean;                        // only for requests sent without a visible form (affiliate-click)
  validate(body: Body): T;
  // response: extra fields for the browser (e.g. a Stripe Checkout url). Never personal data of others.
  // req: the incoming request (e.g. to identify a signed-in caller from their own token). Never trusted for prices.
  save(data: T, db: Db, deps: Deps, req: Request): Promise<{ already?: boolean; response?: Record<string, unknown> }>;
}
export interface Deps {
  db: () => Db;
  verifyTurnstile: (token: string, ip: string) => Promise<boolean>;
  stripe: () => StripeApi;
  env: (k: string) => string | undefined;
  userDb?: (authorization: string) => Db;   // client acting as the caller (default: anon key + their token)
}
export const defaultDeps: Deps = { db: admin, verifyTurnstile, stripe: () => realStripe(), env: k => Deno.env.get(k) };

const MAX_BYTES = 20_000;

export function formHandler<T>(spec: FormSpec<T>, deps: Deps = defaultDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES)
      return json(req, { error: "That's more text than this form accepts. Shorten it and try again." }, 413);

    let body: Body;
    try {
      const raw = await req.text();
      if (raw.length > MAX_BYTES) return json(req, { error: "That's more text than this form accepts. Shorten it and try again." }, 413);
      body = JSON.parse(raw);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    } catch { return json(req, { error: "Send the form as JSON." }, 400); }

    // Honeypot: bots fill hidden fields. Pretend success, store nothing.
    if (typeof body.website === "string" && body.website.trim()) return json(req, { ok: true });

    let data: T;
    try { data = spec.validate(body); } catch (e) {
      if (e instanceof Invalid) return json(req, { error: e.message }, 400);
      throw e;
    }

    const ip = clientIp(req);
    const token = typeof body.turnstile_token === "string" ? body.turnstile_token.slice(0, 2048) : "";
    if (!spec.skipTurnstile && !(await deps.verifyTurnstile(token, ip)))
      return json(req, { error: "We couldn't verify you're human. Refresh the page and try again." }, 400);

    const db = deps.db();
    const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
      p_bucket: `${spec.name}:${ip}`, p_max: spec.rate.max, p_window_seconds: spec.rate.windowSeconds,
    });
    // Fail closed: without a working rate limit the form would be open to floods.
    if (rlError) {
      console.error(`${spec.name}: rate limit check failed`, rlError);
      return json(req, { error: "This form is temporarily unavailable. Try again in a few minutes." }, 503);
    }
    if (allowed === false)
      return json(req, { error: "Too many submissions from this connection. Try again in an hour." }, 429);

    try {
      const r = await spec.save(data, db, deps, req);
      // A duplicate looks like success so the form can't be used to check who has signed up.
      return json(req, { ok: true, ...(r.already ? { already: true } : {}), ...(r.response ?? {}) });
    } catch (e) {
      if (e instanceof Invalid) return json(req, { error: e.message }, 400);
      if (e instanceof PaymentsNotConfigured) {
        console.error(`${spec.name}: ${e.message}`);
        return json(req, { error: "Payments aren't set up yet. Please try again later." }, 503);
      }
      console.error(`${spec.name} save failed`, e);
      return json(req, { error: "Your submission didn't save. Try again in a minute." }, 500);
    }
  };
}

// Insert a row; returns its id, or null if it was a duplicate (unique violation).
export async function insertOnce(db: Db, table: string, row: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await db.from(table).insert(row).select("id").single();
  if (error?.code === "23505") return null;
  if (error) throw error;
  return data.id as string;
}

// Queue a transactional email. dedupe_key makes this safe to call more than once.
export async function queueEmail(db: Db, dedupeKey: string, to: string, template: string, payload: Record<string, unknown>) {
  const { error } = await db.rpc("enqueue_email", { p_dedupe_key: dedupeKey, p_to: to, p_template: template, p_payload: payload });
  if (error) console.error("enqueue_email failed", dedupeKey, error); // the submission itself is already saved
}

// Tell the team about a new submission (address set in Admin → Operations; none set = nothing queued).
// The payload is a short summary only: contact details and message text stay in the admin dashboard.
export async function notifyTeam(db: Db, dedupeKey: string, payload: Record<string, unknown>) {
  const { error } = await db.rpc("queue_team_notification", { p_dedupe_key: dedupeKey, p_payload: payload });
  if (error) console.error("queue_team_notification failed", dedupeKey, error); // the submission itself is already saved
}

// Consent history is evidence: a failed write is logged (the submission itself is already saved).
export async function recordConsent(db: Db, rows: Record<string, unknown> | Record<string, unknown>[]) {
  const res = await db.from("consent_records").insert(rows) as { error?: unknown } | undefined;
  if (res?.error) console.error("consent_records insert failed", res.error);
}

export interface EventRef { id: string; city_id: string; theme: string; planned_month: string; event_type: string }

// Resolve an event slug from the browser. Empty slug = "any event" (null). Unknown/closed slug = error.
export async function findEvent(db: Db, slug: string | null, required = false): Promise<EventRef | null> {
  if (!slug) { if (required) throw new Invalid("Choose an event."); return null; }
  const { data: ev } = await db.from("events")
    .select("id, city_id, theme, planned_month, event_type, status, is_published").eq("slug", slug).maybeSingle();
  if (!ev || !ev.is_published || ["completed", "cancelled"].includes(ev.status))
    throw new Invalid("That event isn't taking sign-ups. Pick another event.");
  return ev as EventRef;
}

export function eventLabel(ev: EventRef | null): string {
  if (!ev) return "any upcoming event";
  const m = new Date(ev.planned_month.slice(0, 7) + "-15T12:00:00Z")
    .toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return `${ev.event_type}: ${ev.theme} (${m})`;
}

// Affiliate referral token from the visitor's first-party cookie (sent by the page; validated in the database).
export const REF_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
export const refToken = (b: Record<string, unknown>): string | null =>
  typeof b.ref_token === "string" && REF_TOKEN.test(b.ref_token) ? b.ref_token : null;

// Link a referral to a checkout reservation or a pitch application. Never blocks the purchase or the application.
export async function attachReferral(db: Db, token: string | null, target: { reservation?: string; application?: string }, user: string | null = null) {
  if (!token) return null;
  const { data, error } = await db.rpc("affiliate_attach", { p_token: token, p_user: user,
    p_reservation: target.reservation ?? null, p_application: target.application ?? null });
  if (error) { console.error("affiliate_attach failed", error); return null; }
  return data as string;
}
