-- Phase A (migration 31): email quota and deferral, admin outbox, operations health and alerts, event completion,
-- refunds owed, disputes, VIP invoice refunds, retention, and the privacy fixes (member photos, city assignment).
-- Negative tests: anonymous, standard member, city manager, admin without MFA.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000e1','ops.admin@test.dev', now()),
 ('00000000-0000-0000-0000-0000000000e2','ops.member@test.dev', now()),
 ('00000000-0000-0000-0000-0000000000e3','ops.manager@test.dev', now()),
 ('00000000-0000-0000-0000-0000000000e4','photo.viewer@test.dev', now()),
 ('00000000-0000-0000-0000-0000000000e5','photo.owner@test.dev', now());
insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-0000000000e1', 'admin');
insert into user_roles(user_id, role, city_id) select '00000000-0000-0000-0000-0000000000e3', 'city_manager', id from cities where slug = 'boston';

-- Start from a quiet outbox: earlier test files leave queued emails behind.
update email_outbox set status = 'cancelled' where status in ('pending','sending');
update email_outbox set sent_at = now() - interval '40 days' where status = 'sent';

-- O1 nobody but an MFA admin reaches the admin functions; service-only functions are closed to every API role
select pg_temp.as_user(''); set role anon;
do $$ begin
  begin perform admin_ops_health(); raise exception 'O1a anon health'; exception when insufficient_privilege then null; end;
  begin perform ops_health(); raise exception 'O1b anon ops_health'; exception when insufficient_privilege then null; end;
  begin perform admin_email_outbox(); raise exception 'O1c anon outbox'; exception when insufficient_privilege then null; end;
  begin perform count(*) from payment_disputes; exception when insufficient_privilege then null; end;
  assert not exists (select 1 from platform_settings where key in ('usage_limits','ops_alerts','email_worker')), 'O1d anon reads private settings';
end $$;
reset role;
do $$ declare u text; f text; begin
  foreach u in array array['00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000e1'] loop
    -- member, city manager (with MFA), and the admin WITHOUT MFA
    perform pg_temp.as_user(u, case when u like '%e1' then 'aal1' else 'aal2' end);
    set local role authenticated;
    foreach f in array array['admin_ops_health()','admin_email_outbox()','admin_email_action(''retry'', array[gen_random_uuid()])',
                             'admin_refunds_due()','admin_set_ops_settings(''x@y.dev'', true, ''{}'')'] loop
      begin execute 'select ' || f; raise exception 'O1e % called %', u, f; exception when insufficient_privilege then null; end;
    end loop;
    foreach f in array array['ops_health()','ops_alert_job()','complete_past_events()','purge_operational_data()',
                             'record_dispute(''dp_x'',null,null,1,''usd'',null,''needs_response'',false)',
                             'mark_email_deferred(gen_random_uuid(), now(), ''x'')','email_worker_heartbeat(''{}'')',
                             'vip_user_deleted(gen_random_uuid())','vip_record_invoice_refund(''in_x'', 1)','email_quota_remaining()'] loop
      begin execute 'select ' || f; raise exception 'O1f % called %', u, f; exception when insufficient_privilege then null; end;
    end loop;
    assert (select count(*) from payment_disputes) = 0, 'O1g dispute rows visible';
    begin perform payload from email_outbox limit 1; raise exception 'O1h payload readable'; exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
reset role;

-- O2 quota: emails beyond the daily limit wait (no attempt used); ticket emails are claimed first
update platform_settings set value = value || '{"email_daily": 2}' where key = 'usage_limits';
do $$ declare c int; begin
  perform enqueue_email('ops:wl:1', 'a@ops.dev', 'waitlist_confirmation', '{}');
  perform enqueue_email('ops:wl:2', 'b@ops.dev', 'waitlist_confirmation', '{}');
  perform enqueue_email('ops:tk:1', 'c@ops.dev', 'ticket_confirmation', '{}');
  assert email_quota_remaining() = 2, 'O2a quota 2';
  assert (select array_agg(template order by template) from claim_emails(20)) = array['ticket_confirmation','waitlist_confirmation'], 'O2b ticket first, two claimed';
  assert email_quota_remaining() = 0, 'O2c in-flight emails count';
  update email_outbox set status = 'sent', sent_at = now() where status = 'sending';
  select count(*) into c from claim_emails(20);
  assert c = 0, 'O2d nothing claimed over the limit';
  assert (select attempts from email_outbox where dedupe_key = 'ops:wl:2') = 0, 'O2e waiting email used no attempt';
