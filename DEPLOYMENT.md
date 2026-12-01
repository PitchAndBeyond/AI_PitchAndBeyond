# Deployment guide: going live in waitlist-only mode

Follow these steps in order. Each step says where to click and what to type. Dashboard button names change from
time to time; if one doesn't match exactly, look for the closest equivalent.

**What you'll end up with:** the website on your domain (Cloudflare Pages), a database with all forms working
(Supabase), confirmation emails (Resend), and an admin dashboard protected by an authenticator app.
No payments are taken at this stage.

**Time needed:** about 2 hours, plus waiting for DNS (usually minutes, up to 72 hours).

Write things down as you go. You'll need these values later:

| Value | You get it in step |
|---|---|
| Supabase project ref (the `abcd1234` in `abcd1234.supabase.co`) | 2 |
| Supabase project URL + publishable key | 2 |
| Database password | 2 |
| `EMAIL_CRON_SECRET` (you generate it) | 6 |
| Resend API key | 5 |

---

## Step 1. Put the code on GitHub's main branch

The code is already in your GitHub repository on the branch `claude/vigilant-johnson-rsui9d`.

1. Open the repository on github.com.
2. Click **Pull requests → New pull request**. Set **base: main** and **compare: claude/vigilant-johnson-rsui9d**.
3. Click **Create pull request**, review the changes, then click **Merge pull request → Confirm merge**.

Cloudflare will publish whatever is on `main`.

## Step 2. Create the Supabase project

1. Go to <https://supabase.com> and sign up (free plan is fine to start).
2. Click **New project**.
   - **Name:** `ai-pitch-and-beyond`
   - **Database password:** click **Generate a password** and save it in your password manager.
   - **Region:** *East US (North Virginia)*, closest to Boston.
3. Click **Create new project** and wait a couple of minutes.
4. Go to **Project Settings → API** (or **API Keys**) and copy:
   - **Project URL**, e.g. `https://abcd1234.supabase.co`. The `abcd1234` part is your **project ref**.
   - The **publishable** key (it may be labelled *anon public*). This one is safe to put on the website.
   - **Do not copy the secret / service_role key anywhere.**

## Step 3. Install the Supabase command-line tool and link the project

You need Node.js (<https://nodejs.org>, choose the LTS version). Then, in a terminal inside the project folder:

```bash
npx supabase login                                   # opens your browser to approve
npx supabase link --project-ref abcd1234             # use YOUR project ref; enter the database password when asked
```

## Step 4. Create the database tables and load the starting data

```bash
npx supabase db push --include-seed
```

This runs every file in `supabase/migrations/` in order, then `supabase/seed.sql` (Boston, the 2027 calendar,
Founding Season prices, social links). Type `Y` when it asks to confirm.

Check it worked: in the Supabase dashboard open **Table Editor**. You should see `events` with 21 rows.

> **Alternative without the command line:** open **SQL Editor → New query**, paste the full contents of each file in
> `supabase/migrations/` **in filename order**, and click **Run** after each one. Then do the same with `supabase/seed.sql`.

## Step 5. Set up Resend for email (and your domain's email records)

You need your domain for this step. If you don't have one yet, buy one (Cloudflare Registrar sells at cost:
Cloudflare dashboard → **Domain Registration → Register Domains**). If you bought it elsewhere, add it to Cloudflare
first: Cloudflare dashboard → **Add a domain**, then follow the instructions to change your nameservers.

