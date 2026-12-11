-- Optional capacity: NULL = no limit, for events and ticket types. Sales open, tickets confirm, never sold out.
\set ON_ERROR_STOP 1
create temp table u as select id ev from events where event_type = 'AI Pitch Night' and planned_month = '2027-06-01';
-- (migration 27 already gives regular Pitch Nights a General Admission type; make sure one exists either way)
insert into ticket_types(event_id, name, kind, price_cents) select ev, 'General Admission', 'general', 4900 from u on conflict (event_id, name) do nothing;
grant select on u to anon, authenticated;
-- Stripe Tax performance location (migration 33): this file tests other readiness items, so give the event one.
select set_event_tax_location(ev, 'taxloc_test0057', '{"country":"US"}', false, null) from u;

-- U1 admin sets details WITHOUT a capacity; readiness is complete; sales open
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare r jsonb; begin
  r := admin_update_event_details((select ev from u), to_char(now() + interval '60 days', 'YYYY-MM-DD"T"18:00'), null,
         'Open Hall', null, true, null, null);
  assert r->'missing' = '["Date, time and venue not published"]'::jsonb, 'U1a only publishing missing (no capacity needed): ' || r::text;
  perform admin_set_event_logistics_published((select ev from u), true);
  perform admin_open_sales((select ev from u));
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select capacity is null and registration_status = 'open' from events where id = (select ev from u)), 'U1b open, no capacity';
end $$;

-- U2 many holds, comps and confirmations: never sold out
do $$ declare r jsonb; tt uuid := (select id from ticket_types where event_id = (select ev from u) and kind = 'general'); i int; begin
  for i in 1..40 loop
    r := reserve_ticket((select ev from u), tt);
    assert (r->>'ok')::bool, 'U2a hold ' || i || ': ' || r::text;
  end loop;
  insert into tickets(event_id, kind, source, attendee_name, email)
    select (select ev from u), 'helper', 'complimentary', 'Helper ' || g, 'h' || g || '@test.dev' from generate_series(1, 10) g;
  assert seats_taken((select ev from u)) = 50, 'U2b counted';
  assert event_sales_state((select ev from u)) = 'on_sale', 'U2c never sold out';
  assert ticket_type_state(tt) = 'on_sale', 'U2d type on sale';
  r := reserve_ticket((select ev from u), tt);
  perform attach_checkout_session((r->>'reservation_id')::uuid, 'cs_test_unlimited_1');
  r := confirm_checkout('cs_test_unlimited_1', 'pi_u1', 'ch_u1', 4900, 0, 170, 'usd', 'u1@test.dev', 'Una');
  assert r->>'result' = 'confirmed', 'U2e confirmed: ' || r::text;
  -- late payment with no capacity: always a seat
  r := reserve_ticket((select ev from u), tt);
  perform attach_checkout_session((r->>'reservation_id')::uuid, 'cs_test_unlimited_late');
  update ticket_reservations set expires_at = now() - interval '1 hour' where id = (r->>'reservation_id')::uuid;
  r := confirm_checkout('cs_test_unlimited_late', 'pi_u2', 'ch_u2', 4900, 0, 170, 'usd', 'u2@test.dev', 'Ula');
  assert r->>'result' = 'confirmed' and (r->>'late')::bool, 'U2f late payment confirmed: ' || r::text;
end $$;
set role anon;
do $$ begin
  assert (select sales_state from public_events where id = (select ev from u)) = 'on_sale', 'U2g public view says on sale';
end $$;
reset role;

-- U3 comps and presenters aren't blocked by a missing capacity
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (admin_issue_comp_ticket((select ev from u), 'Sam Speaker', 'sam3@test.dev', 'speaker')->>'ok')::bool, 'U3a comp';
  assert (admin_event_overview((select ev from u))->>'capacity') is null, 'U3b overview capacity null';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- U4 ticket-type capacity: optional too, and enforced when set even if the event has no limit
do $$ declare r jsonb; tt uuid := (select id from ticket_types where event_id = (select ev from u) and kind = 'general'); begin
  update ticket_types set capacity = seats_taken((select ev from u), tt) + 1 where id = tt;
  r := reserve_ticket((select ev from u), tt); assert (r->>'ok')::bool, 'U4a last type seat';
  r := reserve_ticket((select ev from u), tt); assert r->>'reason' = 'sold_out', 'U4b type capacity enforced: ' || r::text;
  update ticket_types set capacity = null where id = tt;
  assert ticket_type_state(tt) = 'on_sale', 'U4c type limit removed';
end $$;

-- U5 adding a capacity later restores the limit; it can't go below seats already taken; it can be removed again
create temp table u5 as select seats_taken(ev) taken,
  (select to_char(starts_at at time zone timezone, 'YYYY-MM-DD"T"HH24:MI') from events where id = u.ev) s from u;
grant select on u5 to authenticated;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare taken int := (select taken from u5); s text := (select u5.s from u5); begin
  begin perform admin_update_event_details((select ev from u), s, null, 'Open Hall', null, true, taken - 1, null);
        raise exception 'U5a capacity below seats taken'; exception when invalid_parameter_value then null; end;
  perform admin_update_event_details((select ev from u), s, null, 'Open Hall', null, true, taken, null);
  assert event_sales_state((select ev from u)) = 'sold_out', 'U5b capacity set → sold out at the limit';
  perform admin_update_event_details((select ev from u), s, null, 'Open Hall', null, true, null, null);
  assert event_sales_state((select ev from u)) = 'on_sale', 'U5c capacity removed while open → on sale';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
-- tidy: release this file's open holds so later files see a quiet event
update ticket_reservations set status = 'released' where event_id = (select ev from u) and status = 'held';
select 'ALL OPTIONAL CAPACITY TESTS PASSED' as result;
