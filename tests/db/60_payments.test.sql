-- Stripe webhook bookkeeping: confirmation, duplicates, late payments, async, expiry, refunds, permissions.
\set ON_ERROR_STOP 1
update events set starts_at = now() + interval '40 days', venue_name = 'Hall', venue_commercial_ok = true,
  capacity = 2, logistics_published = true, registration_status = 'open' where slug = '2027-03-the-one-person-startup';
create temp table p as select e.id ev, (select id from ticket_types where event_id = e.id and kind = 'general') ga
  from events e where slug = '2027-03-the-one-person-startup';

-- helper: reserve + attach a session, return the session id
create function pg_temp.buy(sess text) returns text language plpgsql as $$
declare r jsonb; begin
  r := reserve_ticket((select ev from p), (select ga from p));
  if not (r->>'ok')::bool then raise exception 'reserve failed: %', r; end if;
  perform attach_checkout_session((r->>'reservation_id')::uuid, sess);
  return sess;
end $$;
create function pg_temp.pay(sess text, name text default 'Pat Buyer', email text default 'pat@test.dev', amt int default 2900) returns jsonb
language sql as $$ select confirm_checkout(sess, 'pi_' || sess, 'ch_' || sess, amt, 2900 - amt, 120, 'usd', email, name) $$;

-- W1 webhook event log: duplicate deliveries ignored, failed processing retried
do $$ begin
  assert webhook_begin('evt_1', 'checkout.session.completed'), 'W1a first delivery processed';
  perform webhook_finish('evt_1');
  assert not webhook_begin('evt_1', 'checkout.session.completed'), 'W1b duplicate delivery processed';
  assert webhook_begin('evt_2', 'charge.refunded'), 'W1c';
  perform webhook_finish('evt_2', 'payment not found yet');
  assert webhook_begin('evt_2', 'charge.refunded'), 'W1d failed event not retried';
  assert (select attempts from stripe_webhook_events where id = 'evt_2') = 2, 'W1e attempts';
end $$;

-- W2 on-time payment: one ticket, one email, buyer-entered name, DB amounts; duplicate confirm is a no-op
do $$ declare r jsonb; t record; begin
  perform pg_temp.buy('cs_test_ok');
  assert checkout_status('cs_test_ok')->>'status' = 'pending', 'W2a pending before webhook';
  r := pg_temp.pay('cs_test_ok', '  Pat <b>Buyer</b>  ');
  assert r->>'result' = 'confirmed', 'W2b ' || r::text;
  select * into t from tickets where id = (r->>'ticket_id')::uuid;
  assert t.status = 'valid' and t.kind = 'general' and t.source = 'paid' and t.attendee_name = 'Pat <b>Buyer</b>', 'W2c ticket';
  assert (select status from payments where stripe_session_id = 'cs_test_ok') = 'paid', 'W2d payment paid';
  assert (select status from ticket_reservations where id = t.reservation_id) = 'converted', 'W2e reservation converted';
  r := pg_temp.pay('cs_test_ok');
  assert r->>'result' = 'already', 'W2f duplicate confirm: ' || r::text;
  assert (select count(*) from tickets where payment_id = t.payment_id) = 1, 'W2g one ticket';
  assert (select count(*) from email_outbox where dedupe_key = 'ticket:' || t.id and template = 'ticket_confirmation') = 1, 'W2h one email';
  assert (select payload->>'ticket_path' from email_outbox where dedupe_key = 'ticket:' || t.id) = '/ticket.html?t=' || t.token, 'W2i link';
  assert checkout_status('cs_test_ok')->>'status' = 'confirmed' and checkout_status('cs_test_ok')->>'email' = 'p•••@test.dev', 'W2j status (email masked, migration 31)';
  assert confirm_checkout('cs_test_never_created', null, null, 1, 0, 0, 'usd', 'x@x.dev', 'X')->>'result' = 'unknown', 'W2k unknown session';
end $$;

