-- The checkout hold covers the whole Stripe session: 30-minute setting + extension to session expiry + 2 min.
\set ON_ERROR_STOP 1
do $$ declare r jsonb; rid uuid; exp timestamptz; begin
  assert setting_int('reservation_minutes', 15) = 30, 'H1 setting is 30';
  update events set capacity = capacity + 5 where slug = '2027-02-ai-agents-the-digital-workforce';
  r := reserve_ticket((select id from events where slug = '2027-02-ai-agents-the-digital-workforce'),
                      (select t.id from ticket_types t join events e on e.id = t.event_id
                        where e.slug = '2027-02-ai-agents-the-digital-workforce' and t.kind = 'general'));
  assert (r->>'ok')::bool and (r->>'hold_minutes')::int = 30, 'H2 ' || r::text;
  rid := (r->>'reservation_id')::uuid;
  perform extend_hold_to_session(rid, now() + interval '31 minutes');
  exp := (select expires_at from ticket_reservations where id = rid);
  assert exp = now() + interval '33 minutes', 'H3 hold outlasts the Stripe session: ' || exp::text;
  perform extend_hold_to_session(rid, now() + interval '5 minutes');
  assert (select expires_at from ticket_reservations where id = rid) = exp, 'H4 never shortened';
  perform extend_hold_to_session(rid, now() + interval '3 days');
  assert (select expires_at from ticket_reservations where id = rid) = exp, 'H5 capped at Stripe maximum';
  update ticket_reservations set status = 'released' where id = rid;
end $$;
set role anon;
do $$ begin
  begin perform extend_hold_to_session(gen_random_uuid(), now()); raise exception 'H6 anon extended a hold';
        exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform extend_hold_to_session(gen_random_uuid(), now()); raise exception 'H7 admin called service-only function';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
select 'ALL HOLD EXTENSION TESTS PASSED' as result;
