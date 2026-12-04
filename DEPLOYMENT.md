# Deployment guide: going live in waitlist-only mode

Follow these steps in order. Each step says where to click and what to type. Dashboard button names change from
time to time; if one doesn't match exactly, look for the closest equivalent.

**What you'll end up with:** the website on your domain (Cloudflare Pages), a database with all forms working
(Supabase), confirmation emails (Resend), and an admin dashboard protected by an authenticator app.
No payments are taken at this stage.

**Time needed:** about 2 hours, plus waiting for DNS (usually minutes, up to 72 hours).

## Production status (checked 1 December 2026; CORS re-checked 4 December 2026)

Project: `https://dattdlihrzfntmuqtjgx.supabase.co` · Website: `https://ai-pitchandbeyond.pages.dev`

Run `node scripts/check-production.mjs` at any time to re-check this list (read-only; it prints what to fix).

| | Item | How it was verified |
|---|---|---|
| ✅ Done | Supabase project, GitHub integration, migrations 01–16, initial business data (21 events, 132 agenda items, prices, settings) | Read live with the public key |
| ✅ Done | Row Level Security: 15 private tables return nothing to visitors; tickets and private functions refused | Read live with the public key |
| ✅ Done | All 15 Edge Functions deployed; public ones accept calls without a login; `admin-invite-staff` requires sign-in | Live requests (a bot-trap request that stores nothing) |
| ✅ Done | Cloudflare Pages site with security headers (CSP, HSTS, frame/sniff protection, no-referrer ticket page) | Live response headers |
| ✅ Done | Website connected to the project (URL + publishable key), canonical/sitemap on the pages.dev address, supabase-js served from the site itself | Live site serves the connected config and the vendored library |
| ✅ Done | Event registration in waitlist mode; payments code test-mode only | Live data: every event `waitlist`; live keys are refused in code |
| ✅ Done (4 Dec) | `ALLOWED_ORIGINS` secret set: forms are allowed from the site | Live CORS check (all site-only functions answer with the site's origin) |
| ❌ To do | `EMAIL_CRON_SECRET` not set (and Resend not configured): no emails can be sent | Live check |
| ✅ OK | Public sign-ups enabled (needed for VIP registration) | Live Auth settings |
| ✅ Done | VIP Club + Beyond Network (migrations 15–16, `vip-checkout`, `vip-portal`, `delete-account`) | Live: 26 networking categories, VIP offer (complimentary until 2027-06-01), directory refused to visitors |
| ✅ Done | Partners and sponsors (migration 18) | Live: partners table readable |
| ⏳ Waiting for merge | LinkedIn sign-in + headline + LinkedIn photo (migration 19, CSP for `media.licdn.com`) | Built and tested locally; not in production until the LinkedIn pull request is merged |
| ⚠️ Not configured | "Continue with LinkedIn" provider (`linkedin_oidc` is off) | Live Auth settings. Optional: the button stays hidden until you finish SETUP.md §8. **Not tested against real LinkedIn yet** |
| ⏳ Waiting for merge | VIP price $4.99 (migration 20), private event logistics + What to Expect (migration 21), mobile menu fix | After merging, `node scripts/check-production.mjs` should show PASS for "VIP price is 499 cents" and "no unconfirmed dates, times or venues" |
| ⏳ Waiting for merge | Phase A operations foundation (migration 31, Admin → Operations, email quota handling, disputes, retention) | Built and tested locally. After merging: run the new part of `supabase/scheduled-jobs.sql` and follow [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md) |
| ❓ Not verifiable from outside | Auth Site URL / Redirect URLs, MFA (TOTP) setting, first super admin, Stripe and Resend secrets, Stripe Customer Portal, scheduled jobs | Only visible in your dashboards |

The checklist **"What's left for you"** at the end of this section is the short version of the steps below.

### What's left for you (in order)

1. **Merge the LinkedIn pull request** (github.com → Pull requests → open it → *Merge pull request* → *Confirm merge*).
   #2 and the VIP Club pull request are already merged. It adds migration 19 (headline and LinkedIn photo; existing
   members and data are kept) and website changes; the GitHub integration and Cloudflare deploy them (1–2 minutes).
   *Check:* `node scripts/check-production.mjs` shows PASS for "headline column deployed" and "CSP allows LinkedIn profile photos".
2. **Edge Function secrets** — Supabase → **Edge Functions → Secrets → Add new secret** (one per row):

   | Name | Value |
   |---|---|
   | `ALLOWED_ORIGINS` | `https://ai-pitchandbeyond.pages.dev` |
   | `SITE_URL` | `https://ai-pitchandbeyond.pages.dev` |
   | `EMAIL_CRON_SECRET` | a long random string from your password manager's generator (64 characters, letters + digits). Keep a copy for step 5 |

   *Check:* the website's contact form shows "Thanks. Your message has been sent…" (then delete the test message in
   Table Editor → `contact_messages` if you like), or `node scripts/check-production.mjs` shows no FAIL for CORS.
