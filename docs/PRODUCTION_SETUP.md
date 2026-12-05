# Production setup record (December 2026)

What was configured in production after Phase A (PR #18), how each item was checked, and what is still open.
Payments stay in Stripe **test mode** and event registration stays in **waitlist mode** throughout.
No secret values appear in this file or anywhere in the repository.

Status key: **Verified** = done and checked against the live service. **Done, not verified** = configured, but the
check needs an event that hasn't happened yet. **Owner** = needs the owner's account. **Open** = not started.

## 1. Checklist

| # | Item | Status | How it was checked |
|---|---|---|---|
| 1 | PR #18 merged (migration 31, Edge Functions, site) | Verified | GitHub checks `database`, `functions`, `browser` green; `supabase_migrations` lists 31; `check-production.mjs` |
| 2 | pg_cron 1.6.4 and pg_net 0.20.4 enabled | Verified | `pg_extension` |
| 3 | `EMAIL_CRON_SECRET` generated (64 chars), stored as Edge Function secret and Vault secret `email_cron_secret` | Verified | A pg_net call to `send-emails` was accepted (no 401) |
| 4 | Eight scheduled jobs (`supabase/scheduled-jobs.sql`) | Verified | `cron.job` lists 8 active jobs; `send-emails` runs every minute without failures |
| 5 | Resend domain `aipitchandbeyond.com` (DKIM `resend._domainkey`, SPF + MX on `send`, CNAME `rsend`) | Verified | Resend API: status `verified`, all 4 records verified, also after the move to Cloudflare DNS |
| 6 | Edge Function secrets `RESEND_API_KEY` (sending-only key, this domain only), `EMAIL_FROM` = `AI Pitch & Beyond <hello@aipitchandbeyond.com>`, `EMAIL_REPLY_TO` = `contact@aipitchandbeyond.com`, `SITE_URL` | Verified | Test email through the real queue to Resend's test inbox `delivered@resend.dev`: Resend reports `delivered` |
| 7 | Two emails queued before setup (a `vip_welcome` and a `startup_application_received`) kept waiting, as the owner decided | Verified | `next_attempt_at` set to 2100-01-01, audit log `email_hold`; release with **Retry selected emails** in Admin → Operations |
| 8 | Operations alerts to `contact@aipitchandbeyond.com` | Done, not verified | `platform_settings.ops_alerts` + audit log; the first alert is only sent when the hourly check finds a problem |
| 9 | DNS moved from Namecheap to Cloudflare (free plan); Namecheap Private Email (`contact@`) kept | Verified | Nameservers `harley`/`princess.ns.cloudflare.com`; MX `mx1`/`mx2.privateemail.com`, autodiscover/autoconfig/SRV, all Resend records resolve; DKIM value identical to Resend's |
| 10 | `ALLOWED_ORIGINS` = pages.dev + `https://aipitchandbeyond.com` + `https://www.aipitchandbeyond.com` | Verified | CORS preflight answers each of the three origins; other origins get the default |
| 11 | Custom domain `aipitchandbeyond.com` on Cloudflare Pages (DNS: proxied CNAME `@` → `ai-pitchandbeyond.pages.dev`) | Verified | HTTPS 200, identical page to pages.dev, security headers present; headless browser on 7 pages without site errors |
| 12 | Custom domain `www.aipitchandbeyond.com` (proxied CNAME `www`) | Verified | Same checks as 11 |
| 13 | Site switched to the custom domain (canonical, Open Graph, structured data, sitemap, robots.txt, `SITE.siteUrl`), `SITE_URL` secret, `ALLOWED_ORIGINS` with the custom domain first | Verified | PR #19 merged; `check-production.mjs` against https://aipitchandbeyond.com: 42 passed, 0 failed; a test email to Resend's test inbox links only to https://aipitchandbeyond.com |
| 13a | Redirect `www` → `aipitchandbeyond.com` (Cloudflare template "Redirect from WWW to root", 301, keeps path and query); Cloudflare Web Analytics auto-injection disabled (its beacon was blocked by our CSP) | Verified | `www/events.html?…` → 301 to the same path on the apex; three fresh browser-like requests contain no `cloudflareinsights` script |
| 13b | Public contact email `contact@aipitchandbeyond.com` (`platform_settings.contact_email`, owner request) | Verified | `public_settings` returns it; live contact page shows the Email row next to the form and the footer shows the address |
| 14 | Supabase Auth: Site URL `https://aipitchandbeyond.com/`, Redirect URLs `https://aipitchandbeyond.com/**`, `https://www.aipitchandbeyond.com/**`, `https://ai-pitchandbeyond.pages.dev/**` (own domains only) | Verified | Read back through the Management API |
| 15 | Supabase Auth: custom SMTP through Resend (`smtp.resend.com:465`, user `resend`, separate sending-only key "Supabase Auth SMTP", sender `hello@aipitchandbeyond.com`) | Done, not verified | Settings read back through the Management API; a real auth email is sent during the end-to-end tests |
| 16 | Stripe test mode: secret key, webhook endpoint (13 events), webhook secret, Customer Portal | Owner + Claude | Not started; no Stripe secrets exist yet, so checkout is off |
| 17 | GitHub ruleset "Protect main" (default branch): no deletion, no force push, pull request required (0 approvals), required checks `database`, `functions`, `browser` (GitHub Actions) | Verified | `GET /repos/…/rules/branches/main` lists the rules; created by the owner (the session's GitHub access cannot write rulesets) |
| 18 | Controlled end-to-end tests (test accounts, Stripe test cards, test inbox only) | Open | Needs 14–16 |
| 19 | Delete temporary setup credentials: Supabase access token, Resend key "Claude setup - delete after setup" | Owner | At the very end |

## 2. Unresolved audit findings (from the 4 December audit)

Findings S1–S3, S6–S8, S10, S11, S14, S16 and parts of S12/S13 were fixed in Phase A. These remain:

| ID | Severity | What remains | Why it does not block a safe deployment | Planned |
|---|---|---|---|---|
| S4 | Medium | MFA admins can write `events`, `ticket_types`, `cities`, `platform_settings`, `profiles` directly through REST (`FOR ALL` policies), bypassing the audited RPCs; any admin can grant `city_manager` | Only MFA-verified admins can do it; today there is one admin (the owner). No anonymous or member path | Phase C (RPC-only writes, audit triggers, super-admin-only grants) |
| S5 | Medium (needs check) | The rate-limit IP uses `cf-connecting-ip`, falling back to the first `x-forwarded-for` value | Supabase's edge is behind Cloudflare, which sets `cf-connecting-ip`, so the fallback should not be used; even if spoofed, the effect is weaker rate limiting on forms, not access to data. Turnstile (S9) adds a second layer | Confirm the header on a deployed function; drop the fallback |
| S9 | Low | Turnstile is not configured | Forms still have the honeypot, server validation and rate limits that fail closed | Owner: free Cloudflare widget (runbook §1.7) |
| S12 (rest) | Low | City managers can read presenter payment tokens | No city managers exist yet; tokens only open a test-mode payment page for a presenter booking | Phase C (column-level grants) |
| S13 (rest) | Low | `vip-checkout` doesn't check the `vip_set_customer` result | Only affects linking the Stripe customer before checkout; the signed webhook still decides access | Small fix with Phase B |
| S15 | Low | Hardening extras: auth tokens in `localStorage` (library default), `*.supabase.co` wildcard in the CSP, no COOP header, moderation note visible to the member, LinkedIn-URL uniqueness oracle | Defence-in-depth items; CSP already blocks inline scripts and styles, `esc()` is used for all dynamic HTML | Phase C |
| — | Low | `vip_cancel:<subscription>` is used as the dedupe key for both "will end at period end" and "ended now", so the second email is skipped when both happen | The first email already tells the member when access ends; no access or billing effect | Small fix with Phase B |

None of these is Critical or High, none exposes data to anonymous visitors or ordinary members, and none affects
payments (which stay in test mode). They do not prevent a safe deployment.

## 3. What will never be done automatically
- Live payments (`ALLOW_LIVE_PAYMENTS` stays unset; the code refuses live keys).
- Opening ticket sales on real events, or emailing waitlists or customers.
- Upgrading any plan (Supabase, Resend, Cloudflare, GitHub).
