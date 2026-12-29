-- European Managing Partner (migration 39): assignment, manual location access, data permissions (server-side),
-- super-admin costs with partner approval, sponsorships, hand-worked profit cases, payouts and adjustments,
-- receipts, privacy, and the audit log.
\set ON_ERROR_STOP 1
-- Everything below runs in one transaction that is rolled back at the end, so later files see the database unchanged.
begin;
create function pg_temp.as_user(uid text, aal text default 'aal2') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2'
  then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;

-- People: d1 Petra and d2 Marko (VIP, future partners), d3 Vera (VIP, no role), d4 Olga (no VIP), d5 Ada (admin),
-- d6 Sam (super admin AND VIP, later a partner too), d7 Carl (city manager of Berlin). 0a = the owner (super admin).
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000d1','petra@partner.test', now()),
 ('00000000-0000-0000-0000-0000000000d2','marko@partner.test', now()),
 ('00000000-0000-0000-0000-0000000000d3','vera@vip.test', now()),
 ('00000000-0000-0000-0000-0000000000d4','olga@plain.test', now()),
 ('00000000-0000-0000-0000-0000000000d5','ada@admin.test', now()),
 ('00000000-0000-0000-0000-0000000000d6','sam@super.test', now()),
 ('00000000-0000-0000-0000-0000000000d7','carl@manager.test', now());
update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') + interval '60 days', 'YYYY-MM-DD'))
 where key = 'vip_offer';
insert into vip_memberships(user_id) values ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000d2'),
  ('00000000-0000-0000-0000-0000000000d3'), ('00000000-0000-0000-0000-0000000000d6');
update profiles set first_name = 'Petra', last_name = 'Partner' where id = '00000000-0000-0000-0000-0000000000d1';
update profiles set first_name = 'Marko', last_name = 'Second' where id = '00000000-0000-0000-0000-0000000000d2';
insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-0000000000d5','admin'), ('00000000-0000-0000-0000-0000000000d6','super_admin');
-- Locations: Berlin and Munich (both Germany), Skopje (North Macedonia), Hamburg (Germany).
insert into cities(id, slug, name, country_code, region, timezone) values
 ('cc000000-0000-0000-0000-000000000001','ep-berlin','Berlin','DE','europe','Europe/Berlin'),
 ('cc000000-0000-0000-0000-000000000002','ep-munich','Munich','DE','europe','Europe/Berlin'),
 ('cc000000-0000-0000-0000-000000000003','ep-skopje','Skopje','MK','europe','Europe/Skopje'),
 ('cc000000-0000-0000-0000-000000000004','ep-hamburg','Hamburg','DE','europe','Europe/Berlin');
insert into user_roles(user_id, role, city_id) values ('00000000-0000-0000-0000-0000000000d7','city_manager','cc000000-0000-0000-0000-000000000001');
-- Events (EUR, 19% VAT unless noted). E1–E4 and E7 in Berlin, E5 Munich, E6 Skopje, E8 Hamburg.
insert into events(id, city_id, slug, event_type, theme, planned_month, starts_at, timezone, currency, vat_rate_bp) values
 ('ee000000-0000-0000-0000-000000000001','cc000000-0000-0000-0000-000000000001','ep-e1','AI Pitch Night','Profitable','2026-11-01','2026-11-10 19:00+01','Europe/Berlin','eur',1900),
 ('ee000000-0000-0000-0000-000000000002','cc000000-0000-0000-0000-000000000001','ep-e2','AI Pitch Night','Loss','2026-11-01','2026-11-20 19:00+01','Europe/Berlin','eur',1900),
 ('ee000000-0000-0000-0000-000000000003','cc000000-0000-0000-0000-000000000001','ep-e3','AI Pitch Night','Refunds','2026-12-01','2026-12-03 19:00+01','Europe/Berlin','eur',1900),
 ('ee000000-0000-0000-0000-000000000004','cc000000-0000-0000-0000-000000000001','ep-e4','Beyond Connections','Sponsored','2026-12-01','2026-12-10 19:00+01','Europe/Berlin','eur',1900),
 ('ee000000-0000-0000-0000-000000000005','cc000000-0000-0000-0000-000000000002','ep-e5','AI Pitch Night','Munich','2026-12-01','2026-12-05 19:00+01','Europe/Berlin','eur',1900),
 ('ee000000-0000-0000-0000-000000000006','cc000000-0000-0000-0000-000000000003','ep-e6','AI Pitch Night','Skopje','2026-12-01','2026-12-06 19:00+01','Europe/Skopje','eur',1800),
 ('ee000000-0000-0000-0000-000000000007','cc000000-0000-0000-0000-000000000001','ep-e7','AI Pitch Night','Future','2027-06-01',null,'Europe/Berlin','eur',null),
 ('ee000000-0000-0000-0000-000000000008','cc000000-0000-0000-0000-000000000004','ep-e8','AI Pitch Night','Hamburg','2026-12-01','2026-12-07 19:00+01','Europe/Berlin','eur',1900);
-- Payments. Stripe fees are in USD with Stripe's exchange rate (EUR → USD 1.08), unless noted.
insert into payments(id, event_id, kind, stripe_session_id, email, list_price_cents, amount_total_cents, fee_cents, fee_currency, fee_exchange_rate,
                     refunded_cents, currency, status, paid_at) values
 -- E1: 3 × €100. Fees $3.50/1.08 = €3.24 (twice) and $3.00/1.08 = €2.78 → €9.26.
 ('aa000000-0000-0000-0000-000000000011','ee000000-0000-0000-0000-000000000001','ticket','cs_ep_11','buyer11@x.test',10000,10000,350,'usd',1.08,0,'eur','paid',now()),
 ('aa000000-0000-0000-0000-000000000012','ee000000-0000-0000-0000-000000000001','ticket','cs_ep_12','buyer12@x.test',10000,10000,350,'usd',1.08,0,'eur','paid',now()),
 ('aa000000-0000-0000-0000-000000000013','ee000000-0000-0000-0000-000000000001','ticket','cs_ep_13','buyer13@x.test',10000,10000,300,'usd',1.08,0,'eur','paid',now()),
 -- E2: 1 × €100, fee €2.78.
 ('aa000000-0000-0000-0000-000000000021','ee000000-0000-0000-0000-000000000002','ticket','cs_ep_21','buyer21@x.test',10000,10000,300,'usd',1.08,0,'eur','paid',now()),
 -- E3: full refund, partial refund (€25), lost chargeback, and one with a won dispute.
 ('aa000000-0000-0000-0000-000000000031','ee000000-0000-0000-0000-000000000003','ticket','cs_ep_31','buyer31@x.test',10000,10000,300,'usd',1.08,10000,'eur','refunded',now()),
 ('aa000000-0000-0000-0000-000000000032','ee000000-0000-0000-0000-000000000003','ticket','cs_ep_32','buyer32@x.test',10000,10000,300,'usd',1.08,2500,'eur','partially_refunded',now()),
 ('aa000000-0000-0000-0000-000000000033','ee000000-0000-0000-0000-000000000003','ticket','cs_ep_33','buyer33@x.test',10000,10000,300,'usd',1.08,0,'eur','paid',now()),
 ('aa000000-0000-0000-0000-000000000034','ee000000-0000-0000-0000-000000000003','presenter','cs_ep_34','buyer34@x.test',10000,10000,300,'usd',1.08,0,'eur','paid',now()),
 -- E4: €100, fee charged in EUR directly (no conversion): €2.90.
 ('aa000000-0000-0000-0000-000000000041','ee000000-0000-0000-0000-000000000004','ticket','cs_ep_41','buyer41@x.test',10000,10000,290,'eur',null,0,'eur','paid',now()),
 -- E5 (Munich) and E6 (Skopje)
 ('aa000000-0000-0000-0000-000000000051','ee000000-0000-0000-0000-000000000005','ticket','cs_ep_51','buyer51@x.test',10000,10000,300,'usd',1.08,0,'eur','paid',now()),
 ('aa000000-0000-0000-0000-000000000061','ee000000-0000-0000-0000-000000000006','ticket','cs_ep_61','buyer61@x.test',10000,10000,300,'usd',1.08,0,'eur','paid',now());
