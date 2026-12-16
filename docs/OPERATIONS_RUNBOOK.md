# Operations runbook (Phase A)

What to set up once, what to check every week, and what to do when Admin → Operations shows a problem.
Everything here uses the services the project already has (Supabase, Cloudflare Pages, Stripe test mode, Resend,
Turnstile, GitHub). Nothing in this runbook needs a paid plan, and nothing upgrades a plan automatically.

> **Status.** Written and tested locally (database, Edge Function and browser tests). The steps below that change a
> dashboard are **not done yet**: each one needs the owner's account. Items marked *Requires deployed Supabase* or
> *Requires external account* can't be verified from the repository.

---

## 1. One-time setup after merging Phase A

Do these in order. Each step ends with how to check it.

### 1.1 Merge and let the deploy finish
Merging the Phase A pull request into `main` applies migration 31 and redeploys the changed Edge Functions
(Supabase GitHub integration), and redeploys the website (Cloudflare Pages). Wait 2–3 minutes.

*Check:* `node scripts/check-production.mjs` shows **PASS "Operations health is deployed and refuses anonymous callers"**.

### 1.2 Resend: domain and API key (*Requires external account*)
1. resend.com → **Domains → Add domain** → your sending domain (e.g. `aipitchandbeyond.com`). Add the DNS records
   Resend shows (SPF, DKIM, and the suggested DMARC) at your DNS provider. Wait until the domain shows **Verified**.
2. **API Keys → Create API key** → permission *Sending access*, domain = your domain. Copy it once.
3. Supabase → **Edge Functions → Secrets → Add new secret**:

   | Name | Value |
   |---|---|
   | `RESEND_API_KEY` | the key from step 2 (starts with `re_`) |
   | `EMAIL_FROM` | `AI Pitch & Beyond <hello@your-domain>` (an address on the verified domain) |
   | `EMAIL_REPLY_TO` | optional: the inbox that should receive replies |
   | `SITE_URL` | `https://ai-pitchandbeyond.pages.dev` (or your domain once connected) |
   | `EMAIL_CRON_SECRET` | 64 random letters and digits from your password manager (keep a copy for 1.3) |

*Check:* `node scripts/check-production.mjs` shows **PASS "send-emails has its secret"**.

Resend's free plan allowed **100 emails a day and 3,000 a month** when this was written (check resend.com/pricing).
These are the default limits in Admin → Operations → Alerts and limits; change them there if your plan differs.
When a limit is reached the email job stops sending, keeps the rest queued **without counting a failed try**, and
sends them after the limit resets (next UTC day or month). Ticket and payment emails always go first.

### 1.3 Scheduled jobs (pg_cron) (*Requires deployed Supabase*)
1. Supabase → **Database → Extensions** → enable **pg_cron** and **pg_net**.
2. **SQL Editor → New query**, run once (replace the value with the `EMAIL_CRON_SECRET` from 1.2):
   ```sql
   select vault.create_secret('PASTE-THE-EMAIL_CRON_SECRET', 'email_cron_secret');
   ```
   (If you created it before, skip this. To change it later: `select vault.update_secret((select id from vault.secrets where name = 'email_cron_secret'), 'NEW-VALUE');`)
3. New query → paste all of `supabase/scheduled-jobs.sql` → **Run**. It is safe to run again: jobs with the same
   name are updated, not duplicated. It creates eight jobs:

   | Job | When | What it does |
   |---|---|---|
   | `send-emails` | every minute | sends queued emails through Resend |
   | `release-reservations` | every 5 min | releases unpaid 30-minute checkout holds |
   | `presenter-payments` | hourly | presenter payment reminder and deadline |
   | `event-reminders` | hourly | 24-hour reminders (events with a confirmed date only) |
   | `vip-membership` | hourly | VIP reminders and expiry notices |
   | `ops-health-check` | hourly | runs the operations check and emails the alert address |
   | `complete-events` | daily 08:20 UTC | marks dated events as completed 6 hours after they end |
   | `retention` | daily 08:35 UTC | removes old operational data (see section 4) |

*Check:* Admin → Operations → **Scheduled jobs** lists all eight with a schedule; after a few minutes `send-emails`
shows runs and no failures. "Not scheduled" means step 3 wasn't run or a job was removed.

### 1.4 Supabase Auth emails through Resend (*Requires external account*)
Door-staff invitations and password resets are sent by Supabase Auth, not by our email job. The built-in sender is
heavily rate-limited, so connect it to Resend: Supabase → **Authentication → Emails → SMTP Settings** → enable custom
SMTP: host `smtp.resend.com`, port `465`, user `resend`, password = a Resend API key, sender = the `EMAIL_FROM`
address. These emails count toward the same Resend daily limit.

*Check:* invite a second address of yours as door staff on a test event; the invitation arrives.