3. **Auth settings** — Supabase → **Authentication → URL Configuration**:
   - **Site URL:** `https://ai-pitchandbeyond.pages.dev`
   - **Redirect URLs → Add URL** (one at a time): `https://ai-pitchandbeyond.pages.dev/login.html`,
     `https://ai-pitchandbeyond.pages.dev/login`, `https://ai-pitchandbeyond.pages.dev/dashboard.html` (VIP
     email-verification links and "Connect LinkedIn" land here) and `https://ai-pitchandbeyond.pages.dev/vip.html`
     ("Continue with LinkedIn" on the VIP page lands here).

   Then **Authentication → Sign In / Providers → Email**: keep **on** *Allow new users to sign up* (VIP registration
   needs it; new accounts get no access until they join) and **on** *Confirm email*; and
   **Authentication → Multi-Factor** (or *MFA*): **TOTP / Authenticator app** enabled.
   *Check:* `node scripts/check-production.mjs` shows PASS for sign-ups and email confirmation.
4. **First super administrator** — **Authentication → Users → Add user → Create new user**: your email, a strong
   password, tick **Auto Confirm User**. Then **SQL Editor → New query**:
   `select public.bootstrap_super_admin('your@email');` → **Run**.
   *Check:* sign in at `/login.html`, scan the QR code with an authenticator app, enter the code, and you land on
   the admin dashboard with six tabs.
5. **Email (Resend)** — needs a domain you own: Resend can't send from `pages.dev`. Until you have one, forms work but
   confirmation emails stay queued (Table Editor → `email_outbox`, status `pending`). When you have a domain:
   Resend → **Domains → Add Domain** → add its DNS records (step 5 below) → **API Keys → Create API Key**; then add
   the secrets `RESEND_API_KEY`, `EMAIL_FROM` (e.g. `AI Pitch & Beyond <hello@yourdomain.com>`) and `EMAIL_REPLY_TO`.
   Then **Database → Extensions**: enable `pg_cron` and `pg_net`; **SQL Editor**: run
   `select vault.create_secret('THE-EMAIL_CRON_SECRET-VALUE', 'email_cron_secret');` once, then paste and run all of
   `supabase/scheduled-jobs.sql`.
   *Check:* `select jobname, active from cron.job;` lists 5 jobs; after a form submission, Table Editor →
   `email_outbox` shows `sent`.
6. **Stripe (test mode, optional now)** — only needed before ticket sales open; registration stays in waitlist mode
   until an admin opens sales. Follow SETUP.md §6: test secret key → secret `STRIPE_SECRET_KEY`; webhook endpoint
   `https://dattdlihrzfntmuqtjgx.supabase.co/functions/v1/stripe-webhook` with the five events → secret
   `STRIPE_WEBHOOK_SECRET`. Select the **ten** events listed in SETUP.md §6.3 (tickets + VIP subscriptions), and turn on
   the **Customer portal** (SETUP.md §7). *Check:* after a test subscription from the dashboard (card `4242 4242 4242 4242`),
   the endpoint's deliveries show `200` and the dashboard shows your subscription.
7. **"Continue with LinkedIn" (optional)**: follow SETUP.md §8 (LinkedIn Developer app, then Supabase → LinkedIn
   (OIDC) provider and *manual linking*). Until then the site simply doesn't show the LinkedIn buttons; the headline
   field and everything else work without it.
   *Check:* `node scripts/check-production.mjs` shows PASS for "LinkedIn (OpenID Connect) sign-in enabled", then do
   the four hand tests in SETUP.md §8.5.

---

Write things down as you go. You'll need these values later:

| Value | You get it in step |
|---|---|
| Supabase project ref (the `abcd1234` in `abcd1234.supabase.co`) | 2 |
| Supabase project URL + publishable key | 2 |
| Database password | 2 |
| `EMAIL_CRON_SECRET` (you generate it) | 6 |
| Resend API key | 5 |

---

## Step 1. Create the Supabase project (skip if you already have one)

1. Go to <https://supabase.com> and sign up. The **Free** plan is enough for everything in this guide.
2. Click **New project**.
   - **Name:** `ai-pitch-and-beyond`
   - **Database password:** click **Generate a password** and save it in your password manager.
   - **Region:** *East US (North Virginia)*, closest to Boston.
3. Click **Create new project** and wait a couple of minutes.
4. Go to **Project Settings → API** (or **API Keys**) and copy:
   - **Project URL**, e.g. `https://abcd1234.supabase.co`. The `abcd1234` part is your **project ref**.
   - The **publishable** key (it may be labelled *anon public*). This one is safe to put on the website.
   - **Do not copy the secret / service_role key anywhere.**