insert into tickets(event_id, kind, source, attendee_name, email, status, payment_id) values
 ('ee000000-0000-0000-0000-000000000001','general','paid','Attendee One','buyer11@x.test','valid','aa000000-0000-0000-0000-000000000011'),
 ('ee000000-0000-0000-0000-000000000001','general','paid','Attendee Two','buyer12@x.test','valid','aa000000-0000-0000-0000-000000000012'),
 ('ee000000-0000-0000-0000-000000000001','general','paid','Attendee Three','buyer13@x.test','valid','aa000000-0000-0000-0000-000000000013'),
 ('ee000000-0000-0000-0000-000000000003','general','paid','Refunded Person','buyer31@x.test','refunded','aa000000-0000-0000-0000-000000000031');
-- E3 disputes: a lost chargeback with a $15.00 fee (€13.89) and a won one (fee returned).
insert into payment_disputes(stripe_dispute_id, payment_id, amount_cents, currency, status, fee_cents, fee_currency, fee_exchange_rate) values
 ('dp_ep_lost', 'aa000000-0000-0000-0000-000000000033', 10000, 'eur', 'lost', 1500, 'usd', 1.08),
 ('dp_ep_won',  'aa000000-0000-0000-0000-000000000034', 10000, 'eur', 'won', 0, 'usd', 1.08);
-- A VIP membership payment (must never be counted or shown to a partner).
insert into membership_invoices(user_id, stripe_invoice_id, amount_paid_cents, currency, status)
values ('00000000-0000-0000-0000-0000000000d3', 'in_ep_vip', 499, 'usd', 'paid');

-- ===== EP1: assignment — admins only; only current VIP members =====
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000d3:aal2', '00000000-0000-0000-0000-0000000000d7:aal2',
                             '00000000-0000-0000-0000-0000000000d5:aal1', 'anon:'] loop
    if who = 'anon:' then perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '{}', true); set local role anon;
    else perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2)); set local role authenticated; end if;
    begin perform admin_assign_partner('00000000-0000-0000-0000-0000000000d1', current_date - 30, null); raise exception 'EP1a % assigned a partner', who;
    exception when insufficient_privilege then null; end;
    begin perform admin_partners(); raise exception 'EP1b % listed partners', who; exception when insufficient_privilege then null; end;
    begin perform admin_partner_candidates('pet'); raise exception 'EP1c % searched members', who; exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
-- partner roles can't be put in user_roles, even by the owner
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ begin
  begin insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-0000000000d1', 'european_partner'); raise exception 'EP1d user_roles partner';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- a regular admin (Ada, MFA) assigns; a non-VIP can't be assigned; one open assignment per member
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ declare r jsonb; a1 uuid; begin
  r := admin_partner_candidates('petra');
  assert jsonb_array_length(r) = 1 and r->0->>'email' = 'petra@partner.test', 'EP1e search finds the VIP member';
  assert jsonb_array_length(admin_partner_candidates('olga')) = 0, 'EP1f non-VIP not offered';
  begin perform admin_assign_partner('00000000-0000-0000-0000-0000000000d4', current_date, null); raise exception 'EP1g non-VIP assigned';
  exception when invalid_parameter_value then null; end;
  a1 := admin_assign_partner('00000000-0000-0000-0000-0000000000d1', current_date - 60, null);
  perform set_config('ep.a1', a1::text, false);
  perform set_config('ep.a2', admin_assign_partner('00000000-0000-0000-0000-0000000000d2', current_date - 60, current_date + 365)::text, false);
  begin perform admin_assign_partner('00000000-0000-0000-0000-0000000000d1', current_date, null); raise exception 'EP1h second open assignment';
  exception when unique_violation then null; end;
  begin perform admin_update_partner_dates(a1, current_date, current_date - 1); raise exception 'EP1i end before start';
  exception when invalid_parameter_value then null; end;
  r := admin_partners();
  assert (select count(*) from jsonb_array_elements(r) x where x->>'state' = 'active') = 2, 'EP1j two active partners';
  assert (select (x->'permissions'->>'tickets_sold')::boolean = false and (x->'permissions'->>'cost_approvals')::boolean = false
            from jsonb_array_elements(r) x where x->>'id' = a1::text), 'EP1k every data group starts off';
end $$;
reset role;
do $$ begin
  -- migration 40: one welcome email per assignment, name + start date only (never the end date)
  assert (select count(*) from email_outbox where template = 'partner_assigned' and to_email = 'petra@partner.test') = 1, 'EP1l one welcome email';
  assert (select count(*) from email_outbox where template = 'partner_assigned') = 2, 'EP1m refused assignments queue nothing';
  assert (select dedupe_key from email_outbox where template = 'partner_assigned' and to_email = 'petra@partner.test') = 'partner_assigned:' || current_setting('ep.a1'), 'EP1n dedupe per assignment';
  assert not exists (select 1 from email_outbox where template = 'partner_assigned' and (payload ? 'ends_on' or payload::text like '%' || (current_date + 365)::text || '%')),
    'EP1o welcome email carries no end date';
  assert (select payload->>'starts_on' from email_outbox where template = 'partner_assigned' and to_email = 'petra@partner.test') = (current_date - 60)::text, 'EP1p start date';
end $$;

