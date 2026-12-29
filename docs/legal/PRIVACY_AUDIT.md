# Privacy audit (December 2026)

**Status:** internal working document for the owner and their lawyer. It is not legal advice and is not published.
The companion draft is [`PRIVACY_POLICY_DRAFT.md`](PRIVACY_POLICY_DRAFT.md). The live page (`public/privacy.html`) is
unchanged.

**Method:** every statement below was checked against the code on `main` (commit `a853db3`): the database migrations
(`supabase/migrations/`, up to migration 33), the Edge Functions (`supabase/functions/`), the browser code
(`public/`) and the scheduled jobs (`supabase/scheduled-jobs.sql`). A few production facts were checked read-only:
- the Supabase project region (`us-east-2`, from the Management API earlier in this project);
- the enabled sign-in providers (`/auth/v1/settings`: email only, LinkedIn off).

Items marked **Verify** could not be confirmed from the code; the owner has to confirm them in the service's dashboard.

---

## 1. What the current policy says vs. what the platform does

| Current policy statement | Finding |
|---|---|
| "Information you give us: name, email and form answers" | **Correct but incomplete.** The forms collect much more: see the data inventory (section 2). The City Partner application in particular collects experience, motivation and weekly availability. |
| "Account information: login email and profile details" | **Incomplete.** Passwords are handled by Supabase Auth, which stores only a hash. Admins, city managers and door staff also have MFA (authenticator app) factors. |
| VIP networking profile: fields listed; visible to other VIP members only while visibility is on; email never shown | **Correct, with omissions.** Also stored and shown to members: an uploaded or LinkedIn photo. Not mentioned: community-guidelines acceptance, warnings and suspensions, member reports, and the optional "Smart Connections" event matching. |
| Sign in with LinkedIn: name, email, verified flag, photo; nothing else; never posts | **Correct for the code.** The photo comes only from Supabase's LinkedIn identity record. **LinkedIn sign-in is currently off in production**, so this applies only once it's enabled. |
| Technical information: IP address for rate limiting, browser info in server logs | **Correct, but it lacks detail.** The IP address is stored in the rate-limit key with the form name (e.g. `join-waitlist:203.0.113.5`). The retention job deletes these after 2 days, if that job is scheduled (Verify in Admin → Operations). Supabase and Cloudflare keep their own request logs. |
| "Event information: attendance records and, if you agree, photos or recordings" | **Partly inaccurate.** Media consent is only collected from **presenters** (pitch application). Attendees aren't asked, and there's no attendee opt-out mechanism. The Terms say "Events may be photographed or recorded" with a placeholder. |
| "To send occasional news about events, only if you opted in. You can unsubscribe at any time." | **Not backed by a mechanism.** Opt-ins are recorded (`consent_records`, `event_waitlist.marketing_consent`, `vip_interest.marketing_consent`). There is **no newsletter sending, no unsubscribe link and no suppression list**. No marketing email is sent today, so nothing is broken yet, but one must not be sent until an unsubscribe mechanism exists. |
| Providers: Supabase, Cloudflare, Resend, LinkedIn; later Stripe | **Incomplete.** YouTube (Google) is missing: the Media page embeds `youtube-nocookie.com` players that load automatically. Stripe is integrated in **test mode only**. Turnstile is coded but **off** (no site key). |
| "We don't sell personal information. We don't share attendee information with sponsors or partners without your consent." | **Consistent with the code.** No sponsor or partner role exists, and there is no export to sponsors. |
| Retention: placeholder | **Missing.** See section 3: only operational data is purged automatically. |
| Rights: contact form | **Partly true.** The contact form has a "Privacy" topic. **Self-service account deletion exists** (Account page) but isn't mentioned. There is no export tool and no documented verification or deadline process. |
| Cookies: "storage only to keep you signed in"; analytics off | **Mostly correct; two omissions.** Our code sets no cookies. Supabase keeps the session in `localStorage` (signed-in users only). `sessionStorage` keeps the post-login return page. The YouTube embeds can store data on the device. No cookies were set on the main pages in a live check (December 2026); Cloudflare may still set a security cookie if it checks for automated traffic. Analytics are off in code (`SITE.analytics.enabled: false`); Cloudflare Web Analytics is off (verified on the live site, December 2026). |
| Security: authorized team members, database access rules, MFA for administrators | **Correct, and understated.** MFA is required for admins, city managers and door staff. Door staff never see emails, and city managers only see their own city. There are audit logs, a private photo bucket and secret ticket tokens. The policy has no breach-notification text. |
| Children: under [18] | **Placeholder.** No age check is implemented, and no form asks for a date of birth. |
| Contact: contact form, [Legal business name], [Business address] | **Placeholders.** The site has no contact email (`contactEmail` is empty by design until configured). |