-- W3 late payment, seat still free → confirmed
do $$ declare r jsonb; begin
  perform pg_temp.buy('cs_test_late_ok');
  update ticket_reservations set expires_at = now() - interval '1 minute'
    where id = (select reservation_id from payments where stripe_session_id = 'cs_test_late_ok');
  perform release_expired_reservations();
  r := pg_temp.pay('cs_test_late_ok', 'Lee', 'lee@test.dev');
  assert r->>'result' = 'confirmed' and (r->>'late')::bool, 'W3 late with free seat: ' || r::text;
end $$;
-- Event is now full (2 of 2).

-- W4 late payment, seat gone → refund required, no ticket; buyer emailed once; later charge.refunded sends nothing more
do $$ declare r jsonb; begin
  update events set capacity = 3 where id = (select ev from p);
  perform pg_temp.buy('cs_test_late_full');                                   -- takes seat 3
  update ticket_reservations set expires_at = now() - interval '1 minute'
    where id = (select reservation_id from payments where stripe_session_id = 'cs_test_late_full');
  perform pg_temp.buy('cs_test_other');                                       -- someone else takes the freed seat
  r := pg_temp.pay('cs_test_late_full', 'Max', 'max@test.dev');
  assert r->>'result' = 'refund_required' and r->>'reason' = 'sold_out', 'W4a ' || r::text;
  assert not exists (select 1 from tickets where email = 'max@test.dev'), 'W4b ticket issued while sold out';
  assert (select status from payments where stripe_session_id = 'cs_test_late_full') = 'refund_pending', 'W4c refund pending';
  assert pg_temp.pay('cs_test_late_full')->>'result' = 'already_refunded', 'W4d retry after refund decision';
  perform record_auto_refund('cs_test_late_full', 're_1');
  perform record_auto_refund('cs_test_late_full', 're_1');
  assert (select count(*) from email_outbox where template = 'late_payment_refund' and to_email = 'max@test.dev') = 1, 'W4e one notice';
  r := record_refund('pi_cs_test_late_full', 'ch_cs_test_late_full', 2900);
  assert r->>'result' = 'recorded', 'W4f ' || r::text;
  assert (select status from payments where stripe_session_id = 'cs_test_late_full') = 'refunded', 'W4g refunded';
  assert (select count(*) from email_outbox where template = 'ticket_cancelled' and to_email = 'max@test.dev') = 0, 'W4h extra email';
  assert seats_taken((select ev from p)) = 3, 'W4i seats: 2 tickets + 1 hold';
end $$;

-- W5 async payment: processing keeps the seat past the hold; failure releases it; success confirms
do $$ declare r jsonb; begin
  update events set capacity = 10 where id = (select ev from p);
  perform pg_temp.buy('cs_test_async');
  r := mark_checkout_processing('cs_test_async', 'pi_cs_test_async', 'ach@test.dev');
  assert r->>'result' = 'holding', 'W5a ' || r::text;
  assert checkout_status('cs_test_async')->>'status' = 'processing', 'W5b processing';
  update ticket_reservations set expires_at = now() - interval '1 hour'
    where id = (select reservation_id from payments where stripe_session_id = 'cs_test_async');
  assert (select status from ticket_reservations where id = (select reservation_id from payments where stripe_session_id = 'cs_test_async')) = 'awaiting_payment', 'W5c';
  assert seats_taken((select ev from p)) = 4, 'W5d awaiting payment still counts';
  r := pg_temp.pay('cs_test_async', 'Ash', 'ach@test.dev');
  assert r->>'result' = 'confirmed' and not (r->>'late')::bool, 'W5e async success: ' || r::text;

  perform pg_temp.buy('cs_test_async_fail');
  perform mark_checkout_processing('cs_test_async_fail', 'pi_af', 'af@test.dev');
  assert fail_checkout('cs_test_async_fail', 'failed')->>'result' = 'recorded', 'W5f';
  assert (select status from ticket_reservations where id = (select reservation_id from payments where stripe_session_id = 'cs_test_async_fail')) = 'released', 'W5g released';
  assert checkout_status('cs_test_async_fail')->>'status' = 'failed', 'W5h failed status';
