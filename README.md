# AI Pitch & Beyond

Website and event platform for AI Pitch & Beyond — Boston, launching January 2027.
Static HTML/CSS/vanilla JS frontend (no build step) + Supabase (Postgres, Auth, RLS, Edge Functions) + Resend + Stripe (test mode, hosted Checkout).

## Where things stand (read this first)

Nothing has been deployed yet. Everything below was built and tested **locally** (real PostgreSQL, Deno, headless
Chrome). No real Supabase project, Stripe account, Resend account or Cloudflare site has been used.

| | What | Means |
|---|---|---|
| ✅ **Built and tested locally** | Public site + preview mode; waitlist, startup application, investor interest, partner inquiry, contact and VIP founding-list forms; admin dashboard with MFA; email queue and templates; ticket checkout code (Stripe test mode), webhook, tickets + QR, check-in, door staff, complimentary tickets, presenter payments | The code exists and its automated tests pass. **It is not operational until deployed and connected** (see below). |
| ⏳ **Needs your accounts to verify** | Everything that talks to Supabase Auth, Stripe, Resend, Cloudflare, pg_cron or a real phone camera | Listed per item in the checklist below and in DEPLOYMENT.md step 13–14. Stripe runs in **test mode only**; no real payments are possible in this version. |
| ❌ **Not built** | VIP Club trial/subscriptions/directory/introductions, member accounts and dashboard, live payments, multi-city admin | See "Later stages". The VIP page only collects a founding-member list. |

## Deploy for the first time (beginner guide)

You need: the GitHub repository (already connected to Supabase), a Supabase project on the **Free** plan, and later a
Cloudflare account (website), a Resend account (email) and a Stripe account (test payments). Full click-by-click
details are in **[DEPLOYMENT.md](DEPLOYMENT.md)**; this is the short version.

**1. Check the Supabase GitHub integration** — Supabase dashboard → **Project Settings → Integrations → GitHub**:
working directory `.`, production branch `main`, **Deploy to production: on**. No paid plan needed (only preview
branches need Pro; leave them off).

**2. Merge this work into `main`** — this is what deploys the database. `main` currently only has the very first
upload; all later work is on the branch `claude/vigilant-johnson-rsui9d`. On github.com: **Pull requests → New pull
request → base: `main`, compare: `claude/vigilant-johnson-rsui9d` → Create pull request → Merge pull request →
Confirm merge.** Supabase then automatically:
- applies the 14 files in `supabase/migrations/` in order (tables, security rules, and — in migration 14 — Boston,
  the 2027 calendar, Founding Season prices, agendas and social links);
- deploys the 12 Edge Functions listed in `supabase/config.toml`.

