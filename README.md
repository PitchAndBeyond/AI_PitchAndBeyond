# AI Pitch & Beyond

Website and event platform for AI Pitch & Beyond — Boston, launching January 2027.
Static HTML/CSS/vanilla JS frontend (no build step) + Supabase (Postgres, Auth, RLS, Edge Functions) + Stripe + Resend.

## Preview it right now (no accounts needed)
```bash
cd public && python3 -m http.server 8080
# open http://localhost:8080
```
With `supabase.url` empty in `public/config/site.config.js`, the site runs in **preview mode**: it shows the 2027 calendar from built-in data. Forms show a "not connected yet" message until Supabase is configured.

## Repository layout
| Path | What it is | Deployed? |
|---|---|---|
| `public/` | The website. This is the ONLY folder Cloudflare Pages serves. | Yes |
| `public/config/site.config.js` | Brand, social links, public Supabase key, feature flags | Yes (non-secret) |
| `supabase/migrations/` | Database schema + Row Level Security | No |
| `supabase/seed.sql` | Boston, 2027 events, Founding Season prices, social links | No |
| `supabase/functions/` | Server-side code (waitlist, later Stripe/email) | No (deployed to Supabase) |
| `tests/db/` | Database security tests | No |
| `scripts/test-db.sh` | Runs migrations + seed + tests on a local Postgres | No |

## Build progress

### Stage 1 — Foundation ✅ (this delivery)
| Item | Status |
|---|---|
| Repo structure, `.gitignore`, `.env.example` | Completed |
| Design system (black/gold, a11y focus, reduced motion, mobile-first) | Completed |
| Shared header/nav (mobile menu, account + admin link) and footer (social, legal, auto year) | Completed |
| Homepage: hero, upcoming event "ticket", pillars, VIP, waitlist, partners invite | Completed |
| Events page: next event + 2027 calendar with type filter | Completed |
| Preview mode (works with no backend) | Completed, tested (syntax + data) |
| Core DB schema: cities, profiles, roles, events, agendas, ticket types, waitlist, consent, settings, audit log, rate limits | Completed, **tested on Postgres 16** |
| RLS policies + privilege-escalation guard + city-manager scoping | Completed, **tested (9 negative-test groups pass)** |
| DB rule: ticket sales can't open without date + venue + venue permission + capacity | Completed, tested |
| Secure first-super-admin bootstrap | Completed, tested |
| Seed: Boston, 21 events, Jan–Mar pricing in cents, agendas, official social URLs | Completed, tested |
| `join-waitlist` Edge Function (CORS allow-list, honeypot, rate limit, optional Turnstile) | Completed — **requires deployed Supabase to test** |
| Security headers / CSP (`public/_headers`), robots.txt | Completed — verify after deploy |

### Stage 2 — Accounts & applications (next)
Login/register/reset pages, dashboard, profile, Pitch Your Startup + investor applications, admin dashboard v1 (events, waitlist CSV, application review), email outbox + Resend, legal page templates, pitch/vip/media/partners/about/contact pages.

### Stage 3 — Payments
Ticket reservations with row-locking (no overselling), Stripe Checkout, webhook (signature, idempotency, out-of-order), QR tickets, check-in, refunds, presenter payment invitations.

### Stage 4 — VIP Club
No-card 90-day trial with one-per-account eligibility, $5/mo Stripe subscription, Customer Portal, private directory, introduction requests with limits/blocking/reporting.

### Stage 5 — Docs & launch
SETUP, DEPLOYMENT, ADMIN_GUIDE, SECURITY, COSTS, LAUNCH_CHECKLIST, scheduled jobs, CI workflow.

## Requires external configuration
Supabase project, Cloudflare Pages, domain, Stripe (test mode first), Resend + DNS, optional Cloudflare Turnstile.

## Known gaps in Stage 1
- No visual screenshot review was possible in the build environment; check the pages in a browser.
- Profile email column is user-editable at the table level; Stage 2 restricts it with column grants (email changes go through Supabase Auth).
- Links in the nav to pages built in later stages currently 404.