end $$;

-- W6 checkout.session.expired releases the hold; a duplicate is harmless
do $$ begin
  perform pg_temp.buy('cs_test_exp');
  assert fail_checkout('cs_test_exp', 'expired')->>'result' = 'recorded', 'W6a';
  assert fail_checkout('cs_test_exp', 'expired')->>'result' = 'already', 'W6b duplicate';
  assert (select status from payments where stripe_session_id = 'cs_test_exp') = 'expired', 'W6c';
end $$;

-- W7 dashboard refunds: partial keeps the ticket, full cancels it and emails once; out-of-order is reported
do $$ declare tid uuid := (select id from tickets where email = 'lee@test.dev'); r jsonb; begin
  assert record_refund('pi_cs_test_late_ok', 'ch_cs_test_late_ok', 1000)->>'result' = 'partial', 'W7a partial';
  assert (select status from tickets where id = tid) = 'valid', 'W7b partial keeps ticket';
  assert record_refund('pi_cs_test_late_ok', 'ch_cs_test_late_ok', 2900)->>'result' = 'ticket_cancelled', 'W7c full';
  assert (select status from tickets where id = tid) = 'refunded', 'W7d refunded';
  r := record_refund('pi_cs_test_late_ok', 'ch_cs_test_late_ok', 2900);
  assert r->>'result' = 'recorded', 'W7e duplicate refund event: ' || r::text;
  assert (select count(*) from email_outbox where template = 'ticket_cancelled' and to_email = 'lee@test.dev') = 1, 'W7f one email';
  assert (select payload->>'reason' from email_outbox where template = 'ticket_cancelled' and to_email = 'lee@test.dev') = 'refunded', 'W7g reason';
  assert record_refund('pi_not_ours_yet', 'ch_x', 100)->>'result' = 'unknown', 'W7h unknown → webhook retries';
end $$;

-- W8 100% promotion code: amount 0 still confirms
do $$ declare r jsonb; begin
  perform pg_temp.buy('cs_test_free');
  r := confirm_checkout('cs_test_free', null, null, 0, 2900, null, 'usd', 'free@test.dev', 'Fay');
  assert r->>'result' = 'confirmed', 'W8 ' || r::text;
  assert (select amount_total_cents from payments where stripe_session_id = 'cs_test_free') = 0, 'W8b amount';
end $$;

-- W9 release job
do $$ declare n int; begin
  perform pg_temp.buy('cs_test_rel');
  update ticket_reservations set expires_at = now() - interval '1 second'
    where id = (select reservation_id from payments where stripe_session_id = 'cs_test_rel');
  n := release_expired_reservations();
  assert n >= 1, 'W9a released';
  assert release_expired_reservations() = 0, 'W9b idempotent';
end $$;

-- W10 nobody but the service role can call webhook functions
set role anon;
do $$ begin
  begin perform confirm_checkout('cs_test_ok', null, null, 0, 0, 0, 'usd', 'x@x.dev', 'x'); raise exception 'W10a anon confirm';
        exception when insufficient_privilege then null; end;
  begin perform webhook_begin('evt_x', 'x'); raise exception 'W10b anon webhook_begin'; exception when insufficient_privilege then null; end;
  begin perform record_refund('pi', 'ch', 1); raise exception 'W10c anon refund'; exception when insufficient_privilege then null; end;
  assert (select count(*) from stripe_webhook_events) = 0, 'W10d anon reads webhook log';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform fail_checkout('cs_test_ok', 'expired'); raise exception 'W10e admin called fail_checkout';
        exception when insufficient_privilege then null; end;
  assert (select count(*) from stripe_webhook_events) >= 2, 'W10f admin reads webhook log';
  assert (select count(*) from payments) >= 5, 'W10g admin reads payments';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
select 'ALL PAYMENT WEBHOOK TESTS PASSED' as result;