## 2. Data inventory (as implemented)

**Who can see each set of data:**
- **Admin** = admin or super admin, MFA required.
- **City manager** = MFA required, only the city they are assigned to.
- **Door staff** = per event, with an expiry, MFA required.

| Data set | Collected by | Personal data | Who can see it | Kept today |
|---|---|---|---|---|
| Event waitlist (`event_waitlist`) | Waitlist forms (home, events, event pages) via `join-waitlist` | name, email, event, attending-as category, interests, marketing opt-in | Admin; city manager for that event's city; the person if signed in with the same account | Until deleted manually |
| Pitch applications (`startup_applications`) | `pitch.html` via `submit-startup-application` | founder name, email, startup name, website, LinkedIn URL, industry, stage, location, description, problem, AI use, demo, looking for, pitch deck link, presenter-terms acceptance time, media consent; payment deadline and payment-link token if approved | Admin; city manager for the event's city | Until deleted manually |
| Investor registrations (`investor_interests`) | `investors.html` via `submit-investor-interest` | name, email, organization, LinkedIn URL, investor category, interests, stages, investor confirmation | Admin; city manager for the event's city | Until deleted manually |
| Partner and sponsor inquiries (`partner_inquiries`) | `partners.html` via `submit-partner-inquiry` | name, company, email, partnership type, contributions, message | Admin; city manager for the inquiry's city (sponsor inquiries have no city, so admin only) | Until deleted manually |
| City Partner applications (same table, `city_partner`) + admin notes (`partner_inquiry_notes`) | `partners.html#city-partner` | name, email, LinkedIn URL, country, preferred or other city, professional role, experience, events, community and marketing experience, motivation, weekly availability; admins' internal notes | **Admin only** (city managers are excluded by policy) | Until deleted manually |
| VIP interest list (`vip_interest`) | `join-vip-list` | name, email, LinkedIn URL, professional title, interests, marketing opt-in | Admin only (no city) | Until deleted manually |
| Contact messages (`contact_messages`) | `contact.html` via `submit-contact` | name, email, topic (incl. "privacy"), message | Admin only (no city) | Until deleted manually |
| Consent records (`consent_records`) | All forms with a consent box | email, consent type (marketing / media / presenter_terms), granted, source, time | Admin; the person (own records) | Until deleted manually; the user link is removed on account deletion |
| Accounts (Supabase Auth + `profiles`) | `login.html`, Account page | email, password hash (Supabase), MFA factors, name, city, title, company, industry, LinkedIn URL, interests, avatar path | Admin; the person | Until the account is deleted |
| Roles (`user_roles`) | Admin portal | role, city or event, expiry, who granted it | Admin | Deleted with the account |
| VIP membership (`vip_memberships`, `membership_invoices`) | VIP signup, Stripe webhook | join date, Stripe customer and subscription IDs, subscription status, period end, suspension, warnings, guidelines acceptance; invoice amounts | Admin; the person | Membership: deleted with the account. Invoices: **kept** (user link removed) |
| Networking profile (`member_profiles`, private `member-photos` bucket) | Account page (`vip_update_profile`, `vip_set_photo`) | full name, headline, LinkedIn URL, seeking, offering, note, directory-visibility consent, photo (uploaded or LinkedIn), photo on/off, Smart Connections opt-in, reminder-email preference, admin hide flag and moderation note | The person; admin; **other VIP members with access who accepted the guidelines, via `directory_search` / `directory_suggestions` only (name, headline, photo, LinkedIn URL, seeking, offering; never email)** | Profile row: deleted with the account. **The uploaded photo file isn't deleted** (gap G6) |
| Member reports (`member_reports`) | Directory "Report" | reporter, reported member, reason, details, admin decision and note | Admin only | Until deleted manually (user links removed on account deletion) |
| Tickets, reservations, payments (`tickets`, `ticket_reservations`, `payments`, `payment_disputes`) | Checkout (`create-checkout`, `presenter-checkout`), Stripe webhook, comp tickets | attendee name, email, ticket type, secret ticket token (QR), status, check-in, price paid, VIP discount; payment email, amounts, Stripe IDs, refunds, disputes | Admin; city manager for the event's city (tickets, reservations); **door staff: names and ticket status only, via `staff_*` functions** | **Kept** (not removed by account deletion) |
| Email queue (`email_outbox`) | All transactional emails | recipient email, template, payload (names, event details, links) | Admin | Payload scrubbed 30 days after sending (90 days if failed) by the retention job (if scheduled); the recipient address and template stay |
| Audit log (`audit_logs`) | Admin actions, account deletion, role changes | acting user, action, record ID, details (may include names or notes) | Admin | Until deleted manually |
| Rate limits (`rate_limits`) | Every public form | IP address in the key | Nobody through the app | 2 days (retention job) |
| Stripe webhook log (`stripe_webhook_events`) | Stripe webhook | event ID and type only | Admin | 180 days (retention job) |