It does **not** run `supabase/seed.sql` (that's for local testing), does **not** copy the `[auth]` settings from
`config.toml`, and does **not** set secrets. You do those by hand (steps 4–6).

**3. Check it worked** — Supabase → **Database → Migrations** shows 14 entries; **Table Editor → events** has 21
rows; **Edge Functions** lists 12. If nothing appeared after a few minutes, see DEPLOYMENT.md step 4 (re-trigger
by committing any small change to `main`, or run `npx supabase db push` — free).

**4. Create your admin account** — **Authentication → Users → Add user** (tick *Auto Confirm User*), then in the
**SQL Editor**: `select public.bootstrap_super_admin('you@yourdomain.com');` (DEPLOYMENT.md step 10).

**5. Configure sign-in** — **Authentication → URL Configuration**: Site URL + `…/login.html` redirect; turn off
public sign-ups; keep TOTP MFA on (DEPLOYMENT.md step 9).

**6. Connect the outside services** — website on Cloudflare Pages (output directory `public`, no build command),
email via Resend, secrets under **Edge Functions → Secrets**, the scheduled jobs, and Stripe **test** keys
(DEPLOYMENT.md steps 5–8, 11, 14; SETUP.md §6).

**7. Test** — follow the checklists in DEPLOYMENT.md steps 13 and 14.

**Optional settings you can leave empty for now:** the public contact email (the site links to the contact form
until you set `platform_settings.contact_email`), LinkedIn URL, Cloudflare Turnstile.

## Preview it right now (no accounts needed)
```bash
cd public && python3 -m http.server 8080
# open http://localhost:8080
```
With `supabase.url` empty in `public/config/site.config.js`, the site runs in **preview mode**: it shows the 2027 calendar and standard agenda from built-in data. Forms show a "not connected yet" message until Supabase is configured.

## Repository layout
| Path | What it is | Deployed by |
|---|---|---|
| `public/` | The website. This is the ONLY folder Cloudflare Pages serves. | Cloudflare Pages (from `main`) |
| `public/config/site.config.js` | Brand, social links, public Supabase key, optional contact email, feature flags | Cloudflare Pages (non-secret) |
| `supabase/migrations/` | Database schema, Row Level Security, functions **and the initial business data** (migration 14) | Supabase GitHub integration (from `main`) |
| `supabase/seed.sql` | Local/preview sample data only (empty). Not run on production | — |
| `supabase/functions/` | Edge Functions: forms, payments, webhook, check-in staff invites, `send-emails` (shared code in `_shared/`) | Supabase GitHub integration (listed in `config.toml`) |
| `supabase/config.toml` | Which functions to deploy; `[auth]` is for local development only | — |
| `supabase/scheduled-jobs.sql` | pg_cron jobs, run once by hand in the SQL Editor | You (DEPLOYMENT.md step 14) |
| `tests/db/`, `tests/functions/`, `tests/browser/` | Database, Edge Function and browser tests | — |
| `scripts/` | Test runners, `set-domain.sh` | — |

## Build progress

Legend: **Completed, tested** = built, and automated tests ran and passed **locally** (not in production) ·
**Requires deployed Supabase** / **Requires external account** = can't be verified until your accounts exist.

### Stage 1 — Foundation ✅
| Item | Status |
|---|---|
| Repo structure, `.gitignore`, `.env.example` | Completed (the two files were missing from the Stage 1 upload; added in the launch stage) |
| Design system (black/gold, a11y focus, reduced motion, mobile-first) | Completed |
| Shared header/nav and footer | Completed, tested (browser checks) |
| Homepage, Events page with 2027 calendar | Completed, tested (browser checks) |
| Preview mode (works with no backend) | Completed, tested (browser checks) |
| Core DB schema, RLS, privilege-escalation guard, city scoping, bootstrap | Completed, tested (Postgres 16) |
| Ticket sales can't open without date + venue + venue permission (capacity optional since migration 12) | Completed, tested |
| Initial data: Boston, 21 events, Jan–Mar pricing in cents, agendas, social URLs (moved from seed.sql into migration 14 so production gets it) | Completed, tested (incl. production-style apply without seed) |
| Security headers / CSP (`public/_headers`) | Completed, CSP tested in browser; **verify headers after deploy** |

### Launch stage — waitlist-only public site ✅ (replaces the original Stage 2)
| Item | Status |
|---|---|
| Pages: pitch, investors, vip, media, partners, about, contact, event (`?e=slug` + agenda) | Completed, tested (browser checks: no errors under CSP, one h1, metadata, no broken links, 375px layout) |
| Startup application (spec §16 fields + statuses, no payment, starts `submitted`) | Completed, tested (DB + function + browser) — **requires deployed Supabase** for end-to-end |
| Investor interest (spec §17, no accreditation claims) | Completed, tested (DB + function + browser) — **requires deployed Supabase** |
| Partnership inquiry (spec §24) | Completed, tested (DB + function + browser) — **requires deployed Supabase** |
| Contact form | Completed, tested (DB + function + browser) — **requires deployed Supabase** |
| VIP founding member list (interest only, no trial) | Completed, tested (DB + function + browser) — **requires deployed Supabase** |
| Waitlist gets a status; confirmation email queued | Completed, tested (DB + function) |
| RLS + negative tests for every new table (anon, user, wrong-city manager, manager, admin) | Completed, tested (Postgres 16) |
| `admin_set_status()`: server-side status allow-list + `audit_logs` entry | Completed, tested (Postgres 16) |
| MFA (aal2) required by the database for all admin / city-manager permissions | Completed, tested (Postgres 16, simulated JWT claims) — **requires deployed Supabase** to confirm with real tokens |
| Profile email/status no longer user-editable (Stage 1 known gap) | Completed, tested (Postgres 16) |
| `email_outbox` (dedupe key, SKIP LOCKED claiming, exponential retry, permanent-failure stop) | Completed, tested (Postgres 16) |
| `send-emails` worker (Resend, Idempotency-Key, plain text + branded HTML) | Completed, tested with fake Resend — **requires external account** (Resend) + deployed Supabase |
| Confirmation emails: waitlist, startup application, investor interest, partner inquiry | Completed, tested (templates + queueing) — **requires external account** |
| Every-minute email schedule (pg_cron + pg_net + Vault) | Documented (DEPLOYMENT.md step 11) — **requires deployed Supabase** |
| Legal templates: privacy, terms, refunds, membership-terms, community-guidelines, presenter-terms, accessibility | Completed (each shows "Template, requires legal review before launch") — **requires legal review** |
| `login.html`: email/password, TOTP enrolment/verification, password reset | Completed, tested with a stand-in Supabase client — **requires deployed Supabase** |
| `admin/index.html`: 6 tabs, search, status filter, audited status change, CSV export | Completed, tested with a stand-in Supabase client — **requires deployed Supabase** |
| SEO: sitemap.xml, titles/descriptions/canonical/OG per page, noindex on admin + login | Completed, tested (browser checks) |
| SETUP.md, DEPLOYMENT.md | Completed |
| Optional Cloudflare Turnstile on all forms | Completed (off until keys are set) — **requires external account** |

### Payments & check-in stage ✅ (test mode)
Guest checkout only, Stripe **test mode** only, hosted Checkout (no card data on our site), fees absorbed.

| Item | Status |
|---|---|
| Reservations with row-locked capacity check; every ticket kind counts; sales_end (default event start) | Completed, tested (Postgres 16; **two real concurrent buyers for the last seat**) |
| Optional capacity: event and ticket-type capacity blank = no limit, never sold out; sales open without it; "X sold" / "X of Y sold" | Completed, tested (Postgres 16 + browser) |
| `create-checkout`: DB price, 1 ticket, 30-min hold extended to the Stripe session expiry (+2 min), promo codes, attendee name, Terms/Refund links, rate limit | Completed, tested (functions + browser) — **requires Stripe test mode on a deployed project** |
| Buy button only when on sale; "Join the waitlist" when sold out; closed after sales end | Completed, tested (DB + browser) |
| Stripe webhook: raw-body signature, event ids stored, duplicates ignored, retries on failure | Completed, tested (real Stripe SDK signature checks; DB) — **requires deployed Supabase + Stripe** |
| completed / expired / async succeeded+failed / charge.refunded | Completed, tested (DB + functions) — **requires Stripe test mode** for real events |
| Late payment after hold expiry (now a safety net only: holds outlast the Stripe session): confirm if seats remain, else auto-refund + email | Completed, tested (DB + functions) — **requires Stripe test mode** |
| Scheduled jobs: release holds (5 min), presenter reminders/expiry, 24-h reminders | Completed; job SQL tested; **pg_cron scheduling requires deployed Supabase** (`supabase/scheduled-jobs.sql`) |
| Tickets: 192-bit random token, QR = token only, ticket.html (noindex, no-referrer), vendored QR library | Completed, tested (DB + browser; QR decoded back to exactly the token) |
| checkout-success (polls; never confirms), checkout-cancel | Completed, tested (browser) |
| Resend my ticket (same response; that address only; rate-limited) | Completed, tested (DB + functions + browser) |
| Complimentary tickets (count toward capacity when set); one-click for approved investors with free admission | Completed, tested (DB + browser) |
| Presenter payments: link + deadline, seat held, 48-h reminder, expiry → "Payment pending — expired", presenter ticket on payment | Completed, tested (DB + functions + browser) — **requires Stripe test mode** |
| Check-in page: event picker, camera scanner (iPhone-compatible library), manual search, green/yellow/red, live count, offline banner | Completed, tested (DB incl. **simultaneous duplicate scan**; browser incl. **fake-webcam scan**) — **real iPhone not tested** |
| Door staff: one event, expiry (default day after), MFA, names + types only, no emails/CSV/revenue/admin | Completed, tested (Postgres 16) — **invite email requires deployed Supabase Auth** |
| Admin: attendee list + CSV, sold/capacity with presenter holds separate, collected revenue, open sales with readiness checklist, email waitlist once, resend ticket, cancel event, door staff | Completed, tested (DB + browser) |
| Event details form with server-side validation | Completed, tested (Postgres 16 + browser) |
| 8 new emails (plain text + branded HTML) via the outbox | Completed, tested (templates, escaping, queueing) — **requires Resend** to see delivered |
| SETUP.md §6 (Stripe), DEPLOYMENT.md step 14, docs/EVENT_NIGHT_CHECKIN.md | Completed |

### Pre-deployment review ✅ (this delivery)
| Item | Status |
|---|---|
| Initial migration reviewed for Supabase GitHub production deploys; every migration applied in its own transaction, without seed, in tests | Completed, tested (Postgres 16) — **first real deploy still to do** |
| Initial business data as tracked migration 14 (idempotent; production never runs seed.sql) | Completed, tested |
| Profiles: suspended users can't edit or reactivate; trigger protects id/email/status/created_at | Completed, tested |
| Role guard: ordinary admins can no longer change a super-admin grant into another role; grants can't be moved; last super admin protected | Completed, tested (bug reproduced, then fixed) |
| Events / ticket prices / agendas: direct writes admin-only (city managers read-only, door staff none) | Completed, tested |
| Explicit service-role EXECUTE on `rate_limit_hit` | Completed, tested (test stub mirrors Supabase default privileges) |
| Sign-up trigger tolerates accounts without email (it would have blocked Auth) | Completed, tested |
| Security sweep tests: RLS on every table, reviewed write policies, reviewed anon/user-callable functions, admin functions check `is_admin()`, anon can't write any table | Completed, tested |
| "40+ expected attendees" wording | Was already correct; now one helper + regression test |
| Contact email configurable and hidden until a real address is set | Completed, tested (browser) |
| Beginner deployment guide (README) and GitHub-integration steps (DEPLOYMENT.md 1–4) | Completed — **not yet run against a real project** |

### Later stages (not built)
- **VIP Club:** no-card 90-day trial, $5/mo subscription, Customer Portal, directory, introductions.
- **Accounts:** register page, member dashboard, profile, tickets, applications, settings.
- **Payments, later:** live mode switch (documented), automatic bulk refunds on cancellation, multiple tickets per checkout, ticket-type editor in admin.
- **Ops:** multi-city admin, admin-managed media library, user/role management UI, Cookie and Analytics Notice page, CI workflow, ADMIN_GUIDE, SECURITY, COSTS, LAUNCH_CHECKLIST.

## Testing

| Command | What it runs |
|---|---|
| `PGHOST=… PGUSER=… scripts/test-db.sh` | Migrations + seed + `tests/db/*.test.sql` (14 files) on a throwaway Postgres database, then a production-style apply (each migration in its own transaction, no seed). Needs the `dblink` contrib extension for the concurrency tests |
| `scripts/test-functions.sh` | `deno check` on every Edge Function + `tests/functions/` (34 tests) |
| `scripts/test-browser.sh` | Playwright: preview-mode checks on every page (373) + connected-mode checks (47) + payments & check-in (63, incl. a fake-webcam QR scan) |

See SETUP.md §4 for installation and what each suite can and can't prove.

## Requires external configuration
Supabase project, Cloudflare Pages, domain, Stripe (test mode first), Resend + DNS, optional Cloudflare Turnstile.

## Known gaps
- Legal pages are templates with [bracketed] placeholders. They need a lawyer's review before launch.
- Nothing has run against a real Supabase project, Stripe, Resend or Cloudflare yet. Follow DEPLOYMENT.md steps 13–14 after deploying.
- Local tests use PostgreSQL 16; new Supabase projects may run a newer major version. Nothing version-specific is used, but the first real deploy is the real check.
- City managers can read their city's records but can't edit events or prices directly (admin-only since migration 13). Multi-city admin is a later stage.
- Admin role management has no UI yet: grant extra admins with the SQL in DEPLOYMENT.md step 10. Door staff do have a UI.
- Ticket prices are edited in Supabase's Table Editor (`ticket_types`); April onwards has no ticket types until you add them.
- Stripe advises against collecting personal data in Checkout custom fields; we collect only the attendee's name there (needed on the ticket). Confirm this with your legal review.
- Partial refunds keep the ticket valid; only full refunds cancel it.
- Event cancellation emails everyone, but refunds are issued by hand in Stripe (a list is provided).
- The admin dashboard loads up to 5,000 rows per tab and searches in the browser. That's fine at launch scale; add server-side paging later.
- Screenshots were reviewed at desktop and phone widths in headless Chromium. Check the live site on a real phone too.
- No automated accessibility audit (e.g. axe) has been run. Keyboard, focus, headings and labels were checked by tests.