end $$;
update platform_settings set value = value || '{"email_daily": 100}' where key = 'usage_limits';

-- O3 deferral (Resend quota/rate limit): back to pending, attempt given back, next try in the future
do $$ declare i uuid; begin
  select id into i from claim_emails(1);
  assert i = (select id from email_outbox where dedupe_key = 'ops:wl:2'), 'O3a claimed';
  perform mark_email_deferred(i, now() + interval '3 hours', 'HTTP 429 daily_quota_exceeded');
  assert (select status = 'pending' and attempts = 0 and next_attempt_at > now() + interval '2 hours' from email_outbox where id = i), 'O3b deferred';
end $$;

-- O4 admin delivery log: paged list without payloads, retry/cancel rules, audit
do $$ declare i uuid; begin
  perform enqueue_email('ops:fail:1', 'd@ops.dev', 'waitlist_confirmation', '{"name":"D"}');
  update email_outbox set status = 'failed', attempts = 6, last_error = 'HTTP 422' where dedupe_key = 'ops:fail:1';
  perform enqueue_email('ops:old:1', 'e@ops.dev', 'waitlist_confirmation', '{"_scrubbed":true}');
  update email_outbox set status = 'failed' where dedupe_key = 'ops:old:1';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'aal2'); set role authenticated;
do $$ declare r jsonb; n int; f uuid; begin
  r := admin_email_outbox('failed', 'ops.dev');
  assert (r->>'total')::int = 2 and not (r->'rows'->0 ? 'payload'), 'O4a failed list without payload ' || r::text;
  r := admin_email_outbox('attention', null, 1, 0);
  assert jsonb_array_length(r->'rows') = 1 and (r->>'total')::int >= 2, 'O4b paging';
  assert (admin_email_outbox(null, '%')->>'total')::int = 0, 'O4c search wildcard is literal';
  begin perform admin_email_outbox('bogus'); raise exception 'O4d bad filter'; exception when invalid_parameter_value then null; end;
  f := (select id from email_outbox where dedupe_key = 'ops:fail:1');
  n := admin_email_action('retry', array[f, (select id from email_outbox where dedupe_key = 'ops:old:1'),
                                        (select id from email_outbox where dedupe_key = 'ops:tk:1')]);
  assert n = 1, 'O4e only the failed, unscrubbed email is retried (sent and scrubbed are untouched)';
  assert (select status = 'pending' and attempts = 0 and send_generation = 1 from email_outbox where id = f), 'O4f retried with a new generation';
  assert admin_email_action('cancel', array[f]) = 1, 'O4g cancel';
  assert (select status from email_outbox where id = f) = 'cancelled', 'O4g2 cancelled';
  assert admin_email_action('cancel', array[(select id from email_outbox where dedupe_key = 'ops:tk:1')]) = 0, 'O4h sent email cannot be cancelled';
  begin perform admin_email_action('delete', array[f]); raise exception 'O4i unknown action'; exception when invalid_parameter_value then null; end;
  begin perform admin_email_action('retry', '{}'); raise exception 'O4j empty'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$ begin assert (select count(*) from audit_logs where action in ('email_retry','email_cancel')) >= 3, 'O4k audited'; end $$;

