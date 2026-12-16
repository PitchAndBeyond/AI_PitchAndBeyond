-- Scheduled jobs (payments & check-in stage, plus operations from Phase A). Run once in Supabase → SQL Editor, AFTER:
--   1. all migrations are applied (done automatically by the GitHub integration on merge to main), and
--   2. pg_cron and pg_net are enabled (Database → Extensions).
-- Safe to re-run: cron.schedule() with an existing job name updates that job.
-- BEFORE running this file, store the email job's secret in Supabase Vault (once), in its own query:
--   select vault.create_secret('PASTE-THE-SAME-VALUE-AS-THE-EMAIL_CRON_SECRET-FUNCTION-SECRET', 'email_cron_secret');
-- (The value never goes in this repository.)

-- Every minute: send queued emails (calls the send-emails Edge Function with the secret from Vault).
select cron.schedule('send-emails', '* * * * *', $$
  select net.http_post(
    url     := 'https://dattdlihrzfntmuqtjgx.supabase.co/functions/v1/send-emails',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'email_cron_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
$$);

-- Every 5 minutes: mark lapsed 30-minute checkout holds as expired (seat counting already ignores them by time).
select cron.schedule('release-reservations', '*/5 * * * *', $$ select public.release_expired_reservations(); $$);

-- Hourly: presenter payment reminder (once, 48h before the deadline) and expiry after the deadline.
select cron.schedule('presenter-payments', '7 * * * *', $$ select public.presenter_payment_jobs(); $$);

-- Hourly: 24-hour event reminders with the ticket link (only events with a confirmed date; once per ticket).
select cron.schedule('event-reminders', '17 * * * *', $$ select public.queue_event_reminders(); $$);

-- Hourly: VIP membership emails (reminders ~30/7/1 days before the complimentary period ends; one expiry notice).
-- Access itself never depends on this job: it's computed from the date on every request.
select cron.schedule('vip-membership', '27 * * * *', $$ select public.vip_membership_jobs(); $$);

-- ---------- Operations (Phase A, migration 31) ----------
-- Hourly: operations check. Emails the address set in Admin → Operations (at most once a day for the same problems).
select cron.schedule('ops-health-check', '41 * * * *', $$ select public.ops_alert_job(); $$);

-- Daily 08:20 UTC: dated events that ended more than 6 hours ago become "completed" (sales closed). Undated events
-- are never touched; Admin → Operations lists them instead.
select cron.schedule('complete-events', '20 8 * * *', $$ select public.complete_past_events(); $$);

-- Daily 08:35 UTC: retention. Removes old rate-limit rows and processed Stripe events (180 days), removes the
-- contents (ticket links, names) of sent emails after 30 days and failed ones after 90, trims job history to 14 days.
select cron.schedule('retention', '35 8 * * *', $$ select public.purge_operational_data(); $$);

-- ---------- Affiliate program (migration 37) ----------
-- Daily 08:50 UTC (after complete-events): pending commissions become available once the event is completed and the
-- hold period (30 days) has passed; one optional digest email per affiliate. Also deletes referral-visit IP hashes
-- after 30 days and referral tokens a day after they expire. Safe to run more than once a day.
select cron.schedule('affiliate-jobs', '50 8 * * *', $$ select public.affiliate_jobs(); $$);

-- Check: select jobname, schedule, active from cron.job order by jobname;
-- Recent runs: select jobname, status, return_message, start_time from cron.job_run_details d
--              join cron.job j using (jobid) order by start_time desc limit 20;
