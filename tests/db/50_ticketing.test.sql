-- Ticketing core: availability, reservations, capacity (all kinds count), sales window, permissions, concurrency.
\set ON_ERROR_STOP 1
create extension if not exists dblink;   -- test-only: real concurrent connections

-- Setup: February Pitch Night confirmed, capacity 2, on sale. (Runs as the service role / owner.)
update events set starts_at = now() + interval '30 days', venue_name = 'Test Hall', venue_commercial_ok = true,
  capacity = 2, logistics_published = true, registration_status = 'open' where slug = '2027-02-ai-agents-the-digital-workforce';
create temp table k as select e.id ev, e.city_id city,
  (select id from ticket_types where event_id = e.id and kind = 'general') ga,
  (select id from ticket_types where event_id = e.id and kind = 'presenter') pres,
  (select id from ticket_types where event_id = e.id and kind = 'investor') inv
  from events e where slug = '2027-02-ai-agents-the-digital-workforce';
grant select on k to anon, authenticated;

-- K1 sales state, price snapshot from the database
do $$ declare r jsonb; begin
  assert event_sales_state((select ev from k)) = 'on_sale', 'K1a on sale';
  assert ticket_type_state((select pres from k)) = 'not_open', 'K1b presenter type is never publicly on sale';
  r := reserve_ticket((select ev from k), (select ga from k));
  assert (r->>'ok')::bool and (r->>'price_cents')::int = 2900, 'K1c reserve uses DB price: ' || r::text;
  assert (select price_cents from ticket_reservations where id = (r->>'reservation_id')::uuid) = 2900, 'K1d snapshot';
  assert (select expires_at from ticket_reservations where id = (r->>'reservation_id')::uuid)
         between now() + interval '29 minutes' and now() + interval '31 minutes', 'K1e 30-minute hold';
end $$;

-- K2 capacity: second hold takes the last seat; third is refused
do $$ declare r jsonb; begin
  r := reserve_ticket((select ev from k), (select ga from k)); assert (r->>'ok')::bool, 'K2a second seat';
  r := reserve_ticket((select ev from k), (select ga from k));
  assert r->>'reason' = 'sold_out', 'K2b oversold: ' || r::text;
  assert event_sales_state((select ev from k)) = 'sold_out', 'K2c event sold out';
  r := reserve_ticket((select ev from k), (select pres from k));
  assert r->>'reason' in ('not_open','sold_out'), 'K2d presenter type reservable publicly';
end $$;

-- K3 an expired hold frees its seat
do $$ declare r jsonb; begin
  update ticket_reservations set expires_at = now() - interval '1 second'
    where id = (select id from ticket_reservations where event_id = (select ev from k) order by created_at limit 1);
  r := reserve_ticket((select ev from k), (select ga from k)); assert (r->>'ok')::bool, 'K3 expired hold not freed';
end $$;

-- K4 complimentary tickets count against capacity
do $$ declare r jsonb; begin
  update ticket_reservations set status = 'released' where event_id = (select ev from k);
  insert into tickets(event_id, kind, source, attendee_name, email) values ((select ev from k), 'speaker', 'complimentary', 'Sam', 'sam@test.dev');
  insert into tickets(event_id, kind, source, attendee_name, email) values ((select ev from k), 'helper', 'complimentary', 'Hal', 'hal@test.dev');
  r := reserve_ticket((select ev from k), (select ga from k));
  assert r->>'reason' = 'sold_out', 'K4 comp tickets not counted: ' || r::text;
  update tickets set status = 'cancelled' where email = 'hal@test.dev';
  assert event_sales_state((select ev from k)) = 'on_sale', 'K4b cancelled ticket frees seat';
end $$;

-- K5 ticket-type capacity also applies
do $$ declare r jsonb; begin
  update events set capacity = 50 where id = (select ev from k);
  update ticket_types set capacity = 1 where id = (select ga from k);
  r := reserve_ticket((select ev from k), (select ga from k)); assert (r->>'ok')::bool, 'K5a type seat';
  r := reserve_ticket((select ev from k), (select ga from k)); assert r->>'reason' = 'sold_out', 'K5b type capacity';
  update ticket_types set capacity = null where id = (select ga from k);
  update ticket_reservations set status = 'released' where event_id = (select ev from k);
end $$;

-- K6 sales window: sales_end (default = event start) and sales_start
do $$ declare r jsonb; begin
  update ticket_types set sales_end = now() - interval '1 minute' where id = (select ga from k);
  r := reserve_ticket((select ev from k), (select ga from k)); assert r->>'reason' = 'closed', 'K6a sales_end';
  assert event_sales_state((select ev from k)) = 'closed', 'K6b event closed';
  update ticket_types set sales_end = null, sales_start = now() + interval '1 day' where id = (select ga from k);
  r := reserve_ticket((select ev from k), (select ga from k)); assert r->>'reason' = 'not_open', 'K6c sales_start';
  update ticket_types set sales_start = null where id = (select ga from k);
  update events set starts_at = now() - interval '1 minute', ends_at = null where id = (select ev from k);
  r := reserve_ticket((select ev from k), (select ga from k)); assert r->>'reason' = 'closed', 'K6d default end = event start';
  update events set starts_at = now() + interval '30 days' where id = (select ev from k);
  update events set registration_status = 'waitlist' where id = (select ev from k);
  r := reserve_ticket((select ev from k), (select ga from k)); assert r->>'reason' = 'not_open', 'K6e registration not open';
  assert event_sales_state((select ev from k)) = 'waitlist', 'K6f waitlist state';
  update events set registration_status = 'open', capacity = 2 where id = (select ev from k);
