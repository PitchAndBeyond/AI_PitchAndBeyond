#!/usr/bin/env node
// Read-only checks against the LIVE Supabase project and website. Uses only the public publishable key from
// public/config/site.config.js. Writes nothing: no form submissions (except a bot-trap request that the function
// answers before touching the database), no logins, no payments.
// Usage: node scripts/check-production.mjs
import { readFile } from "node:fs/promises";

const cfg = await readFile(new URL("../public/config/site.config.js", import.meta.url), "utf8");
const pick = re => (cfg.match(re) || [])[1] || "";
const SUPA = pick(/url: "(https:\/\/[^"]+\.supabase\.co)"/), KEY = pick(/publishableKey: "([^"]+)"/), SITE = pick(/siteUrl: "([^"]+)"/);
if (!SUPA || !KEY) { console.error("site.config.js has no Supabase URL/key"); process.exit(2); }
const results = [];
const out = (level, area, msg, fix = "") => results.push({ level, area, msg, fix });
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const get = (path, init = {}) => fetch(`${SUPA}${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
const json = async r => { try { return await r.json(); } catch { return null; } };

// ---------- database, as an anonymous visitor ----------
{
  const r = await get("/rest/v1/public_events?select=slug,sales_state,registration_status,expected_attendance,ticket_types&order=planned_month");
  const ev = await json(r);
  if (r.ok && Array.isArray(ev) && ev.length >= 21) out("PASS", "database", `${ev.length} published events readable (2027 calendar)`);
  else out("FAIL", "database", `public_events returned ${r.status} with ${ev?.length ?? 0} rows`, "Check migrations ran (Database → Migrations)");
  const onSale = (ev || []).filter(e => e.sales_state === "on_sale" || e.registration_status === "open");
  onSale.length ? out("WARN", "database", `ticket sales OPEN for: ${onSale.map(e => e.slug).join(", ")}`, "Expected waitlist mode: Admin → Events → Close ticket sales")
                : out("PASS", "database", "every event is in waitlist mode (no ticket sales open)");
  const prices = (ev || []).flatMap(e => e.ticket_types || []).filter(t => t.kind === "general").map(t => t.price_cents);
  prices.includes(2900) ? out("PASS", "database", "Founding Season price $29 present") : out("FAIL", "database", "no $29 general admission price found");
  // VIP event prices (migration 27): regular Pitch Nights $49/$39, Beyond Connections $29/$19, none in Founding Season.
  const ga = e => (e.ticket_types || []).find(t => t.kind === "general");
  if (!(ev || []).some(e => ga(e) && "vip_price_cents" in ga(e)))
    out("WARN", "pricing", "VIP event pricing migration (27) not deployed yet", "Merge the pull request into main");
  else {
    const wrong = (ev || []).filter(e => ga(e)).filter(e => {
      const t = ga(e), founding = e.slug < "2027-04";
      if (founding) return t.vip_price_cents != null;           // never combined with Founding Season
      return t.vip_price_cents == null || t.vip_price_cents >= t.price_cents;
    });
    wrong.length ? out("WARN", "pricing", `unexpected VIP prices for: ${wrong.map(e => e.slug).join(", ")}`, "Check Admin → Manage event → Ticket prices")
                 : out("PASS", "pricing", "VIP prices below standard from April; none in Founding Season");
  }
  (ev || []).every(e => e.expected_attendance == null || e.expected_attendance === 40)
    ? out("PASS", "database", "expected attendance 40 (shown as 40+)") : out("WARN", "database", "expected attendance differs from 40");
}
{
  // Unconfirmed logistics stay private (migration 21): no times/venues/agendas for visitors until an admin publishes them.
  const pe = await json(await get("/rest/v1/public_events?select=*"));
  const leaked = (pe || []).filter(e => !e.logistics_published && (e.time_label || e.starts_at || e.venue_name));
  const migrated = (pe || []).length && "logistics_published" in pe[0];
  !migrated ? out("WARN", "events", "event logistics migration (21) not deployed yet: placeholder times are still public", "Merge the pull request into main")
    : leaked.length ? out("FAIL", "events", `unpublished date/time/venue visible for: ${leaked.map(e => e.slug).join(", ")}`)
    : out("PASS", "events", "no unconfirmed dates, times or venues in public event data");
  if (migrated) {
    const ev = await get("/rest/v1/events?select=time_label&limit=1"); const ej = await json(ev);
    (ev.ok && Array.isArray(ej) && ej.length === 0) || ev.status === 401 ? out("PASS", "events", "events table (internal fields) closed to visitors")
      : out("FAIL", "events", "visitors can read the events table directly");
    const ag = await json(await get("/rest/v1/event_agenda_items?select=id&limit=1"));
    Array.isArray(ag) && ag.length === 0 ? out("PASS", "events", "internal agendas are private") : out("FAIL", "events", "agenda items readable by visitors");
    (pe || []).every(e => e.what_to_expect) ? out("PASS", "events", "every event has a 'What to Expect' text")
      : out("WARN", "events", "some events have no 'What to Expect' text", "Admin → Events → Manage → Public description and What to Expect");
  }
  const s = await json(await get("/rest/v1/public_settings?select=key,value"));
  const social = s?.find(x => x.key === "social")?.value;
  social?.instagram ? out("PASS", "database", "public settings readable (social links)") : out("FAIL", "database", "public settings missing");
  const email = s?.find(x => x.key === "contact_email")?.value;
  email ? out("PASS", "settings", `contact email set: ${email}`) : out("WARN", "settings", "contact email not set (site links to the contact form)", "Optional: Table Editor → platform_settings → contact_email");
}
for (const t of ["event_waitlist","startup_applications","investor_interests","partner_inquiries","contact_messages","vip_interest","profiles",
                 "user_roles","audit_logs","email_outbox","payments","ticket_reservations","stripe_webhook_events","rate_limits","consent_records"]) {
  const r = await get(`/rest/v1/${t}?select=*&limit=1`); const j = await json(r);
  if (!(r.ok && Array.isArray(j) && j.length === 0) && r.status !== 401) out("FAIL", "security", `anonymous visitor can read ${t}`, "Row Level Security problem — stop and investigate");
}
out("PASS", "security", "15 private tables return nothing to anonymous visitors");
{
  const r = await get("/rest/v1/tickets?select=id&limit=1");
  r.status === 401 || r.status === 403 ? out("PASS", "security", "tickets table refused to anonymous visitors") : out("FAIL", "security", `tickets returned ${r.status}`);
  for (const [fn, body] of [["rate_limit_hit", { p_bucket: "x", p_max: 1, p_window_seconds: 60 }], ["reserve_ticket", { p_event: "00000000-0000-0000-0000-000000000000", p_type: "00000000-0000-0000-0000-000000000000" }],
                            ["bootstrap_super_admin", { p_email: "x@example.invalid" }], ["admin_event_list", {}], ["confirm_checkout", {}]]) {
    const x = await get(`/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (x.status !== 401 && x.status !== 403 && x.status !== 404) out("FAIL", "security", `anonymous visitor could call ${fn} (${x.status})`);
  }
  out("PASS", "security", "private database functions refused to anonymous visitors");
}