### 1.5 Stripe webhook events (test mode) (*Requires external account*)
Stripe → **Developers → Webhooks** → your endpoint → add the three dispute events (13 events in total, list in
SETUP.md §6.3): `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`.

*Check:* Stripe → the endpoint → **Send test event** → `charge.dispute.created` → our function answers `200`
(Stripe's sample dispute isn't linked to any of our payments; Admin → Operations then shows one open dispute.
It's test data: it disappears from the open count when you send `charge.dispute.closed`, or you can leave it).

### 1.6 Operations alert address and team notices
Admin → **Operations → Notifications, alerts and limits** → enter the address that should receive alerts →
**Save notifications, alerts and limits**. The hourly check emails it at most once a day for the same set of
problems. Empty = no alert emails (the page still shows everything).

**Send new-submission notices to** (same form, migration 36): one short email per new pitch application,
investor registration, partner inquiry, contact message or member report. It names the submission only; contact
details and the full text stay in the admin dashboard. Empty = no notices. City Partner applications keep their
own `partner_notify_email` notice.

### 1.7 Cloudflare Turnstile (optional, free) (*Requires external account*)
Cloudflare → **Turnstile → Add widget** → your site's domains → copy the site key into
`public/config/site.config.js` (`turnstileSiteKey`) and the secret key into the Supabase secret `TURNSTILE_SECRET`.
Forms now refuse submissions if Cloudflare can't verify them (they used to let them through on errors).

### 1.8 GitHub: required tests before merging (*Requires external account*)
GitHub → repository → **Settings → Branches → Add branch ruleset** (or *branch protection rule*) for `main`:
require a pull request and require the status checks **database**, **functions** and **browser** (from
`.github/workflows/tests.yml`). The workflow uses GitHub-hosted runners and no secrets.

### 1.9 Affiliate program (migration 37) (*Requires deployed Supabase*)
Nothing to buy and no new secret. After the PR is merged and deployed:
1. **Deploy the `affiliate-click` function** if the GitHub integration didn't (it's listed in `config.toml` with
   `verify_jwt = false`, like the other public forms). *Check:* opening `https://aipitchandbeyond.com/?ref=AAAAAAAAAA`
   shows no referral prompt (unknown code) and no error in the browser console.