**Not collected anywhere:**
- date of birth, government ID, card numbers (Stripe Checkout collects card details on Stripe's own pages);
- precise location, special-category data (health, ethnicity, etc.);
- phone numbers (no phone field in any form or Checkout session; Stripe Checkout may ask for billing details, Verify in Stripe);
- analytics or advertising identifiers.

## 3. Retention: what is actually automated

The `retention` job (`purge_operational_data()`, daily, defined in `supabase/scheduled-jobs.sql`) does only this:
- deletes rate-limit rows older than 2 days;
- deletes Stripe webhook log entries older than 180 days;
- scrubs email payloads 30 days after sending (90 if failed);
- deletes job history older than 14 days.

Other jobs that touch personal data:
- expired seat holds are released (the rows stay);
- past events are marked completed.

**Nothing else is deleted automatically**, including form submissions, waitlists, tickets, payments, reports, audit logs and consent records. **Verify** in Admin → Operations that the scheduled jobs are actually installed in production.

## 4. Missing technical capabilities and how to manage them in the admin portal

None of these exist today. All but G8 use only the existing stack (Supabase, Edge Functions, admin portal); G8 is a written document, not code. None needs a paid service.

| # | Gap | Why it matters | Recommendation (admin portal) |
|---|---|---|---|
| G1 | **Find a person's data / export it** | Access and portability requests (GDPR Art. 15/20; US state laws if they apply) | Admin → Records → "Privacy request": search by email across every table in section 2 and download one JSON/CSV file. An admin-only function `admin_person_data(email)` with MFA, rate-limited and audit-logged. Optional later: a "Download my data" button on the Account page. |
| G2 | **Erase or anonymize by email** | Erasure requests; deleting form submissions without SQL | Same screen: "Erase" replaces name, email and free text with a placeholder in every table. Paid tickets, payments and invoices are kept anonymized as accounting records (period set by the accountant). Confirmation step, audit entry, deletion of the person's member-photo file. |
| G3 | **Privacy request tracking** | Response deadlines (GDPR: 1 month; US state laws: typically 45 days) and proof of handling | Use the existing "Privacy" topic on contact messages: add received date, due date, identity-verified flag, outcome, closed date, and a filter "Open privacy requests" with overdue highlighting. |
| G4 | **Configurable retention** | GDPR storage limitation; data minimization | Admin → Operations → "Retention": periods per data set stored in `platform_settings`, applied by the existing daily `retention` job (e.g. contact messages 24 months, unconverted waitlist entries 12 months after the event, rejected applications 12 months). Show what each run removed. Periods to be set by the owner and lawyer. |
| G5 | **Unsubscribe and suppression list** | The forms promise "You can unsubscribe anytime". CAN-SPAM requires a working opt-out and a postal address in commercial email. GDPR/ePrivacy require easy withdrawal. | Before any marketing email: a signed one-click unsubscribe link (`List-Unsubscribe` header + page), a `marketing_suppressions` table checked before sending, and Admin → Records showing consent history per email. Marketing sends only to recorded opt-ins. Transactional emails are unchanged. |
| G6 | **Member photo file left after account deletion** | Erasure completeness | `delete-account` should also remove the files in `member-photos/<public_id>/` (and the admin erase in G2). A small code fix. |
| G7 | **YouTube embeds load without consent** (verified: loading the Media page contacts youtube-nocookie.com, google.com, gstatic.com, i.ytimg.com and yt3.ggpht.com) | In Germany (TDDDG §25) and under ePrivacy, embedded third-party players that store or read device data generally need prior consent. US law doesn't require this. | Click-to-load: show the thumbnail and title, and load the `youtube-nocookie.com` player only after a click ("Play video, loads YouTube"). No cookie banner needed if nothing else is non-essential. |
| G8 | **Breach response** | Massachusetts c. 93H notice duties; GDPR Art. 33/34 (72 hours to the authority). Massachusetts 201 CMR 17.00 may require a written security program (WISP) | A short written incident plan (who decides, what to check, notice templates) and an incident log, kept with the operations runbook. Include LinkedIn: incidents that could affect LinkedIn data must be reported to security@linkedin.com **within 24 hours** of discovery (LinkedIn API Terms of Use, section 7). Optional: Admin → Operations "Incidents" list. The existing ops alerts detect only operational problems, not breaches. |
| G9 | **Attendee photography notice** | The owner's rule is that buying a ticket includes agreement to being photographed and filmed for social media. Nothing at checkout or on the ticket page says so today, and the Terms have a placeholder. For Europe, an opt-out is needed (right to object) | Required: one sentence at checkout and on the event page ("Photos and video are taken at this event and posted on social media"), the same in the Terms and the ticket email. Optional for Europe, Option A (no code): signage, a "no photos" lanyard or sticker at check-in. Option B: a "Please don't feature me in photos" box at checkout or on the waitlist, stored like `media` consent and shown as a marker on the door list (names only, so door staff still never see emails). |
| G10 | **Record of processing and provider agreements** | GDPR Art. 30; Art. 28 processor terms | Not code: keep section 2 of this document up to date as the record of processing; accept or download each provider's Data Processing Addendum (DPA) and file it. |
| G11 | **Age** | The policy says the site is for adults; nothing checks it | A required "I am 18 or older" box on account creation and ticket checkout, if the lawyer recommends it. |
| G12 | **EU/UK specifics** | Art. 27 representative, supervisory-authority contact, transfer mechanism | Business and legal decisions (section 6); the policy draft has placeholders. |

## 5. Business information the owner must supply

Nothing below has been invented in the draft. Each item is a `[OWNER: …]` placeholder there.

- [x] Legal name and form: **EraOrbit LLC** (supplied December 29, 2026; previously ACI Ventures, LLC).
- [x] Postal address: **2800 E Enterprise Ave, Ste 333, Appleton, WI 54913** (supplied December 29, 2026; previously 30 Lake Shore Ct, Boston, MA 02135; also required in every newsletter under CAN-SPAM).
- [ ] State of formation: to be confirmed for EraOrbit LLC (Massachusetts was supplied for ACI Ventures, LLC; the policy and terms no longer state one).
- [ ] Registration number, if you want it shown (not required in the policy).
- [ ] Optional: a privacy contact email. The draft uses the contact form (Privacy topic) and the postal address.
- [ ] Name or role of the person responsible for privacy (a Data Protection Officer is likely not required; confirm with the lawyer).
- [ ] Whether a German or EU entity, or an EU/UK representative (GDPR/UK GDPR Art. 27), will be appointed before European events, with name and address.
- [ ] Which supervisory authority you will name for Germany (depends on the federal state of the venue or establishment) and whether North Macedonia's Personal Data Protection Agency should be listed.
- [ ] Retention periods for each data set (section 4, G4), agreed with the accountant for payment records.
- [x] Minimum age: 18 (supplied).
- [x] Photography: photos and video are taken at events and posted on social media; agreement is part of buying a ticket (supplied). **Still open:** show this term at checkout and in the Terms, decide on presenter consent (optional today), and decide on an on-site opt-out for Europe (G9).
- [x] No newsletter; emails about upcoming events only to people who ask (supplied). **Still open:** the platform can't send these yet; the unsubscribe link and postal address must exist before the first one (G5).
- [ ] Confirmation in each dashboard:
  - **Supabase:** region `us-east-2` (confirmed earlier); DPA accepted.
  - **Resend:** sending region `us-east-1` (confirmed from the domain's DNS records, December 2026); DPA.
  - **Cloudflare:** Web Analytics **off**, verified on the live site in December 2026 (no beacon script, no requests to cloudflareinsights.com, no cookies on the main pages); DPA.
  - **Stripe:** account country; which billing fields Checkout collects; DPA.
  - **LinkedIn:** developer app terms.
- [ ] Whether each provider is certified under the EU-US Data Privacy Framework, or which Standard Contractual Clauses apply (check each provider's current listing; not verified here).
- [ ] Whether the business meets any US state privacy-law thresholds (revenue or number of residents' records). This is unlikely at launch, but the lawyer should confirm.
- [x] Effective date: January 1, 2027 (supplied).
- [ ] How users will be told about future changes (email to account holders, notice on the site).

## 5a. LinkedIn sign-in: API Terms of Use check (December 2026)

Checked against LinkedIn's API Terms of Use (last revised December 13, 2022):

| Requirement | Status |
|---|---|
| 5.1 Privacy policy readily available where members sign in; discloses collection, use, sharing, storage and deletion | Footer link on every page, plus a Privacy Policy link in the notice under each LinkedIn button. The policy's LinkedIn section states what is shared, when it's collected, how long it's kept, and how to disconnect or request deletion |
| 5.2 Consent before authenticating: use and disclosure, when collected, data types, how to withdraw, how to request deletion | Notice (`.li-consent`) under "Continue with LinkedIn" on `login.html` and `vip.html`, and under "Connect LinkedIn Account" in My account |
| Pre-filled content: clear notice that it's subject to the privacy policy, and editable | The networking-profile name may be pre-filled from LinkedIn; the field is editable and its label links to the Privacy Policy |
| 4.3 Refresh profile data only while the member uses the app | Only at LinkedIn sign-in or the member's "Sync LinkedIn profile" click; no background refresh |
| 4.4 Delete on request or account closure | Account deletion removes the auth user and its LinkedIn identity. "Disconnect LinkedIn" unlinks the identity and clears LinkedIn's claims from the account's user metadata. Other requests: handled through the Privacy topic |
| 4.1 / 3 No third-party access, no selling or advertising, no "verified by LinkedIn" claims | Met: LinkedIn data is visible only to the member and (photo, by choice) other VIP members |
| 7 Incident notice to LinkedIn within 24 hours | Added to G8 (incident plan) |

## 6. Questions for the lawyer

1. **Massachusetts:**
   - Is a comprehensive Massachusetts consumer-privacy law in force at launch (it was under consideration in 2025)?
   - Which obligations under M.G.L. c. 93H and 201 CMR 17.00 apply, given that no card numbers or government IDs are stored?
2. **Other US states:** do any other US state laws apply at the expected scale?
3. **Applicability in Europe:**
   - Does GDPR apply from the first German event (Art. 3(2), offering events to people in the EU), or only once a German establishment exists?
   - Is an Art. 27 representative required, or does the "occasional processing" exemption apply?
   - Which law applies in North Macedonia (Law on Personal Data Protection, 2020), and is a local representative needed?
4. **Legal bases:** confirm the proposed bases in the draft (contract, consent, legitimate interests), especially the following.
   - **Smart Connections:** profile-text matching is shown to other members. Is consent (the existing opt-in) the right basis?
   - **Member reports and moderation.**
   - **Presenter and attendee photography.**
5. **Retention periods** for tickets, payments and invoices (tax and accounting rules in the US and, later, Germany).
6. **International transfers:** wording for transfers to US providers (Data Privacy Framework vs. Standard Contractual Clauses), and for showing EU members' profiles to US members in the directory.
7. **Consent for embedded players:** is click-to-load for YouTube (G7) required before European launch?
8. **Wording:** the "do not sell or share" statement, and whether a "Do Not Sell or Share" link is needed.
9. **Breach notification:** timeline and recipients for US and EU breaches (G8).
10. **Children:** age wording and whether an age check (G11) is needed.
