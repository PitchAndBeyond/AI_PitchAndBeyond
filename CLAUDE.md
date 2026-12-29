# CLAUDE.md — AI Pitch & Beyond

Website + event platform for AI Pitch & Beyond (Boston, launching January 2027).
Read `README.md` (architecture + progress checklist) and `docs/MASTER_SPEC.md` (product spec) before changing anything.
If the spec conflicts with these conventions, these conventions win; ask the owner if it matters.

## Frontend
- Plain HTML, CSS and vanilla JS ES modules. No build step, no npm for the frontend, no frameworks. Only `public/` is deployed.
- Reuse, don't duplicate: `assets/js/layout.js` (header/footer), `assets/css/main.css` tokens and components,
  `assets/js/util.js` (`esc()` for ALL dynamic HTML), `assets/js/data.js` and `assets/js/supabase.js`.
- Preview mode must keep working: with no Supabase config, pages render from fallback data and forms show a clear
  "not connected yet" message.
- Forms use `assets/js/forms.js` via data attributes (`data-fn`, `data-success`, `data-events`, `data-list`, `data-min`).
- CSP is `style-src 'self'`: no inline `style="…"` attributes. Use classes in main.css.

## Database
- One new migration file per change in `supabase/migrations/`. Never edit an applied migration.
- UUID PKs, `timestamptz`, money as integer cents. RLS enabled on every table.
- Every new table gets negative tests in `tests/db/` (anon, standard user, wrong city manager).
- Run tests after every migration: start a local Postgres, then
  `PGHOST=/tmp PGPORT=5499 PGUSER=postgres scripts/test-db.sh`.
  `security.test.sql` runs first (it checks fresh-database counts); new test files are `tests/db/NN_name.test.sql`.
- Privileged permissions require MFA with the authenticator code: `has_mfa()` (used by `is_admin()`, `manages_city()`,
  `staffs_event()`) needs `aal = 'aal2'` AND a `totp` entry in the JWT `amr` (migration 35). Passkeys or any other method
  never satisfy it, whatever level Supabase gives them; the browser mirrors this with `totpVerified()` in `supabase.js`.
  Tests simulate it with `set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}'`.
- Status changes go through `admin_set_status()` (allow-list + audit log). Don't add UPDATE policies for status.
- Payments: only the Stripe webhook confirms tickets (`confirm_checkout()`); never from a redirect or the browser.
  Seat decisions lock the event row (`reserve_ticket()`, `confirm_checkout()`, comp/presenter functions) and count
  EVERY valid ticket plus active holds (`seats_taken()`). Capacity (event and ticket type) is optional:
  NULL = no limit, never sold out; keep every capacity check written as `capacity is null or …`.
- Ticket tokens are bearer credentials: never selectable through the API; look up with `get_ticket(token)`.
- Door staff (`event_staff`) are per event with an expiry and MFA; they use `staff_*`/`check_in_ticket()` only and
  must never receive email addresses. `manages_city()` = admins + city managers only.
- Concurrency tests use `dblink` (test database only).
- Production deploys come from the Supabase GitHub integration on `main`: migrations + functions listed in
  `config.toml` only. `seed.sql` and `config.toml [auth]` are NOT applied to production. Real data that production
  needs goes in an idempotent migration (see `20261201000014_initial_business_data.sql`), never only in seed.sql.
- The test stub mirrors Supabase default privileges (anon/authenticated/service_role get EXECUTE on every new
  function): revoke EXECUTE from `anon, authenticated` explicitly for anything private, and grant `service_role`
  explicitly for Edge-Function-only functions. `tests/db/96_security_review.test.sql` keeps reviewed allow-lists of
  write policies and user-callable SECURITY DEFINER functions: update them deliberately when adding one.
- Events, ticket types and agendas are written by admins only (`is_admin()`); city managers read their city.
- Event logistics (date, time, venue) are public only when `events.logistics_published` (admin-published). Visitors and
  members never read `public.events` or `event_agenda_items` (internal); public pages use `public_events`, which masks
  unpublished logistics. Never show placeholder times, durations or schedules; "What to Expect" has none either.
- Media page videos: `latest-video` Edge Function (YouTube's public long-form uploads feed, no API key) caches the three
  newest full-length videos into `platform_settings.media_latest_video.videos`; admins set mode/fallback via `admin_update_media_video()` (Admin → Media).
- VIP price: one source, `platform_settings.vip_offer.monthly_price_cents` (499). `SITE.vip` is only the preview fallback.
- VIP EVENT prices: `ticket_types.vip_price_cents` (NULL = no discount; Founding Season has none so it never combines).
  Only `create-checkout` → `apply_vip_price()` (service role, event lock, caller from their own token) may apply it;
  never from the browser, a body field or a promo code. One VIP ticket per member per event, pinned to their email.
- VIP: access is COMPUTED (`vip_access_at()`: promotional date from `platform_settings.vip_offer`, Stripe-verified
  subscription, suspension, email verification) — never stored as a status a job must update. Members never read
  other members' rows: the directory goes through `directory_search()`/`directory_suggestions()` (access check,
  public fields only, paging, rate limit). Subscription state is written only by the signed webhook
  (`vip_apply_subscription()`). No internal messaging, LinkedIn API calls or scraping: members connect on LinkedIn.
