-- VIP event pricing (migration 27): prices per product, automatic server-side VIP price at checkout, eligibility,
-- one discount per member per event, recording on payment + ticket, admin price/theme editing, Smart Connections.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;

-- P1 prices, themes, content (exact counts on a fresh database: scripts/test-db.sh production-like apply; earlier test
-- files here edit the May and June Pitch Nights' ticket types, so those two are skipped)
do $$ begin
  assert (select count(*) from ticket_types t join events e on e.id = t.event_id where t.kind = 'general' and e.event_type = 'AI Pitch Night'
          and e.planned_month < '2027-04-01' and t.price_cents = 2900 and t.vip_price_cents is null) = 3, 'P1a founding season: $29, no VIP discount';
  assert (select count(*) from ticket_types t join events e on e.id = t.event_id where t.kind = 'general' and e.event_type = 'AI Pitch Night'
          and e.planned_month >= '2027-07-01' and t.price_cents = 4900 and t.vip_price_cents = 3900) = 6, 'P1b regular: $49 / VIP $39';
  assert (select count(*) from ticket_types t join events e on e.id = t.event_id where t.kind = 'general' and e.event_type = 'Beyond Connections'
          and t.price_cents = 2900 and t.vip_price_cents = 1900) = 9, 'P1c Beyond Connections: $29 / VIP $19';
  assert (select count(*) from ticket_types t join events e on e.id = t.event_id where t.kind = 'presenter'
          and e.planned_month not in ('2027-05-01', '2027-06-01')
          and ((e.planned_month < '2027-04-01' and t.price_cents = 5900) or (e.planned_month >= '2027-04-01' and t.price_cents = 9900))
          and t.vip_price_cents is null) = 10, 'P1d presenter $59 / $99, no VIP discount';
  assert (select string_agg(theme, ' | ' order by planned_month) from events where event_type = 'Beyond Connections') =
    'Find Your Next Co-Founder | Founders Meet Investors | AI Meets Business | Talent Meets Opportunity | From Ideas to Partnerships | '
    || 'The Entrepreneur Exchange | AI Builders & Business Leaders | Growth, Sales & Strategy | Connections for 2028', 'P1e themes';
  assert (select count(distinct description) from events where event_type = 'Beyond Connections') = 9, 'P1f unique descriptions';
  assert not exists (select 1 from events where event_type = 'Beyond Connections' and (what_to_expect not like 'Meet with purpose. Connect with value.%'
          or what_to_expect !~ 'Connection circles' or what_to_expect ~* 'pitch|competit|prize|guarantee')), 'P1g what to expect';
  assert not exists (select 1 from events where event_type = 'Beyond Connections' and description ~* 'guarantee|will meet investors'), 'P1h no guarantees';
  assert (select t->>'vip_price_cents' from public_events p, jsonb_array_elements(p.ticket_types) t
          where p.event_type = 'Beyond Connections' and t->>'kind' = 'general' limit 1) = '1900', 'P1i public VIP price';
end $$;

-- Setup: June Beyond Connections on sale (confirmed + published logistics)
create temp table bc as select e.id ev, (select id from ticket_types where event_id = e.id and kind = 'general') ga
  from events e where e.event_type = 'Beyond Connections' and e.planned_month = '2027-06-01';
create temp table jan as select e.id ev, (select id from ticket_types where event_id = e.id and kind = 'general') ga from events e where slug = '2027-01-ai-beyond-the-hype';
grant select on bc, jan to anon, authenticated, service_role;
update events set starts_at = now() + interval '60 days', venue_name = 'Hall', venue_commercial_ok = true, logistics_published = true,
  registration_status = 'open', status = 'registration_open' where id = (select ev from bc);
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000b1','vip@price.test', now()),     -- complimentary VIP
 ('00000000-0000-0000-0000-0000000000b2','plain@price.test', now()),   -- not a member
 ('00000000-0000-0000-0000-0000000000b3','susp@price.test', now()),    -- suspended VIP
 ('00000000-0000-0000-0000-0000000000b4','unver@price.test', null),    -- unverified email
 ('00000000-0000-0000-0000-0000000000b5','co@price.test', now());      -- VIP, co-attendee
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); set role authenticated;
select vip_join('Val Vip', 'https://www.linkedin.com/in/val-vip', '{investors}', '{mentorship}', null, true); select vip_accept_guidelines();
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3'); set role authenticated;
select vip_join('Sue Suspended', 'https://www.linkedin.com/in/sue-susp', '{investors}', '{mentorship}', null, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4'); set role authenticated;
select vip_join('Una Unverified', 'https://www.linkedin.com/in/una-unver', '{investors}', '{mentorship}', null, true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5'); set role authenticated;
select vip_join('Cole Attendee', 'https://www.linkedin.com/in/cole-att', '{business_partners}', '{marketing_branding}', null, true); select vip_accept_guidelines();
reset role;
update vip_memberships set suspended_at = now() where user_id = '00000000-0000-0000-0000-0000000000b3';

-- P2 only the service role can apply the VIP price; browsers can't call it
do $$ begin
  assert not has_function_privilege('anon', 'public.apply_vip_price(uuid,uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.apply_vip_price(uuid,uuid)', 'execute')
     and has_function_privilege('service_role', 'public.apply_vip_price(uuid,uuid)', 'execute'), 'P2a privileges';
end $$;

-- P3 eligibility
do $$ declare r jsonb; a jsonb; begin
  r := reserve_ticket((select ev from bc), (select ga from bc));
  a := apply_vip_price((r->>'reservation_id')::uuid, null);
  assert not (a->>'applied')::bool and a->>'reason' = 'signed_out' and (a->>'price_cents')::int = 2900, 'P3a signed out → standard ' || a::text;
  a := apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b2');
  assert a->>'reason' = 'not_member', 'P3b non-member';
  a := apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b3');
  assert a->>'reason' = 'not_member', 'P3c suspended';
  a := apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b4');
  assert a->>'reason' = 'not_member', 'P3d unverified';
  assert (select price_cents from ticket_reservations where id = (r->>'reservation_id')::uuid) = 2900, 'P3e still standard';
  a := apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b1');
  assert (a->>'applied')::bool and (a->>'price_cents')::int = 1900 and (a->>'discount_cents')::int = 1000 and a->>'email' = 'vip@price.test', 'P3f VIP ' || a::text;
  assert (select price_cents = 1900 and vip_user_id = '00000000-0000-0000-0000-0000000000b1' from ticket_reservations where id = (r->>'reservation_id')::uuid), 'P3g reservation';
  -- second hold by the same member for the same event: standard price (no duplicate discount)
  r := reserve_ticket((select ev from bc), (select ga from bc));
  a := apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b1');
  assert a->>'reason' = 'already_used' and (select price_cents from ticket_reservations where id = (r->>'reservation_id')::uuid) = 2900, 'P3h duplicate discount';
  -- founding season: no VIP discount (never combined with the promotion)
  update events set starts_at = now() + interval '50 days', venue_name = 'Hall', venue_commercial_ok = true, logistics_published = true,
    registration_status = 'open', status = 'registration_open' where id = (select ev from jan) and registration_status <> 'open';
  r := reserve_ticket((select ev from jan), (select ga from jan));
  a := apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b1');
  assert a->>'reason' = 'no_vip_price' and (a->>'price_cents')::int = 2900, 'P3i founding season ' || a::text;
end $$;

-- P4 the payment and ticket record the price and discount; the ticket is the member's own admission
do $$ declare rid uuid; r jsonb; t record; p record; begin
  select id into rid from ticket_reservations where vip_user_id = '00000000-0000-0000-0000-0000000000b1' and status = 'held';
  perform attach_checkout_session(rid, 'cs_test_vip_1');
  select * into p from payments where stripe_session_id = 'cs_test_vip_1';
  assert p.list_price_cents = 2900 and p.vip_discount_cents = 1000 and p.vip_user_id = '00000000-0000-0000-0000-0000000000b1'
     and p.email = 'vip@price.test', 'P4a payment record';
  r := confirm_checkout('cs_test_vip_1', 'pi_v1', 'ch_v1', 1900, 0, 90, 'usd', 'friend@elsewhere.test', 'A Friend');
  assert r->>'result' = 'confirmed', 'P4b confirmed ' || r::text;
  select * into t from tickets where id = (r->>'ticket_id')::uuid;
  assert t.email = 'vip@price.test' and t.vip_member_id = '00000000-0000-0000-0000-0000000000b1' and t.price_paid_cents = 1900
     and t.vip_discount_cents = 1000, 'P4c ticket: member''s own, price + discount recorded';
  -- after the ticket, the member's discount is used for this event
  r := reserve_ticket((select ev from bc), (select ga from bc));
  assert apply_vip_price((r->>'reservation_id')::uuid, '00000000-0000-0000-0000-0000000000b1')->>'reason' = 'already_used', 'P4d one VIP ticket per event';
end $$;

-- P5 admin prices and themes: MFA admins only, validated, audited
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000b1:aal2', '00000000-0000-0000-0000-000000000013:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    set local role authenticated;
    begin perform admin_update_ticket_prices((select ga from bc), 1, 0); raise exception 'P5a % changed a price', who; exception when insufficient_privilege then null; end;
    begin perform admin_set_event_theme((select ev from bc), 'Hacked'); raise exception 'P5b % changed a theme', who; exception when insufficient_privilege then null; end;
    begin update ticket_types set vip_price_cents = 0; exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
select pg_temp.as_user(''); set role anon;
do $$ begin begin perform admin_update_ticket_prices((select ga from bc), 1, 0); raise exception 'P5c anon'; exception when insufficient_privilege then null; end; end $$;
reset role;
do $$ begin assert (select vip_price_cents from ticket_types where id = (select ga from bc)) = 1900, 'P5d price changed by a non-admin'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_update_ticket_prices((select ga from bc), 2900, 3500); raise exception 'P5e VIP above standard'; exception when invalid_parameter_value then null; end;
  begin perform admin_update_ticket_prices((select ga from bc), 2900, 10); raise exception 'P5e2 VIP below the Stripe minimum'; exception when invalid_parameter_value then null; end;
  perform admin_update_ticket_prices((select ga from bc), 3500, 2500);
  perform admin_update_ticket_prices((select ga from bc), 2900, 1900);
  begin perform admin_set_event_theme((select ev from bc), 'x'); raise exception 'P5f short theme'; exception when invalid_parameter_value then null; end;
  perform admin_set_event_theme((select ev from bc), '  AI   Meets Business ');
end $$;
reset role;
do $$ begin
  assert (select theme from events where id = (select ev from bc)) = 'AI Meets Business', 'P5g theme cleaned';
  assert (select count(*) from audit_logs where action in ('ticket_prices','event_theme')) = 3, 'P5h audited';
end $$;

-- P6 Smart Connections: co-attendees of the same Beyond Connections event first, only with BOTH members' consent
insert into tickets(event_id, kind, source, attendee_name, email) values
 ((select ev from bc), 'complimentary', 'complimentary', 'Cole', 'co@price.test');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); set role authenticated;
do $$ begin
  -- Val (investors/mentorship) and Cole (business_partners/marketing_branding) don't match by category
  assert not exists (select 1 from jsonb_array_elements(directory_suggestions(12)) x where x->>'full_name' = 'Cole Attendee'), 'P6a matched without consent';
  perform vip_set_event_matching(true);
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5'); set role authenticated;
select vip_set_event_matching(true);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); set role authenticated;
do $$ declare s jsonb := directory_suggestions(3); begin
  assert s->0->>'full_name' = 'Cole Attendee' and s->0->>'attending' = 'AI Meets Business', 'P6b co-attendee first ' || s::text;
  assert jsonb_array_length(s) <= 3, 'P6c at most 3';
  assert (my_vip_extras()->>'event_matching')::bool, 'P6d preference';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5'); set role authenticated;
select vip_set_event_matching(false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); set role authenticated;
do $$ begin
  assert not exists (select 1 from jsonb_array_elements(directory_suggestions(12)) x where x->>'full_name' = 'Cole Attendee'), 'P6e shown after withdrawing consent';
end $$;
reset role;

-- clean up (later test files count tickets, members, emails)
delete from tickets where event_id in ((select ev from bc), (select ev from jan)) and (email like '%@price.test' or vip_member_id is not null);
delete from payments where stripe_session_id = 'cs_test_vip_1';
delete from ticket_reservations where event_id in ((select ev from bc), (select ev from jan));
update events set registration_status = 'waitlist', status = 'planned', logistics_published = false, starts_at = null, venue_name = null,
  venue_commercial_ok = false where id = (select ev from bc);
update events set registration_status = 'waitlist', status = 'coming_soon', logistics_published = false, starts_at = null, venue_name = null,
  venue_commercial_ok = false where id = (select ev from jan);
delete from auth.users where email like '%@price.test';
delete from email_outbox where to_email like '%@price.test';
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL VIP PRICING TESTS PASSED' as result;
