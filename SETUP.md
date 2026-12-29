# Setup guide

This guide explains what the project is made of, how to preview it on your computer, how to run the tests,
and which settings exist. To put the site online, follow **[DEPLOYMENT.md](DEPLOYMENT.md)** after this.

## What you need

| For | You need | Cost |
|---|---|---|
| Previewing the site on your computer | Python 3 (already on macOS and most Linux) | Free |
| Going live | A GitHub account, a Cloudflare account, a Supabase account, a Resend account, a domain name | Free tiers cover launch; the domain costs about $10–15/year |
| Taking payments (test mode now) | A Stripe account | Free to set up; Stripe charges per successful payment (fees are absorbed: buyers pay exactly the listed price) |
| Running the tests (optional) | PostgreSQL 15+ (with the dblink extension, part of postgresql-contrib), Deno, Node.js + Playwright | Free |

## 1. Preview the site on your computer (no accounts needed)

1. Download the repository: on GitHub, click **Code → Download ZIP**, then unzip it. (Or `git clone` it.)
2. Open a terminal in the unzipped folder and run:
   ```bash
   cd public
   python3 -m http.server 8080
   ```
3. Open <http://localhost:8080> in your browser.

While `supabase.url` in `public/config/site.config.js` is empty, the site runs in **preview mode**:
- Pages show the 2027 calendar and a standard "What to Expect" from built-in data.
- Forms check your input, then say **"This form isn't connected yet, so nothing was sent."**
- Sign-in and the admin dashboard say they need the database connection.

Stop the preview with `Ctrl + C`.

## 2. How the project fits together

| Folder / file | What it is | Goes online? |
|---|---|---|
| `public/` | The website: HTML pages, `assets/css`, `assets/js`. **The only folder Cloudflare Pages serves.** | Yes, Cloudflare Pages |
| `public/config/site.config.js` | Public settings: brand, social links, Supabase URL + publishable key, Turnstile site key | Yes (contains no secrets) |
| `supabase/migrations/` | Database tables, security rules **and the initial business data** (migration 14: Boston, 2027 events, Founding Season prices, agendas, social links), run in filename order | Yes: applied by the GitHub integration when merged to `main` |
| `supabase/seed.sql` | Local/preview sample data only (currently empty). Supabase does **not** run it on production | No |
| `supabase/functions/` | Server code for every form, payments, check-in and the email sender (Edge Functions) | Yes: deployed by the GitHub integration (listed in `config.toml`) |
| `supabase/config.toml` | Lists the Edge Functions to deploy; its `[auth]` section is for local development only | Functions list only |
| `tests/` | Database, function and browser tests | No |
| `scripts/` | Test runners and `set-domain.sh` | No |
| `docs/MASTER_SPEC.md` | The full product specification | No |

**How a form submission travels:** browser → Edge Function (checks the input, bot trap, rate limit, optional
Turnstile) → database table (protected by Row Level Security) → email queue (`email_outbox`) → the `send-emails`
function (runs every minute) → Resend → the visitor's inbox.

**How admin access works:** admins sign in on `login.html` with email + password, then a 6-digit code from an
authenticator app. The **database** refuses admin data to any session that hasn't completed that second step,
so the protection holds even if someone bypasses the website.

## 3. Settings

### Public (safe to put in `public/config/site.config.js`)
| Setting | Where to find it | Example |
|---|---|---|
| `siteUrl` | Your domain | `https://aipitchandbeyond.com` |
| `contactEmail` | Your public inbox. Optional: leave `""` to hide it (the database setting `contact_email` can also set it) | `hello@aipitchandbeyond.com` |
| `supabase.url` | Supabase → Project Settings → API | `https://abcd1234.supabase.co` |
| `supabase.publishableKey` | Supabase → Project Settings → API Keys → **publishable** (or "anon public") key | `sb_publishable_…` or `eyJ…` |
| `turnstileSiteKey` (optional) | Cloudflare → Turnstile → your site → **Site Key** | `0x4AAAA…` |

The publishable key is designed to be public. It can only do what the database's Row Level Security rules allow:
read published events and public settings. It cannot read form submissions.

### Secret (Supabase Edge Function secrets only; never in `public/`, never committed)
See `.env.example` for the full list with explanations.
| Secret | What it's for |
|---|---|
| `ALLOWED_ORIGINS` | Your site's addresses, comma-separated, e.g. `https://aipitchandbeyond.com,https://www.aipitchandbeyond.com` |
| `RESEND_API_KEY` | Sends email through Resend |
| `EMAIL_FROM` | Sender, e.g. `AI Pitch & Beyond <hello@aipitchandbeyond.com>` (must be on your verified Resend domain) |
| `EMAIL_REPLY_TO` | Where replies go |
| `SITE_URL` | Used for links inside emails |
| `EMAIL_CRON_SECRET` | A long random password that the every-minute email job sends to `send-emails` |
| `TURNSTILE_SECRET` (optional) | Turns on Cloudflare Turnstile checks on every form. Set the site key at the same time. |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically. **Never** copy the
service-role key anywhere.

## 4. Run the tests (optional, for developers)