1. Sign up at <https://resend.com>.
2. Go to **Domains → Add Domain**, enter your domain (e.g. `aipitchandbeyond.com`), choose region **us-east-1**.
3. If Resend offers **Sign in to Cloudflare** (automatic setup), use it. Otherwise add the records by hand in
   Cloudflare → your domain → **DNS → Records → Add record**, using the exact values Resend shows:

   | Type | Name | Value | Notes |
   |---|---|---|---|
   | MX | `send` | (from Resend) | Priority `10` |
   | TXT | `send` | `v=spf1 include:…` (from Resend) | This is your **SPF** record |
   | TXT | `resend._domainkey` | `p=…` (from Resend) | This is your **DKIM** record |
   | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:YOUR-INBOX@yourdomain.com` | **DMARC**, added by you (see below) |

   - Type only the name (`send`), not `send.yourdomain.com`. Cloudflare adds the domain.
   - Set **Proxy status** to **DNS only** (grey cloud).
4. Back in Resend, click **Verify DNS Records**. It usually verifies within 15 minutes and can take up to 72 hours.
5. **DMARC:** start with `p=none` so nothing is blocked while you check reports. After 2–4 weeks of clean
   sending, change it to `p=quarantine`.
6. Go to **API Keys → Create API Key**. Name: `website`, permission: **Sending access**, domain: yours.
   Copy the key (it starts with `re_`). You'll only see it once.

## Step 6. Set the server secrets

Generate a random secret for the email job:
```bash
openssl rand -hex 32
```
Copy the output; this is your `EMAIL_CRON_SECRET`.

Then set all secrets (replace every value; keep the quotes):
```bash
npx supabase secrets set \
  ALLOWED_ORIGINS="https://aipitchandbeyond.com,https://www.aipitchandbeyond.com" \
  SITE_URL="https://aipitchandbeyond.com" \
  RESEND_API_KEY="re_xxxxxxxx" \
  EMAIL_FROM="AI Pitch & Beyond <hello@aipitchandbeyond.com>" \
  EMAIL_REPLY_TO="hello@aipitchandbeyond.com" \
  EMAIL_CRON_SECRET="paste-the-random-value"
```
(Or in the dashboard: **Edge Functions → Secrets → Add new secret**, once per line above.)

`ALLOWED_ORIGINS` must list every address the site is served from. Before your domain is connected, also add the
`https://<project>.pages.dev` address from step 8, then remove it afterwards if you like.

## Step 7. Deploy the Edge Functions

