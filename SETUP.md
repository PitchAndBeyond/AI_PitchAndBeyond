# Setup guide

This guide explains what the project is made of, how to preview it on your computer, how to run the tests,
and which settings exist. To put the site online, follow **[DEPLOYMENT.md](DEPLOYMENT.md)** after this.

## What you need

| For | You need | Cost |
|---|---|---|
| Previewing the site on your computer | Python 3 (already on macOS and most Linux) | Free |
| Going live | A GitHub account, a Cloudflare account, a Supabase account, a Resend account, a domain name | Free tiers cover launch; the domain costs about $10–15/year |
| Running the tests (optional) | PostgreSQL 15+, Deno, Node.js + Playwright | Free |

## 1. Preview the site on your computer (no accounts needed)

1. Download the repository: on GitHub, click **Code → Download ZIP**, then unzip it. (Or `git clone` it.)
2. Open a terminal in the unzipped folder and run:
   ```bash
   cd public
   python3 -m http.server 8080
   ```
3. Open <http://localhost:8080> in your browser.

While `supabase.url` in `public/config/site.config.js` is empty, the site runs in **preview mode**:
- Pages show the 2027 calendar and standard agenda from built-in data.
- Forms check your input, then say **"This form isn't connected yet, so nothing was sent."**
- Sign-in and the admin dashboard say they need the database connection.

Stop the preview with `Ctrl + C`.

## 2. How the project fits together

| Folder / file | What it is | Goes online? |
|---|---|---|
| `public/` | The website: HTML pages, `assets/css`, `assets/js`. **The only folder Cloudflare Pages serves.** | Yes, Cloudflare Pages |
| `public/config/site.config.js` | Public settings: brand, social links, Supabase URL + publishable key, Turnstile site key | Yes (contains no secrets) |
| `supabase/migrations/` | Database tables and security rules, run in filename order | Yes, run once on Supabase |
| `supabase/seed.sql` | Boston, the 2027 events, Founding Season prices, social links | Yes, run once on Supabase |
| `supabase/functions/` | Server code for every form and the email sender (Edge Functions) | Yes, deployed to Supabase |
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
| `contactEmail` | Your inbox | `hello@aipitchandbeyond.com` |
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
| `tests/db/` (5 files) | Row Level Security, MFA requirement, role-escalation guard, audited status changes, email queue duplicate/retry rules, data constraints, on real PostgreSQL | Supabase-hosted specifics (Auth tokens, real `aal` claims) |
| `tests/functions/` (21 tests) | Every Edge Function: CORS, bot trap, validation, rate limit, duplicate handling, email queueing, Resend retry rules, template escaping | Real network calls to Supabase and Resend |
| `tests/browser/preview` (289 checks) | Every page loads without errors under the production security policy, has one heading, metadata and no broken links, fits on a phone screen, and forms validate | Visual taste; real accounts |
| `tests/browser/connected` (43 checks) | Admin dashboard, sign-in + MFA flow, form success/error paths, against a stand-in Supabase client | That Supabase itself behaves as the stand-in does |

## 5. Replace the placeholder domain

The pages use `https://example.com` and `hello@example.com` as placeholders. When you know your domain:
```bash
scripts/set-domain.sh aipitchandbeyond.com hello@aipitchandbeyond.com
```
This edits files in `public/` only. Then commit and push (see DEPLOYMENT.md, step 8).