-- O5 health: real counts and issues; pg_cron missing is reported, not an error
update email_outbox set next_attempt_at = now() - interval '1 hour' where dedupe_key = 'ops:wl:2';
insert into stripe_webhook_events(id, type, last_error) values ('evt_ops_fail', 'checkout.session.completed', 'boom');
do $$ declare h jsonb; codes text; begin
  h := ops_health();
  select string_agg(i->>'code', ',' order by i->>'code') into codes from jsonb_array_elements(h->'issues') i;
  assert (h->'email'->>'overdue')::int = 1, 'O5a overdue email counted';
  assert codes like '%email_stalled%' and codes like '%webhook_failing%' and codes like '%cron_unavailable%', 'O5b issues ' || codes;
  assert (h->'cron'->>'available')::boolean = false, 'O5c no pg_cron in tests';
  assert (h->'usage'->>'db_bytes')::bigint > 0 and (h->'usage'->>'auth_users')::int > 0, 'O5d usage measured';
  assert h->'webhooks'->'recent_failures'->0->>'id' = 'evt_ops_fail', 'O5e failing webhook listed';
end $$;
-- a stand-in pg_cron: one job missing, one failing
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text, active boolean default true);
create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, return_message text,
  start_time timestamptz, end_time timestamptz);
insert into cron.job(jobname, schedule) select n, '* * * * *' from unnest(array['send-emails','release-reservations','presenter-payments',
  'event-reminders','vip-membership','ops-health-check','complete-events']) n;
insert into cron.job_run_details(jobid, status, return_message, start_time, end_time)
  select jobid, 'failed', 'ERROR: boom', now() - interval '5 minutes', now() - interval '5 minutes' from cron.job where jobname = 'event-reminders';
insert into cron.job_run_details(jobid, status, start_time, end_time)
  select jobid, 'succeeded', now() - interval '40 days', now() - interval '40 days' from cron.job where jobname = 'send-emails';
do $$ declare h jsonb; begin
  h := ops_cron_status();
  assert (h->>'available')::boolean and jsonb_array_length(h->'jobs') = 8, 'O5f eight expected jobs ' || h::text;
  assert (select j->>'scheduled' from jsonb_array_elements(h->'jobs') j where j->>'name' = 'retention') = 'false', 'O5g retention missing';
  assert (select (j->>'failures_24h')::int from jsonb_array_elements(h->'jobs') j where j->>'name' = 'event-reminders') = 1, 'O5h failure counted';
  h := ops_health();
  assert exists (select 1 from jsonb_array_elements(h->'issues') i where i->>'code' = 'cron_missing' and i->>'text' like '%retention%'), 'O5i missing reported';
  assert exists (select 1 from jsonb_array_elements(h->'issues') i where i->>'code' = 'cron_failing' and i->>'text' like '%event-reminders%'), 'O5j failing reported';
end $$;

-- O6 alerts: only to the configured address, once per set of issues per day; settings validated and audited
do $$ begin assert not (ops_alert_job()->>'queued')::boolean, 'O6a no address, nothing queued'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'aal2'); set role authenticated;
do $$ declare lim jsonb := '{"email_daily":100,"email_monthly":3000,"db_mb":500,"storage_mb":1024,"auth_users":50000,"edge_calls_monthly":500000}'; begin
  begin perform admin_set_ops_settings('not-an-email', true, lim); raise exception 'O6b bad email'; exception when invalid_parameter_value then null; end;
  begin perform admin_set_ops_settings('ops@aipb.test', true, lim - 'db_mb'); raise exception 'O6c missing limit'; exception when invalid_parameter_value then null; end;
  begin perform admin_set_ops_settings('ops@aipb.test', true, lim || '{"email_daily":0}'); raise exception 'O6d zero limit'; exception when invalid_parameter_value then null; end;
  perform admin_set_ops_settings(' Ops@AIPB.test ', true, lim);
  assert (admin_ops_health()->'settings'->'alerts'->>'email') = 'ops@aipb.test', 'O6e saved, normalised';