```bash
npx supabase functions deploy --use-api
```
This deploys all twelve functions in `supabase/functions/` (`--use-api` means you don't need Docker). Check in
the dashboard under **Edge Functions**: you should see `join-waitlist`, `submit-startup-application`,
`submit-investor-interest`, `submit-partner-inquiry`, `submit-contact`, `join-vip-list`, `send-emails`,
`create-checkout`, `presenter-checkout`, `stripe-webhook`, `resend-tickets` and `admin-invite-staff`.
The payment functions answer "Payments aren't set up yet" until step 14 is done.

## Step 8. Connect the website to Supabase and publish it on Cloudflare Pages

1. Edit `public/config/site.config.js` (on github.com you can click the file, then the pencil icon):
   ```js
   siteUrl: "https://aipitchandbeyond.com",
   contactEmail: "hello@aipitchandbeyond.com",
   supabase: {
     url: "https://abcd1234.supabase.co",
     publishableKey: "sb_publishable_…"     // the PUBLISHABLE / anon key from step 2, never the secret key
   },
   ```
   Commit the change to `main`.
2. Replace the `example.com` placeholders in every page (canonical links, sitemap, legal pages). On your computer:
   ```bash
   scripts/set-domain.sh aipitchandbeyond.com hello@aipitchandbeyond.com
   git add public && git commit -m "Set production domain" && git push
   ```
3. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**. (If you only see a Workers
   option, look for the **Pages** tab or "Looking to deploy Pages? Get started".)
4. Choose your GitHub repository and click **Begin setup**:
   - **Production branch:** `main`
   - **Framework preset:** `None`
   - **Build command:** leave empty
   - **Build output directory:** `public`
5. Click **Save and Deploy**. After a minute you'll get an address like `https://ai-pitch-and-beyond.pages.dev`.
6. **Custom domain:** in the Pages project → **Custom domains → Set up a custom domain** → enter
   `aipitchandbeyond.com` → **Activate domain**. Repeat for `www.aipitchandbeyond.com`. HTTPS is automatic.

From now on, every push to `main` republishes the site automatically.

## Step 9. Configure sign-in (Supabase Auth)

In the Supabase dashboard:
1. **Authentication → URL Configuration**
   - **Site URL:** `https://aipitchandbeyond.com`
   - **Redirect URLs → Add URL:** `https://aipitchandbeyond.com/login.html`
2. **Authentication → Sign In / Providers → Email** (may be under **Providers**): turn **off** "Allow new users to
   sign up". At this stage only your team has accounts, and you'll create them by hand.
3. **Authentication → Multi-Factor** (or **MFA**): make sure **TOTP (App Authenticator)** is enabled.
4. Update the contact address the site footer reads from the database. **SQL Editor → New query**:
   ```sql
   update public.platform_settings set value = '"hello@aipitchandbeyond.com"' where key = 'contact_email';
   ```

## Step 10. Create the first super administrator

1. **Authentication → Users → Add user → Create new user.** Enter your email and a strong password, tick
   **Auto Confirm User**, click **Create user**.
2. **SQL Editor → New query**, type (with your email) and click **Run**:
   ```sql
   select public.bootstrap_super_admin('you@aipitchandbeyond.com');
   ```
   It should say "Super administrator created for …". It only works once; later admins are granted by a super admin.
3. Go to `https://aipitchandbeyond.com/login.html` and sign in. You'll be asked to scan a QR code with an
   authenticator app (Google Authenticator, 1Password, Authy…) and enter the 6-digit code. You'll then land on
   the admin dashboard. **Every admin must do this; the database refuses admin data without it.**

To add another admin later (until there's a button for it), create their user as in 10.1, then run in the SQL Editor:
```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'colleague@aipitchandbeyond.com';
```

## Step 11. Turn on the every-minute email job

1. **Database → Extensions:** enable **pg_cron** and **pg_net**.
2. **SQL Editor → New query**. Replace `abcd1234` and the secret, then **Run**:
   ```sql
   -- Store the secret in Supabase Vault (encrypted) instead of in the job text.
   select vault.create_secret('paste-the-EMAIL_CRON_SECRET-from-step-6', 'email_cron_secret');

   select cron.schedule('send-emails', '* * * * *', $$
     select net.http_post(
       url     := 'https://abcd1234.supabase.co/functions/v1/send-emails',
       headers := jsonb_build_object(
                    'Content-Type', 'application/json',
                    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'email_cron_secret')),
       body    := '{}'::jsonb,
       timeout_milliseconds := 20000
     );
   $$);
   ```
3. Check it runs: after two minutes, **Integrations → Cron → Jobs** (or **Database → Cron**) shows `send-emails` with
   successful runs. Or, in SQL: `select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;`

Note: while each request is waiting to be sent, pg_net keeps the header (including this secret) in an internal
queue table that only database owners can read. If you ever think the secret leaked, generate a new one and update it
in both places (step 6 and `select vault.update_secret(...)`).

## Step 12. Optional: Cloudflare Turnstile (extra bot protection)

The forms already have a hidden bot trap and per-connection rate limits. Turnstile adds a free, mostly invisible check.
1. Cloudflare dashboard → **Turnstile → Add widget**. Hostnames: your domain. Mode: **Managed**.
2. Put the **Site Key** in `public/config/site.config.js` as `turnstileSiteKey: "0x…"` and push.
3. Set the **Secret Key** as a function secret: `npx supabase secrets set TURNSTILE_SECRET="0x…"`.

Do both at the same time: with the secret set but no site key, every form submission will be refused.

## Step 13. Test the live site

| Check | How | Expected |
|---|---|---|
| Pages load | Visit every link in the header and footer | No "Page not found" |
| Waitlist | Homepage → fill in the waitlist with your own email | Success message, and a confirmation email within ~2 minutes |
| Startup application | `pitch.html` → submit | Success message + "application is in" email |
| Investor interest | `investors.html` → submit | Success message + confirmation email |
| Partner inquiry | `partners.html` → submit | Success message + confirmation email |
| Contact | `contact.html` → submit | Success message (no email; it appears in admin) |
| VIP list | `vip.html` → submit | Success message (no email) |
| Duplicate | Submit the waitlist again with the same email + event | Success message, **no** second email |
| Admin | `login.html` → sign in + code | All six tabs show your test entries; change a status; export a CSV |
| Audit log | SQL: `select * from audit_logs order by created_at desc limit 5;` | Your status change is listed |
| Email log | SQL: `select to_email, template, status, attempts, last_error from email_outbox order by created_at desc;` | `sent` rows |
| Security headers | <https://securityheaders.com> → your domain | Grade A or similar; the CSP is listed |
| Email auth | Send a waitlist email to a Gmail address → open it → **⋮ → Show original** | SPF, DKIM and DMARC say PASS |

If an email shows `failed`, `last_error` says why (often an unverified domain or a wrong `EMAIL_FROM`).

## Step 14. Payments and check-in (Stripe test mode)

Follow **SETUP.md section 6** for the Stripe account, the test secret key, the webhook endpoint (five events) and
its signing secret. Then:

1. Deploy the functions again so they pick up the new secrets: `npx supabase functions deploy --use-api`.
2. Install the three scheduled jobs: **SQL Editor** → paste `supabase/scheduled-jobs.sql` → **Run**.
3. Connect Supabase Auth email to Resend (SETUP.md 6.10), so door staff invitations arrive.
4. Set up the first event in **Admin → Events and tickets → Manage**: fill in **Event details** (start, venue,
   tick the venue-permission box only once the venue has confirmed in writing; capacity is optional, blank means no
   limit). The checklist next to
   **Open ticket sales** shows what's still missing. The button only works when the database allows it.
5. Ticket prices live in the `ticket_types` table. The Founding Season prices for January–March are already there.
   For April onwards, add a general admission type in **Table Editor → ticket_types → Insert row**
   (`event_id`, `name` = General Admission, `kind` = general, `price_cents` e.g. 4900).

Test it all in test mode (card `4242 4242 4242 4242`):

| Check | How | Expected |
|---|---|---|
| Buy a ticket | Event page → **Get your ticket** → pay with the test card | Stripe Checkout shows the price, the attendee-name field, a promotion-code field and links to Terms and Refunds; after paying, "Your ticket is on its way to …" |
| Ticket email | Inbox | Event details + **View your ticket**; the ticket page shows your name and a QR code |
| Webhook | Stripe → Developers → Webhooks → your endpoint | Deliveries answered `200` |
| Promotion code | Create a 100% code (SETUP 6.5), buy with it | Ticket confirmed, $0 collected in the admin revenue |
| Sold out | Set capacity to the number sold | Event page shows **Join the waitlist** instead of **Get your ticket** |
| No capacity | Clear the capacity field and save | Admin shows "X sold" and "No limit"; the event page keeps **Get your ticket** |
| Refund | Stripe → Payments → refund the test payment | Ticket shows as refunded in admin; refund email arrives; scanning it shows red "Refunded ticket" |
| Resend | `ticket.html` → enter your email | Ticket email arrives again (same message is shown for unknown emails) |
| Presenter | Admin → Records → Startup applications → **Approve and send payment link** | Founder email with a pay link; paying confirms the application and emails a presenter ticket |
| Comp ticket | Admin → event → **Complimentary ticket** | Email with ticket + QR; counts toward sold (and capacity, if set) |
| Door staff | Admin → event → Door staff → invite a second email of yours | Invitation email → set password → set up authenticator → lands on Check-in for that event only |
| Check-in | On a phone: `/admin/check-in.html` → **Start scanning** → scan your ticket QR | Green with name and ticket type; scanning again is yellow with the time |
| Offline | Turn on airplane mode on the phone | Red "No connection" banner |
| Cancel event | Use a test event; type its name to confirm | All holders emailed; list of paid tickets to refund in Stripe |

Things that can only be verified this way (not in the automated tests): real Stripe signatures, Checkout's custom
text and fields as Stripe renders them, real async payment methods, Stripe fee reporting, Stripe refund events,
Supabase invitation emails, the real `aal2` MFA claim, pg_cron running the jobs, and scanning with a real iPhone.

## Updating the site later

- **Text or pages:** edit files in `public/` (on github.com or locally), commit to `main`. Cloudflare republishes in about a minute.
- **Database changes:** add a **new** file in `supabase/migrations/` (never edit old ones), then `npx supabase db push`.
- **Functions:** `npx supabase functions deploy --use-api`.

## Backups

- Free plan: download a copy regularly:
  ```bash
  npx supabase db dump --data-only -f backup-$(date +%F).sql
  ```
  Store it somewhere private (it contains personal data).
- Pro plan ($25/month) adds daily automatic backups. Consider it before ticket sales start.
- To restore into a fresh project: run the migrations (step 4 without `--include-seed`), then run the backup file in the SQL Editor or with `psql`.

## What is deliberately not live yet

VIP trials/subscriptions, member accounts and dashboard, member directory, introductions and multi-city admin are
later stages. Live payments are deliberately off (test mode only) until SETUP.md 6.11 is done. Ticket sales can't
open for an event until it has a date, a venue and confirmed venue permission (capacity is optional); until then
the site shows "Join the waitlist".