```bash
# Database: needs PostgreSQL 15+ with psql. On macOS: brew install postgresql@16 && brew services start postgresql@16
PGHOST=localhost PGUSER=$USER scripts/test-db.sh

# Edge Functions: needs Deno. On macOS: brew install deno   (others: https://deno.com)
scripts/test-functions.sh

# Browser: needs Node.js and Playwright. One-time: npm i -g playwright && npx playwright install chromium
scripts/test-browser.sh
```

| Suite | What it proves | What it can't prove |
|---|---|---|
| `tests/db/` (15 files + a production-style apply) | Row Level Security, MFA requirement, role-escalation guard, audited status changes, email queue rules, **no overselling with two real concurrent buyers**, reservation expiry, duplicate webhooks, late payments, refunds, presenter deadlines, **simultaneous duplicate check-in**, wrong-event/refunded check-in, door-staff scope + expiry, complimentary tickets counting against capacity, optional capacity (no limit), waitlist emailed once — on real PostgreSQL | Supabase-hosted specifics (Auth tokens, real `aal` claims, pg_cron) |
| `tests/functions/` (39 tests) | Every Edge Function: CORS, bot trap, validation, rate limits, email queueing, Resend retry rules, template escaping, Checkout parameters (price from the database, promo codes, attendee name, policy links, 30-minute minimum), **Stripe webhook signatures checked with the real Stripe SDK**, duplicates, auto-refunds, retries, door-staff invites | Real network calls to Supabase, Stripe and Resend |
| `tests/browser/preview` (403 checks) | Every page loads without errors under the production security policy, has one heading, metadata and no broken links, fits on a phone screen, and forms validate | Visual taste; real accounts |
| `tests/browser/connected` (47 checks) | Admin dashboard, sign-in + MFA flow, form success/error paths, against a stand-in Supabase client | That Supabase itself behaves as the stand-in does |
| `tests/browser/payments` (63 checks) | Buy button states, ticket page QR (decoded back to the token), success polling, presenter payment, admin event page, check-in colours, offline banner, and a **real camera scan through Chromium's fake webcam** | Real iPhone cameras, real Stripe Checkout |

## 5. Replace the placeholder domain

The pages use `https://example.com` as a placeholder domain. When you know your domain:
```bash
scripts/set-domain.sh aipitchandbeyond.com                         # domain only
scripts/set-domain.sh aipitchandbeyond.com hello@aipitchandbeyond.com   # …and set the public contact email
```
This edits files in `public/` only. Then commit and push (see DEPLOYMENT.md, step 8).

**Contact email:** there is no placeholder address any more. Until a real one is set (in `site.config.js`, or in
the database setting `platform_settings.contact_email`), the site shows no email and links to the contact form.

## 6. Payments with Stripe (test mode)

This stage runs Stripe in **test mode only**: no real money moves, and the functions refuse a live key unless
`ALLOW_LIVE_PAYMENTS=true` is also set (see "Switching to live mode" below). Buyers pay on Stripe's own hosted
Checkout page, so card details never touch this website. Stripe's fees are absorbed: the buyer pays exactly the
listed price and the admin dashboard shows the fee separately.

### 6.1 Create the account
1. Go to <https://dashboard.stripe.com/register> and sign up. You can use test mode straight away, before Stripe
   has verified your business.
2. Make sure the **Test mode** toggle (top right of the dashboard) is on while you set things up.
3. **Settings → Business → Public details:** set the public business name (shown on Checkout and receipts) and a
   support email. **Settings → Branding:** upload the logo, set the accent color to `#D4AF37`.
4. Verification and bank account are only needed for live mode (see below). Start them early: Stripe may ask for
   business registration documents and they can take a few days.

### 6.2 API key → Supabase secret
1. **Developers → API keys** (test mode): reveal and copy the **Secret key**, which starts with `sk_test_`.
   (Optional, stricter: create a **restricted key** with write access to Checkout Sessions, Refunds, Customers,
   Subscriptions, Customer portal and Tax (for tax locations), and read access to Payment Intents, Charges,
   Balance transactions, Invoices and Invoice payments. It starts with `rk_test_`.)
2. Save it as a function secret:
   ```bash
   npx supabase secrets set STRIPE_SECRET_KEY="sk_test_…"     # or dashboard: Edge Functions → Secrets → Add new secret
   ```
   Never put a secret key in `public/`. The site doesn't need the publishable key at all, because Checkout is hosted by Stripe.

