# AI Pitch & Beyond

Website and event platform for AI Pitch & Beyond — Boston, launching January 2027.
Static HTML/CSS/vanilla JS frontend (no build step) + Supabase (Postgres, Auth, RLS, Edge Functions) + Resend. Stripe comes in the payments stage.

**Go live:** [SETUP.md](SETUP.md) (overview, preview, settings, tests) → [DEPLOYMENT.md](DEPLOYMENT.md) (step-by-step).

## Preview it right now (no accounts needed)
```bash
cd public && python3 -m http.server 8080
# open http://localhost:8080
```
With `supabase.url` empty in `public/config/site.config.js`, the site runs in **preview mode**: it shows the 2027 calendar and standard agenda from built-in data. Forms show a "not connected yet" message until Supabase is configured.

## Repository layout
| Path | What it is | Deployed? |
|---|---|---|
| `public/` | The website. This is the ONLY folder Cloudflare Pages serves. | Yes |
| `public/config/site.config.js` | Brand, social links, public Supabase key, feature flags | Yes (non-secret) |
| `supabase/migrations/` | Database schema + Row Level Security | No |
| `supabase/seed.sql` | Boston, 2027 events, Founding Season prices, social links | No |
| `supabase/functions/` | Server-side code: form handlers + `send-emails` (shared code in `_shared/`) | No (deployed to Supabase) |
| `tests/db/`, `tests/functions/`, `tests/browser/` | Database, Edge Function and browser tests | No |
| `scripts/` | Test runners, `set-domain.sh` | No |

## Build progress

Legend: **Completed, tested** = automated tests ran and passed in the build environment ·
**Requires deployed Supabase** / **Requires external account** = can't be tested until your accounts exist.

### Stage 1 — Foundation ✅
| Item | Status |
|---|---|
| Repo structure, `.gitignore`, `.env.example` | Completed (the two files were missing from the Stage 1 upload; added in the launch stage) |
| Design system (black/gold, a11y focus, reduced motion, mobile-first) | Completed |
| Shared header/nav and footer | Completed, tested (browser checks) |
| Homepage, Events page with 2027 calendar | Completed, tested (browser checks) |
| Preview mode (works with no backend) | Completed, tested (browser checks) |
| Core DB schema, RLS, privilege-escalation guard, city scoping, bootstrap | Completed, tested (Postgres 16) |
| Ticket sales can't open without date + venue + venue permission + capacity | Completed, tested |
| Seed: Boston, 21 events, Jan–Mar pricing in cents, agendas, social URLs | Completed, tested |
| Security headers / CSP (`public/_headers`) | Completed, CSP tested in browser; **verify headers after deploy** |

### Launch stage — waitlist-only public site ✅ (this delivery; replaces the original Stage 2)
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

### Later stages (not built)
- **Payments:** ticket reservations with row-locking, Stripe Checkout, webhooks, QR tickets, check-in, refunds, presenter payment invitations.
- **VIP Club:** no-card 90-day trial, $5/mo subscription, Customer Portal, directory, introductions.
- **Accounts:** register page, member dashboard, profile, tickets, applications, settings.
- **Ops:** multi-city admin, admin-managed media library, user/role management UI, Cookie and Analytics Notice page, CI workflow, ADMIN_GUIDE, SECURITY, COSTS, LAUNCH_CHECKLIST.

## Testing

| Command | What it runs |
|---|---|
| `PGHOST=… PGUSER=… scripts/test-db.sh` | Migrations + seed + `tests/db/*.test.sql` on a throwaway Postgres database |
| `scripts/test-functions.sh` | `deno check` on every Edge Function + `tests/functions/` (21 tests) |
| `scripts/test-browser.sh` | Playwright: preview-mode checks on every page (289) + connected-mode checks with a stand-in Supabase client (43) |

See SETUP.md §4 for installation and what each suite can and can't prove.

## Requires external configuration
Supabase project, Cloudflare Pages, domain, Stripe (test mode first), Resend + DNS, optional Cloudflare Turnstile.

## Known gaps
- Legal pages are templates with [bracketed] placeholders. They need a lawyer's review before launch.
- Nothing has run against a real Supabase project, Resend or Cloudflare yet. Follow DEPLOYMENT.md step 13 after deploying.
- Admin role management has no UI yet: grant extra admins with the SQL in DEPLOYMENT.md step 10.
- The admin dashboard loads up to 5,000 rows per tab and searches in the browser. That's fine at launch scale; add server-side paging later.
- Screenshots were reviewed at desktop and phone widths in headless Chromium. Check the live site on a real phone too.
- No automated accessibility audit (e.g. axe) has been run. Keyboard, focus, headings and labels were checked by tests.