end $$;
reset role;
do $$ begin
  assert (ops_alert_job()->>'queued')::boolean, 'O6f alert queued';
  assert not (ops_alert_job()->>'queued')::boolean, 'O6g same issues, same day: not again';
  assert (select count(*) from email_outbox where template = 'ops_alert' and to_email = 'ops@aipb.test') = 1, 'O6h one alert';
  assert (select jsonb_array_length(payload->'issues') from email_outbox where template = 'ops_alert') > 0, 'O6i issues in payload';
  assert exists (select 1 from audit_logs where action = 'ops_settings'), 'O6j settings audited';
end $$;
update platform_settings set value = value || '{"enabled": false}' where key = 'ops_alerts';
delete from email_outbox where template = 'ops_alert';
do $$ begin assert not (ops_alert_job()->>'queued')::boolean, 'O6k alerts switched off'; end $$;
drop schema cron cascade;

-- O7 event completion: dated past events only, once
do $$ declare past uuid; undated uuid; n int; begin
  insert into events(city_id, slug, event_type, theme, planned_month) select id, 'ops-past', 'AI Pitch Night', 'Ops past', '2026-11-01'
    from cities where slug = 'boston' returning id into past;
  insert into events(city_id, slug, event_type, theme, planned_month) select id, 'ops-undated', 'AI Pitch Night', 'Ops undated', '2026-01-01'
    from cities where slug = 'boston' returning id into undated;
  update events set starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '3 hours' where id = past;
  update events set status = 'planned' where id = undated;
  n := complete_past_events();
  assert n = 1, 'O7a one event completed, got ' || n;
  assert (select status = 'completed' and registration_status = 'closed' from events where id = past), 'O7b completed + closed';
  assert (select status from events where id = undated) = 'planned', 'O7c undated past event untouched';
  assert complete_past_events() = 0, 'O7d idempotent';
  assert exists (select 1 from audit_logs where action = 'event_completed_auto' and entity_id = past::text), 'O7e audited';
  assert (ops_health()->'events'->>'undated_past')::int >= 1, 'O7f undated past event reported';
end $$;

-- O8 refunds owed for a cancelled event, until Stripe's refund is recorded
do $$ declare ev uuid; p uuid; begin
  insert into events(city_id, slug, event_type, theme, planned_month) select id, 'ops-cancelled', 'AI Pitch Night', 'Ops cancelled', '2026-10-01'
    from cities where slug = 'boston' returning id into ev;
  insert into payments(event_id, kind, stripe_session_id, stripe_payment_intent_id, email, list_price_cents, amount_total_cents, status, paid_at)
  values (ev, 'ticket', 'cs_ops_refund_1', 'pi_ops_refund_1', 'owed@ops.dev', 2900, 2900, 'paid', now()) returning id into p;
  update events set status = 'cancelled', registration_status = 'closed' where id = ev;
  perform set_config('ops.ev', ev::text, false);
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'aal2'); set role authenticated;
do $$ begin
  assert (select count(*) from admin_refunds_due(current_setting('ops.ev')::uuid)) = 1, 'O8a refund owed listed';
  assert (select amount_due_cents from admin_refunds_due() where stripe_payment_intent_id = 'pi_ops_refund_1') = 2900, 'O8b amount';
end $$;
reset role;
do $$ begin assert (ops_health()->'payments'->>'refunds_owed')::int >= 1, 'O8c health counts it'; end $$;
update payments set refunded_cents = 2900, status = 'refunded' where stripe_payment_intent_id = 'pi_ops_refund_1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'aal2'); set role authenticated;
do $$ begin
  assert not exists (select 1 from admin_refunds_due() where stripe_payment_intent_id = 'pi_ops_refund_1'), 'O8d refunded payment leaves the list';
end $$;
reset role;