### 6.3 Webhook endpoint (this is what confirms tickets)
Only the webhook confirms a ticket; the "payment successful" page never does.
1. **Developers → Webhooks → Add endpoint** (in newer dashboards: **Workbench → Webhooks → Create an event destination**, type *Webhook endpoint*, *Your account*).
2. **Endpoint URL:** `https://YOUR-PROJECT-REF.supabase.co/functions/v1/stripe-webhook`
   **API version:** `2026-12-16.endive` (the version the app's Stripe library uses; the webhook also understands older versions).
3. **Events to send** — select exactly these thirteen (tickets + VIP membership + disputes):
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.paid`
   - `invoice.payment_failed`
   - `charge.dispute.created`
   - `charge.dispute.updated`
   - `charge.dispute.closed`

   (An endpoint created earlier with ten events: open it → **Update details / Select events** → add the three
   `charge.dispute.*` events. Disputes then appear in Admin → Operations.)
4. Save, then reveal the **Signing secret** (starts with `whsec_`) and store it:
   ```bash
   npx supabase secrets set STRIPE_WEBHOOK_SECRET="whsec_…"   # or dashboard: Edge Functions → Secrets
   ```
5. No redeploy needed: the GitHub integration already deployed the functions, and they read secrets when they run.

If something fails, Stripe shows each delivery and our reply under the endpoint. Our function answers an error on
purpose when it can't finish yet (for example a refund arriving before its payment), and Stripe retries
automatically for up to three days. Duplicate deliveries are recognised and ignored.

### 6.3b Moving to a different Stripe account
Stripe IDs belong to one account: a new account starts empty, and IDs saved from the old one don't exist there.
1. In the new account (test mode): Tax settings as in 6.3a (head office, **Inclusive**, default tax code
   `txcd_20030000`: without it, VIP checkout fails with "You must specify a tax code"), registrations, the
   webhook from 6.3 (13 events), the Customer Portal (7.x), promotion codes, branding and receipt settings.
2. Replace `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in Supabase → Edge Functions → Secrets.
3. Clear IDs saved from the old account (test data only): members' `stripe_customer_id` / subscription fields
   (otherwise "Join VIP" fails with "No such customer") and each event's Stripe Tax location (recreate it in
   **Admin → Event → Stripe Tax location**). Check first with the read-only query in
   [docs/STRIPE_ACCOUNT_MOVE.md](docs/STRIPE_ACCOUNT_MOVE.md).
4. Disable the old account's webhook endpoint, then run `scripts/stripe-sandbox-tax-check.ts` with the new test key.

### 6.3a Stripe Tax (admission tax by event location)
Ticket and presenter payments calculate tax where the event takes place; VIP membership where the member lives.
1. **Settings → Tax:** head office address, default tax behavior **Inclusive** (listed prices already include any
   tax, so prices never change at checkout), default tax code `txcd_20030000` (General - Services).
2. **Tax → Registrations:** add each registration you actually hold (the sandbox has Massachusetts state sales
   tax). Stripe collects nothing in a place without a registration (`taxability_reason = not_collecting`).
3. For each event, once the venue is confirmed: **Admin → Event → Stripe Tax location**, enter the venue's street
   address and save. Ticket sales can't open, and presenter payment can't start, until it exists. Create it again
   if the venue changes. Locations made with a test key don't exist in live mode: create them again after switching.
4. Check the setup without paying anything: `STRIPE_SECRET_KEY=sk_test_… deno run --allow-net --allow-env --allow-read
   scripts/stripe-sandbox-tax-check.ts` (test keys only; it expires the sessions it creates).
5. **Cost:** calculations are free in test mode; in live mode Stripe Tax charges per transaction once a registration
   exists. Check the current price on Stripe's pricing page before going live.

### 6.4 Test cards
Use any future expiry date, any 3-digit CVC and any ZIP code.

| Card number | What happens |
|---|---|
| `4242 4242 4242 4242` | Payment succeeds |
| `4000 0025 0000 3155` | Asks for 3D Secure authentication, then succeeds |
| `4000 0000 0000 9995` | Declined (insufficient funds). No ticket, and the seat is released when the session expires |
| `4000 0000 0000 0002` | Declined (generic) |

### 6.5 Promotion codes
Checkout always shows an "Add promotion code" field. Codes are created in Stripe, not on this site:
1. **Product catalog → Coupons → Create coupon** (percentage or amount off; optionally limit the total number of
   redemptions or set an end date). Leave **Apply to specific products** off: our tickets are priced per checkout,
   so product-restricted coupons won't match.
2. Open the coupon → **Add promotion code**: the customer-facing code, e.g. `FOUNDERS10`. Optionally limit it to
   first-time customers or a minimum amount.
3. The amount actually paid (after the code) is what the admin dashboard reports as collected.
A 100% code works too: the ticket is confirmed with $0 collected.

