-- Admin event operations: details form validation, readiness checklist, open sales, waitlist email once,
-- complimentary tickets (count against capacity), resend, cancel event, collected revenue, reminders, permissions.
\set ON_ERROR_STOP 1
create temp table o as select
  (select id from events where slug='2027-05-ai-and-the-future-of-healthcare') may,
  (select id from events where slug='2027-01-ai-beyond-the-hype') jan,
  (select id from events where slug='2027-03-the-one-person-startup') mar;
grant select on o to anon, authenticated;
-- Stripe Tax performance location (migration 33): this file tests other readiness items, so give the event one.
select set_event_tax_location(may, 'taxloc_test0090', '{"country":"US"}', false, null) from o;
-- This file tests the "no general admission ticket type" checklist item: start the May event without ticket types
-- (migration 27 creates them for regular Pitch Nights); E3 adds one back.
delete from ticket_types where event_id = (select may from o);
insert into event_waitlist(event_id, name, email, category) select may, 'Wes', 'wes@test.dev', 'attendee' from o;
insert into event_waitlist(event_id, name, email, category) select may, 'Wyn', 'wyn@test.dev', 'founder' from o;

-- E1 standard user / city manager / anon can't run admin operations
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare f text; begin
  foreach f in array array[
    format('select admin_open_sales(%L)', (select may from o)),
    format('select admin_email_waitlist(%L)', (select may from o)),
    format('select admin_issue_comp_ticket(%L, %L, %L, %L)', (select may from o), 'X', 'x@x.dev', 'helper'),
    format('select admin_cancel_event(%L, %L)', (select may from o), 'x'),
    format('select admin_event_overview(%L)', (select may from o)),
    format('select admin_update_event_details(%L, null, null, null, null, false, null, null)', (select may from o)),
    format('select * from admin_event_attendees(%L)', (select may from o))] loop
    begin execute f; raise exception 'E1 city manager ran: %', f; exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role anon;
do $$ begin
  begin perform admin_event_list(); raise exception 'E1b anon'; exception when insufficient_privilege then null; end;
  begin perform queue_ticket_resend('x@x.dev'); raise exception 'E1c anon resend'; exception when insufficient_privilege then null; end;
end $$;
reset role;

set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';

-- E2 readiness checklist lists what's missing; open sales refuses until it's empty
do $$ declare m text[]; begin
  m := event_sales_readiness((select may from o));
  assert m @> array['Date and start time not set','Venue not set','Venue permission for paid events not confirmed',
                    'No general admission ticket type with a price'], 'E2a ' || m::text;
  assert not (m @> array['Capacity not set']), 'E2a2 capacity is optional: ' || m::text;
  begin perform admin_open_sales((select may from o)); raise exception 'E2b opened';
        exception when invalid_parameter_value then if sqlerrm not like '%Venue not set%' then raise; end if; end;
end $$;

-- E3 details form: server-side validation
do $$ declare r jsonb; begin
  begin perform admin_update_event_details((select may from o), 'next tuesday', null, 'Hall', null, true, 50, null); raise exception 'E3a';
        exception when invalid_parameter_value then null; end;
  begin perform admin_update_event_details((select may from o), '2027-02-30T18:00', null, 'Hall', null, true, 50, null); raise exception 'E3b';
        exception when invalid_parameter_value then null; end;
  begin perform admin_update_event_details((select may from o), '2020-05-20T18:00', null, 'Hall', null, true, 50, null); raise exception 'E3c past';
        exception when invalid_parameter_value then null; end;
  begin perform admin_update_event_details((select may from o), '2027-05-20T18:00', '2027-05-20T17:00', 'Hall', null, true, 50, null); raise exception 'E3d end<start';
        exception when invalid_parameter_value then null; end;
  begin perform admin_update_event_details((select may from o), '2027-05-20T18:00', null, 'Hall', null, true, 0, null); raise exception 'E3e capacity';
        exception when invalid_parameter_value then null; end;
  begin perform admin_update_event_details((select may from o), '2027-05-20T18:00', '2027-05-20T21:00', 'Hall', null, true, 50, '2027-05-21T10:00'); raise exception 'E3f sales end';
        exception when invalid_parameter_value then null; end;
  r := admin_update_event_details((select may from o), '2027-05-20T18:00', '2027-05-20T21:00', '  Test Hall ', '1 Main St, Boston', true, 50, '2027-05-20T17:00');
  assert r->'missing' = '["Date, time and venue not published", "No general admission ticket type with a price"]'::jsonb, 'E3g ' || r::text;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ declare e record; begin
  select * into e from events where id = (select may from o);
  assert e.starts_at = '2027-05-20 18:00 America/New_York'::timestamptz and e.venue_name = 'Test Hall' and e.time_label = '6:00–9:00 PM', 'E3h saved: ' || e.time_label;
  assert exists (select 1 from audit_logs where action = 'event_details' and entity_id = e.id::text), 'E3i audited';
  insert into ticket_types(event_id, name, kind, price_cents) values (e.id, 'General Admission', 'general', 4900) on conflict (event_id, name) do nothing;
  assert (select sales_end from ticket_types where event_id = e.id and kind = 'general') is null, 'E3j sales_end applies to existing types only';
