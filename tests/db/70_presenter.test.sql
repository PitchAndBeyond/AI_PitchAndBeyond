-- Presenter payments: approval holds a seat, link, reminder once, expiry releases, webhook confirms + presenter ticket.
\set ON_ERROR_STOP 1
create temp table pr as select e.id ev from events e where slug = '2027-03-the-one-person-startup';
grant select on pr to anon, authenticated;
insert into startup_applications(founder_name,email,startup_name,industry,stage,company_location,short_description,problem,ai_application,demo_available,presenter_terms_accepted_at)
values ('Bea','bea@test.dev','Beacon AI','Edu','mvp','Boston','s','p','a','yes',now()),
       ('Cy','cy@test.dev','Cypher AI','Fin','idea','Boston','s','p','a','no',now()),
       ('Di','di@test.dev','Dial AI','Health','growth','Boston','s','p','a','yes',now());
create temp table apps as select id, startup_name from startup_applications where startup_name in ('Beacon AI','Cypher AI','Dial AI');
grant select on apps to anon, authenticated;

-- R1 only an MFA admin can approve for payment
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform admin_approve_presenter((select id from apps where startup_name='Beacon AI'), (select ev from pr));
        raise exception 'R1a city manager approved'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role anon;
do $$ begin
  begin perform admin_approve_presenter((select id from apps where startup_name='Beacon AI'), (select ev from pr));
        raise exception 'R1b anon approved'; exception when insufficient_privilege then null; end;
  begin perform begin_presenter_checkout(repeat('x', 32)); raise exception 'R1c anon begin checkout';
        exception when insufficient_privilege then null; end;
end $$;
reset role;

-- R2 admin approves: payment_pending, deadline, seat held until deadline, email with link, audit
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ declare before int; r jsonb; begin
  r := admin_approve_presenter((select id from apps where startup_name='Beacon AI'), (select ev from pr));
  assert (r->>'ok')::bool and (r->>'price_cents')::int = 5900, 'R2a ' || r::text;
  perform admin_approve_presenter((select id from apps where startup_name='Cypher AI'), (select ev from pr));
  perform admin_approve_presenter((select id from apps where startup_name='Dial AI'), (select ev from pr));
  begin perform admin_approve_presenter((select id from apps where startup_name='Dial AI'), (select ev from pr));
        raise exception 'R2b approved twice'; exception when invalid_parameter_value then null; end;
  begin perform admin_approve_presenter((select id from apps where startup_name='Dial AI'),
          (select id from events where slug='2027-04-reinventing-education-with-ai'));
        raise exception 'R2c event without presenter type'; exception when invalid_parameter_value then null; end;
  begin perform admin_set_status('startup_applications', (select id from apps where startup_name='Dial AI'), 'payment_expired');
        raise exception 'R2d manual payment_expired'; exception when invalid_parameter_value then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ declare a record; begin
  select * into a from startup_applications where startup_name = 'Beacon AI';
  assert a.status = 'payment_pending' and a.event_id = (select ev from pr), 'R2e status/event';
  assert a.payment_deadline between now() + interval '4 days 23 hours' and now() + interval '5 days 1 hour', 'R2f 5-day deadline';
  assert char_length(a.payment_token) = 32, 'R2g token';
  assert (select expires_at from ticket_reservations where startup_application_id = a.id and status = 'held') = a.payment_deadline, 'R2h held until deadline';
  assert (select payload->>'pay_path' from email_outbox where template = 'presenter_payment_link' and to_email = 'bea@test.dev')
         = '/presenter-pay.html?p=' || a.payment_token, 'R2i link email';
  assert exists (select 1 from audit_logs where action = 'presenter_approved' and entity_id = a.id::text
                 and actor_id = '00000000-0000-0000-0000-000000000012'), 'R2j audit';
  assert (select count(*) from ticket_reservations where event_id = (select ev from pr) and kind = 'presenter' and status = 'held') = 3, 'R2k three presenter holds';
end $$;

-- R3 public payment page shows details without the founder's email
do $$ declare tok text := (select payment_token from startup_applications where startup_name='Beacon AI'); j jsonb; begin
  set local role anon;
  j := get_presenter_payment(tok);
  assert j->>'status' = 'payable' and j->>'startup_name' = 'Beacon AI' and (j->>'price_cents')::int = 5900, 'R3a ' || j::text;
  assert position('bea@test.dev' in j::text) = 0, 'R3b email leaked';
  assert get_presenter_payment(repeat('z', 32)) is null, 'R3c wrong token';