-- O9 disputes: linked to the payment, updated in place, closed when won/lost; admin-only reading
do $$ declare r jsonb; begin
  r := record_dispute('dp_ops_1', 'ch_1', 'pi_ops_refund_1', 2900, 'usd', 'fraudulent', 'needs_response', false);
  assert r->>'result' = 'recorded' and r->>'linked' = 'payment', 'O9a recorded ' || r::text;
  assert (ops_health()->'payments'->>'disputes_open')::int = 1, 'O9b open dispute counted';
  r := record_dispute('dp_ops_1', 'ch_1', 'pi_ops_refund_1', 2900, 'usd', null, 'won', false);
  assert r->>'result' = 'updated' and (select count(*) from payment_disputes where stripe_dispute_id = 'dp_ops_1') = 1, 'O9c idempotent';
  assert (select closed_at is not null and reason = 'fraudulent' from payment_disputes where stripe_dispute_id = 'dp_ops_1'), 'O9d closed, reason kept';
  assert (ops_health()->'payments'->>'disputes_open')::int = 0, 'O9e no longer open';
  begin perform record_dispute('xx_bad', null, null, 1, 'usd', null, 'needs_response', false); raise exception 'O9f bad id';
  exception when check_violation then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'aal2'); set role authenticated;
do $$ begin assert (select count(*) from payment_disputes) = 1, 'O9g admin reads disputes'; end $$;
reset role;

-- O10 VIP invoice refunds and deleted members
do $$ declare r jsonb; begin
  insert into membership_invoices(user_id, stripe_invoice_id, amount_paid_cents, status) values (null, 'in_ops_1', 499, 'paid');
  r := vip_record_invoice_refund('in_ops_1', 499);
  assert r->>'result' = 'recorded' and (select refunded_cents from membership_invoices where stripe_invoice_id = 'in_ops_1') = 499, 'O10a refund recorded';
  assert vip_record_invoice_refund('in_ops_1', 999)->>'result' = 'recorded'
     and (select refunded_cents from membership_invoices where stripe_invoice_id = 'in_ops_1') = 499, 'O10b never above the amount paid';
  assert vip_record_invoice_refund('in_unknown', 100)->>'result' = 'unknown', 'O10c unknown invoice';
  assert vip_user_deleted(gen_random_uuid()) and not vip_user_deleted('00000000-0000-0000-0000-0000000000e2') and not vip_user_deleted(null), 'O10d deleted member';
end $$;

-- O11 retention: old rate limits and webhooks removed, old payloads (ticket links) scrubbed, recent ones kept
do $$ declare r jsonb; begin
  insert into rate_limits(bucket, window_start) values ('ops:old', now() - interval '3 days'), ('ops:new', now());
  insert into stripe_webhook_events(id, type, processed_at, received_at) values ('evt_ops_old', 'x', now() - interval '200 days', now() - interval '200 days');
  perform enqueue_email('ops:old:sent', 'f@ops.dev', 'ticket_confirmation', '{"ticket_path":"/ticket.html?t=secret"}');
  update email_outbox set status = 'sent', sent_at = now() - interval '40 days', created_at = now() - interval '41 days' where dedupe_key = 'ops:old:sent';
  r := purge_operational_data();
  assert not exists (select 1 from rate_limits where bucket = 'ops:old') and exists (select 1 from rate_limits where bucket = 'ops:new'), 'O11a rate limits';
  assert not exists (select 1 from stripe_webhook_events where id = 'evt_ops_old') and exists (select 1 from stripe_webhook_events where id = 'evt_ops_fail'), 'O11b webhooks';
  assert (select payload from email_outbox where dedupe_key = 'ops:old:sent') = '{"_scrubbed": true}', 'O11c payload scrubbed';
  assert (r->>'cron_history')::int = 0, 'O11d no pg_cron, nothing to do';
end $$;