-- ===== EP2: locations (manual only) and data permissions =====
-- Non-admins can't change locations or permissions.
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000d7'] loop
    perform pg_temp.as_user(who); set local role authenticated;
    begin perform admin_set_partner_location(current_setting('ep.a1')::uuid, 'cc000000-0000-0000-0000-000000000002', true); raise exception 'EP2a % added a location', who;
    exception when insufficient_privilege then null; end;
    begin perform admin_apply_partner_preset(current_setting('ep.a1')::uuid, 'european_partnership_model'); raise exception 'EP2b % changed permissions', who;
    exception when insufficient_privilege then null; end;
    begin perform admin_revoke_partner(current_setting('ep.a2')::uuid, 'x'); raise exception 'EP2c % revoked', who;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ declare a1 uuid := current_setting('ep.a1')::uuid; a2 uuid := current_setting('ep.a2')::uuid; begin
  perform admin_set_partner_location(a1, 'cc000000-0000-0000-0000-000000000001', true);   -- Berlin
  perform admin_set_partner_location(a2, 'cc000000-0000-0000-0000-000000000003', true);   -- Skopje
  begin perform admin_set_partner_location(a2, 'cc000000-0000-0000-0000-000000000001', true); raise exception 'EP2d two partners on one location';
  exception when unique_violation then null; end;
  begin perform admin_set_partner_event_access(a2, 'ee000000-0000-0000-0000-000000000001', 'grant'); raise exception 'EP2e event granted to a second partner';
  exception when unique_violation then null; end;
  begin perform admin_set_partner_permissions(a1, '{"cost_approvals": true}'); raise exception 'EP2f approvals without cost details';
  exception when invalid_parameter_value then null; end;
  begin perform admin_set_partner_permissions(a1, '{"see_everything": true}'); raise exception 'EP2g unknown group';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- ===== EP3: a partner sees ONLY events at assigned locations; nothing by default =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ declare d jsonb; ids text[]; ev jsonb; begin
  assert (partner_me()->>'access')::boolean, 'EP3a Petra has access';
  assert jsonb_array_length(partner_me()->'groups') = 0, 'EP3b no data groups yet';
  d := partner_dashboard();
  select array_agg(x->>'id' order by x->>'id') into ids from jsonb_array_elements(d->'events') x;
  assert ids = array['ee000000-0000-0000-0000-000000000001','ee000000-0000-0000-0000-000000000002','ee000000-0000-0000-0000-000000000003',
                     'ee000000-0000-0000-0000-000000000004','ee000000-0000-0000-0000-000000000007'], 'EP3c only Berlin events: ' || ids::text;
  -- Munich is in the same country and stays invisible; so is Skopje (another partner).
  assert not (ids && array['ee000000-0000-0000-0000-000000000005','ee000000-0000-0000-0000-000000000006','ee000000-0000-0000-0000-000000000008']), 'EP3d unassigned locations hidden';
  -- With every group off: no figures at all, not zeros.
  ev := d->'events'->0;
  assert not (ev ?| array['tickets_sold','gross_sales_cents','refunds_cents','revenue_cents','processing_fees_cents','vat_cents','vat_rate_bp',
                          'approved_shared_costs_cents','sponsorships_cents','distributable_profit_cents','partner_share_cents','hq_share_cents']),
    'EP3e figures present with every group off: ' || ev::text;
  assert not (d ?| array['totals_by_month','totals_to_date','regional','sponsorships','payouts']), 'EP3f sections present with every group off';
  begin perform partner_costs_list(); raise exception 'EP3g cost list without cost details'; exception when insufficient_privilege then null; end;
  -- No direct reads of internal tables, attendee data or VIP payments.
  assert (select count(*) from partner_assignments) = 0 and (select count(*) from partner_costs) = 0 and (select count(*) from partner_permissions) = 0
     and (select count(*) from partner_payouts) = 0 and (select count(*) from partner_locations) = 0, 'EP3h partner read partner tables directly';
  assert (select count(*) from tickets) = 0 and (select count(*) from payments) = 0 and (select count(*) from payment_disputes) = 0, 'EP3i partner read attendee/payment rows';
  assert (select count(*) from membership_invoices) = 0 and (select count(*) from vip_memberships where user_id <> auth.uid()) = 0, 'EP3j partner read VIP payments';
  assert (select count(*) from events where id = 'ee000000-0000-0000-0000-000000000001') = 0, 'EP3k partner read internal events table';
end $$;
reset role;
-- Without the authenticator code: no access.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1', 'aal1'); set role authenticated;
do $$ begin
  assert not (partner_me()->>'access')::boolean, 'EP3l access without MFA';
  assert (my_partner_access()->>'role') = 'european_partner' and not (my_partner_access()->>'mfa')::boolean, 'EP3m sign-in page knows to ask for the code';
  begin perform partner_dashboard(); raise exception 'EP3n dashboard without MFA'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- A VIP member without the role, an ordinary account and a city manager of Berlin: no access.
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d7'] loop
    perform pg_temp.as_user(who); set local role authenticated;
    assert not (partner_me()->>'access')::boolean, 'EP3o ' || who || ' has partner access';
    assert my_partner_access()->>'role' is null, 'EP3p ' || who || ' has a partner role';
    begin perform partner_dashboard(); raise exception 'EP3q % read the dashboard', who; exception when insufficient_privilege then null; end;
    begin perform partner_costs_list(); raise exception 'EP3r % read costs', who; exception when insufficient_privilege then null; end;
    begin perform partner_decide_cost(gen_random_uuid(), true, null); raise exception 'EP3s % decided a cost', who; exception when insufficient_privilege then null; end;
    assert (select count(*) from partner_costs) = 0 and (select count(*) from partner_assignments) = 0, 'EP3t ' || who || ' read partner tables';
    reset role;
  end loop;
end $$;

-- ===== EP4: data groups are enforced in the response =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_set_partner_permissions(current_setting('ep.a1')::uuid, '{"tickets_sold": true}');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ declare ev jsonb; d jsonb; begin
  d := partner_dashboard();
  select x into ev from jsonb_array_elements(d->'events') x where x->>'id' = 'ee000000-0000-0000-0000-000000000001';
  assert (ev->>'tickets_sold')::int = 3, 'EP4a tickets sold shown';
  assert not (ev ? 'revenue_cents') and not (ev ? 'gross_sales_cents') and not (ev ? 'vat_cents') and not (ev ? 'partner_share_cents'), 'EP4b other groups absent';
  assert (d->'totals_to_date'->0) ? 'tickets_sold' and not ((d->'totals_to_date'->0) ? 'revenue_cents'), 'EP4c totals follow the groups';
  assert not (d ? 'payouts') and not (d ? 'sponsorships'), 'EP4d payouts and sponsorships absent';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ declare p jsonb; begin
  p := admin_apply_partner_preset(current_setting('ep.a1')::uuid, 'european_partnership_model');
  assert (select bool_and((p->>g)::boolean) from unnest(partner_permission_groups()) g), 'EP4e preset turns every group on';
  perform admin_apply_partner_preset(current_setting('ep.a2')::uuid, 'european_partnership_model');
end $$;
reset role;