## Step 2. Check the GitHub integration

The database is deployed by Supabase's GitHub integration: whenever something is merged or pushed to `main`, Supabase
applies any **new** files in `supabase/migrations/` to your production database and deploys the Edge Functions listed
in `supabase/config.toml`. This works on the **Free plan**; only "preview branches" for pull requests need a paid plan,
and you don't need them.

In the Supabase dashboard open **Project Settings → Integrations → GitHub** and check:

| Setting | Must be |
|---|---|
| Repository | your `AI_PitchAndBeyond` repository |
| Working directory | `.` (a single dot: the folder that contains `supabase/`) |
| Production branch | `main` |
| Deploy to production | **On** |

Leave branching / preview branches **off** (they need the Pro plan).

What the integration does and doesn't do on `main`:

| Item | On merge to `main` |
|---|---|
| `supabase/migrations/*.sql` | **Applied**, in filename order, only those not applied before |
| Edge Functions listed in `supabase/config.toml` | **Deployed** (all 12) |
| `supabase/seed.sql` | **Not run.** That's why the real data (Boston, 2027 events, prices, agendas, settings) is in migration `20261201000014_initial_business_data.sql` |
| `[auth]` settings in `config.toml` | **Not applied** (they're for local development). You set Auth in the dashboard in step 9 |
| Function secrets (API keys) | **Not deployed.** You set them in step 6 |

## Step 3. Trigger the first database deployment (merge into `main`)

Right now `main` only contains the very first upload. Everything since then is on the branch
`claude/vigilant-johnson-rsui9d`. Merging it into `main` is what triggers the first deployment.

1. Open the repository on github.com.
2. Click **Pull requests → New pull request**. Set **base: `main`** and **compare: `claude/vigilant-johnson-rsui9d`**.
3. Click **Create pull request**. Read through the summary of changes.
4. Click **Merge pull request → Confirm merge**.

That's it: the merge is a push to `main`, so Supabase starts applying the 14 migrations and deploying the
functions. It usually takes a minute or two. Cloudflare (step 8) also publishes from `main`.

## Step 4. Check that it worked

In the Supabase dashboard:
1. **Database → Migrations**: you should see 14 migrations, from `20261201000001_core` to `20261201000014_initial_business_data`.
2. **Table Editor → `events`**: 21 rows (the 2027 calendar). `ticket_types`: 9 rows. `cities`: Boston.
3. **Edge Functions**: 12 functions (listed in step 7).

On GitHub, the merge commit on `main` normally shows a Supabase status check (a tick or a cross). Click it for details.

**If nothing happened** (no migrations listed after a few minutes):
- Re-check step 2: *Deploy to production* must be on, the working directory `.` and the production branch `main`
  **before** the merge.
- Trigger it again by pushing any small change to `main`. For example, on github.com edit `README.md`, add a blank line
  at the end and click **Commit changes** directly to `main`.
- Or deploy the same migrations yourself with the free command-line tool (this does exactly what the integration does):
  ```bash
  # needs Node.js (https://nodejs.org, LTS). Run inside the project folder.
  npx supabase login
  npx supabase link --project-ref abcd1234     # your project ref; enter the database password when asked
  npx supabase db push                         # applies only migrations that aren't applied yet; type Y to confirm
  ```
  Don't use `--include-seed`: the real data already comes from migration 14, and seed.sql is for local testing only.

**If a migration failed:** the dashboard/GitHub check shows which file and why. Nothing after the failed file is
applied. Fix it in a **new** migration (never edit one that has been applied), merge again, and the integration
continues from where it stopped.

> The Free plan pauses a project after a period of inactivity and keeps only limited backups. Check the current
> Free plan limits on supabase.com/pricing before launch, and see "Backups" below.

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

Generate a random secret for the email job (on a Mac/Linux terminal; or use your password manager's generator for a
64-character random string):
```bash
openssl rand -hex 32
```
Copy the output; this is your `EMAIL_CRON_SECRET`.

**In the dashboard (no tools needed):** **Edge Functions → Secrets → Add new secret**, once per name below. Names
must be exactly as written; values without quotes.

| Name | Value |
|---|---|
| `ALLOWED_ORIGINS` | `https://aipitchandbeyond.com,https://www.aipitchandbeyond.com` (your addresses, comma-separated) |
| `SITE_URL` | `https://aipitchandbeyond.com` |
| `RESEND_API_KEY` | `re_…` from step 5 |
| `EMAIL_FROM` | `AI Pitch & Beyond <hello@aipitchandbeyond.com>` (an address on your verified Resend domain) |
| `EMAIL_REPLY_TO` | where replies should go |
| `EMAIL_CRON_SECRET` | the random value above |

**Or with the command-line tool** (after `npx supabase login` and `npx supabase link --project-ref abcd1234`):
```bash
npx supabase secrets set \
  ALLOWED_ORIGINS="https://aipitchandbeyond.com,https://www.aipitchandbeyond.com" \
  SITE_URL="https://aipitchandbeyond.com" \
  RESEND_API_KEY="re_xxxxxxxx" \
  EMAIL_FROM="AI Pitch & Beyond <hello@aipitchandbeyond.com>" \
  EMAIL_REPLY_TO="hello@aipitchandbeyond.com" \
  EMAIL_CRON_SECRET="paste-the-random-value"
```

`ALLOWED_ORIGINS` must list every address the site is served from. Before your domain is connected, also add the
`https://<project>.pages.dev` address from step 8, then remove it afterwards if you like.

## Step 7. Check the Edge Functions

The GitHub integration already deployed the functions in step 3 (every function listed in `supabase/config.toml`).
After setting or changing secrets (step 6), nothing needs redeploying: functions read secrets when they run.
If you ever need to deploy them by hand: `npx supabase functions deploy --use-api` (no Docker needed). Check in
the dashboard under **Edge Functions**: you should see `join-waitlist`, `submit-startup-application`,
`submit-investor-interest`, `submit-partner-inquiry`, `submit-contact`, `join-vip-list`, `send-emails`,
`create-checkout`, `presenter-checkout`, `stripe-webhook`, `resend-tickets` and `admin-invite-staff`.
The payment functions answer "Payments aren't set up yet" until step 14 is done.

## Step 8. Connect the website to Supabase and publish it on Cloudflare Pages

> **Done for `ai-pitchandbeyond.pages.dev`** (1 December 2026): `site.config.js` holds the project URL and publishable
> key, and the pages point at the pages.dev address. Only repeat 8.2 (`scripts/set-domain.sh yourdomain.com`) when
> you add a custom domain.

1. Edit `public/config/site.config.js` (on github.com you can click the file, then the pencil icon):
   ```js
   siteUrl: "https://aipitchandbeyond.com",
   contactEmail: "",     // optional: leave "" until a real inbox exists (the site links to the contact form instead)
   supabase: {
     url: "https://abcd1234.supabase.co",
     publishableKey: "sb_publishable_…"     // the PUBLISHABLE / anon key from step 2, never the secret key
   },
   ```
   Commit the change to `main`.
2. Replace the `example.com` placeholder domain in every page (canonical links, sitemap, robots.txt). On your computer
   (the email at the end is optional):
   ```bash
   scripts/set-domain.sh aipitchandbeyond.com            # or: … aipitchandbeyond.com hello@aipitchandbeyond.com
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
4. **Contact email (optional).** Until you set one, the site shows no email address and links to the contact form.
   When a real inbox exists, set it in **Table Editor → `platform_settings` → `contact_email`** (value in quotes,
   e.g. `"hello@aipitchandbeyond.com"`), or in **SQL Editor**:
   ```sql
   update public.platform_settings set value = '"hello@aipitchandbeyond.com"' where key = 'contact_email';
   ```
   Placeholder addresses such as `…@example.com` are never shown.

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
3. Set the **Secret Key** as a function secret: **Edge Functions → Secrets → Add new secret**, name `TURNSTILE_SECRET`.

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

Follow **SETUP.md section 6** for the Stripe account, the test secret key, the webhook endpoint (thirteen events) and
its signing secret. Then:

1. Nothing to redeploy: functions read secrets when they run. (By hand, if ever needed: `npx supabase functions deploy --use-api`.)
2. Install the scheduled jobs: **SQL Editor** → paste `supabase/scheduled-jobs.sql` → **Run** (eight jobs; Admin →
   Operations → Scheduled jobs shows each one and its last run).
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
- **Database changes:** add a **new** file in `supabase/migrations/` (never edit old ones) and merge it into `main`;
  the GitHub integration applies it. (Fallback: `npx supabase db push`.)
- **Functions:** change them in `supabase/functions/` and merge into `main` (deployed by the GitHub integration). Fallback: `npx supabase functions deploy --use-api`.

## Backups

- Free plan: download a copy regularly:
  ```bash
  npx supabase db dump --data-only -f backup-$(date +%F).sql
  ```
  Store it somewhere private (it contains personal data).
- Pro plan ($25/month) adds daily automatic backups. Consider it before ticket sales start.
- To restore into a fresh project: connect the GitHub integration (or `npx supabase db push`) to create the tables, then run the backup file in the SQL Editor or with `psql`.

## What is deliberately not live yet

VIP trials/subscriptions, member accounts and dashboard, member directory, introductions and multi-city admin are
later stages. Live payments are deliberately off (test mode only) until SETUP.md 6.11 is done. Ticket sales can't
open for an event until it has a date, a venue and confirmed venue permission (capacity is optional); until then
the site shows "Join the waitlist".