### 6.6 Receipts
Stripe can email its own receipt after each payment: **Settings → Business → Customer emails → Successful payments**.
(In test mode Stripe doesn't send receipts automatically.) Our ticket email is sent either way.

### 6.7 Scheduled jobs
Besides the every-minute email job (DEPLOYMENT.md step 11), this stage has three database jobs:

| Job | When | What it does |
|---|---|---|
| `release-reservations` | every 5 minutes | Marks lapsed checkout holds (about 30 minutes) as expired |
| `presenter-payments` | hourly | One reminder 48 hours before a presenter's payment deadline; after the deadline, releases the seat and sets the application to "Payment pending — expired" for review |
| `event-reminders` | hourly | 24-hour reminder emails with the ticket link (only events with a confirmed date) |
| `vip-membership` | hourly | VIP reminders about 30, 7 and 1 days before the complimentary period ends, and one expiry notice. Access itself never depends on this job |

To install them: **SQL Editor → New query**, paste the contents of `supabase/scheduled-jobs.sql`, **Run**.

### 6.8 How a purchase flows (and the 30-minute hold)
1. "Get your ticket" appears only while the database says the event is on sale: date, venue and venue permission
   confirmed, sales open, seats left (if a capacity is set), and before the ticket type's sales end, which defaults
   to the event start.
2. The `create-checkout` function reads the price from the database, holds one seat for **30 minutes**
   (setting `reservation_minutes`) and sends the buyer to Stripe.
3. Stripe requires a Checkout page to stay open for at least 30 minutes, so we open it for 31 (a margin for clock
   and network delay) and extend the seat hold to the moment the Stripe page expires plus 2 minutes. A buyer can
   therefore never pay on a page whose seat hold has already lapsed.
4. As a safety net (for example if Stripe's confirmation arrives very late), the webhook still confirms a late
   payment if a seat is free, and otherwise refunds it in full automatically and emails the buyer.
5. A buyer who abandons checkout keeps the seat held until the Stripe page expires (about 30 minutes). On a nearly
   sold-out event, the event page can show "sold out" briefly and then reopen when abandoned holds lapse.
6. Capacity is optional. Leave it blank for no limit: the event never shows "sold out". When a capacity is set,
   every ticket counts against it: paid, presenter (including approved presenters who haven't paid yet, until
   their deadline) and complimentary, plus seats held in checkout. A ticket type can also have its own optional
   capacity (`ticket_types.capacity`, blank = no limit); when set, that type sells out at its limit.

### 6.9 Refunds
Issue refunds in the Stripe dashboard (**Payments → the payment → Refund**). Stripe tells our webhook, which cancels
the ticket (its QR code stops working) and emails the buyer. Partial refunds are recorded but keep the ticket valid.
When an event is cancelled from the admin page, you get a list of paid tickets to refund this way.

### 6.10 Door staff invitations need working Auth emails
Door staff are invited by email through Supabase Auth. Supabase's built-in email sender is limited to a few
messages per hour, so connect it to Resend: **Authentication → Emails → SMTP Settings → Enable custom SMTP**:
host `smtp.resend.com`, port `465`, username `resend`, password = a Resend API key, sender = an address on your
verified domain. Also add `https://YOUR-DOMAIN/login.html` to **Authentication → URL Configuration → Redirect URLs**
(already done in DEPLOYMENT.md step 9).

### 6.11 Switching to live mode (later — not part of this stage)
Do this only once business registration, bank account, tax advice and legal review are done (spec §21/§29).
1. In Stripe, complete **Activate payments** (business details, identity, bank account for payouts).
2. Ask an accountant which tax registrations you need and whether the tax codes fit (tickets and presenter slots:
   `txcd_50013001` Admission to Professional Events; VIP: the account default). Add the live registrations in
   Stripe Tax and recreate each event's Stripe Tax location in live mode (6.3a).
3. Switch the dashboard to live mode and repeat 6.2 and 6.3 with **live** keys: a new live webhook endpoint with
   the same five events has its own signing secret.
4. Set the secrets, including the deliberate live switch:
   ```bash
   npx supabase secrets set STRIPE_SECRET_KEY="sk_live_…" STRIPE_WEBHOOK_SECRET="whsec_…(live)" ALLOW_LIVE_PAYMENTS=true
   ```
5. `update platform_settings set value = '"live"' where key = 'payments_mode';`
6. Buy one real ticket with your own card, check it end to end (email, QR, check-in), then refund it in Stripe.

## 7. VIP Club and Beyond Network

### How membership works
- Everyone who joins before the complimentary end date (default **June 1, 2027**, midnight Boston time) is a member
  for free until that date. It's one fixed date for everyone, not an individual trial.
- After that, membership is **$4.99/month** (499 cents, USD) through a Stripe subscription. Nobody is charged without subscribing.
  Members who subscribe early aren't charged until the complimentary period ends.
- Access is calculated by the database on every request (date + Stripe-verified subscription), so it ends on time
  even if a scheduled job doesn't run.
- Change the date or price in **Admin → VIP Club → Offer and price**. Existing Stripe subscriptions keep their price.

### Supabase Auth settings it needs
- **Sign-ups ON** (Authentication → Sign In / Providers → Email → *Allow new users to sign up*). A new account has no
  access to anything until it joins the VIP Club, and never gets admin rights.
- **Confirm email ON**. Members verify their email before their membership activates.
- **Redirect URLs** include `https://ai-pitchandbeyond.pages.dev/dashboard.html` (where the verification link lands).
- Optional: edit the confirmation email text under Authentication → Emails → *Confirm signup*.
  Supabase's built-in sender is limited to a few emails per hour; connect Resend as SMTP (6.10) before launch.

### Stripe settings it needs (test mode)
- The same secret key and webhook as tickets (6.2–6.3), with the ten events listed in 6.3.
- **Customer Portal:** Stripe → Settings → Billing → **Customer portal** (test mode) → turn on *Cancel subscriptions*
  (at end of billing period) and *Update payment methods*, then **Save**. Without this, "Manage subscription" fails.
- No product or price needs to be created in Stripe: the price comes from the admin setting.

### What members see and share
Only name, initials, personal LinkedIn link, "looking for" and "can help with" tags and an optional note, and only to
other active members with a visible profile. Never email, billing or account details. Members can hide their
profile anytime (they then can't browse either), and delete their account from the dashboard.

## 8. "Continue with LinkedIn" (optional)

Members can join and sign in with LinkedIn instead of a password, and connect LinkedIn to an existing account.
It uses Supabase Auth's **LinkedIn (OIDC)** provider ("Sign In with LinkedIn using OpenID Connect"). The site checks
Supabase's public Auth settings and **hides every LinkedIn button until the provider is on**, so nothing breaks
before you set it up.

### 8.1 What LinkedIn shares, and what it doesn't
Checked on 2 December 2026 in LinkedIn's own OpenID configuration (`https://www.linkedin.com/oauth/.well-known/openid-configuration`):
- **Scopes available to self-serve apps:** `openid`, `profile`, `email`.
- **Data LinkedIn returns:** name, given and family name, **profile photo** (`picture`), email, whether the email is verified, and locale.
- **Not available:** the headline, biography/about section and public profile link (`linkedin.com/in/…`).
  - The member ID LinkedIn returns is *pairwise*: it's unique to each app, so the profile link can't be derived from it.
  - LinkedIn's Profile API fields with headline and bio require partner programs, not the self-serve "Sign In with LinkedIn".

What the site does with this:
- **Imported automatically:** name, email and photo.
- **Headline and biography:** left out; members can add them, but they're optional.
- **Profile link:** requested once (it powers *Connect on LinkedIn*).
- **No** scraping, paid profile services, posting to LinkedIn or connections data.
- **Photo display:** only from LinkedIn's image host (`media.licdn.com`), and only to other VIP members. It's shown only while LinkedIn is connected and the member leaves *Show my LinkedIn photo* on.
- **Photo refresh:** Supabase refreshes the photo at every LinkedIn sign-in (*Sync LinkedIn profile*). LinkedIn photo links can expire; cards then show initials until the next sign-in.
- **Removal:** disconnecting LinkedIn or deleting the account removes the imported data from the directory.

### 8.2 Create the LinkedIn Developer app (about 10 minutes)
LinkedIn requires every app to belong to a **LinkedIn Company Page**. If AI Pitch & Beyond doesn't have one yet,
create it first (LinkedIn → *For Business* → *Create a Company Page*). You must be an admin of that page.

1. Go to <https://www.linkedin.com/developers/apps> and sign in with your own LinkedIn account → **Create app**.
2. Fill in:
   - **App name:** `AI Pitch & Beyond`
   - **LinkedIn Page:** your AI Pitch & Beyond Company Page
   - **Privacy policy URL:** `https://ai-pitchandbeyond.pages.dev/privacy.html`
   - **App logo:** a square logo (for example a PNG export of `public/favicon.svg`)
   - Tick the legal agreement → **Create app**.
3. **Settings** tab → **Verify** next to the Company Page → **Generate URL**. Open that link as the page admin and
   approve it. The app shows *Verified*.
4. **Products** tab → **Sign In with LinkedIn using OpenID Connect** → **Request access** → accept the terms. It's
   self-serve and usually approved immediately (it then shows under *Added products*).
5. **Auth** tab:
   - **Authorized redirect URLs for your app** → ✏️ → **Add redirect URL** →
     `https://dattdlihrzfntmuqtjgx.supabase.co/auth/v1/callback` → **Update**.
     (Exactly this: it's Supabase's callback, not a page on the website.)
   - Under **OAuth 2.0 scopes** you should see `openid`, `profile` and `email`.
   - Copy the **Client ID** and the **Primary Client Secret** (click the eye icon). Paste them straight into Supabase
     in the next step. **Don't put them in any file, chat or email.** The secret is used only by Supabase Auth, so
     it goes in the Auth provider settings below, not in Edge Function Secrets (no function uses it).

### 8.3 Turn on the provider in Supabase
1. Supabase → your project → **Authentication → Sign In / Providers** → **LinkedIn (OIDC)** (not the old
   "LinkedIn" entry, if both are listed).
2. Turn on **Enable Sign in with LinkedIn**, paste the **Client ID** and **Client Secret**. The **Callback URL**
   shown there must be `https://dattdlihrzfntmuqtjgx.supabase.co/auth/v1/callback` (the one you added in 8.2 step 5).
   Click **Save**.
3. **Authentication → URL Configuration → Redirect URLs**: make sure these four are listed (add any missing):
   `https://ai-pitchandbeyond.pages.dev/vip.html`, `https://ai-pitchandbeyond.pages.dev/login.html`,
   `https://ai-pitchandbeyond.pages.dev/login`, `https://ai-pitchandbeyond.pages.dev/dashboard.html`.
4. **Allow manual linking** (needed for "Connect LinkedIn" on the dashboard): in **Authentication → Sign In /
   Providers** (on some dashboards under *Auth settings* or *Advanced*), turn on **Allow manual linking** → **Save**.
   Without it the dashboard says "Connecting LinkedIn to an existing account isn't switched on yet".
5. Keep **Confirm email** and **TOTP MFA** as they are. Signing in with LinkedIn never skips an admin's authenticator code.

### 8.4 How accounts are kept single (no duplicates)
- **Same email:** if someone already has an account and uses "Continue with LinkedIn" with the same, verified email,
  Supabase adds LinkedIn to that existing account (automatic identity linking). No second account.
- **Different email:** members connect LinkedIn from **My account → LinkedIn → Connect LinkedIn** while signed in.
  This attaches LinkedIn to the account they're signed in to. The sign-in page tells them to do this.
- One LinkedIn account can belong to only one account here. If it's already used, the member sees a clear message.
- Disconnecting is possible when the account has another sign-in method (email + password). A LinkedIn-only account
  can't remove its only sign-in method.
- Membership, profile, tickets and subscription belong to the account, so linking or unlinking LinkedIn never
  changes them.

### 8.5 Test it by hand (needs the steps above; can't be tested locally)
Use your own LinkedIn account and a separate test email.
1. **New member:** in a private window open `/vip.html` → **Continue with LinkedIn** → approve. You return to the
   VIP page, signed in, with your name filled in and no email/password fields. Add your profile link, a headline
   and preferences → join. *Check:* the dashboard's LinkedIn section says *Connected*, and **Authentication → Users**
   shows one user with provider LinkedIn.
2. **Directory:** with a second (test) member, open `/network.html`. *Check:* your card shows the photo and the
   headline under your name; searching a word from the headline finds you.
3. **Existing member:** sign in with email + password → **My account → Connect LinkedIn** → approve. *Check:* back on
   the dashboard it says *Connected*, and Authentication → Users still shows **one** user for that email (two
   providers).
4. **Sign in again:** sign out → `/login.html` → **Continue with LinkedIn**. *Check:* you land on your dashboard
   (admins: the authenticator code is asked for).
Then run `node scripts/check-production.mjs`: "LinkedIn (OpenID Connect) sign-in enabled" shows PASS.
If a step fails, **Authentication → Logs** in Supabase shows the reason (usually a redirect URL that isn't listed).

### 8.6 Check the whole data flow (photo and headline on member cards)
1. **Supabase → Authentication → Users** → open a member who connected LinkedIn → *Identities*: a `linkedin_oidc`
   identity should be listed. Its data contains the photo link (`picture` or `avatar_url`, starting with
   `https://media.licdn.com/`). If LinkedIn isn't listed, the member hasn't connected LinkedIn yet.
2. **Admin → VIP Club → Growth and revenue → Profile completeness**: *LinkedIn connected*, *LinkedIn photo* and
   *With headline* count the real members in the database. *Card shows a photo* counts cards with a LinkedIn or
   uploaded photo; everyone else shows initials.
3. Sign in as that member → **My account**: *How members see you* shows the card exactly as other members see it.
4. Existing members: **My account → Account settings → LinkedIn account → Connect LinkedIn Account** (or
   **Sync LinkedIn profile** after changing their LinkedIn photo). Headlines are typed in *Networking profile*:
   LinkedIn's sign-in doesn't share them.

## 9. Event dates, times and venues (publishing logistics)

Event pages show only what's confirmed: title, theme, month and city, description, "What to Expect", ticket prices and
the waitlist ("Exact date, time and venue to be announced"). Dates, times and venues stay private until you publish them.

1. **Admin → Events and tickets → Manage** (the event) → **Event details**: enter the confirmed start (and end) time and
   venue → **Save event details**. Nothing changes on the public site yet.
2. **Publish date, time and venue** → **Publish date, time and venue** → confirm. The event page now shows them, and they
   appear in tickets, emails and search-engine data. You can unpublish while ticket sales are closed.
3. **Public description and What to Expect**: edit the text. Blank line = new paragraph; a line starting with `- ` is a
   bullet point. Don't add times or schedules there.
4. **Internal agenda**: one item per line (`time | item`). Only admins and city managers can see it; it's never public.

Ticket sales can only open after the date, time and venue are published (the sales checklist shows it).

## 10. Media page: "Latest Interviews"

The Media page shows the **three newest full-length** videos (not Shorts) from the YouTube channel
`@ai.businessmindset` (channel ID `UCLmwQ_JmL9Q-n2Da4Z10_6w`), newest first: the newest one large, the next two side
by side underneath (stacked on phones), each with its YouTube title, and a "View All Interviews on YouTube" button.
The `latest-video` Edge Function reads YouTube's free public feed of the channel's long-form uploads (no API key,
nothing to pay for), and re-checks it about once an hour. A new video appears within about an hour of publishing and
the oldest of the three drops off. If fewer than three full-length videos exist, only those are shown.
Choosing *Always the fallback video* in Admin → Media shows just that one video.

- **Admin → Media**: choose *Newest full-length video* (automatic) or *Always the fallback video*, and set the fallback
  video link (any normal YouTube video link; Shorts are refused). The fallback is also shown if YouTube can't be
  reached and no video has been found yet. Saving makes the page check YouTube again on its next visit.
- The player uses YouTube's privacy-enhanced mode (`youtube-nocookie.com`), never autoplays, and links to YouTube
  underneath in case it can't load.
- The function is public and read-only (it returns only a public video ID and title), so any website may read it: it
  does **not** need the `ALLOWED_ORIGINS` secret. (Before this fix it did, and with that secret unset every browser
  request was blocked, which is why the page said "The latest interview can't be shown here right now".)
- The last video found is stored and shown straight away on every visit; the default video (the latest full-length
  interview on 1 December 2026, set by migration 23) is shown if nothing has been found yet.
- To pin a specific video: **Admin → Media** → *Always the fallback video below* → paste the YouTube link → **Save**.
  To go back to automatic: choose *Newest full-length video from the channel* → **Save**.

## 11. Beyond Network: photos, guidelines and moderation

- **Profile pictures.** Members who connect LinkedIn (§8) show their LinkedIn photo. Anyone can instead upload a photo
  in **My account → Networking profile → Upload photo** (JPG, PNG or WebP, up to 1 MB). Uploaded photos are stored in
  the private Storage bucket `member-photos` (created by migration 25) and are visible only to members who can browse
  the directory. Without a photo, members see initials.
- **Headline.** LinkedIn's sign-in doesn't share the headline (§8.1), so members paste it (160 characters) on the VIP
  form or in My account. It appears under the name and is searchable.
- **Community guidelines.** New members agree on the VIP form. Existing members are asked once before they can browse
  the directory.
- **One membership per LinkedIn profile.** A second account can't use the same LinkedIn link.
- **Reports.** Members use the "…" menu on a member card → *Report member*. Only administrators see reports:
  **Admin → VIP Club → Reports**. For each report choose *Warn* (your note appears on the member's dashboard and is
  emailed), *Suspend membership*, *Reinstate*, *Resolve* or *Dismiss*. Nothing happens automatically; every action is
  in the audit log.
- **Bot protection.** Directory browsing is limited per member (120 requests an hour, 400 a day). If you set a
  Cloudflare Turnstile site key (DEPLOYMENT.md, Step 12), the VIP
  sign-up form shows it too; to have Supabase check it, turn on **Authentication → Attack Protection → Enable CAPTCHA
  protection** (provider Turnstile, with the Turnstile secret key).

## 12. Ticket prices, VIP event prices and Smart Connections

- **Prices** (migration 27 sets them once; change them any time in **Admin → Events and tickets → Manage → Ticket
  prices**, every change is in the audit log):

  | Event | Standard | VIP member |
  |---|---|---|
  | AI Pitch Night, January–March 2027 (Founding Season) | $29 | $29 (no VIP discount: it never combines with Founding Season pricing) |
  | AI Pitch Night, April onwards | $49 | $39 |
  | Beyond Connections | $29 | $19 |
  | Startup presenter | $59 (January–March), $99 after | same |

  Leave the VIP price blank for no VIP discount. A VIP price must be at least $0.50 (Stripe's minimum) and no higher
  than the standard price.
- **How the VIP price is applied.** Nothing to set up and no promo codes. When a signed-in member starts checkout,
  `create-checkout` reads who they are from their own sign-in token and the database (`apply_vip_price()`) decides:
  VIP access (complimentary, active, cancelling or past-due) **and** a verified email → VIP price. Non-members, expired
  and suspended members pay the standard price. One VIP-priced ticket per member per event, issued to the member's own
  email; Stripe promotion codes are switched off for VIP checkouts. The price paid and the discount are stored on the
  payment and the ticket. Payments stay in Stripe **test mode**.
- **Theme.** **Admin → Manage → Theme** renames an event (3–80 characters). The page address doesn't change.
- **Smart Connections.** Suggestions (up to 3 on My account) match what a member is looking for with what others can
  help with. Members who turn on *Smart Connections* in My account and are registered for the same upcoming Beyond
  Connections event are shown first, labelled "Also going to <theme>". It's off by default, uses only database data,
  and contact still happens on LinkedIn (no messaging, no paid AI).

## 13. 2027 expansion roadmap and City Partner applications

- **What visitors see.** The last section of the homepage, "Born in Boston. Built for the World.": a map of the
  contiguous United States and Europe with the target markets, the four quarter cards (split into United States and
  Europe), the 2027 objectives (target markets, countries, one global network; counted from the data and labelled as
  objectives, not current figures), the disclaimer and an outlined "Become a City Partner" button. Every market except
  Boston is a **target**; nothing on the page says a market is operating unless an admin sets it to *Active*.
- **Markets.** A market is a city (a marker at its coordinates) or a **country-level target** (the country is
  highlighted and gets a diamond marker; "city to be confirmed"). Europe starts with countries only; an admin converts a
  country into its city once it is confirmed.
- **The map** is static SVG generated once from world-atlas 2.0.2 (Natural Earth, public domain) and us-atlas 3.0.1
  (U.S. Census Bureau, public domain), both ISC-licensed packages, in a Natural Earth projection. No map library, tiles
  or API key. Markers are placed from each city's latitude and longitude with the same projection, so new cities land in
  the right place. `scripts/map/gen-world-map.mjs` regenerates `public/assets/js/world-map-data.js` (development only).
- **Timeline (migrations 30 + 33):** Q1 Foundation: Boston (January), New York City (March), Germany (February),
  North Macedonia (March) · Q2 Expansion: Washington DC, Chicago, United Kingdom · Q3 Growth: Miami, Austin, Dallas,
  Netherlands · Q4 Global Reach: Seattle, Los Angeles, San Francisco, Slovenia. A planned month is shown only where an
  admin set one; a confirmed launch date only once an admin sets one.
- **Markers:** *Planned* = muted gray, *Launching soon* = pulsing gold, *Active* = solid gold, Boston (*Founding market*)
  = solid gold with a halo; country targets are diamonds on a gold-tinted country. Gold connections flow slowly from
  Boston (static with reduced motion). Visitors can choose **Global / United States / Europe** (the map zooms) and a
  quarter (All, Q1–Q4); the two combine. Hovering or focusing a market previews it; clicking, tapping or pressing
  Enter opens its next step:
  - *Founding* or *Active* city with published upcoming events → "See upcoming events" (`events.html?city=<slug>`,
    which shows that city's events, where registration or the waitlist lives);
  - *Planned* or *Launching soon* → "Become a City Partner" (`partners.html?city=<slug>#city-partner`, country and city preselected).
- **Managing the roadmap: Admin → Partners → 2027 expansion roadmap** (admin + MFA, every change audited):
  show or hide the whole section, the target completion text, and per market: country, city (empty = country-level
  target), state or region, coordinates (cities only, checked against the country's region), planned month (sets the
  quarter), quarter, public status (*Founding market*, *Planned*, *Launching soon*, *Active*), display order, confirmed
  launch date and public visibility. "Convert to a city" turns a country target into its city (same market, applications
  stay attached); ↑/↓ reorder; "Hide" takes a market off the public roadmap (applications are kept) and "Show" brings it
  back; "Delete" removes a market only when nothing depends on it (no events, roles or applications; Boston and
  operating cities never). *Active* needs an extra confirmation tick and is for cities only. Saving **never** creates
  events, publishes anything or opens ticket sales, and doesn't change which cities operate (`cities.is_active`).
- **Applications.** The form at `partners.html#city-partner` goes to the existing `submit-partner-inquiry` Edge Function
  (same CORS allow-list, honeypot, rate limit of 5 an hour per visitor, optional Turnstile) and is saved in
  `partner_inquiries` with `partnership_interest = 'city_partner'`. Applicants choose a **country** (every country the
  roadmap supports) and a city: a roadmap city, "Another city", or, in a country-level target such as Germany, an
  optional preferred city. The server checks the market and country and links the application to the market
  (a typed city in Germany counts for the Germany target); the country is stored in `country_code`. One open
  application per email and market/city; reapplying after a decision is allowed.
- **Reviewing: Admin → Partners → City Partner applications.** Counts per market (click a market to list its applications; "No roadmap market" collects other cities) (with "No partner selected" for target
  cities without an approved applicant), search by name or email, filters by city, status and date, full details,
  private notes (admins only; city managers can't read applications or notes) and statuses *New, Under review,
  Interview, Approved, Declined* (audited). Changing a status **sends no email and grants no access**: use
  "Email applicant" to write to someone yourself. To make an approved partner a city manager, a super administrator
  grants the `city_manager` role for that one city separately (DEPLOYMENT.md step 10); the database refuses a
  `city_manager` role without a city.
- **Emails** (through `email_outbox` and Resend, so they need Resend and `EMAIL_CRON_SECRET` set up like every other
  email): the applicant gets "We received your City Partner application", which says it isn't an acceptance. The team
  notification goes to the address in **Admin → Partners → 2027 expansion roadmap → Email new City Partner
  applications to** (private, empty by default = no notification). Applications are saved even when email isn't
  configured.

## 14. Passkeys (optional: Face ID, Touch ID, Android, Windows Hello)

Members can add a passkey in **My account → Account settings → Passkeys** and then use **Sign in with a passkey** on the
sign-in page. A passkey is another way into the same account: email, password and LinkedIn sign-in keep working, and
roles, VIP membership and tickets don't change. Supabase Auth stores only the public key; fingerprints and faces never
leave the device.

**A passkey is never admin MFA.** Admins, city managers and door staff still enter their authenticator-app code after a
passkey sign-in: the database only accepts the TOTP code (`has_mfa()`, migration 35), whatever level Supabase gives a
passkey session.

Passkeys are **off** until you do both steps (Supabase lists the feature as experimental; check your plan's billing
page first. No paid add-on was found when this was built):

1. **Supabase → Authentication → Sign In / Providers → Passkeys**: turn it on and set
   - Relying party ID: `aipitchandbeyond.com`
   - Relying party origins: `https://aipitchandbeyond.com`, `https://www.aipitchandbeyond.com`
   - Display name: `AI Pitch & Beyond`

   Passkeys are tied to this domain: they don't work on the `*.pages.dev` preview addresses.
2. In `public/config/site.config.js` set `passkeys: true` (a small pull request). This shows the button and the settings.

### Test it by hand (needs both steps; can't be tested locally)
1. Sign in with email on an iPhone (Safari), add a passkey in My account, sign out, then use **Sign in with a passkey**.
2. Repeat on Android (Chrome) and on Windows (Edge or Chrome with Windows Hello).
3. As an admin: sign in with a passkey and confirm the page still asks for the authenticator code before opening Admin.
4. Rename and remove a passkey; after removing it, delete it from the device's password manager too.
5. Run `node tests/browser/production.test.mjs`: its note line should say `Passkeys on the auth server: ON`.