2. **Schedule the affiliate job:** SQL Editor → run the `affiliate-jobs` line from `supabase/scheduled-jobs.sql`
   (or the whole file again; it's safe). Without it, commissions stay *pending* forever and referral IP hashes are
   not deleted after 30 days. Admin → Operations doesn't list this job yet; check it with
   `select jobname, schedule, active from cron.job where jobname = 'affiliate-jobs';`
3. **Make someone an affiliate** (super administrator with the authenticator code): Admin → **Affiliates** → enter
   the email of an existing account → **Make this account an affiliate**. They get an activation email and see
   **Affiliate portal** in their account menu. Regular admins can review, suspend, record payouts and reverse
   commissions, but only super administrators assign/revoke the role or change rates.
4. **Payouts** are made outside the platform (bank transfer etc.), then recorded in Admin → Affiliates → Manage →
   **Record a payout** (whole available balance, unique reference). Nothing is sent through Stripe.
5. **Event finances**: Admin → Events → an event → **Event finances**. Enter venue, catering and other costs there;
   commissions and Stripe fees are taken from the records. Partner profit shares are not calculated.

Weekly (section 2): look at Admin → Affiliates → **Suspicious activity** and mark each flag as reviewed.

---

## 2. Weekly check (5 minutes)

1. Admin → **Operations**. "No problems found" = nothing to do.
2. Email: *Sent today / this month* against the limits; *Failed* should be 0 or explained.
3. Scheduled jobs: every job has runs in the last 24 hours and 0 failures.
4. Payments: *Failed Stripe events* 0, *Open disputes* 0, *Refunds owed* 0, *Live-mode records* 0.
5. Free-plan usage: nothing marked "Getting close". Edge Function calls aren't visible to the database: look at
   Supabase → **Project usage** once a month.
6. `node scripts/check-production.mjs` (read-only) still shows no FAIL.

---

## 3. When something is flagged

| Flag | What it means | What to do |
|---|---|---|
| **N emails waiting more than 15 minutes** | the `send-emails` job isn't running or can't send | Scheduled jobs: is `send-emails` scheduled? Below the table, the last call's HTTP status: `401` = Vault secret ≠ `EMAIL_CRON_SECRET`; `500` with "must be set" = a Resend secret is missing (1.2). |
| **Email worker: …** | the job ran and reported a configuration problem | Do what the message says (usually a missing secret), then wait a minute. |
| **Emails failed** | Resend refused them (bad address, unverified domain) or 6 tries failed | Delivery log → *Failed* → read *Last error*. Fix the cause, select them → **Retry selected emails**. Retry sends a new copy even within 24 hours. Emails whose contents were removed by retention can't be retried. |
| **Email sending limit reached** | the daily or monthly limit is used up | Nothing breaks: the rest go out after the reset, tickets first. If it happens often, consider Resend's paid plan — **your decision; nothing upgrades automatically**. |
| **Stripe events failed to process** | the webhook couldn't finish (Stripe retries for 3 days) | Read the error. "No payment … yet" usually resolves itself on the next retry. Anything else: check the Supabase function logs for `stripe-webhook`. |
| **Payment dispute needs a response** | a buyer disputed a charge | Stripe → **Payments → Disputes** → respond before the deadline. The count clears when Stripe closes the dispute. |
| **Payments for cancelled events not refunded** | an event was cancelled; some money wasn't refunded yet | Admin → event page → *Refunds still to make* → refund each in Stripe. Each leaves the list when Stripe reports the refund. |
| **Live-mode Stripe activity** | something arrived from live mode although we're in test mode | Stop and check the Stripe keys and webhook endpoint. Live mode is not part of this stage. |
| **Scheduled job(s) missing / failing** | a job isn't in `cron.job`, or it errored | Re-run `supabase/scheduled-jobs.sql` (safe). For failures, the job's last message is shown in the table. |
| **Scheduled jobs (pg_cron) are not enabled yet** | pg_cron extension off | Step 1.3. |
| **Database / file storage at N%** | getting close to the plan limit | Retention already removes old operational data. Look for unexpected growth (Supabase → Database → tables by size). An upgrade is your decision. |
| **Accounts against the monthly active user limit** | total accounts (an overestimate of *active* users) | Informational; Supabase counts only active users. |

---

## 4. Data retention (the `retention` job)

| Data | Kept for | Why |
|---|---|---|
| Rate-limit counters | 2 days | only needed for the current hour |
| Processed Stripe events (`stripe_webhook_events`) | 180 days | duplicate detection; Stripe stops retrying after 3 days |
| Email **contents** (names, ticket links) of sent/cancelled emails | 30 days | ticket links are bearer credentials; the row itself (recipient, type, status) stays for the delivery log |
| Email contents of failed emails | 90 days | time to retry |
| pg_cron run history | 14 days | the free database is small |

Payments, tickets, audit logs, members and applications are **not** touched by retention.

---

## 5. Stripe test-mode checklist

Payments stay in **test mode** (`sk_test_…`). The code refuses live keys unless `ALLOW_LIVE_PAYMENTS=true`, which
must not be set in this stage. Never use a real card.

| Test | How | Expected |
|---|---|---|
| Ticket purchase | card `4242 4242 4242 4242`, any future date, any CVC | ticket confirmed by the webhook; email queued; Operations shows it in *Paid (7 days)* |
| Declined card | `4000 0000 0000 0002` | Checkout shows the decline; no ticket |
| 3-D Secure | `4000 0027 6000 3184` | authentication screen, then confirmed |
| Late payment / sold out | buy after the 30-minute hold expired with no seat | automatic refund + email |
| Refund | Stripe → Payments → Refund | ticket refunded in admin; refund email |
| Dispute | card `4000 0000 0000 0259` (creates a dispute after payment) | Operations → *Open disputes* 1; respond in Stripe test mode (use evidence text `winning_evidence` to win) |
| VIP subscription | VIP page → subscribe with `4242…` | membership active; invoice recorded |
| VIP refund from the dashboard | refund the subscription's invoice payment in Stripe | net VIP revenue in Admin → VIP Club goes down |
| Webhook health | Stripe → Webhooks → endpoint | every delivery `200`; Operations → *Failed Stripe events* 0 |

**Never** during testing: real customer emails (use your own addresses), real payments, or bulk "email the
waitlist" on a real event.

---

## 6. Free-plan limits used (defaults in Admin → Operations)

| Service | Limit used for warnings | Where to check the real number |
|---|---|---|
| Resend | 100 emails/day, 3,000/month | resend.com → Usage |
| Supabase database | 500 MB | Supabase → Project usage |
| Supabase file storage | 1 GB | Supabase → Storage / Project usage |
| Supabase Auth | 50,000 monthly active users | Supabase → Project usage |
| Supabase Edge Functions | 500,000 calls/month | Supabase → Project usage (not visible to the database) |
| Cloudflare Pages | unlimited static requests, 500 builds/month | Cloudflare dashboard |
| GitHub Actions | free minutes for the repository's plan | GitHub → Settings → Billing |

Supabase may pause free projects after a period without activity (check Supabase's current policy); keep an eye
on the project status in the dashboard. Warnings start at 80% and turn red at 100%. **No service is upgraded automatically.**
