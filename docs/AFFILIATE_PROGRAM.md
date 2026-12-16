# Affiliate program — how it works

Built in migration 37 (`supabase/migrations/20261201000037_affiliate_program.sql`), the `affiliate-click` Edge
Function, `public/assets/js/referral.js`, `public/affiliate.html` and `public/admin/affiliates.html`.
Setup after deploy: `docs/OPERATIONS_RUNBOOK.md` §1.9.

## Flow

1. **Link.** An active affiliate creates a link in the portal: `https://aipitchandbeyond.com/?ref=CODE`,
   `/event.html?e=SLUG&ref=CODE` or `/events.html?city=SLUG&ref=CODE`. `CODE` is 10 random characters
   (`affiliate_links.code`); it reveals nothing about the affiliate.
2. **Visit.** `referral.js` removes `ref` from the address bar and calls `affiliate-click` with `consent: false`.
   The server (`affiliate_record_click()`) checks the link and affiliate are active and stores a click with a keyed
   HMAC of the IP address (salt in `platform_settings.affiliate_ip_salt`, never readable through the API). No device
   storage yet.
3. **Consent.** Only if the link is valid and the visitor has no referral cookie, a prompt asks
   "Allow referral cookie" / "No thanks". Allow → `affiliate-click` with `consent: true` upgrades the same visit and
   returns a random token (≥ 32 characters) and its expiry (15 days); the browser stores it as the first-party cookie
   `aipb_ref` (`Max-Age` ≤ 15 days, `SameSite=Lax`, `Secure` on HTTPS). No thanks → nothing stored; not asked again
   this visit (sessionStorage). First referral wins: a valid cookie is never replaced.
4. **Checkout / pitch application.** Forms marked `data-ref` send `ref_token`. `create-checkout` and
   `submit-startup-application` call `affiliate_attach()` (service role), which checks the token exists, isn't
   expired, the affiliate is active, and the buyer isn't the affiliate (flagged). It never overwrites an existing
   attribution. The reservation/application gets `affiliate_click_id`; a trigger copies it to the `payments` row.
5. **Payment.** Only the signed Stripe webhook confirms tickets (`confirm_checkout()`). The ticket insert trigger
   creates one commission per ticket (`ticket_id` unique) when: the ticket is paid/presenter, the amount is > 0, the
   payment isn't failed/expired/refunded, the purchase started inside the 15-day window, the affiliate is active and
   the buyer email isn't the affiliate's. Amount = the affiliate's rate (or the program rate), capped at the amount
   paid. Presenters: the application must be inside the window; the fee may be paid later, after approval.
6. **Lifecycle.** pending → available (daily `affiliate_jobs()`: event completed and `ends_at` (or start + 4 h) +
   30 days) → paid (admin records an external payout). Full refund, ticket cancellation, event cancellation and
   chargebacks reverse automatically; reversing a paid commission creates a negative adjustment taken from the next
   payout. Every change is in `affiliate_ledger` (append-only, unique `entry_key`, so retried webhooks add nothing).
7. **Payout.** `admin_record_payout()` locks the affiliate, requires the browser's expected amount to equal the
   current available balance (else "reload"), rejects duplicate references and non-positive balances, marks all
   available commissions paid and settles adjustments. `method` and `stripe_transfer_id` columns are reserved for a
   later Stripe Connect integration; nothing calls Stripe for payouts now.

## Security summary

- RLS on all nine new tables; affiliates and members have **no direct table access**. Admins (with MFA) can read
  through SELECT policies; every write goes through SECURITY DEFINER functions with `is_admin()` checks, and role
  assignment, revocation and rates also require `is_super_admin()`. The `guard_role_change` trigger independently
  refuses granting/removing the `affiliate` role unless the caller is a super admin.
- Portal functions derive the affiliate from `auth.uid()` and the `affiliate` role; they return no buyer name, email,
  payment or account data, and no click IPs.
- The browser never sends prices, rates, amounts, user ids or statuses that the server trusts. The referral cookie
  only carries a random token that the server re-validates.
- Fraud signals: self-referral (by email), purchases on suspended/deactivated accounts, more than 20 visits from one
  IP hash in 24 h, chargebacks. They create `affiliate_flags` for an admin to review; nothing is decided automatically.

## Eventbrite review (section 11 of the request)

- **The platform has no Eventbrite integration.** Tickets are sold only through our own Stripe Checkout. No code
  reads Eventbrite orders, and `docs/legal/LEGAL_DOCS_DECISIONS.md` lists Eventbrite as undecided (Q52).
- **Attribution can't be preserved through Eventbrite.** Our referral cookie is first-party to
  aipitchandbeyond.com; a purchase on eventbrite.com can't read it, and our consent prompt doesn't cover Eventbrite.
- **From Eventbrite's public documentation as we understand it (not verified in this session: eventbrite.com isn't
  reachable from the build environment):** organizers can create tracking links/"affiliate codes" whose code is
  reported on Eventbrite orders and in Eventbrite reports, and the Eventbrite API exposes orders to the organizer.
  Those codes are plain URL parameters that anyone can copy, they're recorded by Eventbrite, not by us, and they
  can't be tied to our consented click records, so they wouldn't let us verify a referral independently.
- **Decision built:** no commissions for Eventbrite purchases. If Eventbrite is used later, options are an
  Eventbrite-side affiliate/tracking-link report reviewed manually, or an API integration that imports orders with
  their tracking code; either would need a separate decision, terms update and tests.

## Items for professional review (not legal or tax advice)

- **Tax:** US affiliates paid $600+ (threshold may change) in a calendar year may require Form W-9 and Form 1099-NEC
  reporting; non-US affiliates may require Form W-8BEN and withholding analysis; VAT/GST treatment of commissions
  paid to EU/UK affiliates. The terms only say we may ask for tax information and affiliates are responsible for
  their taxes.
- **International payouts:** method, currency, fees and sanctions screening aren't defined (payouts are recorded,
  not processed).
- **Advertising disclosure:** the terms require a clear commission disclosure (FTC Endorsement Guides; EU/UK
  equivalents such as the Unfair Commercial Practices rules / CAP Code).
- **Cookie consent:** the referral cookie is set only after an explicit choice, which is intended to satisfy the
  ePrivacy/PECR consent rule; confirm wording and whether consent records need to be kept longer.
- **Privacy:** whether sharing purchase counts with affiliates (no personal data) needs any further US state-law
  disclosure ("sale"/"sharing" definitions); the policy says affiliates never get buyer details.
- **Revenue in reports includes sales tax for payments made before this change** (Stripe's tax amount is recorded
  from now on); confirm how the accountant wants it shown.

## Costs

No new paid service, subscription, secret or infrastructure. One extra Edge Function (`affiliate-click`, counted in
the free-plan function invocations: one or two calls per referral visit) and one daily database job.