end $$;

-- E4 open sales, email the waitlist once, capacity can't drop below sold
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare n int; begin
  begin perform admin_email_waitlist((select may from o)); raise exception 'E4a emailed before on sale';
        exception when invalid_parameter_value then null; end;
  perform admin_set_event_logistics_published((select may from o), true);
  perform admin_open_sales((select may from o));
  assert event_sales_state((select may from o)) = 'on_sale', 'E4b on sale';
  n := admin_email_waitlist((select may from o)); assert n = 2, 'E4c emailed ' || n;
  n := admin_email_waitlist((select may from o)); assert n = 0, 'E4d emailed twice ' || n;
  begin perform admin_update_event_details((select may from o), '2027-05-20T18:00', null, null, null, true, 50, null); raise exception 'E4e removed venue while open';
        exception when invalid_parameter_value then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  insert into event_waitlist(event_id, name, email, category) select may, 'Late', 'late@test.dev', 'attendee' from o;
  assert (select count(*) from email_outbox where template = 'waitlist_tickets_on_sale') = 2, 'E4f two emails';
  assert (select count(*) from event_waitlist where event_id = (select may from o) and status = 'notified' and notified_at is not null) = 2, 'E4g marked';
end $$;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert admin_email_waitlist((select may from o)) = 1, 'E4h only the new person';
end $$;

-- E5 complimentary tickets: validated, count against capacity, emailed; investor one-click needs free admission
do $$ declare r jsonb; begin
  begin perform admin_issue_comp_ticket((select may from o), '', 'x@x.dev', 'helper'); raise exception 'E5a no name';
        exception when invalid_parameter_value then null; end;
  begin perform admin_issue_comp_ticket((select may from o), 'X', 'nope', 'helper'); raise exception 'E5b bad email';
        exception when invalid_parameter_value then null; end;
  begin perform admin_issue_comp_ticket((select may from o), 'X', 'x@x.dev', 'vip'); raise exception 'E5c bad kind';
        exception when invalid_parameter_value then null; end;
  perform admin_update_event_details((select may from o), '2027-05-20T18:00', '2027-05-20T21:00', 'Test Hall', null, true, 2, null);
  r := admin_issue_comp_ticket((select may from o), 'Helen Helper', 'HELEN@test.dev', 'helper');
  assert (r->>'ok')::bool, 'E5d';
  perform admin_issue_comp_ticket((select may from o), 'Sam Speaker', 'sam2@test.dev', 'speaker');
  begin perform admin_issue_comp_ticket((select may from o), 'One Too Many', 'x@x.dev', 'sponsor_guest'); raise exception 'E5e over capacity';
        exception when invalid_parameter_value then null; end;
  assert event_sales_state((select may from o)) = 'sold_out', 'E5f comps sold the event out';
  -- investor one-click: the investor must be approved and the event must have free investor admission
  perform admin_set_status('investor_interests', (select id from investor_interests where email = 'ivy@test.dev'), 'approved');
  begin perform admin_issue_comp_ticket((select may from o), 'Ivy', 'ivy@test.dev', 'investor', (select id from investor_interests where email = 'ivy@test.dev'));
        raise exception 'E5g no free admission'; exception when invalid_parameter_value then null; end;
  assert (select count(*) from admin_free_investor_events() where label like '%One-Person Startup%') = 1, 'E5h March has free investor admission';
  r := admin_issue_comp_ticket((select mar from o), 'Ivy', 'ivy@test.dev', 'investor', (select id from investor_interests where email = 'ivy@test.dev'));
  assert (r->>'ok')::bool, 'E5i investor comp';
  begin perform admin_issue_comp_ticket((select mar from o), 'Ivy', 'ivy@test.dev', 'investor', (select id from investor_interests where email = 'ivy@test.dev'));
        raise exception 'E5j second investor ticket'; exception when invalid_parameter_value then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select count(*) from email_outbox where template = 'complimentary_ticket' and to_email in ('helen@test.dev','sam2@test.dev','ivy@test.dev')) = 3, 'E5k emails';
  assert (select complimentary_admission from investor_interests where email = 'ivy@test.dev'), 'E5l flag';
  assert (select ticket_type_id is not null and kind = 'investor' from tickets where email = 'ivy@test.dev'), 'E5m investor type';
