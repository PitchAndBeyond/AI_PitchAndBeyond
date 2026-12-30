# AI Pitch & Beyond

Website and event platform for AI Pitch & Beyond — Boston, launching January 2027.
Static HTML/CSS/vanilla JS frontend (no build step) + Supabase (Postgres, Auth, RLS, Edge Functions) + Resend + Stripe (test mode, hosted Checkout).

## Where things stand (read this first)

**Live:** website `https://ai-pitchandbeyond.pages.dev` (Cloudflare Pages) + Supabase project
`dattdlihrzfntmuqtjgx` (migrations 01–14, 21 events, prices, agendas — verified read-only on 1 December 2026).
The site is in **waitlist mode**; payments are **test mode only**.

| | What | Means |
|---|---|---|
| ✅ **Verified in production** (read-only) | Database data and Row Level Security as seen by visitors; all 15 Edge Functions deployed; VIP Club migrations and settings; Cloudflare security headers; pages loading events, prices, agenda and settings from the live database (real browser on the live origin, with this repository's files) | Checked with `scripts/test-production.sh` (see "Testing") |
| ✅ **Built and tested locally only** | Form submissions, admin dashboard + MFA sign-in, emails, ticket checkout (Stripe test mode), webhook, tickets + QR, check-in, door staff, complimentary tickets, presenter payments | Code exists and automated tests pass with simulated services. **Not yet exercised in production**: needs the remaining setup below |
| ✅ **Built and tested locally (Phase A operations)** | Admin → Operations (email delivery, quota, scheduled jobs, Stripe webhooks, disputes, refunds owed, free-plan usage, alert email), email quota handling, retention, CI workflow | **Not in production** until the Phase A pull request is merged and docs/OPERATIONS_RUNBOOK.md §1 is done |
| ❌ **Blocking, needs you** | `EMAIL_CRON_SECRET` secret (`ALLOWED_ORIGINS` is set), Auth URLs/sign-ups, first super admin, Resend (needs your own domain), Stripe test keys | Exact steps: **DEPLOYMENT.md → "What's left for you"** |
| ✅ **Deployed, partly verified (VIP)** | VIP Club + Beyond Network: one-minute registration, email verification, personal dashboard, private member directory with search/filters/suggestions, complimentary period until June 1, 2027 then $4.99/month (Stripe test mode, Checkout + Customer Portal), membership emails, admin VIP tools, account deletion | Database part verified live (read-only). Sign-up, subscriptions and emails **not yet exercised in production**: needs the setup in DEPLOYMENT.md → "What's left for you" |
| ✅ **Built and tested locally (LinkedIn)** | Optional "Continue with LinkedIn" (Supabase Auth, LinkedIn OpenID Connect), connect/disconnect LinkedIn on an existing account, professional headline (searchable, under the name), LinkedIn photo with initials fallback | **Not in production** until the LinkedIn pull request is merged. **LinkedIn sign-in is not operational** until the LinkedIn app and Supabase provider are configured (SETUP.md §8) and hand-tested |
| ❌ **Not built** | Live payments, multi-city admin, editing page text from the admin, internal messaging (by design: members connect on LinkedIn) | See "Later stages" |

## What admins can change without touching GitHub

| Content | Where | Status |
|---|---|---|
| Event date, time, venue (private until published), venue permission, capacity, ticket sales end; publish date/time/venue; open/close sales; cancel | Admin → Events and tickets → Manage | Admin UI (audited) |
| Startup applications, investor interest, partner inquiries, contact messages, waitlist, VIP list (statuses, CSV) | Admin → Records | Admin UI (audited) |
| Presenter approval + payment link, complimentary tickets, door staff, attendee lists | Admin → Records / Manage event | Admin UI (audited) |
| Ticket prices: standard and VIP price per ticket type | Admin → Events and tickets → Manage → Ticket prices | Admin UI (audited, migration 27) |
| Event theme (Beyond Connections themes etc.; the page address stays the same) | Admin → Events and tickets → Manage → Theme | Admin UI (audited, migration 27) |
| Adding/removing ticket types, planned standard prices | Supabase → Table Editor → `ticket_types` | No admin screen yet (dashboard edit, not audited) |
| Event description and "What to Expect" (public) | Admin → Events and tickets → Manage → Public description and What to Expect | Admin UI (audited) |
| Internal operational agenda (never public) | Admin → Events and tickets → Manage → Internal agenda | Admin UI (audited) |
| VIP complimentary end date and monthly price | Admin → VIP Club → Offer and price | Admin UI (audited) |
| VIP members (suspend/restore, hide profiles, CSV), networking categories, growth and membership revenue | Admin → VIP Club | Admin UI (audited) |
| VIP-only networking events | Admin → Events and tickets → Manage → VIP networking event | Admin UI (audited) |
| Confirmed partners and sponsors (name, category, logo, website, description, order, confirmed) | Admin → Partners | Admin UI (audited); only confirmed partners appear on the Partners page |
| City Partner applications (counts per city, search, filters, details, private notes, statuses); approval sends no email and grants no access | Admin → Partners → City Partner applications | Admin UI (audited, migration 29) |
| 2027 expansion roadmap (United States + Europe): show/hide, target completion, markets (country, optional city, planned month, quarter, public status, order, launch date, coordinates, public visibility), convert a country target into a city, delete unused markets, team notification address | Admin → Partners → 2027 expansion roadmap | Admin UI (audited, migrations 29 + 33) |
| Media page featured video (automatic newest full-length video, or a chosen fallback video) | Admin → Media | Admin UI (audited) |
| Contact email, social links, hold minutes, presenter deadline days | Supabase → Table Editor → `platform_settings` | No admin screen yet |
| Page text (homepage incl. About section, legal pages) | GitHub files in `public/` | Needs a code change (content editor not built) |

## Deploy for the first time (beginner guide)

You need: the GitHub repository (already connected to Supabase), a Supabase project on the **Free** plan, and later a
Cloudflare account (website), a Resend account (email) and a Stripe account (test payments). Full click-by-click
details are in **[DEPLOYMENT.md](DEPLOYMENT.md)**; this is the short version.

*Steps 1–3 were completed on 1 December 2026; the rest is tracked in DEPLOYMENT.md → "What's left for you".*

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
With `supabase.url` empty in `public/config/site.config.js`, the site runs in **preview mode**: it shows the 2027 calendar and a standard "What to Expect" from built-in data. Forms show a "not connected yet" message until Supabase is configured.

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
| Simplified navigation: Events, VIP Club, Media, Partners, Sign in + one gold button ("Join the waitlist" until the next event's `sales_state` is `on_sale`, then "Get tickets"); wordmark links home; no Home/About items | Completed, tested (`tests/browser/navigation.test.mjs`, 320–1280 px, signed-in/admin/staff menus; simulated viewports) |
| About content merged into the homepage (`#about`); `/about` and `/about.html` → `/#about` (301 in `public/_redirects`, meta-refresh fallback in `about.html`); removed from sitemap | Completed, tested locally (browser checks). Cloudflare 301: Requires deployed site |
| Homepage, Events page with 2027 calendar | Completed, tested (browser checks) |
| Events page "Upcoming Events": Founding Season (Boston, January–March 2027) grouped by location; later events stay hidden until an admin moves them past Planned (Coming soon, Registration open, Sold out), and new locations then appear automatically. Hidden events keep their event pages, admin records and waitlist options | Completed, tested (browser checks) |
| Preview mode (works with no backend) | Completed, tested (browser checks) |
| Core DB schema, RLS, privilege-escalation guard, city scoping, bootstrap | Completed, tested (Postgres 16) |
| Ticket sales can't open without date + venue + venue permission (capacity optional since migration 12) | Completed, tested |
| Initial data: Boston, 21 events, Jan–Mar pricing in cents, agendas, social URLs (moved from seed.sql into migration 14 so production gets it) | Completed, tested (incl. production-style apply without seed) |
| Security headers / CSP (`public/_headers`) | Completed, CSP tested in browser; **verify headers after deploy** |

### Launch stage — waitlist-only public site ✅ (replaces the original Stage 2)
| Item | Status |
|---|---|
| Pages: pitch, investors, vip, media, partners, contact, event (`?e=slug` + agenda) | Completed, tested (browser checks: no errors under CSP, one h1, metadata, no broken links, 375px layout) |
| Startup application (spec §16 fields + statuses, no payment, starts `submitted`) | Completed, tested (DB + function + browser) — **requires deployed Supabase** for end-to-end |
| Investor registration: quick check (name, email, required "I'm an investor" checkbox, optional event; migration 32 makes organization/category optional and stores `investor_confirmed`). Investors attend with a General Admission ticket; complimentary tickets stay a private admin option. No accreditation claims | Completed, tested (DB incl. negative tests + function + browser) — **requires deployed Supabase** |
| Partnership inquiry (spec §24) | Database and function kept for older inquiries; the public form was replaced by the founding sponsorship section, whose button opens the contact form with "Partnerships and sponsorship" preselected (`contact.html?topic=partnerships`) |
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
| Legal documents: privacy, terms, refunds, membership-terms, community-guidelines, presenter-terms, accessibility | Drafted in full (effective December 15, 2026) from the verified platform behaviour; the business decisions (approved by the owner on December 13, 2026) are listed in `docs/legal/LEGAL_DOCS_DECISIONS.md`; the ⚖ items are recommended for legal review |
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

### VIP Club + Beyond Network ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| Fixed promotional period (complimentary until June 1, 2027, America/New_York), then $4.99/month; replaces the 90-day trial setting (migration 15); admin-configurable date and price | Completed, tested (Postgres 16, incl. the midnight Boston boundary) |
| Access computed live from the date and Stripe-verified state, so it expires even if scheduled jobs fail; suspended / unverified / expired members excluded | Completed, tested |
| Registration in under a minute: name, email, password, personal LinkedIn (validated), looking-for + can-help tags, optional note, consent; existing accounts reuse stored name/LinkedIn | Completed, tested (DB + browser) — **email verification requires your Supabase Auth settings** |
| Beyond Network directory: members only, public fields only, search, filters, pagination (max 24), rate limit, suggested connections (database matching) | Completed, tested (DB + browser) |
| Personal dashboard: status, subscribe/manage, suggestions, networking profile, consent withdrawal, reminders preference, events, tickets, password, delete account | Completed, tested (browser, stand-in client) |
| Stripe subscription: Checkout (first charge on the complimentary end date), Customer Portal, cancellation, failed payments, duplicate prevention, signed webhooks | Completed, tested (functions + DB) — **requires Stripe test mode on the deployed project** |
| Membership emails: welcome, 30/7/1-day reminders, subscription confirmed, expired, cancellation, payment failed | Completed, tested (templates + queueing) — **requires Resend** |
| Admin VIP tools: members, suspend/restore, hide profiles, categories (incl. matching), offer + price, growth, collected revenue, CSV, VIP-only events | Completed, tested (DB + browser) |

### December fixes: VIP $4.99, mobile menu, private event logistics ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| VIP price $4.99/month (499 cents) after the complimentary period ending June 1, 2027; one setting (`platform_settings.vip_offer`, migration 20) feeds pages, dashboard, emails and Stripe Checkout; preview fallback in `site.config.js` (`SITE.vip`) | Completed, tested (DB + functions + browser) — **live Stripe Checkout requires Stripe test keys** |
| Mobile menu fixed (root cause: `backdrop-filter` on the sticky header trapped the fixed menu panel; menu button also waited for a network request). Closes on link, outside click, Escape; VIP members get "Beyond Network" | Completed, tested (simulated 320–768 px + emulated iPhone 13 / Pixel 7 in Chromium; **not tested on real devices or Safari/WebKit**) |
| No unconfirmed times, durations or agendas in public pages, data, tickets, emails or SEO; date/time/venue public only after an admin publishes them (migration 21); "What to Expect" per event | Completed, tested (DB + browser) |
| Admin: publish/unpublish logistics, edit description + What to Expect, internal agenda | Completed, tested (DB + browser) |

### LinkedIn sign-in + richer profiles ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| "Continue with LinkedIn" on the VIP page and sign-in page (Supabase `linkedin_oidc`), hidden until the provider is on; name prefilled; email from LinkedIn | Completed, tested (browser, stand-in client) — **requires the LinkedIn app + Supabase provider (SETUP.md §8); not tested against real LinkedIn** |
| No duplicate accounts: same verified email links automatically (Supabase); dashboard "Connect LinkedIn" links to the signed-in account; disconnect only with another sign-in method | Completed, tested (DB rules + browser) — Supabase's linking itself **requires the deployed project** |
| Headline import investigated: not available (not in OpenID Connect claims; Profile API headline permissions are partner-only). Optional 160-character headline field instead (migration 19) | Completed, tested (DB + browser) |
| Headline under the name in directory cards and suggestions; searchable (directory + admin) | Completed, tested (DB + browser) |
| LinkedIn photo instead of initials when connected and allowed (read live from the LinkedIn identity, `media.licdn.com` only, member can turn it off); initials fallback when missing/expired | Completed, tested (DB + browser incl. CSP) |
| Mandatory LinkedIn profile link, preferences and support categories unchanged; existing members/accounts unchanged | Completed, tested (DB) |

### Partners and sponsors ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| 2027 Boston founding sponsorship on the Partners page: three one-time levels (Innovation Supporter $500, Growth Partner $1,500, Strategic Vision Partner $5,000 with step-and-repeat backdrop, all regularly scheduled events in the contracted city, max four per city; additional cities 30% off), founding rates until June 1, 2027, terms notes, "Become a Founding Partner" button, contact@ email link, plus a short venue partnership option. Homepage partner section points to it; every footer says the site is owned and operated by EraOrbit LLC. No online payment for sponsorships | Completed, tested (browser) |
| Confirmed partners list on the Partners page, grouped by category, with logo and website; hidden when there are none (no placeholders) | Completed, tested (DB + browser) |
| Admin → Partners: add, edit, remove, confirm/unconfirm, logo upload (PNG/JPG/WebP ≤ 1 MB) to the `partner-logos` Storage bucket (migration 18) | Completed, tested (DB + browser) — **logo upload requires the deployed Supabase project** |

### Media page ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| New intro text; "Latest Interviews": the three newest full-length videos (newest large, two side by side; stacked on phones; "View All Interviews on YouTube"; migration 24) from the YouTube channel (free public feed of long-form uploads, Shorts excluded, no API key; `latest-video` Edge Function, cached hourly), privacy-enhanced 16:9 embed, no autoplay, real title | Completed, tested (functions + browser; the feed logic also checked once against the real channel) — **requires deployment** |
| Admin → Media: automatic or chosen video, fallback video (used when YouTube can't be reached), channel ID (migration 22, audited) | Completed, tested (DB + browser) |
| Compact "Follow Us" links with icons from the central social settings (replaces the three large cards) | Completed, tested (browser, 320–1280 px) |

### Beyond Network: photos, guidelines, moderation ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| Profile picture: LinkedIn photo (needs the LinkedIn provider, SETUP.md §8) or an optional uploaded photo (private `member-photos` bucket, members only); initials fallback | Completed, tested (DB + browser) — **LinkedIn photos require the LinkedIn app + Supabase provider; not tested against real LinkedIn** |
| Simplified member card: photo/initials, name, headline, looking for, can help with, Connect on LinkedIn, "…" → Report member | Completed, tested (browser, phone + desktop) |
| Community guidelines on registration; existing members accept once before browsing | Completed, tested (DB + browser) |
| One membership per normalised LinkedIn URL; directory limits 120/hour + 400/day; Turnstile on sign-up when configured | Completed, tested (DB) |
| Confidential member reports; Admin → VIP Club → Reports: warn (dashboard + email), suspend, reinstate, resolve, dismiss (audited, no automatic suspension) — migration 25 | Completed, tested (DB + browser) |

### LinkedIn photos + headlines: data flow ✅ (built and tested locally; LinkedIn not configured in production)
| Item | Status |
|---|---|
| Root cause: Supabase's LinkedIn (OIDC) provider is off in production, so no member has LinkedIn data; the dashboard hid the LinkedIn option while it was off; headlines are member-entered | Verified read-only on production (`/auth/v1/settings`: `linkedin_oidc: false`) |
| LinkedIn photo read from `picture` or `avatar_url` in the LinkedIn identity (migration 26) | Completed, tested (DB data-flow test, incl. a check that fails without the fix) |
| My account: always-visible LinkedIn account section (Connect LinkedIn Account / Sync LinkedIn profile / Disconnect), "How members see you" card preview with tips | Completed, tested (browser) — **real LinkedIn requires SETUP.md §8** |
| Admin → VIP Club → Profile completeness (headlines, LinkedIn connected, LinkedIn/uploaded photos) | Completed, tested (DB + browser) |

### LinkedIn as the primary sign-in ✅ (built and tested locally; LinkedIn provider NOT enabled in production)
| Item | Status |
|---|---|
| "Continue with LinkedIn" first and prominent on the VIP and sign-in pages; always visible: disabled with the missing configuration named while Supabase's LinkedIn (OIDC) provider is off | Completed, tested (browser) — production check 2 Dec 2026: provider **not enabled** (`/auth/v1/authorize?provider=linkedin_oidc` → "Unsupported provider: provider is not enabled") |
| Imports what LinkedIn's OpenID configuration offers (name, email, photo); headline/biography/profile link unavailable → optional/omitted; profile link asked once | Completed, documented (SETUP.md §8.1) |
| Registration focused on networking preferences + guidelines; optional headline/note collapsed | Completed, tested (browser) |
| Admin → VIP Club shows whether LinkedIn sign-in is on, and what's missing | Completed, tested (browser) |

### Ecosystem, Beyond Connections themes, VIP event pricing ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| Homepage "More Than an Event. An Ecosystem.": inline SVG cycle (Pitch Nights → VIP Network → Beyond Connections → Collaboration, gold arrows, Community Growth at the centre) + text list; readable and without horizontal scroll at 320–1280 px | Completed, tested (browser) |
| Beyond Connections as its own format (events page + every BC event's What to Expect): no pitches, competitions, agendas or durations | Completed, tested (DB + browser) |
| Nine BC themes April–December 2027 with unique descriptions (migration 27; only replaces launch defaults, old slugs kept so links keep working); theme editable in admin | Completed, tested (DB + browser) |
| Prices: Founding Season Pitch Nights $29 (no VIP price); regular Pitch Nights $49 / VIP $39; Beyond Connections $29 / VIP $19; presenters $59 (Jan–Mar) / $99, same for VIP; editable in admin (audited; VIP ≤ standard, ≥ $0.50) | Completed, tested (DB + browser) |
| Public price display (presentation only): the planned standard prices ($49 general admission, $99 presenter) are never shown; Pitch Nights after the Founding Season show "Ticket prices to be announced" until tickets go on sale, then the real price. Database prices, checkout and VIP pricing unchanged | Completed, tested (browser: every public page checked for $49/$99) |
| Automatic VIP price: decided only by the database (`apply_vip_price()`) for the member identified from their own sign-in token; complimentary/active/canceling/past_due with a verified email; expired, suspended and non-members pay standard; one VIP ticket per member per event, pinned to the member's email; promo codes off for VIP checkouts; price and discount stored on the reservation, payment and ticket | Completed, tested (DB + functions + browser) — **real Stripe Checkout requires Stripe test keys in production** |
| Event cards show standard + VIP price; signed out → "Sign in to unlock your VIP price" returning to the event; non-members → Join the VIP Club; unverified → verify email | Completed, tested (browser) |
| Smart Connections: up to 3 suggestions, complementary "Looking for"/"Can help with"; with consent (off by default) members going to the same upcoming Beyond Connections event come first ("Also going to …") | Completed, tested (DB + browser) |
| VIP page and homepage benefits (five implemented benefits) + "One event discount can cover your monthly membership." | Completed, tested (browser) |

### LinkedIn company page ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| "LinkedIn" button on the Media page and the LinkedIn icon in the footer, `https://www.linkedin.com/company/ai-pitch-beyond/`, new tab with `noopener noreferrer`; URL in `site.config.js` (`SITE.social.linkedin`) and, because the database setting overrides the file, filled into `platform_settings.social` by migration 28 only where it was still empty | Completed, tested (DB + browser at 320–1280 px and emulated iPhone 13) |

### 2027 expansion roadmap + City Partner recruitment ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| Homepage roadmap (last section, below events, VIP and the waitlist): static US map from public-domain Census data (us-atlas, ISC), 10 markers placed by latitude/longitude, gold lines from Boston, restrained Boston pulse, keyboard/hover/tap tooltips, 4 quarter cards, goals, disclaimer, outlined "Become a City Partner" button; reduced motion respected; admins can hide it | Completed, tested (browser at 320–1280 px, marker positions within 0.5 px of d3-geo) |
| Roadmap data in `cities` (quarter, public status, order, launch date, coordinates, shown) + `platform_settings.roadmap`; 9 target cities added inactive; *Active* needs explicit confirmation; never creates events or opens sales (migration 29) | Completed, tested (DB + browser) |
| City Partner form on partners.html → existing `submit-partner-inquiry` function; server-side city check, duplicate open applications refused, applicant email + optional team email (`partner_notify_email`) | Completed, tested (functions + DB + browser) — **emails require Resend in production** |
| Admin → Partners: applications with counts per city, filters, search, details, private notes, statuses (*New … Declined*); approval grants no role (`city_manager` needs a city); applications and notes admin-only | Completed, tested (DB + browser) |

### Roadmap revision: new timeline, quarter selector, city links ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| Revised timeline (migration 30, admin edits kept): Q1 Boston + New York City, Q2 Washington DC + Chicago, Q3 Miami + Austin + Dallas, Q4 Seattle + Los Angeles + San Francisco; cumulative 2/4/7/10 shown on the quarter cards | Completed, tested (DB + browser) |
| Markers by status (Planned gray, Launching soon pulsing gold, Active solid gold, Boston halo), flowing gold connections, quarter selector, open-on-click tooltips with "See upcoming events" (`events.html?city=`) or "Become a City Partner" (`partners.html?city=` preselects the city) | Completed, tested (browser, desktop + phone + keyboard + reduced motion) |
| Admin → Partners: ↑/↓ reorder, remove from / show on the roadmap, applications by location | Completed, tested (browser; the database functions are the ones from migration 29) |

### International expansion roadmap (United States + Europe) ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| "Born in Boston. Built for the World." with objectives 16 target markets · 6 countries · 1 global network (computed from the data, labelled as 2027 objectives) | Completed, tested (browser) |
| Migration 33 (additive, backward compatible): markets on `cities` (`country_code`, `region`, `market_level`, `target_month`), Europe as country-level targets (Germany Feb, North Macedonia Mar, United Kingdom Q2, Netherlands Q3, Slovenia Q4), Boston January and New York City March; `admin_save_roadmap_market()`, `admin_delete_roadmap_market()`; existing cities, events and applications untouched | Completed, tested (DB incl. anon / member / wrong-city manager / admin without MFA, production-like apply) |
| Global map (contiguous United States + Europe, Natural Earth + Census data, no API), city markers, highlighted European countries, gold connections from Boston, Global / United States / Europe filters combined with All / Q1–Q4, markers that keep their size at every zoom, reduced motion | Completed, tested (browser 320–1280 px, marker positions within 0.5 px, keyboard, tap) |
| City Partner form: country + preferred city, country targets (city optional), preselection from the map (`?city=` / `?country=`); server links the application to the market; same review and notification flow | Completed, tested (functions + browser) — **emails require Resend in production** |
| Houston, Texas added as a planned Q1 market (target February 2027), listed after Boston: migration 38 (idempotent insert, never overwrites an admin-edited row; `is_active` false, no events, no sales) + the preview fallback. Close markers (Houston/Austin on a phone) now open the marker whose dot is nearest the tap or pointer | Completed, tested (DB incl. production-like apply; browser at 320–1280 px). In production only after merge (Supabase GitHub integration) |
| International readiness review (recommendations only): [docs/INTERNATIONAL_READINESS.md](docs/INTERNATIONAL_READINESS.md) | Written; nothing implemented |
| Privacy Policy (`public/privacy.html`): completed for EraOrbit LLC (renamed from ACI Ventures, LLC on December 29, 2026; 2800 E Enterprise Ave, Ste 333, Appleton, WI 54913), effective January 1, 2027, based on the audit [docs/legal/PRIVACY_AUDIT.md](docs/legal/PRIVACY_AUDIT.md) (draft with reviewer notes: [docs/legal/PRIVACY_POLICY_DRAFT.md](docs/legal/PRIVACY_POLICY_DRAFT.md)) | Completed, tested (browser checks); professional legal review recommended; gaps G1–G11 (export/erase tools, retention settings, unsubscribe link, photo-file deletion, YouTube click-to-load, photo notice at checkout) not implemented |
| LinkedIn API Terms: consent notice with Privacy Policy link under every LinkedIn sign-in/connect button, pre-fill notice on the profile name, LinkedIn retention/refresh/deletion in the Privacy Policy, Disconnect clears LinkedIn claims from user metadata (audit §5a) | Completed, tested (browser checks) |

### Q1 2027 Phase A: operational foundation ✅ (built and tested locally; not yet in production)
Plan for all four phases: [docs/Q1_2027_PLAN.md](docs/Q1_2027_PLAN.md). Setup and weekly checks: [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md).
| Item | Status |
|---|---|
| Admin → Operations: issues list, email counts and quota meters, email job status, delivery log (filter, search, paging, retry/cancel, no email contents), scheduled jobs with last run and failures, Stripe events and payments, disputes, refunds owed, free-plan usage with 80%/100% warnings, alert address and limits | Completed, tested (DB + browser) — **requires deployed Supabase**; job history needs pg_cron |
| Email quota (migration 31): claims stop at the daily/monthly limit, ticket/payment emails first, Resend quota and rate-limit replies wait without using a try, paced sends, worker heartbeat, admin retry sends a fresh copy | Completed, tested (DB + functions) — **requires Resend** for real delivery |
| Hourly operations check emails the configured address once a day per set of problems (`ops_alert` template); daily event completion; daily retention (old rate limits, webhook events, email contents, job history) | Completed, tested (DB + functions) — **requires pg_cron** (`supabase/scheduled-jobs.sql`) |
| Stripe: disputes recorded (`payment_disputes`, admin-only), VIP invoice refunds from the dashboard recorded (net VIP revenue), deleted members' events acknowledged and their subscription cancelled, duplicate VIP subscription refunded and cancelled | Completed, tested (DB + functions) — **requires Stripe test mode** and the 3 dispute events on the endpoint |
| Event page: ticket sales end prefilled (saving no longer clears it); refunds still owed after a cancellation | Completed, tested (browser) |
| Security and privacy: email queue contents hidden from API reads, door-staff search by name only, hidden members' photos no longer readable, records without a city admin-only (no longer filed under Boston), masked email on the checkout page, rate limit and Turnstile fail closed, staff invitations roll back when the grant fails, `default_staff_expiry` private | Completed, tested (DB + functions) |
| CI: `.github/workflows/tests.yml` runs the database, function and browser suites on pull requests and `main` (no secrets, no deploys) | Written; **runs only once pushed to GitHub** — see the pull request's checks |
| `scripts/check-production.mjs`: CORS check no longer counts `latest-video` (public by design); new Operations checks | Completed |

### Email notifications (migration 36) — built and tested locally; not yet in production
| Item | Status |
|---|---|
| Contact form: confirmation email to the sender (`contact_message_received`, never repeats the message) | Completed, tested (functions + DB) — **requires Resend** to see delivered |
| Team notices (`team_new_submission`) for new pitch applications, investor registrations, partner inquiries, contact messages and member reports: summary only, contact details stay in the dashboard; address set in Admin → Operations (`team_notify_email`, empty = no notices, admins with MFA only) | Completed, tested (DB + functions + browser) — **requires Resend** and the address set after deploy |
| `vip_payment_failed` wording: 7-day retry window after the paid month, then access ends until payment | Completed, tested (functions) |

### Stripe account: EraOrbit LLC sandbox (December 29, 2026)
| Item | Status |
|---|---|
| New Stripe account (EraOrbit LLC sandbox, test mode) set up: Tax settings (head office Appleton WI, inclusive, default tax code `txcd_20030000` as on the old account), webhook endpoint (13 events, API `2026-12-16.endive`), Customer Portal (cancel at period end, payment method, invoices, address). No tax registrations yet (owner's choice: checkout collects no tax, `not_collecting`) | Done in the Stripe sandbox; verified with the API |
| `npm:stripe@23.4.0`, API `2026-12-16.endive` (no breaking changes in the 23.3/23.4 changelog) | Completed, tested (functions; sandbox check: ticket, presenter and VIP Checkout accepted by the new account, sessions expired) |
| Production switch: new key + webhook secret in Supabase secrets, old-account IDs cleared ([docs/STRIPE_ACCOUNT_MOVE.md](docs/STRIPE_ACCOUNT_MOVE.md)) | Owner action. **Requires deployed Supabase** |

### Stripe API 2026-11-18.endive + Stripe Tax for event admission ✅ (built and tested locally + Stripe sandbox; not yet in production)
| Item | Status |
|---|---|
| `npm:stripe@23.2.0` pinned to API `2026-11-18.endive`; duplicate-VIP refund uses `invoice.payments` (the old `invoice.payment_intent` no longer exists); webhook finds a VIP refund's invoice through its payments when the charge has no `invoice` (endive) and still reads the older shapes | Completed, tested (functions; webhook signatures with the real 23.2.0 SDK) |
| Events store their venue's Stripe Tax performance location (`stripe_tax_location_id`, address, test/live; migration 34); created only by `admin-tax-location` (admin + MFA, Stripe Tax Locations API with the app's key) via `set_event_tax_location()` (service role, audited); direct writes blocked by a trigger; sales readiness lists a missing location; Admin → Event → "Stripe Tax location" form | Completed, tested (DB + functions + browser) — **requires the deployed function and Stripe keys** |
| Ticket and presenter Checkout: `automatic_tax`, line item `tax_details` (`txcd_50013001` Admission to Professional Events + the event's performance location), tax-inclusive prices (listed price = price paid); no location → no sale | Completed, tested (functions) and **run against the Stripe sandbox** (`scripts/stripe-sandbox-tax-check.ts`: Massachusetts `taxability_reason = product_exempt`, not `not_collecting`; total stays $29.00) |
| VIP Checkout: `automatic_tax` + `customer_update.address = auto` (taxed where the member lives) | Completed, tested (functions); sandbox accepted the session |
| `integration_identifier` on every Checkout Session (`aipb_ticket`, `aipb_presenter`, `aipb_vip`) | Completed, tested (functions + sandbox) |
| Sponsor invoices with `automatic_tax` | **Not built: the app has no sponsor invoicing** (sponsors only send an inquiry). Create sponsor invoices in the Stripe dashboard with automatic tax on, or ask for an invoicing feature |

### Main menu: "2027 Vision" ✅ (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| "2027 Vision" menu item (after Partners) links to the homepage expansion roadmap (`#roadmap`; same-page on the homepage, `index.html#roadmap` elsewhere); arriving from another page scrolls to the section once it has loaded; the gold registration/waitlist button stays the primary call to action | Completed, tested (browser: 320–1280 px, phone menu, admin pages) |

### Privileged MFA = authenticator code; supabase-js update (passkey groundwork) (built and tested locally; not yet in production)
| Item | Status |
|---|---|
| Migration 35: `has_mfa()` requires `aal2` AND a `totp` method record in the session (JWT `amr`, `totp` or `mfa/totp`), so passkeys or any other sign-in method never unlock admin, city manager or door-staff permissions; standard users, VIP members, founders and investors unaffected | Completed, tested (DB: passkey, WebAuthn, OAuth, empty, malformed and aal1 sessions refused for admin, city manager and door staff; the new tests fail without the migration) — **requires deployed Supabase: the owner should sign in to Admin right after deploy to confirm** |
| Sign-in page and admin pages use the same rule (`totpVerified()`): a passkey session is still asked for the authenticator code | Completed, tested (browser, stand-in client; the new tests fail with the old check) |
| Browser library supabase-js 2.45.4 → 2.120.0 (vendored, pinned, sha256 in `public/assets/vendor/README.md`); single UMD file, no `eval`/dynamic code, so the CSP is unchanged; adds the passkey API (`signInWithPasskey`, `registerPasskey`, `auth.passkey.*`) for the next step. No passkey UI yet, and passkeys stay off in Supabase until the owner turns them on | Completed, tested: all browser suites (stand-in client) + `production.test.mjs` with the REAL library on the live origin (real CSP + real Supabase, read-only): pages, sign-in redirects, passkey API present, server answers `passkey_disabled` |

### Optional passkeys: dashboard settings + "Sign in with a passkey" (built and tested locally; OFF until turned on)
| Item | Status |
|---|---|
| My account → Account settings → **Passkeys**: add (Face ID, Touch ID, Android, Windows Hello, security key), list with added / last-used dates, rename, remove (with confirmation); explains when a device can't create passkeys; hidden when Supabase reports passkeys off | Completed, tested (browser, stand-in client: add/rename/cancel/remove, errors, escaped names, phone width) |
| Sign-in page: **Sign in with a passkey** (only on devices that support it); members go to their dashboard; admins, city managers and door staff still get the authenticator-code step (a passkey session is never admin MFA, even if Supabase calls it aal2) | Completed, tested (browser, stand-in client) |
| Switched on by `SITE.passkeys = true` in the go-live PR, which must merge only AFTER the owner turns passkeys on in Supabase (SETUP.md §14); until then the site shows nothing broken (dashboard hides the section, the sign-in button explains passkeys aren't available) | **Requires the owner's Supabase setting; real-device sign-in can't be tested locally** |
| Privacy Policy: passkeys (section 2: what Supabase stores, no biometrics leave the device, not admin MFA; section 7: deleted with the account; section 12: security) | Completed, tested (preview suite pins the statements) — **publish together with turning passkeys on; "Last updated" date to be set by the owner** |

### Affiliate program (migration 37) — built and tested locally; not yet in production
| Item | Status |
|---|---|
| Affiliate role (super admins only assign/revoke; affiliates keep their membership; no admin access); statuses active/suspended/deactivated; per-affiliate rate overrides | Completed, tested (DB) |
| Referral links (site / event / city, optional campaign), random 10-character codes that reveal nothing about the affiliate; visits counted server-side with a keyed IP hash (deleted after 30 days) | Completed, tested (DB + functions + browser) |
| Consent prompt only for visitors who arrive through a referral link; the 15-day first-party cookie `aipb_ref` is set only after "Allow referral cookie"; first referral wins; token checked server-side at checkout and pitch application (expiry, active affiliate, self-referral) and copied to the payment record | Completed, tested (DB + functions + browser) |
| Commissions: $5 per paid General Admission ticket, $10 per paid presenter ticket (per ticket; prospective rate changes; capped at the amount paid); none for complimentary, unpaid, failed, VIP or refunded; created only when the Stripe webhook confirms the payment; one per ticket even with repeated webhooks | Completed, tested (DB + functions) |
| Lifecycle pending → available (event completed + 30-day hold, daily `affiliate-jobs`) → paid; automatic reversal on full refund, ticket/event cancellation and chargebacks; paid-then-reversed becomes a deduction; append-only ledger | Completed, tested (DB) — **requires the scheduled job after deploy** |
| Affiliate portal (`affiliate.html`): earnings, performance, by event/city/campaign, links with copy, transactions without buyer data, CSV, payouts, email preference | Completed, tested (browser, stand-in client) |
| Admin → Affiliates: overview, rates, assign/revoke, status, links, commissions (reverse/reinstate), payouts (external, recorded; stale-balance and duplicate-reference checks), suspicious-activity flags, CSV exports, audit log | Completed, tested (DB + browser) |
| Admin event page → Event finances: ticket revenue (after refunds and recorded sales tax), affiliate revenue and commissions, Stripe fees, other expenses (admin-entered), net before partner shares | Completed, tested (DB + browser). Partner shares **not built** (no agreements yet) |
| Emails: activation, commission earned, commissions available, payout recorded, status changed (optional ones respect the affiliate's preference) | Completed, tested (functions + DB) — **requires Resend**; none sent |
| Affiliate Program Terms page; Privacy Policy (referral cookie, visits, affiliate data, retention) and Terms of Service updated | Written — **needs the owner's approval and professional review before publishing** (merging publishes them) |
| Eventbrite purchases | No integration exists; no commissions (see the PR report) |

### European Managing Partner (migration 39) — built and tested locally; not yet in production
| Item | Status |
|---|---|
| Role `european_partner` in `partner_assignments` (start/end dates, revoke), computed state, MFA required; can't be granted through `user_roles`; reusable for a future `city_partner` | Completed, tested (DB) |
| Admin → Managing partners (`admin/managing-partners.html`): VIP search, assign, dates, revoke, delete revoked partners without money records (migration 41), cities, single-event grant/exclude, 10 data groups (off by default) + "European partnership model" preset, audit log with before/after | Completed, tested (DB + browser, stand-in client) |
| Server-side masking: switched-off groups are absent from `partner_dashboard()`; partners never get attendee data, VIP revenue, HQ individual costs, drafts or other partners' rows | Completed, tested (DB) |
| Figures per event in its own currency: revenue (tickets − refunds − chargebacks), Stripe fees converted with Stripe's exchange rate, VAT from the event rate, approved shared costs, partner sponsorships, 50/50 split incl. losses | Completed, tested (DB, hand-worked cases) |
| Webhook records the Stripe fee currency and exchange rate per payment and the dispute fee | Completed, tested (functions) — **requires deployed Supabase + Stripe test events** |
| Admin → Partner finance (`admin/partner-finance.html`, super admins only): costs (submit, edit, delete, filter, history), receipts in the private `partner-receipts` bucket, warnings, event VAT and currency, sponsorships, payouts (create, preview adjustments, record payment) | Completed, tested (DB + browser, stand-in client) |
| Partner dashboard (`partner.html`): per event, by month, to date, regional, sponsorships, costs, payouts; approve/reject costs (reason required, never their own) | Completed, tested (DB + browser, stand-in client) |
| Emails: welcome on assignment (migration 40; never states an end date), cost waiting for approval (partner), cost approved/rejected (submitter) | Completed, tested (functions + DB) — **requires Resend**; none sent |
| Receipt upload/download through Supabase Storage | Policies tested (DB); the real upload **requires deployed Supabase** |
| Not built: cancelling a payout (corrections flow in as adjustments), EUR ticket types and EU tax registrations for selling in Europe, automatic VAT from Stripe Tax | — |

### Sign out after 30 minutes without activity — built and tested locally; not yet in production
| Item | Status |
|---|---|
| Every signed-in account (members, VIP, affiliates, admins, city managers, door staff) is signed out after 30 minutes with no click, tap, key, scroll or mouse movement in any tab of the site; a door check-in scan counts as activity. Checked every 30 s, when a tab becomes visible again and on page load (so a session left open overnight is ended before it's used). Sign-out ends only this browser's session (`scope: "local"`, refresh token revoked), then the sign-in page explains why and returns the person to the page they were on | Completed, tested (browser, stand-in client and fake clock: 15 checks) |
| Browser-side only: Supabase's own server-side inactivity timeout is a paid-plan setting and is **not** turned on. An access token already issued stays valid until it expires (at most 1 hour by default), but the browser no longer has it | Documented |

### Later stages (not built)
- **Accounts, later:** applications and investor status in the dashboard.
- **Payments, later:** live mode switch (documented), automatic bulk refunds on cancellation, multiple tickets per checkout, ticket-type editor in admin.
- **Ops:** multi-city admin, admin-managed media library, user/role management UI, Cookie and Analytics Notice page, ADMIN_GUIDE, SECURITY, COSTS, LAUNCH_CHECKLIST.

## Testing

| Command | What it runs |
|---|---|
| `PGHOST=… PGUSER=… scripts/test-db.sh` | Migrations + seed + `tests/db/*.test.sql` (31 files) on a throwaway Postgres database, then a production-style apply (each migration in its own transaction, no seed). Needs the `dblink` contrib extension for the concurrency tests |
| `scripts/test-functions.sh` | `deno check` on every Edge Function + `tests/functions/` (88 tests) |
| `scripts/test-browser.sh` | Playwright: preview-mode checks on every page incl. the ecosystem diagram at 320–1280 px (499) + connected-mode checks (47) + payments & check-in incl. VIP prices and the admin price editor (101, incl. a fake-webcam QR scan) + VIP Club incl. LinkedIn, moderation and Smart Connections (165) + partners & sponsors (31) + mobile menu, pricing and event-logistics fixes (111) + Media page incl. LinkedIn link, footer and phone layout (141) + 2027 international roadmap map, region and quarter filters, market links, City Partner form and admin, Upcoming Events grouping (254) + header navigation (102) + Admin → Operations (55) + affiliate program: referral consent, portal, admin, event finances (81) + European Managing Partner: partner dashboard, sign-in, Admin → Managing partners and Partner finance (94) + idle sign-out (15) |

| `scripts/test-production.sh` | **Real production, read-only:** `scripts/check-production.mjs` (database security as a visitor, functions deployed, CORS, secret presence, Auth, headers) + `tests/browser/production.test.mjs` (real browser on the live origin with real Cloudflare headers and the live database). Uses only the public key; the one form request is a bot-trap that stores nothing |

Everything except `test-production.sh` is **simulated** (local PostgreSQL, fake Stripe/Resend, stand-in Supabase client).
See SETUP.md §4 for installation and what each suite can and can't prove.

## Requires external configuration
Supabase project, Cloudflare Pages, domain, Stripe (test mode first), Resend + DNS, optional Cloudflare Turnstile.

## Known gaps
- Legal pages are templates with [bracketed] placeholders. They need a lawyer's review before launch.
- Nothing has run against a real Supabase project, Stripe, Resend or Cloudflare yet. Follow DEPLOYMENT.md steps 13–14 after deploying.
- Local tests use PostgreSQL 16; new Supabase projects may run a newer major version. Nothing version-specific is used, but the first real deploy is the real check.
- City managers can read their city's records but can't edit events or prices directly (admin-only since migration 13). Multi-city admin is a later stage.
- Admin role management has no UI yet: grant extra admins with the SQL in DEPLOYMENT.md step 10. Door staff do have a UI.
- Ticket prices are edited in Admin → Manage event → Ticket prices; adding or removing ticket types is still done in Supabase's Table Editor (`ticket_types`).
- VIP pricing edge case: if a VIP checkout hold expires and the member pays it late while also completing a second VIP checkout for the same event, two VIP-priced tickets can result. It needs two overlapping checkouts by the same member; review in Admin → attendees if it ever happens.
- Beyond Connections page addresses keep their original 2026 slugs (e.g. `2027-04-find-your-next-collaborator` now shows "Find Your Next Co-Founder") so shared links keep working.
- Stripe advises against collecting personal data in Checkout custom fields; we collect only the attendee's name there (needed on the ticket). Confirm this with your legal review.
- Partial refunds keep the ticket valid; only full refunds cancel it.
- Event cancellation emails everyone, but refunds are issued by hand in Stripe (the event page keeps a list of refunds still owed until Stripe reports each one).
- Edge Function call counts aren't visible to the database: Admin → Operations says so and points to Supabase → Project usage.
- The admin dashboard loads up to 5,000 rows per tab and searches in the browser. That's fine at launch scale; add server-side paging later.
- Screenshots were reviewed at desktop and phone widths in headless Chromium. Check the live site on a real phone too.
- No automated accessibility audit (e.g. axe) has been run. Keyboard, focus, headings and labels were checked by tests.
