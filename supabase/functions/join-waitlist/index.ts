// POST { name, email, event_slug, category, interests?, marketing_consent?, website (honeypot), turnstile_token? }
import { admin, clean, clientIp, cors, EMAIL_RE, json, verifyTurnstile } from "../_shared/http.ts";

const CATEGORIES = ["attendee", "founder", "investor", "professional"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(req, { error: "Send the form as JSON." }, 400); }

  // Honeypot: bots fill hidden fields. Pretend success, store nothing.
  if (clean(body.website, 200)) return json(req, { ok: true });

  const name = clean(body.name, 120);
  const email = clean(body.email, 254).toLowerCase();
  const slug = clean(body.event_slug, 120);
  const category = clean(body.category, 20);
  const interests = clean(body.interests, 300);
  const marketing = body.marketing_consent === true;

  if (!name) return json(req, { error: "Enter your name." }, 400);
  if (!EMAIL_RE.test(email)) return json(req, { error: "Enter a valid email address." }, 400);
  if (!CATEGORIES.includes(category)) return json(req, { error: "Choose how you're attending." }, 400);

  const ip = clientIp(req);
  if (!(await verifyTurnstile(clean(body.turnstile_token, 2048), ip)))
    return json(req, { error: "We couldn't verify you're human. Refresh the page and try again." }, 400);

  const db = admin();
  const { data: allowed } = await db.rpc("rate_limit_hit", { p_bucket: `waitlist:${ip}`, p_max: 8, p_window_seconds: 3600 });
  if (allowed === false) return json(req, { error: "Too many sign-ups from this connection. Try again in an hour." }, 429);

  const { data: ev } = await db.from("events").select("id, status, is_published")
    .eq("slug", slug).maybeSingle();
  if (!ev || !ev.is_published || ["completed", "cancelled"].includes(ev.status))
    return json(req, { error: "That event isn't taking waitlist sign-ups. Pick another event." }, 400);

  const { error } = await db.from("event_waitlist").insert({
    event_id: ev.id, name, email, category, interests: interests || null, marketing_consent: marketing,
  });
  if (error && error.code === "23505") return json(req, { ok: true, already: true }); // duplicate: no info leak
  if (error) { console.error(error); return json(req, { error: "Sign-up didn't save. Try again in a minute." }, 500); }

  await db.from("consent_records").insert({ email, consent_type: "marketing", granted: marketing, source: "waitlist_form" });
  // Confirmation email is queued in Stage 2 (email_outbox + Resend worker).
  return json(req, { ok: true });
});
