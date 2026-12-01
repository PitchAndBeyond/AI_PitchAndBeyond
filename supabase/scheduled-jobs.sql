-- Scheduled jobs for the payments & check-in stage. Run once in Supabase → SQL Editor, AFTER:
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

-- Check: select jobname, schedule, active from cron.job order by jobname;
-- Recent runs: select jobname, status, return_message, start_time from cron.job_run_details d
--              join cron.job j using (jobid) order by start_time desc limit 20;