- Member photos: LinkedIn photo (from `auth.identities`) or an uploaded photo in the PRIVATE `member-photos` bucket under the
  member's `public_id` (`vip_set_photo()`; members read them through short-lived signed URLs). Directory browsing requires
  accepted community guidelines (`directory_guard()`). Reports (`member_reports`) are admin-only; moderation is always an
  admin decision (`admin_handle_report()`), never automatic.
- Expansion roadmap (United States + Europe): a market is a `cities` row (roadmap columns + `country_code`, `region`,
  `market_level` city|country, `target_month`) + `platform_settings.roadmap`, edited only via `admin_save_roadmap_market()`
  (`admin_save_roadmap_city()` is its migration-29 wrapper) / `admin_delete_roadmap_market()` / `admin_set_roadmap_settings()`.
  A country-level target has no city or coordinates until an admin converts it (same row, applications stay attached).
  Countries: `roadmap_country_info()` = `_shared/options.ts` `COUNTRIES` = `world-map-data.js` (a Deno test checks them).
  Roadmap markets are targets: never touch `is_active`, events or sales from roadmap code;
  `active` needs `p_confirm_active`. City Partner applications are `partner_inquiries` rows with
  `partnership_interest = 'city_partner'` (admin-only RLS, notes in `partner_inquiry_notes`); approving never sends
  email or grants a role.
- LinkedIn sign-in is Supabase Auth's `linkedin_oidc` provider only (name, email, photo). The headline is member-entered.
  Photos come only from `auth.identities` via `vip_linkedin_picture()` (`media.licdn.com`, never from user metadata
  or the browser). LinkedIn buttons stay hidden unless `/auth/v1/settings` reports the provider on; return pages are
  the fixed list in `vip-common.js` (`LINKEDIN_RETURN`), which must match Supabase's Redirect URLs.
- Managing partners (migration 39): `partner_assignments` (role_key `european_partner`, later `city_partner`), never
  `user_roles` (`guard_role_change()` refuses it). Access is COMPUTED (`partner_state()`, `partner_current_assignment()`
  requires `has_mfa()`); locations are manual only (`partner_locations` + `partner_event_overrides`; no country/region
  access). Data groups are `partner_permissions` (all off by default); partner functions return only switched-on groups via
  `partner_mask()` — add new figure keys to its map or they are dropped. Partners never read tables directly and never get
  attendee data, VIP revenue or other partners' rows. Costs, sponsorships, event VAT/currency and payouts are super-admin
  only (`is_admin()` + `has_role('super_admin')`); the partner's only write is `partner_decide_cost()` (never their own
  cost). Figures come from `partner_event_figures()` in the event's currency (integer cents, half-up conversion, partner
  half rounded toward zero); payout lines are frozen and later changes become adjustment lines on the next payout.
  Only revoked partners with no costs/sponsorships/payouts can be deleted (`admin_delete_managing_partner()`, migration 41).
  Name partner functions carefully: `admin_save_partner()`/`admin_delete_partner()` belong to the sponsor `partners`
  table (migration 18), not to managing partners.

## Edge Functions (`supabase/functions/`)
- Writes from public forms go through Edge Functions using `_shared/http.ts`: CORS allow-list, honeypot,
  `rate_limit_hit`, optional Turnstile, server-side validation.
- Never trust prices, roles, user IDs or status values from the browser.
- New public forms: add `<name>/handler.ts` exporting a `FormSpec` (see `_shared/form.ts`) and a 3-line `index.ts`;
  keep allowed values in `_shared/options.ts` in sync with the migration's CHECK constraints and the HTML options.
- Emails: queue with `queueEmail()` (unique dedupe key); add the template to `_shared/email-templates.ts` AND the
  `email_outbox.template` CHECK list (new migration).
- Stripe: TEST mode only (`assertTestModeKey`); prices always from the database; Checkout via `checkoutParams()`.
  SDK `npm:stripe@23.4.0`, API `2026-12-16.endive`. Stripe Tax: `automatic_tax` on every Checkout, prices tax-inclusive
  (`TAX`); admission line items carry `tax_details` (event tax code + the event's `stripe_tax_location_id`, created only
  by `admin-tax-location` → `set_event_tax_location()`); no location = no sale.
  Webhook handlers must stay idempotent and throw (non-2xx) when they can't finish, so Stripe retries.
- Third-party browser libraries are vendored and pinned in `public/assets/vendor/` (see its README), not loaded from CDNs.
- Test: `scripts/test-functions.sh` (Deno) and `scripts/test-browser.sh` (Playwright).

## Secrets
- Only in Supabase secrets / `.env` (gitignored). Never in `public/`.

## Design
- Follow the existing black/gold system and the ticket-stub style.
- No all-caps eyebrow labels, no fade-in on every section, sentence-case buttons that say exactly what they do.
- Mobile-first, visible focus, reduced motion respected.

## Content
- Never invent dates, venues, sponsors, attendees, presenters, testimonials or stats. TBD stays TBD.
- No placeholder contact details on the site: the contact email is empty until configured (`isRealEmail()`).

## Honesty
- Never say something is tested unless the test was actually run.
- Mark items "Requires deployed Supabase" or "Requires external account" when they can't be tested locally.

## Workflow
- Commit after each logical piece with a clear message. Keep README.md's progress checklist current.
- Don't create accounts, deploy, or touch any live service without asking the owner first.