-- ===== EP5: costs — only super administrators submit, edit or delete =====
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-0000000000d7'] loop
    perform pg_temp.as_user(who); set local role authenticated;
    begin perform admin_save_partner_cost(null, current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000001', 1000, 'eur', 'venue', 'Room', 'shared', 'hq', true);
          raise exception 'EP5a % submitted a cost', who; exception when insufficient_privilege then null; end;
    begin insert into partner_costs(assignment_id, amount_cents, currency, category, description, cost_type, incurred_by, status)
          values (current_setting('ep.a1')::uuid, 1000, 'eur', 'venue', 'Direct insert', 'shared', 'hq', 'approved');
          raise exception 'EP5b % inserted a cost directly', who; exception when insufficient_privilege then null; end;
    begin perform admin_save_partner_sponsorship(null, current_setting('ep.a1')::uuid, null, 'Acme', 1000, 'eur', null, null);
          raise exception 'EP5c % recorded a sponsorship', who; exception when insufficient_privilege then null; end;
    begin perform admin_create_partner_payout(current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000001', null);
          raise exception 'EP5d % created a payout', who; exception when insufficient_privilege then null; end;
    begin perform admin_partner_costs(null, null, null); raise exception 'EP5e % listed all costs', who; exception when insufficient_privilege then null; end;
    begin perform admin_set_event_finance('ee000000-0000-0000-0000-000000000001', 'eur', 0); raise exception 'EP5f % changed VAT', who;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
-- A regular admin can't change VAT or currency by editing the event row directly either.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ begin
  begin update events set vat_rate_bp = 0 where id = 'ee000000-0000-0000-0000-000000000001'; raise exception 'EP5g admin edited VAT directly';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- The owner (super admin, MFA) submits E1's costs.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare a1 uuid := current_setting('ep.a1')::uuid; r jsonb; begin
  -- event currency must match; the event must be the partner's
  begin perform admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000001', 1000, 'usd', 'venue', 'Wrong currency', 'shared', 'hq', true);
        raise exception 'EP5h wrong currency'; exception when invalid_parameter_value then null; end;
  begin perform admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000005', 1000, 'eur', 'venue', 'Munich', 'shared', 'hq', true);
        raise exception 'EP5i unassigned event'; exception when invalid_parameter_value then null; end;
  begin update events set currency = 'usd' where id = 'ee000000-0000-0000-0000-000000000001'; raise exception 'EP5j currency changed after payments';
  exception when invalid_parameter_value then null; end;
  r := admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000001', 8000, 'eur', 'venue', 'Venue rental', 'shared', 'hq', true);
  assert r->>'status' = 'pending', 'EP5k submitted cost is pending';
  perform set_config('ep.c1', r->>'id', false);
  perform set_config('ep.c2', (admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000001', 5000, 'eur', 'catering', 'Catering (stays pending)', 'shared', 'hq', true))->>'id', false);
  perform set_config('ep.c3', (admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000001', 3000, 'eur', 'marketing', 'Ads (will be rejected)', 'shared', 'hq', true))->>'id', false);
  r := admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000001', 2000, 'eur', 'city_partner', 'City partner pay', 'individual', 'partner', true);
  assert r->>'status' = 'recorded', 'EP5l individual cost is recorded';
  perform set_config('ep.c4', r->>'id', false);
  perform set_config('ep.c5', (admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000001', 1500, 'eur', 'travel', 'HQ travel', 'individual', 'hq', true))->>'id', false);
  r := admin_save_partner_cost(null, a1, 'ee000000-0000-0000-0000-000000000002', 20000, 'eur', 'venue', 'Venue (loss event)', 'shared', 'hq', false);
  assert r->>'status' = 'draft', 'EP5m saved as draft';
  perform set_config('ep.c8', r->>'id', false);
  -- draft → delete → gone; versions kept
  r := admin_save_partner_cost(null, a1, null, 700, 'eur', 'other', 'Draft to delete', 'shared', 'hq', false);
  perform admin_delete_partner_cost((r->>'id')::uuid);
  assert not exists (select 1 from partner_costs where id = (r->>'id')::uuid), 'EP5n deleted';
  assert exists (select 1 from partner_cost_versions where cost_id = (r->>'id')::uuid and action = 'deleted'), 'EP5o deleted version kept';
end $$;
reset role;
-- Petra was emailed for each pending shared cost (she has cost approvals).
do $$ begin
  assert (select count(*) from email_outbox where template = 'partner_cost_pending' and to_email = 'petra@partner.test') = 3, 'EP5p pending emails';
  assert (select payload->>'event' from email_outbox where dedupe_key = 'partner_cost_pending:' || current_setting('ep.c1') || ':1') like 'AI Pitch Night: Profitable%', 'EP5q email names the event';
end $$;

-- ===== EP6: profit changes only with approved shared costs =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ declare ev jsonb; l jsonb; begin
  select x into ev from jsonb_array_elements(partner_dashboard()->'events') x where x->>'id' = 'ee000000-0000-0000-0000-000000000001';
  -- revenue 30000 − fees 926 − VAT 4790 (30000 × 19/119) = 24284 while every cost is pending, rejected or individual
  assert (ev->>'revenue_cents')::int = 30000 and (ev->>'processing_fees_cents')::int = 926 and (ev->>'vat_cents')::int = 4790, 'EP6a E1 base figures ' || ev::text;
  assert (ev->>'approved_shared_costs_cents')::int = 0 and (ev->>'distributable_profit_cents')::int = 24284, 'EP6b pending cost not deducted';
  l := partner_costs_list();
  assert jsonb_array_length(l) = 4, 'EP6c Petra sees 3 shared costs + her own individual one (not HQ''s, not drafts): ' || jsonb_array_length(l);
  assert not exists (select 1 from jsonb_array_elements(l) x where x->>'id' in (current_setting('ep.c5'), current_setting('ep.c8'))), 'EP6d HQ individual / draft hidden';
  assert (select bool_and((x->>'can_decide')::boolean = (x->>'status' = 'pending')) from jsonb_array_elements(l) x), 'EP6e can decide pending ones';
  -- reject needs a reason
  begin perform partner_decide_cost(current_setting('ep.c3')::uuid, false, ' '); raise exception 'EP6f reject without reason';
  exception when invalid_parameter_value then null; end;
  -- individual costs can't be "approved"
  begin perform partner_decide_cost(current_setting('ep.c4')::uuid, true, null); raise exception 'EP6g approved an individual cost';
  exception when invalid_parameter_value then null; end;
  perform partner_decide_cost(current_setting('ep.c1')::uuid, true, null);
  perform partner_decide_cost(current_setting('ep.c3')::uuid, false, 'Not agreed in advance');
  begin perform partner_decide_cost(current_setting('ep.c1')::uuid, false, 'changed my mind'); raise exception 'EP6h decided twice';
  exception when invalid_parameter_value then null; end;
  select x into ev from jsonb_array_elements(partner_dashboard()->'events') x where x->>'id' = 'ee000000-0000-0000-0000-000000000001';
  -- Hand-worked case 1 (profitable event): 30000 − 926 − 4790 − 8000 = 16284 → partner 8142, HQ 8142.
  -- The pending €50 catering, the rejected €30 ads and the individual costs are all excluded.
  assert (ev->>'approved_shared_costs_cents')::int = 8000 and (ev->>'shared_expenses_cents')::int = 13716, 'EP6i shared expenses';
  assert (ev->>'distributable_profit_cents')::int = 16284 and (ev->>'partner_share_cents')::int = 8142 and (ev->>'hq_share_cents')::int = 8142, 'EP6j case 1 ' || ev::text;
end $$;
reset role;
do $$ begin
  assert (select status = 'approved' and decided_by = '00000000-0000-0000-0000-0000000000d1' and decided_at is not null
            and submitted_by = '00000000-0000-0000-0000-00000000000a' and submitted_at is not null
            from partner_costs where id = current_setting('ep.c1')::uuid), 'EP6k submitter and approver recorded';
  assert (select status = 'rejected' and rejection_reason = 'Not agreed in advance' from partner_costs where id = current_setting('ep.c3')::uuid), 'EP6l rejection reason';
  assert (select count(*) from email_outbox where template = 'partner_cost_decided' and to_email = 'owner@test.dev') = 2, 'EP6m decision emails to the submitter';
  assert (select payload->>'decision' from email_outbox where dedupe_key = 'partner_cost_decided:' || current_setting('ep.c3') || ':1') = 'rejected', 'EP6n rejected email';
end $$;

-- ===== EP7: without "cost approvals" a partner can't decide; the super admin sees a warning =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_set_partner_permissions(current_setting('ep.a1')::uuid,
  (select jsonb_object_agg(g, g <> 'cost_approvals') from unnest(partner_permission_groups()) g));
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ begin
  begin perform partner_decide_cost(current_setting('ep.c2')::uuid, true, null); raise exception 'EP7a approved without permission';
  exception when insufficient_privilege then null; end;
  begin perform partner_decide_cost(current_setting('ep.c2')::uuid, false, 'no'); raise exception 'EP7b rejected without permission';
  exception when insufficient_privilege then null; end;
  assert (select bool_and(not (x->>'can_decide')::boolean) from jsonb_array_elements(partner_costs_list()) x), 'EP7c list says she can''t decide';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare w jsonb; begin
  w := admin_partner_costs(null, null, null)->'warnings';
  assert exists (select 1 from jsonb_array_elements(w) x where x->>'assignment_id' = current_setting('ep.a1') and x->>'reason' = 'no_cost_approvals'
                   and (x->>'pending')::int = 1), 'EP7d warning for pending costs without cost approvals: ' || w::text;
  -- filters
  assert jsonb_array_length(admin_partner_costs('pending', null, null)->'costs') = 1, 'EP7e filter by status';
  assert jsonb_array_length(admin_partner_costs(null, current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000002')->'costs') = 1, 'EP7f filter by partner and event';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_apply_partner_preset(current_setting('ep.a1')::uuid, 'european_partnership_model');
reset role;

-- ===== EP8: a super admin can't approve their own cost (Sam is super admin AND partner for Hamburg) =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ declare a3 uuid; begin
  a3 := admin_assign_partner('00000000-0000-0000-0000-0000000000d6', current_date - 1, null);
  perform set_config('ep.a3', a3::text, false);
  perform admin_set_partner_location(a3, 'cc000000-0000-0000-0000-000000000004', true);
  perform admin_apply_partner_preset(a3, 'european_partnership_model');
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d6'); set role authenticated;
do $$ declare r jsonb; begin
  r := admin_save_partner_cost(null, current_setting('ep.a3')::uuid, 'ee000000-0000-0000-0000-000000000008', 1000, 'eur', 'venue', 'Own cost', 'shared', 'hq', true);
  begin perform partner_decide_cost((r->>'id')::uuid, true, null); raise exception 'EP8a super admin approved own cost';
  exception when insufficient_privilege then null; end;
  assert (select bool_and(not (x->>'can_decide')::boolean) from jsonb_array_elements(partner_costs_list()) x), 'EP8b own cost not decidable';
end $$;
reset role;

-- ===== EP9: hand-worked cases 2–4 =====
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare a1 uuid := current_setting('ep.a1')::uuid; begin
  perform admin_save_partner_cost(current_setting('ep.c8')::uuid, a1, 'ee000000-0000-0000-0000-000000000002', 20000, 'eur', 'venue', 'Venue (loss event)', 'shared', 'hq', true);
  -- Case 4 (partner financial sponsorship on E4): €30.00
  perform set_config('ep.s1', admin_save_partner_sponsorship(null, a1, 'ee000000-0000-0000-0000-000000000004', 'Acme GmbH', 3000, 'eur', current_date, 'Secured by Petra')::text, false);
  begin perform admin_save_partner_sponsorship(null, a1, 'ee000000-0000-0000-0000-000000000006', 'Wrong partner', 3000, 'eur', null, null); raise exception 'EP9a sponsorship on another partner''s event';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
select partner_decide_cost(current_setting('ep.c8')::uuid, true, null);
do $$ declare d jsonb; e2 jsonb; e3 jsonb; e4 jsonb; t jsonb; begin
  d := partner_dashboard();
  select x into e2 from jsonb_array_elements(d->'events') x where x->>'id' = 'ee000000-0000-0000-0000-000000000002';
  select x into e3 from jsonb_array_elements(d->'events') x where x->>'id' = 'ee000000-0000-0000-0000-000000000003';
  select x into e4 from jsonb_array_elements(d->'events') x where x->>'id' = 'ee000000-0000-0000-0000-000000000004';
  -- Case 2 (approved shared loss): 10000 − 278 − 1597 − 20000 = −11875 → partner −5937, HQ −5938 (HQ keeps the odd cent).
  assert (e2->>'vat_cents')::int = 1597 and (e2->>'processing_fees_cents')::int = 278, 'EP9b E2 VAT and fee ' || e2::text;
  assert (e2->>'distributable_profit_cents')::int = -11875 and (e2->>'partner_share_cents')::int = -5937 and (e2->>'hq_share_cents')::int = -5938, 'EP9c case 2 ' || e2::text;
  -- Case 3 (refunds and chargebacks): gross 40000 − refunds 12500 − chargeback 10000 = 17500; the won dispute isn't deducted.
  -- Fees: 4 × 278 + dispute fee 1389 = 2501. VAT 17500 × 19/119 = 2794. Profit 12205 → partner 6102, HQ 6103.
  assert (e3->>'gross_sales_cents')::int = 40000 and (e3->>'refunds_cents')::int = 12500 and (e3->>'chargebacks_cents')::int = 10000, 'EP9d E3 sales ' || e3::text;
  assert (e3->>'revenue_cents')::int = 17500 and (e3->>'processing_fees_cents')::int = 2501 and (e3->>'vat_cents')::int = 2794, 'EP9e E3 figures ' || e3::text;
  assert (e3->>'distributable_profit_cents')::int = 12205 and (e3->>'partner_share_cents')::int = 6102 and (e3->>'hq_share_cents')::int = 6103, 'EP9f case 3';
  -- Case 4 (partner sponsorship): 10000 − 290 (EUR fee, no conversion) − 1597 + 3000 = 11113 → partner 5556, HQ 5557.
  assert (e4->>'processing_fees_cents')::int = 290 and (e4->>'sponsorships_cents')::int = 3000, 'EP9g E4 fee and sponsorship ' || e4::text;
  assert (e4->>'distributable_profit_cents')::int = 11113 and (e4->>'partner_share_cents')::int = 5556 and (e4->>'hq_share_cents')::int = 5557, 'EP9h case 4';
  assert jsonb_array_length(d->'sponsorships') = 1 and (d->'sponsorships'->0->>'partner_share_cents')::int = 1500, 'EP9i sponsorships listed';
  -- Totals to date (EUR) are the sums of the events: profit 16284 − 11875 + 12205 + 11113 = 27727.
  t := d->'totals_to_date'->0;
  assert t->>'currency' = 'eur' and (t->>'distributable_profit_cents')::int = 27727 and (t->>'revenue_cents')::int = 67500, 'EP9j totals ' || t::text;
  assert (t->>'partner_share_cents')::int = 8142 - 5937 + 6102 + 5556, 'EP9k partner total';
  assert jsonb_array_length(d->'totals_by_month') = 3, 'EP9l three months (Nov, Dec, and June for the undated event)';
  -- VIP payments are never in the revenue: E-events only count ticket and presenter payments.
  assert not (d::text like '%in_ep_vip%') and not (d::text like '%buyer%') and not (d::text like '%Attendee%'), 'EP9m no VIP payments or attendee data';
end $$;
reset role;

-- ===== EP10: editing an approved cost sends it back to pending; profit changes only after re-approval =====
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare r jsonb; begin
  r := admin_save_partner_cost(null, current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000003', 1000, 'eur', 'av_production', 'Sound', 'shared', 'hq', true);
  perform set_config('ep.c7', r->>'id', false);
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
select partner_decide_cost(current_setting('ep.c7')::uuid, true, null);
do $$ begin assert (select (x->>'distributable_profit_cents')::int from jsonb_array_elements(partner_dashboard()->'events') x
                      where x->>'id' = 'ee000000-0000-0000-0000-000000000003') = 11205, 'EP10a approved cost deducted'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare r jsonb; begin
  r := admin_save_partner_cost(current_setting('ep.c7')::uuid, current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000003', 1200, 'eur', 'av_production', 'Sound + lights', 'shared', 'hq', false);
  assert r->>'status' = 'pending', 'EP10b edited approved cost is pending again';
  assert (select count(*) from partner_cost_versions where cost_id = current_setting('ep.c7')::uuid) = 3, 'EP10c three versions kept';
  assert (select (snapshot->>'amount_cents')::int from partner_cost_versions where cost_id = current_setting('ep.c7')::uuid and action = 'approved') = 1000, 'EP10d old version kept';
  assert exists (select 1 from audit_logs where action = 'partner_cost_edited' and entity_id = current_setting('ep.c7')
                   and (details->'before'->>'status') = 'approved' and (details->'before'->>'amount_cents')::int = 1000
                   and (details->'after'->>'amount_cents')::int = 1200), 'EP10e audit before/after';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ begin
  assert (select (x->>'distributable_profit_cents')::int from jsonb_array_elements(partner_dashboard()->'events') x
           where x->>'id' = 'ee000000-0000-0000-0000-000000000003') = 12205, 'EP10f pending again: not deducted';
  perform partner_decide_cost(current_setting('ep.c7')::uuid, true, null);
  assert (select (x->>'distributable_profit_cents')::int from jsonb_array_elements(partner_dashboard()->'events') x
           where x->>'id' = 'ee000000-0000-0000-0000-000000000003') = 11005, 'EP10g re-approved: new amount deducted';
end $$;
reset role;

-- ===== EP11: payouts, adjustments after payout, carried losses =====
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare a1 uuid := current_setting('ep.a1')::uuid; p uuid; r record; begin
  begin perform admin_create_partner_payout(a1, 'ee000000-0000-0000-0000-000000000007', null); raise exception 'EP11a payout before the event';
  exception when invalid_parameter_value then null; end;
  p := admin_create_partner_payout(a1, 'ee000000-0000-0000-0000-000000000001', null);
  select * into r from partner_payouts where id = p;
  assert r.total_cents = 8142 and r.status = 'scheduled' and r.due_on = date '2026-11-24' and r.currency = 'eur', 'EP11b E1 payout 8142 due 14 days later';
  begin perform admin_create_partner_payout(a1, 'ee000000-0000-0000-0000-000000000001', null); raise exception 'EP11c second payout for one event';
  exception when unique_violation then null; end;
  assert (select settled_payout_id = p and settled_amount_cents = 8000 from partner_costs where id = current_setting('ep.c1')::uuid), 'EP11d cost settled';
  begin perform admin_delete_partner_cost(current_setting('ep.c1')::uuid); raise exception 'EP11e deleted a settled cost';
  exception when invalid_parameter_value then null; end;
  perform set_config('ep.p1', p::text, false);
end $$;
reset role;
-- After the payout: a late €30 refund on E1 and a new €10 cost for E1, approved by Petra.
update payments set refunded_cents = 3000, status = 'partially_refunded' where id = 'aa000000-0000-0000-0000-000000000011';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
select set_config('ep.c6', (admin_save_partner_cost(null, current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000001', 1000, 'eur', 'printing', 'Late printing invoice', 'shared', 'hq', true))->>'id', false);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
select partner_decide_cost(current_setting('ep.c6')::uuid, true, null);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare a1 uuid := current_setting('ep.a1')::uuid; p uuid; r record; begin
  p := admin_create_partner_payout(a1, 'ee000000-0000-0000-0000-000000000002', null);
  select * into r from partner_payouts where id = p;
  -- E2 share −5937; E1 late refund: base 24284 → 27000 − 926 − 4311 = 21763, Δ −2521 → −1260; late cost −500.
  assert (select amount_cents from partner_payout_lines where payout_id = p and line_type = 'event_share') = -5937, 'EP11f E2 share';
  assert (select amount_cents from partner_payout_lines where payout_id = p and line_type = 'revenue_adjustment') = -1260, 'EP11g late refund adjustment';
  assert (select amount_cents from partner_payout_lines where payout_id = p and line_type = 'cost_adjustment' and cost_id = current_setting('ep.c6')::uuid) = -500,
    'EP11h cost approved after payout is its own line';
  assert (select description from partner_payout_lines where payout_id = p and line_type = 'cost_adjustment') like 'Cost approved after payout%', 'EP11i line text';
  assert r.total_cents = -7697 and r.status = 'carried_forward', 'EP11j negative payout carried forward: ' || r.total_cents;
  assert not exists (select 1 from partner_payout_lines where payout_id = p and cost_id = current_setting('ep.c2')::uuid), 'EP11k pending cost not settled';
  -- E3: share 5502 (after the €12 cost), plus the carried −7697 → −2195, carried again.
  p := admin_create_partner_payout(a1, 'ee000000-0000-0000-0000-000000000003', null);
  assert (select total_cents from partner_payouts where id = p) = 5502 - 7697, 'EP11l E3 payout with carried balance';
  assert (select status from partner_payouts where id = p) = 'carried_forward', 'EP11m carried again';
  -- E4: share 5556 − 2195 = 3361, scheduled.
  p := admin_create_partner_payout(a1, 'ee000000-0000-0000-0000-000000000004', null);
  assert (select total_cents from partner_payouts where id = p) = 3361 and (select status from partner_payouts where id = p) = 'scheduled', 'EP11n E4 payout';
  assert (select count(*) from partner_payouts where assignment_id = a1 and status = 'carried_forward' and carried_into_payout_id is null) = 0, 'EP11o every carry consumed';
  begin perform admin_mark_partner_payout_paid(p, current_date, ''); raise exception 'EP11p paid without reference';
  exception when invalid_parameter_value then null; end;
  perform admin_mark_partner_payout_paid(p, current_date, 'SEPA-2026-001');
  assert (select status = 'paid' and reference = 'SEPA-2026-001' from partner_payouts where id = p), 'EP11q marked paid';
  -- Editing a settled, approved cost (E1 venue 8000 → 9000): pending → reversal line; re-approved → only the difference.
  perform admin_save_partner_cost(current_setting('ep.c1')::uuid, a1, 'ee000000-0000-0000-0000-000000000001', 9000, 'eur', 'venue', 'Venue rental (final invoice)', 'shared', 'hq', false);
  assert exists (select 1 from jsonb_array_elements((admin_partner_finance(a1)->'adjustments_preview'->0->'lines')) x
                  where x->>'cost_id' = current_setting('ep.c1') and (x->>'amount_cents')::int = 4000), 'EP11r pending again: the settled half comes back';
  -- Regional items: a €20.01 sponsorship and a €10 regional shared cost.
  perform admin_save_partner_sponsorship(null, a1, null, 'Regional Bank', 2001, 'eur', current_date, null);
  perform set_config('ep.c9', (admin_save_partner_cost(null, a1, null, 1000, 'eur', 'marketing', 'Regional campaign', 'shared', 'hq', true))->>'id', false);
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
select partner_decide_cost(current_setting('ep.c1')::uuid, true, null);
select partner_decide_cost(current_setting('ep.c9')::uuid, true, null);
do $$ declare d jsonb; begin
  d := partner_dashboard();
  assert (d->'regional'->0->>'sponsorships_cents')::int = 2001 and (d->'regional'->0->>'approved_shared_costs_cents')::int = 1000
     and (d->'regional'->0->>'partner_share_cents')::int = 1000 - 500, 'EP11s regional figures ' || (d->'regional')::text;
  assert jsonb_array_length(d->'payouts') = 4, 'EP11t partner sees her payouts';
  assert not ((d->'payouts'->0) ? 'reference') and not (d->'payouts'->0->'lines'->0 ? 'details'), 'EP11u no internal payout details';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare a1 uuid := current_setting('ep.a1')::uuid; p uuid; begin
  p := admin_create_partner_payout(a1, null, 'eur');
  -- c1 re-approved at 9000 (settled 8000) → −500; regional sponsorship +1000; regional cost −500 → total 0.
  assert (select amount_cents from partner_payout_lines where payout_id = p and cost_id = current_setting('ep.c1')::uuid) = -500, 'EP11v changed cost: only the difference';
  assert (select amount_cents from partner_payout_lines where payout_id = p and line_type = 'regional_sponsorship') = 1000, 'EP11w regional sponsorship half';
  assert (select amount_cents from partner_payout_lines where payout_id = p and line_type = 'regional_cost') = -500, 'EP11x regional cost half';
  assert (select total_cents from partner_payouts where id = p) = 0, 'EP11y adjustments-only total';
  perform admin_mark_partner_payout_paid(p, current_date, null);
  begin perform admin_create_partner_payout(a1, null, 'eur'); raise exception 'EP11z nothing left to settle';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- ===== EP12: receipts (private bucket) =====
insert into storage.objects(bucket_id, name) values
  ('partner-receipts', current_setting('ep.c1') || '/venue.pdf'),
  ('partner-receipts', current_setting('ep.c5') || '/hq-travel.pdf');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ declare c6 uuid; r jsonb; begin
  perform admin_set_partner_cost_receipt(current_setting('ep.c1')::uuid, current_setting('ep.c1') || '/venue.pdf');
  perform admin_set_partner_cost_receipt(current_setting('ep.c5')::uuid, current_setting('ep.c5') || '/hq-travel.pdf');
  begin perform admin_set_partner_cost_receipt(current_setting('ep.c2')::uuid, current_setting('ep.c1') || '/venue.pdf'); raise exception 'EP12a receipt from another cost''s folder';
  exception when invalid_parameter_value then null; end;
  -- Skopje cost with a receipt (Marko's)
  r := admin_save_partner_cost(null, current_setting('ep.a2')::uuid, 'ee000000-0000-0000-0000-000000000006', 2500, 'eur', 'venue', 'Skopje venue', 'shared', 'hq', true);
  perform set_config('ep.c10', r->>'id', false);
  insert into storage.objects(bucket_id, name) values ('partner-receipts', (r->>'id') || '/skopje.pdf');   -- super admin may upload
  perform admin_set_partner_cost_receipt((r->>'id')::uuid, (r->>'id') || '/skopje.pdf');
  assert (select count(*) from storage.objects where bucket_id = 'partner-receipts') = 3, 'EP12b super admin sees every receipt';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ begin
  assert (select array_agg(name) from storage.objects where bucket_id = 'partner-receipts') = array[current_setting('ep.c1') || '/venue.pdf'],
    'EP12c Petra sees only her shared cost''s receipt (not HQ''s individual one, not Skopje''s)';
  begin insert into storage.objects(bucket_id, name) values ('partner-receipts', current_setting('ep.c1') || '/fake.pdf'); raise exception 'EP12d partner uploaded';
  exception when insufficient_privilege then null; end;
  assert not exists (select 1 from jsonb_array_elements(partner_costs_list()) x where x->>'id' = current_setting('ep.c10')), 'EP12e other partner''s cost hidden';
  begin perform partner_decide_cost(current_setting('ep.c10')::uuid, true, null); raise exception 'EP12f decided another partner''s cost';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
-- Regular admin: no receipts, no cost rows.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'partner-receipts') = 0, 'EP12g regular admin sees receipts';
  assert (select count(*) from partner_costs) = 0, 'EP12h regular admin reads costs';
end $$;
reset role;

-- ===== EP13: removing a location or a permission takes effect immediately =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_set_partner_location(current_setting('ep.a1')::uuid, 'cc000000-0000-0000-0000-000000000001', false);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ begin
  assert jsonb_array_length(partner_dashboard()->'events') = 0, 'EP13a past events gone with the location';
  assert not exists (select 1 from jsonb_array_elements(partner_costs_list()) x where x->>'event_id' is not null), 'EP13b event costs gone';
  assert (select count(*) from storage.objects where bucket_id = 'partner-receipts') = 0, 'EP13c receipts gone';
  assert (select count(*) from jsonb_array_elements(partner_dashboard()->'payouts') x where x->>'event' = 'Event no longer assigned' and x->>'event_id' is null) = 4
     and not exists (select 1 from jsonb_array_elements(partner_dashboard()->'payouts') x, jsonb_array_elements(x->'lines') l
                      where l->>'description' like '%Pitch Night%'), 'EP13d payouts no longer name or identify the events';
end $$;
reset role;
-- Grant one event back, exclude another: exactly that event comes back.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_set_partner_location(current_setting('ep.a1')::uuid, 'cc000000-0000-0000-0000-000000000001', true);
select admin_set_partner_event_access(current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000007', 'exclude');
select admin_set_partner_event_access(current_setting('ep.a1')::uuid, 'ee000000-0000-0000-0000-000000000005', 'grant');
select admin_set_partner_permissions(current_setting('ep.a1')::uuid, '{"tickets_sold": true, "event_revenue": true}');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ declare d jsonb; ids text[]; begin
  d := partner_dashboard();
  select array_agg(x->>'id' order by x->>'id') into ids from jsonb_array_elements(d->'events') x;
  assert 'ee000000-0000-0000-0000-000000000005' = any(ids) and not ('ee000000-0000-0000-0000-000000000007' = any(ids)), 'EP13e grant and exclude';
  assert not (d ? 'payouts') and not (d ? 'sponsorships') and not (d ? 'regional'), 'EP13f switched-off groups gone';
  assert not ((d->'events'->0) ? 'partner_share_cents') and (d->'events'->0) ? 'revenue_cents', 'EP13g only the groups on';
  begin perform partner_costs_list(); raise exception 'EP13h costs after cost details off'; exception when insufficient_privilege then null; end;
  begin perform partner_decide_cost(current_setting('ep.c2')::uuid, true, null); raise exception 'EP13i decided after permission off';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===== EP14: access ends at the end date and on revocation =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_update_partner_dates(current_setting('ep.a1')::uuid, current_date - 60, current_date - 1);
select admin_revoke_partner(current_setting('ep.a2')::uuid, 'Partnership ended');
reset role;
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d2'] loop
    perform pg_temp.as_user(who); set local role authenticated;
    assert not (partner_me()->>'access')::boolean, 'EP14a ' || who || ' still has access';
    begin perform partner_dashboard(); raise exception 'EP14b % read the dashboard after access ended', who; exception when insufficient_privilege then null; end;
    assert (select count(*) from storage.objects where bucket_id = 'partner-receipts') = 0, 'EP14c receipts after access ended';
    reset role;
  end loop;
end $$;
-- the end date set back: access returns (dates are computed, nothing is stored as a status)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
select admin_update_partner_dates(current_setting('ep.a1')::uuid, current_date - 60, current_date);
do $$ begin
  begin perform admin_update_partner_dates(current_setting('ep.a2')::uuid, current_date, null); raise exception 'EP14d revoked dates changed';
  exception when invalid_parameter_value then null; end;
  -- Skopje is free again once Marko's assignment is revoked
  assert (select x->>'state' from jsonb_array_elements(admin_partners()) x where x->>'id' = current_setting('ep.a2')) = 'revoked', 'EP14e revoked state';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); set role authenticated;
do $$ begin assert (partner_me()->>'access')::boolean, 'EP14f access through the end date (inclusive)'; end $$;
reset role;
-- Super admin warning when the partner is no longer active but costs wait (Marko's Skopje cost).
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
do $$ begin
  assert exists (select 1 from jsonb_array_elements(admin_partner_costs(null, null, null)->'warnings') x
                  where x->>'assignment_id' = current_setting('ep.a2') and x->>'reason' = 'inactive'), 'EP14g warning for an inactive partner';
  begin perform admin_save_partner_cost(null, current_setting('ep.a2')::uuid, null, 100, 'eur', 'other', 'After revocation', 'shared', 'hq', true);
        raise exception 'EP14h cost for a revoked partner'; exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- ===== EP15: the audit log has every change (who, when, before and after) =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ declare a jsonb; begin
  a := admin_partner_audit(current_setting('ep.a1')::uuid, 500);
  assert (select array_agg(distinct x->>'action' order by x->>'action') from jsonb_array_elements(a) x) @>
         array['partner_assigned','partner_dates_changed','partner_location_added','partner_location_removed','partner_event_access',
               'partner_permissions_changed','partner_cost_created','partner_cost_edited','partner_cost_approved','partner_cost_rejected',
               'partner_cost_deleted','partner_cost_receipt','partner_sponsorship_added','partner_payout_created','partner_payout_paid'],
    'EP15a actions: ' || (select string_agg(distinct x->>'action', ',') from jsonb_array_elements(a) x);
  assert (select bool_and(x->>'actor' is not null and x->>'at' is not null) from jsonb_array_elements(a) x), 'EP15b who and when';
  assert exists (select 1 from jsonb_array_elements(a) x where x->>'action' = 'partner_permissions_changed'
                   and (x->'before'->>'payouts')::boolean and not (x->'after'->>'payouts')::boolean), 'EP15c permission before/after';
  assert exists (select 1 from jsonb_array_elements(admin_partner_audit(current_setting('ep.a2')::uuid)) x where x->>'action' = 'partner_revoked'
                   and x->'before'->>'revoked_at' is null and x->'after'->>'revoked_at' is not null), 'EP15d revocation before/after';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from audit_logs where action = 'event_finance_settings' and entity_id = 'ee000000-0000-0000-0000-000000000001') is false,
    'EP15e no VAT change happened, so none is logged';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); set role authenticated;
select admin_set_event_finance('ee000000-0000-0000-0000-000000000007', 'eur', 2000);
reset role;
do $$ begin
  assert exists (select 1 from audit_logs where action = 'event_finance_settings' and entity_id = 'ee000000-0000-0000-0000-000000000007'
                   and details->'before'->>'vat_rate_bp' is null and (details->'after'->>'vat_rate_bp')::int = 2000), 'EP15f VAT change audited';
end $$;

-- ===== EP16: Stripe webhook helpers (service role only) =====
do $$ begin
  assert has_function_privilege('service_role', 'public.record_payment_fee_details(text,text,numeric)', 'execute'), 'EP16a service role';
  assert not has_function_privilege('authenticated', 'public.record_payment_fee_details(text,text,numeric)', 'execute'), 'EP16b not users';
  assert not has_function_privilege('authenticated', 'public.partner_event_figures(uuid)', 'execute'), 'EP16c figures are internal';
  assert not has_function_privilege('anon', 'public.partner_dashboard()', 'execute'), 'EP16d anon';
  perform record_payment_fee_details('cs_ep_61', 'USD', 1.1);
  assert (select fee_currency = 'usd' and fee_exchange_rate = 1.1 from payments where stripe_session_id = 'cs_ep_61'), 'EP16e fee details stored';
  perform record_dispute_fee('dp_ep_lost', 1500, 'usd', 1.08);
end $$;


-- ===== EP17: deleting a revoked partner (migration 41) =====
reset role;
insert into cities(id, slug, name, country_code, region, timezone) values
 ('cc000000-0000-0000-0000-000000000009','ep-lyon','Lyon','FR','europe','Europe/Paris');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ declare a uuid; begin
  a := admin_assign_partner('00000000-0000-0000-0000-0000000000d3', current_date, null);   -- Vera (VIP)
  perform admin_set_partner_location(a, 'cc000000-0000-0000-0000-000000000009', true);
  perform admin_apply_partner_preset(a, 'european_partnership_model');
  perform set_config('ep.a3', a::text, false);
  begin perform admin_delete_managing_partner(a); raise exception 'EP17a deleted an active partner';
  exception when invalid_parameter_value then null; end;
  perform admin_revoke_partner(a, 'test');
end $$;
reset role;
-- Nobody but an admin (with the authenticator code) can delete.
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d3',
                             '00000000-0000-0000-0000-0000000000d7', '00000000-0000-0000-0000-0000000000d5:aal1'] loop
    if who like '%:aal1' then
      perform set_config('request.jwt.claims', json_build_object('sub', split_part(who, ':', 1), 'role', 'authenticated', 'aal', 'aal1')::text, true);
    else perform pg_temp.as_user(who); end if;
    set local role authenticated;
    begin perform admin_delete_managing_partner(current_setting('ep.a3')::uuid); raise exception 'EP17b % deleted a partner', who;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
  begin set local role anon; perform admin_delete_managing_partner(current_setting('ep.a3')::uuid); raise exception 'EP17c anon deleted';
  exception when insufficient_privilege then null; end;
  reset role;
  assert exists (select 1 from partner_assignments where id = current_setting('ep.a3')::uuid), 'EP17d still there';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ begin
  perform admin_delete_managing_partner(current_setting('ep.a3')::uuid);
  -- a revoked partner with money records can't be deleted
  perform admin_revoke_partner(current_setting('ep.a1')::uuid, 'test');
  begin perform admin_delete_managing_partner(current_setting('ep.a1')::uuid); raise exception 'EP17e deleted a partner with costs and payouts';
  exception when foreign_key_violation then null; end;
  begin perform admin_delete_managing_partner(gen_random_uuid()); raise exception 'EP17f unknown id';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$ declare a3 uuid := current_setting('ep.a3')::uuid; l jsonb; begin
  assert not exists (select 1 from partner_assignments where id = a3), 'EP17g deleted';
  assert not exists (select 1 from partner_locations where assignment_id = a3)
     and not exists (select 1 from partner_permissions where assignment_id = a3), 'EP17h locations and permissions removed';
  select details into l from audit_logs where action = 'partner_deleted' and entity_id = a3::text;
  assert l->'before'->'person'->>'email' = 'vera@vip.test' or l->'before'->'person'->>'user_id' = '00000000-0000-0000-0000-0000000000d3', 'EP17i snapshot names the member';
  assert l->'before'->'locations' = '["Lyon"]'::jsonb and (l->'before'->'permissions'->>'payouts')::boolean, 'EP17j snapshot has locations and permissions';
  assert exists (select 1 from audit_logs where action = 'partner_revoked' and entity_id = a3::text), 'EP17k earlier history kept';
  assert exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000d3')
     and public.vip_has_access('00000000-0000-0000-0000-0000000000d3'), 'EP17l account and VIP untouched';
  assert exists (select 1 from partner_assignments where id = current_setting('ep.a1')::uuid), 'EP17m partner with records kept';
end $$;
-- the same member can be assigned again afterwards
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d5'); set role authenticated;
do $$ begin
  assert admin_assign_partner('00000000-0000-0000-0000-0000000000d3', current_date, null) is not null, 'EP17n can be assigned again';
end $$;
reset role;
rollback;
select 'ALL EUROPEAN PARTNER TESTS PASSED' as result;
