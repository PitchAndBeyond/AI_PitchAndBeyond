-- Scheduled jobs for the payments & check-in stage. Run once in Supabase → SQL Editor, AFTER:
--   1. all migrations are applied (npx supabase db push), and
--   2. pg_cron and pg_net are enabled (Database → Extensions).
-- Safe to re-run: cron.schedule() with an existing job name updates that job.
-- The email sender job (send-emails, every minute) is set up separately: DEPLOYMENT.md step 11.

-- Every 5 minutes: mark lapsed 15-minute checkout holds as expired (seat counting already ignores them by time).
select cron.schedule('release-reservations', '*/5 * * * *', $$ select public.release_expired_reservations(); $$);

-- Hourly: presenter payment reminder (once, 48h before the deadline) and expiry after the deadline.
select cron.schedule('presenter-payments', '7 * * * *', $$ select public.presenter_payment_jobs(); $$);

-- Hourly: 24-hour event reminders with the ticket link (only events with a confirmed date; once per ticket).
select cron.schedule('event-reminders', '17 * * * *', $$ select public.queue_event_reminders(); $$);

-- Check: select jobname, schedule, active from cron.job order by jobname;
-- Recent runs: select jobname, status, return_message, start_time from cron.job_run_details d
--              join cron.job j using (jobid) order by start_time desc limit 20;