-- O12 city assignment: unassigned records are admin-only; applications follow their event's city
do $$ declare ny uuid := (select id from cities where slug = 'new-york'); r uuid; begin
  insert into contact_messages(name, email, topic, message, city_id)
  values ('Nia', 'nia@ops.dev', 'general', 'Hi', (select id from cities where slug = 'boston')) returning id into r;
  assert (select city_id from contact_messages where id = r) is null, 'O12a contact never gets a city';
  insert into partner_inquiries(name, company, email, partnership_interest, contributions)
  values ('Spo', 'Spo Co', 'spo@ops.dev', 'founding_venue', '{venue}') returning id into r;
  assert (select city_id from partner_inquiries where id = r) is null, 'O12b sponsor inquiry has no city';
  insert into investor_interests(name, email, organization, category, investor_confirmed) values ('Ina', 'ina@ops.dev', 'Ina Fund', 'angel', true) returning id into r;
  assert (select city_id from investor_interests where id = r) is null, 'O12c no event, no city';
  begin insert into vip_interest(name, email) values ('V', 'dup@ops.dev'), ('V2', 'DUP@ops.dev'); raise exception 'O12d duplicate VIP interest';
  exception when unique_violation then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3', 'aal2'); set role authenticated;
do $$ begin
  assert not exists (select 1 from contact_messages where email = 'nia@ops.dev'), 'O12e Boston manager reads unassigned contact';
  assert not exists (select 1 from partner_inquiries where email = 'spo@ops.dev'), 'O12f Boston manager reads sponsor inquiry';
  assert not exists (select 1 from investor_interests where email = 'ina@ops.dev'), 'O12g Boston manager reads unassigned investor';
end $$;
reset role;

-- O13 member photos: a listed member sees a listed member's photo, but not once that member is hidden
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4'); set role authenticated;
select vip_join('Vera Viewer', 'https://www.linkedin.com/in/vera-viewer-ops', '{investors}', '{mentorship}', null, true, 'Founder');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5'); set role authenticated;
select vip_join('Otto Owner', 'https://www.linkedin.com/in/otto-owner-ops', '{customers}', '{investment}', null, true, 'Builder');
reset role;
insert into storage.objects(bucket_id, name, owner)
select 'member-photos', public_id || '/photo-1.webp', user_id from member_profiles where user_id = '00000000-0000-0000-0000-0000000000e5';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4', 'aal1'); set role authenticated;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'member-photos' and owner = '00000000-0000-0000-0000-0000000000e5') = 1, 'O13a listed member visible';
end $$;
reset role;
update member_profiles set hidden_by_admin = true where user_id = '00000000-0000-0000-0000-0000000000e5';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4', 'aal1'); set role authenticated;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'member-photos' and owner = '00000000-0000-0000-0000-0000000000e5') = 0, 'O13b hidden member photo readable';
end $$;
reset role;
update member_profiles set hidden_by_admin = false, show_photo = false where user_id = '00000000-0000-0000-0000-0000000000e5';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4', 'aal1'); set role authenticated;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'member-photos' and owner = '00000000-0000-0000-0000-0000000000e5') = 0, 'O13c photo switched off still readable';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e5', 'aal1'); set role authenticated;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'member-photos' and owner = '00000000-0000-0000-0000-0000000000e5') = 1, 'O13d owner still reads own photo';
end $$;
reset role;
delete from storage.objects where bucket_id = 'member-photos' and owner = '00000000-0000-0000-0000-0000000000e5';

-- O14 default_staff_expiry no longer callable by signed-in users (it revealed unpublished dates)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2', 'aal2'); set role authenticated;
do $$ begin
  begin perform default_staff_expiry((select id from events limit 1)); raise exception 'O14 member called default_staff_expiry';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update email_outbox set status = 'cancelled' where dedupe_key like 'ops:%' and status in ('pending','sending');
-- leave the shared test database as later files expect it
delete from member_profiles where user_id in ('00000000-0000-0000-0000-0000000000e4','00000000-0000-0000-0000-0000000000e5');
delete from vip_memberships where user_id in ('00000000-0000-0000-0000-0000000000e4','00000000-0000-0000-0000-0000000000e5');
delete from payments where stripe_payment_intent_id = 'pi_ops_refund_1';
delete from payment_disputes; delete from membership_invoices where stripe_invoice_id = 'in_ops_1';
delete from events where slug in ('ops-past','ops-undated','ops-cancelled');
select 'ALL OPERATIONS HEALTH TESTS PASSED' as result;