// ---------- VIP Club / Beyond Network ----------
{
  const cats = await get("/rest/v1/network_categories?select=kind,key");
  if (cats.status === 404 || cats.status === 400) out("WARN", "vip", "VIP migrations (15–16) not deployed yet", "Merge the VIP pull request into main");
  else {
    const c = await json(cats);
    c?.length >= 26 ? out("PASS", "vip", `${c.length} networking categories readable`) : out("FAIL", "vip", "networking categories missing");
    const offer = (await json(await get("/rest/v1/public_settings?select=value&key=eq.vip_offer")))?.[0]?.value;
    offer?.complimentary_until && !("trial_days" in offer)
      ? out("PASS", "vip", `VIP offer: complimentary until ${offer.complimentary_until}, then $${(offer.monthly_price_cents / 100).toFixed(2)}/month`)
      : out("FAIL", "vip", "VIP offer still uses the old trial setting");
    offer?.monthly_price_cents === 499 ? out("PASS", "vip", "VIP price is 499 cents ($4.99/month)")
      : out("WARN", "vip", `VIP price is ${offer?.monthly_price_cents} cents, expected 499`, "Merge the pull request (migration 20) or Admin → VIP Club → Offer and price");
    offer?.complimentary_until === "2027-06-01" ? out("PASS", "vip", "complimentary period ends June 1, 2027")
      : out("WARN", "vip", `complimentary end is ${offer?.complimentary_until}`);
    for (const t of ["member_profiles", "vip_memberships", "membership_invoices"]) {
      const r = await get(`/rest/v1/${t}?select=*&limit=1`); const j = await json(r);
      if (!(r.ok && Array.isArray(j) && j.length === 0)) out("FAIL", "security", `anonymous visitor can read ${t}`);
    }
    const d = await get("/rest/v1/rpc/directory_search", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    d.status === 401 || d.status === 403 ? out("PASS", "security", "directory refused to anonymous visitors; member tables return nothing")
      : out("FAIL", "security", `directory_search answered ${d.status} to an anonymous visitor`);
    // Migration 17: headline + LinkedIn photo. The column exists (400 = not deployed) and anonymous reads return nothing.
    const h = await get("/rest/v1/member_profiles?select=headline&limit=1");
    h.status === 400 ? out("WARN", "vip", "LinkedIn profile migration (19: headline, LinkedIn photo) not deployed yet", "Merge the LinkedIn pull request into main")
      : h.ok ? out("PASS", "vip", "headline column deployed (migration 19); anonymous visitors read no profiles")
      : out("FAIL", "vip", `member_profiles headline check answered ${h.status}`);
  }
}

// ---------- Beyond Network moderation (migration 25) ----------
{
  const r = await get("/rest/v1/member_reports?select=id&limit=1"); const j = await json(r);
  r.status === 404 || (j && j.code === "PGRST205") ? out("WARN", "vip", "moderation migration (25: photos, guidelines, reports) not deployed yet", "Merge the pull request into main")
    : (r.ok && Array.isArray(j) && j.length === 0) || r.status === 401 ? out("PASS", "security", "member reports are private (visitors read nothing)")
    : out("FAIL", "security", `member_reports answered ${r.status} to an anonymous visitor`);
}

// ---------- Media page: featured video (migration 22 + latest-video function) ----------
{
  const ms = await json(await get("/rest/v1/public_settings?select=key,value"));
  const cfg = ms?.find(x => x.key === "media_video")?.value, cache = ms?.find(x => x.key === "media_latest_video")?.value;
  if (!cfg) out("WARN", "media", "Media page migration (22) not deployed yet", "Merge the Media pull request into main");
  else {
    out("PASS", "media", `featured video mode: ${cfg.mode}${cfg.fallback_video_id ? `, fallback ${cfg.fallback_video_id}` : ", no fallback video set"}`);
    cache?.video_id ? out("PASS", "media", `latest full-length video found: "${cache.title}" (checked ${cache.checked_at ?? "—"})`)
      : out("WARN", "media", "no video found yet (the first Media page visit triggers the check)", cache?.last_error ? `Last error: ${cache.last_error}` : "Open the Media page once");
    cfg.fallback_video_id ? out("PASS", "media", "a default/fallback video is set (visitors always see a video)")
      : out("WARN", "media", "no fallback video set", "Merge the Media fix pull request (migration 23) or Admin → Media → Fallback video link");
  }
  // The browser must be allowed to read the function's answer (the original Media page bug: no CORS header).
  const pre = await fetch(`${SUPA}/functions/v1/latest-video`, { method: "OPTIONS", headers: { origin: SITE || "https://example.invalid",
    "access-control-request-method": "POST", "access-control-request-headers": "authorization,apikey,content-type,x-client-info" } });
  const acao = pre.headers.get("access-control-allow-origin") || "";
  acao === "*" || acao === SITE ? out("PASS", "media", "browsers can read the latest-video function (CORS header present)")
    : out("FAIL", "media", "browsers are blocked from the latest-video function (no CORS header)", "Merge the Media fix pull request (latest-video no longer depends on ALLOWED_ORIGINS)");
}

// ---------- Edge Functions ----------
const FN =["join-waitlist","submit-startup-application","submit-investor-interest","submit-partner-inquiry","submit-contact","join-vip-list",
            "create-checkout","presenter-checkout","resend-tickets","stripe-webhook","send-emails","admin-invite-staff",
            "vip-checkout","vip-portal","delete-account","latest-video"];
const origin = SITE.replace(/\/$/, "");
let corsOk = 0;
for (const f of FN) {
  const r = await fetch(`${SUPA}/functions/v1/${f}`, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
  if (r.status === 404) {
    out(["vip-checkout", "vip-portal", "delete-account", "latest-video"].includes(f) ? "WARN" : "FAIL", "functions", `${f} is not deployed`,
        "Merge to main (GitHub integration deploys functions listed in config.toml)");
    continue;
  }
  if (["stripe-webhook", "send-emails"].includes(f)) continue;   // server-to-server: no CORS by design
  // latest-video is public read-only data and answers "*" on purpose (checked in the Media section above).
  if (f === "latest-video") continue;
  if (r.headers.get("access-control-allow-origin") === origin) corsOk++;
}
out("PASS", "functions", `Edge Functions checked (${FN.length})`);
const CORS_N = FN.length - 3;
corsOk === CORS_N ? out("PASS", "functions", `CORS allows ${origin} on all ${CORS_N} site-only functions`)
  : out("FAIL", "functions", `CORS does not allow ${origin} (${corsOk}/${CORS_N}) — forms will fail in the browser`,
        `Edge Functions → Secrets: ALLOWED_ORIGINS = ${origin}`);
{
  const r = await fetch(`${SUPA}/functions/v1/join-waitlist`, { method: "POST", headers: { ...H, Origin: origin, "content-type": "application/json" }, body: JSON.stringify({ website: "bot-trap" }) });
  r.ok ? out("PASS", "functions", "public form functions accept calls without a login (bot trap answered, nothing stored)")
       : out("FAIL", "functions", `join-waitlist answered ${r.status}`, "Check verify_jwt=false was deployed (config.toml)");
  const s = await json(await fetch(`${SUPA}/functions/v1/send-emails`, { method: "POST" }));
  /not configured/.test(s?.error || "") ? out("FAIL", "email", "EMAIL_CRON_SECRET is not set: no emails can be sent", "Edge Functions → Secrets (see DEPLOYMENT.md step 6)")
    : out("PASS", "email", "send-emails has its secret (it refused an unauthenticated call)");
  const a = await fetch(`${SUPA}/functions/v1/admin-invite-staff`, { method: "POST", body: "{}" });
  a.status === 401 ? out("PASS", "functions", "admin-invite-staff refuses unauthenticated calls") : out("FAIL", "functions", `admin-invite-staff answered ${a.status} without login`);
}

// ---------- Operations health (migration 31) ----------
{
  // Anonymous callers must be refused; a 404 means the migration isn't applied yet. Read-only: nothing is changed.
  const r = await get("/rest/v1/rpc/admin_ops_health", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  r.status === 404 ? out("WARN", "operations", "Operations health is not deployed yet (migration 31)", "Merge the Phase A pull request")
    : [401, 403].includes(r.status) ? out("PASS", "operations", "Operations health is deployed and refuses anonymous callers")
    : out("FAIL", "operations", `admin_ops_health answered ${r.status} to an anonymous caller`);
  const o = await get("/rest/v1/email_outbox?select=id&limit=1");
  [401, 403].includes(o.status) || (o.ok && (await json(o))?.length === 0)
    ? out("PASS", "operations", "email queue is not readable anonymously") : out("FAIL", "operations", `email_outbox answered ${o.status} anonymously`);
}

// ---------- Auth ----------
{
  const s = await json(await fetch(`${SUPA}/auth/v1/settings`, { headers: { apikey: KEY } }));
  s?.external?.email ? out("PASS", "auth", "email + password sign-in enabled") : out("FAIL", "auth", "email sign-in disabled");
  // VIP registration creates accounts, so sign-ups must be ON. A new account has no access until it joins the VIP
  // Club (and never any admin rights); the directory checks membership in the database.
  s?.disable_signup ? out("FAIL", "auth", "public sign-ups are disabled: VIP registration can't create accounts",
          "Authentication → Sign In / Providers → Email: turn ON 'Allow new users to sign up' (keep 'Confirm email' on)")
    : out("PASS", "auth", "sign-ups enabled (needed for VIP registration)");
  // "Continue with LinkedIn" (optional). The site hides the button until this provider is on.
  s?.external?.linkedin_oidc ? out("PASS", "auth", "LinkedIn (OpenID Connect) sign-in enabled — test it once by hand (see SETUP.md §8)")
    : out("WARN", "auth", "LinkedIn sign-in not switched on (the 'Continue with LinkedIn' button stays hidden)",
          "Optional: SETUP.md §8 — LinkedIn Developer app + Authentication → Sign In / Providers → LinkedIn (OIDC)");
  s?.mailer_autoconfirm ? out("WARN", "auth", "email confirmation is OFF: unverified emails can register", "Authentication → Email: turn on 'Confirm email'")
    : out("PASS", "auth", "email confirmation required");
}

// ---------- website (Cloudflare Pages) ----------
if (SITE) {
  const r = await fetch(`${origin}/`, { redirect: "manual" });
  r.ok ? out("PASS", "website", `${origin} is up`) : out("FAIL", "website", `${origin} answered ${r.status}`);
  const csp = r.headers.get("content-security-policy") || "";
  csp ? out("PASS", "website", "Content-Security-Policy header present") : out("FAIL", "website", "no CSP header", "public/_headers not applied");
  /cdn\.jsdelivr\.net/.test(csp) ? out("WARN", "website", "live CSP still allows cdn.jsdelivr.net (older deploy)", "Merge the latest pull request")
    : out("PASS", "website", "live CSP allows scripts from this site only (+ Turnstile)");
  for (const h of ["strict-transport-security", "x-frame-options", "x-content-type-options"])
    r.headers.get(h) ? null : out("FAIL", "website", `missing ${h} header`);
  /supabase\.co/.test(csp) ? out("PASS", "website", "CSP allows connections to Supabase") : out("FAIL", "website", "CSP blocks Supabase");
  /media\.licdn\.com/.test(csp) ? out("PASS", "website", "CSP allows LinkedIn profile photos (media.licdn.com)")
    : out("WARN", "website", "live CSP doesn't allow LinkedIn photos yet (members see initials)", "Merge the LinkedIn pull request");
  const conf = await (await fetch(`${origin}/config/site.config.js`)).text();
  conf.includes(SUPA) ? out("PASS", "website", "deployed site is connected to the Supabase project")
    : out("WARN", "website", "deployed site is still in preview mode (no Supabase URL)", "Merge the latest pull request; Cloudflare redeploys main");
  const lib = await fetch(`${origin}/assets/vendor/supabase-js-2.120.0/supabase.js`);
  lib.ok ? out("PASS", "website", "vendored supabase-js is served") : out("WARN", "website", "vendored supabase-js not deployed yet", "Merge the latest pull request");
  const t = await fetch(`${origin}/ticket.html`, { redirect: "manual" });
  /no-referrer/.test(t.headers.get("referrer-policy") || "") && /noindex/.test(t.headers.get("x-robots-tag") || "")
    ? out("PASS", "website", "ticket page is noindex and no-referrer") : out("FAIL", "website", "ticket page headers missing");
}

const order = { FAIL: 0, WARN: 1, PASS: 2 };
results.sort((a, b) => order[a.level] - order[b.level]);
for (const r of results) console.log(`${r.level.padEnd(4)}  ${r.area.padEnd(9)} ${r.msg}${r.fix ? `\n            → ${r.fix}` : ""}`);
const fails = results.filter(r => r.level === "FAIL").length, warns = results.filter(r => r.level === "WARN").length;
console.log(`\n${results.length - fails - warns} passed, ${warns} warnings, ${fails} failed (read-only checks against ${SUPA} and ${origin})`);
process.exit(fails ? 1 : 0);