end $$;

-- R4 pay: webhook confirms, application confirmed, presenter ticket issued; a second paid session is refunded
do $$ declare b jsonb; r jsonb; tok text := (select payment_token from startup_applications where startup_name='Beacon AI'); begin
  b := begin_presenter_checkout(tok);
  assert (b->>'ok')::bool and (b->>'price_cents')::int = 5900, 'R4a ' || b::text;
  perform attach_checkout_session((b->>'reservation_id')::uuid, 'cs_test_presenter_1', 'bea@test.dev');
  perform attach_checkout_session((b->>'reservation_id')::uuid, 'cs_test_presenter_2', 'bea@test.dev');
  r := confirm_checkout('cs_test_presenter_1', 'pi_pres1', 'ch_pres1', 5900, 0, 200, 'usd', 'bea@test.dev', null);
  assert r->>'result' = 'confirmed', 'R4b ' || r::text;
  assert (select status from startup_applications where startup_name='Beacon AI') = 'confirmed', 'R4c app confirmed';
  assert (select kind || '/' || source || '/' || attendee_name from tickets where id = (r->>'ticket_id')::uuid) = 'presenter/presenter/Bea', 'R4d presenter ticket';
  assert (select count(*) from email_outbox where template = 'ticket_confirmation' and to_email = 'bea@test.dev') = 1, 'R4e ticket email';
  assert exists (select 1 from audit_logs where action = 'presenter_paid'), 'R4f audit';
  r := confirm_checkout('cs_test_presenter_2', 'pi_pres2', 'ch_pres2', 5900, 0, 200, 'usd', 'bea@test.dev', null);
  assert r->>'result' = 'refund_required' and r->>'reason' = 'already_paid', 'R4g double payment: ' || r::text;
  assert begin_presenter_checkout(tok)->>'reason' = 'paid', 'R4h no new checkout after paying';
end $$;

-- R5 one reminder 48 hours before the deadline
do $$ declare j jsonb; begin
  update startup_applications set payment_deadline = now() + interval '47 hours' where startup_name = 'Cypher AI';
  j := presenter_payment_jobs();
  assert (j->>'reminders')::int = 1, 'R5a ' || j::text;
  j := presenter_payment_jobs();
  assert (j->>'reminders')::int = 0, 'R5b second reminder: ' || j::text;
  assert (select count(*) from email_outbox where template = 'presenter_payment_reminder' and to_email = 'cy@test.dev') = 1, 'R5c one email';
end $$;

-- R6 after the deadline: payment_expired, seat released, no new checkout, page says expired
do $$ declare j jsonb; tok text := (select payment_token from startup_applications where startup_name='Cypher AI'); before int; begin
  before := seats_taken((select ev from pr));
  update startup_applications set payment_deadline = now() - interval '1 minute' where startup_name = 'Cypher AI';
  update ticket_reservations set expires_at = now() - interval '1 minute' where startup_application_id = (select id from apps where startup_name='Cypher AI');
  j := presenter_payment_jobs();
  assert (j->>'expired')::int = 1, 'R6a ' || j::text;
  assert (select status from startup_applications where startup_name='Cypher AI') = 'payment_expired', 'R6b status';
  assert (select status from ticket_reservations where startup_application_id = (select id from apps where startup_name='Cypher AI')) = 'expired', 'R6c hold expired';
  assert begin_presenter_checkout(tok)->>'reason' = 'expired', 'R6d checkout after deadline';
  assert get_presenter_payment(tok)->>'status' = 'expired', 'R6e page status';
  assert exists (select 1 from audit_logs where action = 'presenter_payment_expired'), 'R6f audit';
end $$;

-- R7 rejecting a payment-pending application releases its seat
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
select admin_set_status('startup_applications', (select id from apps where startup_name='Dial AI'), 'rejected');
-- …and an expired one can be approved again (new token, new hold)
select admin_approve_presenter((select id from apps where startup_name='Cypher AI'), (select ev from pr));
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select status from ticket_reservations where startup_application_id = (select id from apps where startup_name='Dial AI')) = 'released', 'R7a released';
  assert (select count(*) from ticket_reservations where startup_application_id = (select id from apps where startup_name='Cypher AI') and status = 'held') = 1, 'R7b re-approved hold';
end $$;
select 'ALL PRESENTER PAYMENT TESTS PASSED' as result;