end $$;

-- K7 two concurrent buyers for the last seat (real parallel connections). Seats now: 1 valid comp ticket of 2.
select dblink_connect('buyer_a', format('dbname=%s host=%s port=%s user=%s', current_database(),
  split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_user));
select dblink_connect('buyer_b', format('dbname=%s host=%s port=%s user=%s', current_database(),
  split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_user));
do $$ declare a jsonb; b jsonb; ev uuid := (select ev from k); ga uuid := (select ga from k); begin
  perform dblink_exec('buyer_a', 'begin');
  -- A takes the last seat inside an open transaction (holds the event row lock)…
  select x into a from dblink('buyer_a', format('select reserve_ticket(%L, %L)', ev, ga)) as t(x jsonb);
  assert (a->>'ok')::bool, 'K7a buyer A got the seat';
  -- …B tries at the same moment and must wait for A.
  perform dblink_send_query('buyer_b', format('select reserve_ticket(%L, %L)', ev, ga));
  perform pg_sleep(0.4);
  assert dblink_is_busy('buyer_b') = 1, 'K7b buyer B was not blocked by the row lock';
  perform dblink_exec('buyer_a', 'commit');
  select x into b from dblink_get_result('buyer_b') as t(x jsonb);
  assert b->>'reason' = 'sold_out', 'K7c buyer B oversold the event: ' || b::text;
  assert seats_taken(ev) = 2, 'K7d exactly capacity';
end $$;
select dblink_disconnect('buyer_a'); select dblink_disconnect('buyer_b');

-- K8 tokens: 32 URL-safe chars, unique, never readable through the API
do $$ begin
  assert (select bool_and(token ~ '^[A-Za-z0-9_-]{32}$') from tickets), 'K8a token format';
  assert (select count(distinct token) = count(*) from tickets), 'K8b unique';
end $$;

-- K9 anon: public view + exact-token lookup only
set role anon;
do $$ declare tok text; begin
  assert (select sales_state from public_events where slug = '2027-02-ai-agents-the-digital-workforce') = 'sold_out', 'K9a view state';
  assert (select count(*) from payments) = 0 and (select count(*) from ticket_reservations) = 0, 'K9b anon reads ticketing tables';
  begin perform count(*) from tickets; raise exception 'K9b2 anon can select tickets';
        exception when insufficient_privilege then null; end;
  begin perform reserve_ticket((select ev from k), (select ga from k)); raise exception 'K9c anon reserved';
        exception when insufficient_privilege then null; end;
  begin perform seats_taken((select ev from k)); raise exception 'K9d anon seats_taken';
        exception when insufficient_privilege then null; end;
  begin perform attach_checkout_session(gen_random_uuid(), 'cs_x'); raise exception 'K9e anon attach';
        exception when insufficient_privilege then null; end;
  begin insert into tickets(event_id,kind,source,attendee_name,email) values ((select ev from k),'general','paid','x','x@x.dev');
        raise exception 'K9f anon inserted ticket'; exception when insufficient_privilege then null; end;
  assert get_ticket('short') is null, 'K9g short token';
  assert get_ticket(repeat('A', 32)) is null, 'K9h wrong token';
  assert checkout_status('cs_nope_nope')->>'status' = 'unknown', 'K9i unknown session';
end $$;
reset role;
do $$ declare tok text := (select token from tickets where email = 'sam@test.dev'); j jsonb; begin
  set local role anon;
  j := get_ticket(tok);
  assert j->>'attendee_name' = 'Sam' and j->>'ticket_kind' = 'Speaker', 'K9j token lookup: ' || j::text;
  assert not (j ? 'email') and position('sam@test.dev' in j::text) = 0, 'K9k email leaked';
end $$;

-- K10 standard user, wrong-city manager, admin
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (select count(*) from tickets) = 0 and (select count(*) from payments) = 0, 'K10a user reads tickets';
  begin update tickets set status = 'valid'; raise exception 'K10b0 user updated tickets';
        exception when insufficient_privilege then null; end;
  begin perform reserve_ticket((select ev from k), (select ga from k)); raise exception 'K10b user reserved';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin assert (select status from tickets where email='hal@test.dev') = 'cancelled', 'K10c user updated ticket'; end $$;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000014'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin assert (select count(*) from tickets) = 0 and (select count(*) from ticket_reservations) = 0, 'K10d wrong-city manager'; end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (select count(*) from tickets) >= 2, 'K10e boston manager reads tickets';
  assert (select count(*) from payments) = 0, 'K10f manager reads payments (admin only)';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (select count(*) from tickets) >= 2, 'K10g admin reads tickets';
  begin perform (select token from tickets limit 1); raise exception 'K10h admin read token column';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
select 'ALL TICKETING TESTS PASSED' as result;