end $$;

-- E6 resend: admin button and public form (same outcome either way, only that address, once per hour)
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
select admin_resend_ticket((select id from tickets where email = 'helen@test.dev'));
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert queue_ticket_resend('HELEN@test.dev ') = 1, 'E6a resend';
  assert queue_ticket_resend('helen@test.dev') = 0, 'E6b second resend within the hour';
  assert queue_ticket_resend('nobody@test.dev') = 0, 'E6c no tickets';
  assert queue_ticket_resend('ray@test.dev') = 0, 'E6d refunded ticket resent';
  assert (select count(*) from email_outbox where to_email = 'helen@test.dev') = 3, 'E6e emails';
  assert (select bool_and(to_email = 'helen@test.dev') from email_outbox where dedupe_key like 'resend:%'), 'E6f wrong address';
end $$;

-- E7 overview: capacity, presenter holds shown separately, COLLECTED revenue only
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare v jsonb := admin_event_overview((select mar from o)); begin
  assert (v->>'presenter_held')::int = 1, 'E7a presenter held separately ' || v::text;
  assert (v->>'sold_presenter')::int = 1 and (v->>'sold_comp')::int = 1, 'E7b breakdown ' || v::text;
  assert (v->'revenue'->>'gross_cents')::int = 2900 * 4 + 5900 * 2, 'E7c gross ' || v::text;
  assert (v->'revenue'->>'refunded_cents')::int = 2900 * 2, 'E7d refunds ' || v::text;
  assert (v->'revenue'->>'net_cents')::int = (v->'revenue'->>'gross_cents')::int - (v->'revenue'->>'refunded_cents')::int - (v->'revenue'->>'fee_cents')::int, 'E7e net';
  assert (select count(*) from admin_event_attendees((select mar from o))) >= 5, 'E7f attendees';
end $$;

-- E8 cancel event: typed confirmation, tickets cancelled, holders emailed once, paid tickets listed for refund
do $$ declare n int; begin
  begin perform admin_cancel_event((select mar from o), 'wrong name'); raise exception 'E8a no confirmation';
        exception when invalid_parameter_value then null; end;
  select count(*) into n from admin_cancel_event((select mar from o), '  the ONE-PERSON startup ');
  assert n = 3, 'E8b paid tickets to refund: ' || n;
  begin perform admin_cancel_event((select mar from o), 'The One-Person Startup'); raise exception 'E8c cancelled twice';
        exception when invalid_parameter_value then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select count(*) from tickets where event_id = (select mar from o) and status = 'valid') = 0, 'E8d tickets cancelled';
  assert (select count(*) from email_outbox where template = 'ticket_cancelled' and payload->>'reason' = 'event_cancelled') =
         (select count(*) from tickets where event_id = (select mar from o) and cancel_reason = 'event_cancelled'), 'E8e one email each';
  assert (select status from events where id = (select mar from o)) = 'cancelled', 'E8f event';
  assert (select count(*) from ticket_reservations where event_id = (select mar from o) and status in ('held','awaiting_payment')) = 0, 'E8g holds';
  -- a refund for a cancelled ticket records money only; no second email
  perform record_refund('pi_cs_test_ok', 'ch_cs_test_ok', 2900);
  assert (select count(*) from email_outbox where template = 'ticket_cancelled' and to_email = 'pat@test.dev') = 1, 'E8h one email';
end $$;

-- E9 reminders: only events with a confirmed date within 24h; once per ticket
do $$ declare n int; begin
  update events set starts_at = now() + interval '20 hours', ends_at = null where id = (select may from o);
  n := queue_event_reminders(); assert n = 2, 'E9a reminders ' || n;
  assert queue_event_reminders() = 0, 'E9b twice';
  update events set starts_at = null, venue_name = null where id = (select jan from o) and registration_status <> 'open';
  assert (select count(*) from email_outbox where template = 'event_reminder' and payload->>'event_when' like '%TBD%') = 0, 'E9c TBD reminder';
end $$;
select 'ALL EVENT OPERATIONS TESTS PASSED' as result;
