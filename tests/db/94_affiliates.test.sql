-- Affiliate Program (migration 37): role assignment, links, consented clicks, server-side attribution, commissions per
-- ticket, presenters paid after approval, refunds, chargebacks, cancellations, duplicate webhooks, prospective rate
-- changes, suspension, availability, payouts, the portal's data, event finance and every negative path.
-- Users: ...00a = super administrator (security.test.sql), ...012 = admin, ...013 = Boston city manager.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
create function pg_temp.as_none() returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '', false); perform set_config('request.jwt.claims', '', false); end $$;
insert into auth.users(id, email, email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000a1','ava@aff.test', now()),    -- affiliate
 ('00000000-0000-0000-0000-0000000000a2','ben@aff.test', now()),    -- second affiliate
 ('00000000-0000-0000-0000-0000000000a3','cal@aff.test', now());    -- ordinary member
update profiles set first_name = 'Ava' where id = '00000000-0000-0000-0000-0000000000a1';

-- Two events on sale (unlimited capacity), untouched by other test files.
update events set starts_at = now() + interval '40 days', venue_name = 'Hall', venue_commercial_ok = true,
  logistics_published = true, registration_status = 'open', capacity = null
 where slug in ('2027-11-the-future-of-work', '2027-12-the-annual-ai-gathering');
create temp table x as select
  (select id from events where slug = '2027-11-the-future-of-work') ev,
  (select id from ticket_types where kind = 'general' and event_id = (select id from events where slug = '2027-11-the-future-of-work')) ga,
  (select id from events where slug = '2027-12-the-annual-ai-gathering') ev2,
  (select id from ticket_types where kind = 'general' and event_id = (select id from events where slug = '2027-12-the-annual-ai-gathering')) ga2;
grant select on x to anon, authenticated;

-- buy(token, session, email, amount, event, type): reserve, attach the referral (as create-checkout does), attach the
-- Stripe session, then the webhook confirmation. Returns the confirm_checkout() result.
create function pg_temp.buy(tok text, sess text, email text default 'buyer@shop.test', amt int default 4900,
  p_ev uuid default null, p_tt uuid default null, buyer uuid default null) returns jsonb language plpgsql as $$
declare r jsonb; begin
  r := reserve_ticket(coalesce(p_ev, (select x.ev from x)), coalesce(p_tt, (select x.ga from x)));
  if not (r->>'ok')::bool then raise exception 'reserve failed: %', r; end if;
  if tok is not null then perform affiliate_attach(tok, buyer, (r->>'reservation_id')::uuid, null); end if;
  perform attach_checkout_session((r->>'reservation_id')::uuid, sess);
  return confirm_checkout(sess, 'pi_' || sess, 'ch_' || sess, amt, 4900 - amt, 170, 'usd', email, 'Buyer Name');
end $$;
create temp table t (k text primary key, v text);
grant all on t to anon, authenticated, service_role;

-- F1 only a super administrator with the authenticator code can assign the role
do $$ declare who text; begin
  foreach who in array array[':aal1', '00000000-0000-0000-0000-0000000000a3:aal2', '00000000-0000-0000-0000-000000000013:aal2',
                             '00000000-0000-0000-0000-000000000012:aal2', '00000000-0000-0000-0000-00000000000a:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    execute case when split_part(who, ':', 1) = '' then 'set role anon' else 'set role authenticated' end;
    begin perform admin_assign_affiliate('ava@aff.test'); raise exception 'F1a % assigned the role', who;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
  -- an ordinary admin can't grant it directly either
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
  begin insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-0000000000a1', 'affiliate');
        raise exception 'F1b admin inserted the role'; exception when insufficient_privilege then null; end;
  reset role;
  assert not exists (select 1 from user_roles where role = 'affiliate'), 'F1c no role granted';
  assert not exists (select 1 from affiliates), 'F1d no affiliate';
end $$;

-- F2 the super administrator assigns it: role, active affiliate, a default link, activation email, audit
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_assign_affiliate('nobody@aff.test'); raise exception 'F2a unknown email'; exception when invalid_parameter_value then null; end;
  insert into t values ('a1', admin_assign_affiliate('ava@aff.test')::text), ('a2', admin_assign_affiliate(' BEN@aff.test '));
  perform admin_assign_affiliate('ava@aff.test');   -- again: no duplicate
end $$;
reset role; select pg_temp.as_none();
do $$ begin
  assert (select count(*) from user_roles where role = 'affiliate') = 2, 'F2b two roles';
  assert (select count(*) from affiliates) = 2 and (select status from affiliates where id = (select v from t where k='a1')::uuid) = 'active', 'F2c active';
  assert (select count(*) from affiliate_links where affiliate_id = (select v from t where k='a1')::uuid and kind = 'site') = 1, 'F2d default link';
  assert (select code from affiliate_links where affiliate_id = (select v from t where k='a1')::uuid) ~ '^[A-Za-z0-9]{10}$', 'F2e code format';
  assert not exists (select 1 from affiliate_links where code ilike '%0000%' or code ilike '%a1%'), 'F2f code is not the user id';
  assert (select count(*) from email_outbox where template = 'affiliate_activated' and to_email = 'ava@aff.test') >= 1, 'F2g activation email';
  assert (select payload->>'name' from email_outbox where template = 'affiliate_activated' and to_email = 'ava@aff.test' limit 1) = 'Ava', 'F2h first name';
  assert exists (select 1 from audit_logs where action = 'affiliate_assigned' and actor_id = '00000000-0000-0000-0000-00000000000a'), 'F2i audited';
  assert exists (select 1 from user_roles where user_id = '00000000-0000-0000-0000-0000000000a1' and role = 'affiliate'), 'F2j role row';
end $$;
insert into t select 'link1', code from affiliate_links where affiliate_id = (select v from t where k='a1')::uuid;
insert into t select 'link2', code from affiliate_links where affiliate_id = (select v from t where k='a2')::uuid;

-- F3 isolation: affiliates see only their own data through the portal functions; tables are closed
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ begin
  assert my_affiliate()->>'status' = 'active', 'F3a own record';
  assert jsonb_array_length(my_affiliate()->'links') = 1, 'F3b own links only';
  assert (my_affiliate()->>'ga_rate_cents')::int = 500 and (my_affiliate()->>'presenter_rate_cents')::int = 1000, 'F3c default rates $5/$10';
  assert (select count(*) from affiliates) = 0 and (select count(*) from affiliate_links) = 0
     and (select count(*) from affiliate_commissions) = 0 and (select count(*) from affiliate_payouts) = 0, 'F3d tables closed';
  begin perform count(*) from affiliate_clicks; raise exception 'F3e clicks readable'; exception when insufficient_privilege then null; end;
  begin perform admin_affiliates(); raise exception 'F3f admin list'; exception when insufficient_privilege then null; end;
  begin perform affiliate_record_click((select v from t where k='link1'), true, '1.2.3.4'); raise exception 'F3g record click';
  exception when insufficient_privilege then null; end;
  begin perform affiliate_attach(repeat('x', 32), null, gen_random_uuid(), null); raise exception 'F3h attach'; exception when insufficient_privilege then null; end;
  begin perform affiliate_jobs(); raise exception 'F3i jobs'; exception when insufficient_privilege then null; end;
  begin update affiliates set ga_rate_cents = 99999; exception when insufficient_privilege then null; end;
  begin insert into affiliate_commissions(affiliate_id) values (gen_random_uuid()); raise exception 'F3j insert commission';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- a member without the role
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3'); set role authenticated;
do $$ begin
  assert my_affiliate() is null, 'F3k not an affiliate';
  begin perform affiliate_portal_stats(); raise exception 'F3l stats'; exception when insufficient_privilege then null; end;
  begin perform affiliate_portal_transactions(); raise exception 'F3m transactions'; exception when insufficient_privilege then null; end;
  begin perform affiliate_create_link('site'); raise exception 'F3n link'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform my_affiliate(); raise exception 'F3o anon'; exception when insufficient_privilege then null; end;
  begin perform admin_record_payout(gen_random_uuid(), 1, current_date, 'x'); raise exception 'F3p anon payout'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- F4 links: event, city, campaign; validated; duplicates reuse the same code
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ declare a text; b text; begin
  a := affiliate_create_link('event', '2027-11-the-future-of-work', null, 'linkedin-dec');
  b := affiliate_create_link('event', '2027-11-the-future-of-work', null, 'LinkedIn-Dec');
  assert a = b, 'F4a duplicate reuses the code';
  perform affiliate_create_link('city', null, 'boston', null);
  begin perform affiliate_create_link('event', 'no-such-event'); raise exception 'F4b bad event'; exception when invalid_parameter_value then null; end;
  begin perform affiliate_create_link('city', null, 'atlantis'); raise exception 'F4c bad city'; exception when invalid_parameter_value then null; end;
  begin perform affiliate_create_link('site', null, null, 'Bad Campaign!'); raise exception 'F4d bad campaign'; exception when invalid_parameter_value then null; end;
  assert jsonb_array_length(my_affiliate()->'links') = 3, 'F4e three links';
  insert into t values ('link_ev', a);
end $$;
reset role;

-- F5 clicks (service role, from the affiliate-click Edge Function)
set role service_role; select pg_temp.as_none();
do $$ declare r jsonb; begin
  r := affiliate_record_click((select v from t where k='link_ev'), true, '203.0.113.7');
  assert (r->>'ok')::bool and char_length(r->>'token') >= 32, 'F5a consented click gets a token';
  assert (r->>'expires_at')::timestamptz between now() + interval '15 days' - interval '1 minute' and now() + interval '15 days', 'F5b 15 days';
  insert into t values ('tok1', r->>'token');
  r := affiliate_record_click((select v from t where k='link_ev'), false, '203.0.113.7');
  assert (r->>'ok')::bool and r->>'token' is null, 'F5c no consent: counted, no token';
  assert not (affiliate_record_click('ZZZZZZZZZZ', true, '1.1.1.1')->>'ok')::bool, 'F5d unknown code';
  -- counted on arrival, then consent: the same visit is upgraded, not counted twice
  perform affiliate_record_click((select v from t where k='link_ev'), false, '192.0.2.50');
  r := affiliate_record_click((select v from t where k='link_ev'), true, '192.0.2.50');
  assert (r->>'token') is not null, 'F5h upgraded visit gets a token';
  insert into t values ('tok2', affiliate_record_click((select v from t where k='link2'), true, '198.51.100.1')->>'token');
  insert into t values ('tok_self', affiliate_record_click((select v from t where k='link1'), true, '198.51.100.2')->>'token');
end $$;
reset role;
do $$ begin
  assert (select count(*) from affiliate_clicks where link_id = (select id from affiliate_links where code = (select v from t where k='link_ev'))) = 3, 'F5e clicks counted (one upgraded, not doubled)';
  assert not exists (select 1 from affiliate_clicks where ip_hash like '%203.0.113%'), 'F5f IP not stored';
  assert (select count(distinct ip_hash) from affiliate_clicks where ip_hash is not null) >= 2, 'F5g hashed';
end $$;

-- F6 attribution is validated on the server and the first referral wins
do $$ declare r jsonb; rid uuid; begin
  r := reserve_ticket((select ev from x), (select ga from x)); rid := (r->>'reservation_id')::uuid;
  assert affiliate_attach('not-a-real-token-but-long-enough-xx', null, rid, null) = 'invalid', 'F6a forged token';
  assert affiliate_attach((select v from t where k='tok1'), null, rid, null) = 'attached', 'F6b attached';
  assert affiliate_attach((select v from t where k='tok2'), null, rid, null) = 'unchanged', 'F6c first referral kept';
  assert (select affiliate_click_id from ticket_reservations where id = rid) = (select id from affiliate_clicks where token = (select v from t where k='tok1')), 'F6d click on reservation';
  perform attach_checkout_session(rid, 'cs_aff_first');
  assert (select affiliate_click_id from payments where stripe_session_id = 'cs_aff_first') is not null, 'F6e payment record keeps it';
  -- the affiliate buying through their own link: refused and flagged
  r := reserve_ticket((select ev from x), (select ga from x));
  assert affiliate_attach((select v from t where k='tok_self'), '00000000-0000-0000-0000-0000000000a1', (r->>'reservation_id')::uuid, null) = 'self', 'F6f self';
  assert exists (select 1 from affiliate_flags where kind = 'self_referral'), 'F6g flagged';
  -- expired click (server time)
  update affiliate_clicks set expires_at = now() - interval '1 second', created_at = now() - interval '16 days' where token = (select v from t where k='tok2');
  r := reserve_ticket((select ev from x), (select ga from x));
  assert affiliate_attach((select v from t where k='tok2'), null, (r->>'reservation_id')::uuid, null) = 'expired', 'F6h 15 days passed';
  update affiliate_clicks set expires_at = now() + interval '15 days', created_at = now() where token = (select v from t where k='tok2');
end $$;

-- F7 commissions: per ticket, only after the webhook confirms payment; duplicate webhooks change nothing
do $$ declare r jsonb; begin
  r := confirm_checkout('cs_aff_first', 'pi_cs_aff_first', 'ch_1', 4900, 0, 170, 'usd', 'buyer@shop.test', 'Buyer');
  assert r->>'result' = 'confirmed', 'F7a ' || r::text;
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_aff_2');
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_aff_3');
  -- three General Admission tickets through the link = $15
  assert (select count(*) from affiliate_commissions where affiliate_id = (select v from t where k='a1')::uuid) = 3, 'F7b three commissions';
  assert (select sum(amount_cents) from affiliate_commissions where affiliate_id = (select v from t where k='a1')::uuid) = 1500, 'F7c $15';
  assert (select bool_and(status = 'pending' and kind = 'general' and ticket_revenue_cents = 4900) from affiliate_commissions), 'F7d pending';
  -- the same webhook again
  r := confirm_checkout('cs_aff_first', 'pi_cs_aff_first', 'ch_1', 4900, 0, 170, 'usd', 'buyer@shop.test', 'Buyer');
  assert r->>'result' = 'already', 'F7e duplicate';
  assert (select count(*) from affiliate_commissions) = 3 and (select count(*) from affiliate_ledger where entry = 'earned') = 3, 'F7f no duplicates';
  assert (select count(*) from email_outbox where template = 'affiliate_commission_earned' and to_email = 'ava@aff.test') = 3, 'F7g one email each';
  assert (select payload::text from email_outbox where template = 'affiliate_commission_earned' limit 1) not like '%buyer@shop.test%', 'F7h buyer not in the email';
end $$;

-- F8 no commission: no referral, 100% discount, failed payment, buying through your own link (by email)
do $$ declare r jsonb; before int := (select count(*) from affiliate_commissions); begin
  perform pg_temp.buy(null, 'cs_plain');
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_free', 'free@shop.test', 0);
  r := reserve_ticket((select ev from x), (select ga from x));
  perform affiliate_attach((select v from t where k='tok1'), null, (r->>'reservation_id')::uuid, null);
  perform attach_checkout_session((r->>'reservation_id')::uuid, 'cs_failed');
  perform fail_checkout('cs_failed', 'failed');
  perform pg_temp.buy((select v from t where k='tok_self'), 'cs_self_email', 'AVA@aff.test');
  assert (select count(*) from affiliate_commissions) = before, 'F8a none created';
  assert exists (select 1 from affiliate_flags f join tickets tk on f.details->>'ticket_id' = tk.id::text where f.kind = 'self_referral'
                 and tk.email = 'ava@aff.test'), 'F8b self purchase flagged';
end $$;

-- F9 presenter: referred application, approved and paid after the 15 days → $10 on payment only
insert into startup_applications(founder_name,email,startup_name,industry,stage,company_location,short_description,problem,ai_application,demo_available,presenter_terms_accepted_at,event_id)
values ('Rae','rae@startup.test','Referral AI','Edu','mvp','Boston','s','p','a','yes',now(),(select ev from x));
do $$ declare app uuid := (select id from startup_applications where startup_name = 'Referral AI'); r jsonb; tok text; begin
  assert affiliate_attach((select v from t where k='tok1'), null, null, app) = 'attached', 'F9a application attributed';
  -- the application was submitted 20 days ago, inside the window; the 15 days have since passed
  update affiliate_clicks set created_at = now() - interval '21 days', expires_at = now() - interval '6 days' where token = (select v from t where k='tok1');
  update startup_applications set created_at = now() - interval '20 days' where id = app;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2');
  perform admin_approve_presenter(app, (select ev from x));
  perform pg_temp.as_none();
  assert not exists (select 1 from affiliate_commissions where kind = 'presenter'), 'F9b nothing before payment';
  tok := (select payment_token from startup_applications where id = app);
  r := begin_presenter_checkout(tok);
  perform attach_checkout_session((r->>'reservation_id')::uuid, 'cs_presenter_aff', 'rae@startup.test');
  r := confirm_checkout('cs_presenter_aff', 'pi_presenter_aff', 'ch_p', 9900, 0, 300, 'usd', 'rae@startup.test', null);
  assert r->>'result' = 'confirmed', 'F9c ' || r::text;
  assert (select amount_cents from affiliate_commissions where kind = 'presenter') = 1000, 'F9d $10';
  update affiliate_clicks set created_at = now() - interval '1 day', expires_at = now() + interval '10 days' where token = (select v from t where k='tok1');
end $$;

-- F10 refunds, chargebacks, cancellations
do $$ declare r jsonb; begin
  -- full refund → reversed
  r := record_refund('pi_cs_aff_2', 'ch_x', 4900);
  assert (select c.status || ':' || c.reversal_reason from affiliate_commissions c join payments p on p.id = c.payment_id
           where p.stripe_session_id = 'cs_aff_2') = 'reversed:refunded', 'F10a refund reverses';
  r := record_refund('pi_cs_aff_2', 'ch_x', 4900);   -- replayed webhook
  assert (select count(*) from affiliate_ledger l join affiliate_commissions c on c.id = l.commission_id join payments p on p.id = c.payment_id
           where p.stripe_session_id = 'cs_aff_2' and l.entry = 'reversed') = 1, 'F10b reversed once';
  -- partial refund: the ticket stays valid, the per-ticket commission stays
  r := record_refund('pi_cs_aff_3', 'ch_y', 1000);
  assert (select c.status from affiliate_commissions c join payments p on p.id = c.payment_id where p.stripe_session_id = 'cs_aff_3') = 'pending', 'F10c partial keeps it';
  -- chargeback → reversed + flagged
  perform record_dispute('dp_aff_1', 'ch_1', 'pi_cs_aff_first', 4900, 'usd', 'fraudulent', 'needs_response', false);
  assert (select c.status || ':' || c.reversal_reason from affiliate_commissions c join payments p on p.id = c.payment_id
           where p.stripe_session_id = 'cs_aff_first') = 'reversed:chargeback', 'F10d chargeback';
  assert exists (select 1 from affiliate_flags where kind = 'chargeback'), 'F10e flagged';
  perform record_dispute('dp_aff_1', 'ch_1', 'pi_cs_aff_first', 4900, 'usd', 'fraudulent', 'under_review', false);
  assert (select count(*) from affiliate_ledger where entry = 'reversed') = 2, 'F10f dispute update: no second reversal';
  -- event cancellation reverses its referred tickets
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_cancel_1', 'c1@shop.test', 2900, (select ev2 from x), (select ga2 from x));
  assert (select c.status from affiliate_commissions c join payments p on p.id = c.payment_id where p.stripe_session_id = 'cs_cancel_1') = 'pending', 'F10g pending';
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2');
  perform admin_cancel_event((select ev2 from x), 'The Annual AI Gathering');
  perform pg_temp.as_none();
  assert (select c.status || ':' || c.reversal_reason from affiliate_commissions c join payments p on p.id = c.payment_id
           where p.stripe_session_id = 'cs_cancel_1') = 'reversed:event_cancelled', 'F10h cancellation reverses';
end $$;

-- F11 rates: super administrators only; prospective
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_set_affiliate_settings(700, 1200, 30); raise exception 'F11a admin changed rates'; exception when insufficient_privilege then null; end;
  begin perform admin_set_affiliate_rates((select v from t where k='a1')::uuid, 100, 100); raise exception 'F11b admin changed override';
  exception when insufficient_privilege then null; end;
  assert not (admin_affiliate_settings()->>'can_edit')::bool, 'F11c read-only for admins';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_set_affiliate_settings(-1, 1000, 30); raise exception 'F11d negative'; exception when invalid_parameter_value then null; end;
  perform admin_set_affiliate_settings(700, 1200, 30);
  assert (admin_affiliate_settings()->>'can_edit')::bool, 'F11e super admin can edit';
end $$;
reset role; select pg_temp.as_none();
do $$ begin
  assert (select count(*) from affiliate_commissions where amount_cents not in (500, 1000)) = 0, 'F11f past commissions unchanged';
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_rate_700');
  assert (select c.amount_cents from affiliate_commissions c join payments p on p.id = c.payment_id where p.stripe_session_id = 'cs_rate_700') = 700, 'F11g new rate';
  assert exists (select 1 from audit_logs where action = 'affiliate_settings'), 'F11h audited';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal2'); set role authenticated;
select admin_set_affiliate_rates((select v from t where k='a1')::uuid, 300, null);
reset role; select pg_temp.as_none();
do $$ begin
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_rate_300');
  assert (select c.amount_cents from affiliate_commissions c join payments p on p.id = c.payment_id where p.stripe_session_id = 'cs_rate_300') = 300, 'F11i individual rate';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal2'); set role authenticated;
select admin_set_affiliate_settings(500, 1000, 30), admin_set_affiliate_rates((select v from t where k='a1')::uuid, null, null);
reset role;

-- F12 suspension: links stop, attached referrals earn nothing, the affiliate is told; reactivation restores
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_set_affiliate_status((select v from t where k='a1')::uuid, 'suspended', 'x'); raise exception 'F12a city manager';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ declare r jsonb; rid uuid; before int; begin
  r := reserve_ticket((select ev from x), (select ga from x)); rid := (r->>'reservation_id')::uuid;
  perform affiliate_attach((select v from t where k='tok1'), null, rid, null);   -- attributed while active
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2');
  perform admin_set_affiliate_status((select v from t where k='a1')::uuid, 'suspended', 'Review');
  perform pg_temp.as_none();
  assert not (affiliate_record_click((select v from t where k='link_ev'), true, '1.1.1.1')->>'ok')::bool, 'F12b links stop';
  r := reserve_ticket((select ev from x), (select ga from x));
  assert affiliate_attach((select v from t where k='tok1'), null, (r->>'reservation_id')::uuid, null) = 'inactive', 'F12c attach refused';
  before := (select count(*) from affiliate_commissions);
  perform attach_checkout_session(rid, 'cs_suspended');
  perform confirm_checkout('cs_suspended', 'pi_cs_suspended', 'ch_s', 4900, 0, 170, 'usd', 's@shop.test', 'S');
  assert (select count(*) from affiliate_commissions) = before, 'F12d no commission while suspended';
  assert exists (select 1 from affiliate_flags where kind = 'inactive_affiliate'), 'F12e flagged';
  assert exists (select 1 from email_outbox where template = 'affiliate_status_changed' and payload->>'status' = 'suspended'), 'F12f told';
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
  begin perform affiliate_create_link('site', null, null, 'new'); raise exception 'F12g suspended created a link'; exception when insufficient_privilege then null; end;
  assert my_affiliate()->>'status' = 'suspended', 'F12h portal shows the status';
  reset role;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2');
  perform admin_set_affiliate_status((select v from t where k='a1')::uuid, 'active', 'Cleared');
  perform pg_temp.as_none();
end $$;

-- F13 pending → available only after the event is completed and the hold period has passed
do $$ declare r jsonb; begin
  r := affiliate_jobs();
  assert (r->>'made_available')::int = 0, 'F13a nothing before the event';
  update events set starts_at = now() - interval '20 days', status = 'completed', registration_status = 'closed' where id = (select ev from x);
  assert (affiliate_jobs()->>'made_available')::int = 0, 'F13b hold period (30 days) not over';
  update events set starts_at = now() - interval '31 days' where id = (select ev from x);
  r := affiliate_jobs();
  -- pending on event 1: cs_aff_3 (500), presenter (1000), cs_rate_700 (700), cs_rate_300 (300)
  assert (r->>'made_available')::int = 4, 'F13c ' || r::text;
  assert (select count(*) from affiliate_commissions where status = 'available') = 4, 'F13d available';
  assert (select count(*) from email_outbox where template = 'affiliate_commissions_available') = 1, 'F13e one digest email';
  assert (affiliate_jobs()->>'made_available')::int = 0, 'F13f idempotent';
end $$;

-- F14 payouts: admins record external payments; no duplicates, no negative balances
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ begin
  begin perform admin_record_payout((select v from t where k='a1')::uuid, 2500, current_date, 'self-pay'); raise exception 'F14a affiliate paid themselves';
  exception when insufficient_privilege then null; end;
  assert (affiliate_portal_stats()->>'available_cents')::int = 2500, 'F14b available $25';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare pid uuid; begin
  begin perform admin_record_payout((select v from t where k='a1')::uuid, 9999, current_date, 'TRX-1'); raise exception 'F14c wrong amount';
  exception when serialization_failure then null; end;
  begin perform admin_record_payout((select v from t where k='a1')::uuid, 2500, current_date, ' '); raise exception 'F14d no reference';
  exception when invalid_parameter_value then null; end;
  pid := admin_record_payout((select v from t where k='a1')::uuid, 2500, current_date, 'TRX-1', 'Paid by bank transfer');
  assert pid is not null, 'F14e recorded';
  begin perform admin_record_payout((select v from t where k='a1')::uuid, 2500, current_date, 'TRX-2'); raise exception 'F14f paid twice';
  exception when invalid_parameter_value then null; end;
  begin perform admin_record_payout((select v from t where k='a2')::uuid, 0, current_date, 'TRX-1'); raise exception 'F14g nothing to pay';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from affiliate_commissions where status = 'paid') = 4, 'F14h paid';
  assert (select amount_cents from affiliate_payouts) = 2500, 'F14i amount';
  assert exists (select 1 from email_outbox where template = 'affiliate_payout_recorded' and to_email = 'ava@aff.test'), 'F14j email';
  assert exists (select 1 from audit_logs where action = 'affiliate_payout'), 'F14k audited';
  assert (select count(*) from affiliate_ledger where entry = 'payout' and amount_cents = -2500) = 1, 'F14l ledger';
end $$;
-- a refund after payout becomes a deduction; the available balance never goes below zero
do $$ begin
  perform record_refund('pi_cs_aff_3', 'ch_y', 4900);
  assert (select c.status from affiliate_commissions c join payments p on p.id = c.payment_id where p.stripe_session_id = 'cs_aff_3') = 'reversed', 'F14m reversed after payout';
  assert (select amount_cents from affiliate_adjustments) = -500, 'F14n deduction';
  assert (affiliate_balances((select v from t where k='a1')::uuid)->>'available_cents')::int = 0, 'F14o never negative';
  assert (affiliate_balances((select v from t where k='a1')::uuid)->>'unsettled_adjustments_cents')::int = -500, 'F14p carried forward';
end $$;

-- F15 portal data: numbers, and no buyer details anywhere
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ declare s jsonb := affiliate_portal_stats(); tx jsonb := affiliate_portal_transactions(); p jsonb := affiliate_portal_payouts(); begin
  assert (s->>'paid_cents')::int = 2500 and (s->>'pending_cents')::int = 0, 'F15a ' || s::text;
  assert (s->>'clicks')::int >= 3 and (s->>'purchases')::int = 3 and (s->>'presenter_sold')::int = 1 and (s->>'general_sold')::int = 2, 'F15b counts ' || s::text;
  assert (s->>'conversion_rate') is not null, 'F15c conversion';
  assert jsonb_array_length(s->'by_event') = 1 and jsonb_array_length(s->'by_city') = 1 and jsonb_array_length(s->'by_campaign') = 1, 'F15d breakdowns ' || s::text;
  assert (tx->>'total')::int = 7, 'F15e all transactions ' || (tx->>'total');
  assert tx::text not like '%@%' and tx::text not like '%Buyer%' and tx::text not like '%pi_%' and tx::text not like '%Rae%', 'F15f no buyer data';
  assert p->0->>'reference' = 'TRX-1' and p::text not like '%bank transfer%', 'F15g payout history without internal notes';
  assert jsonb_array_length(affiliate_portal_transactions(current_date + 1, current_date + 2)->'rows') = 0, 'F15h date filter';
  perform affiliate_set_notifications(false);
end $$;
reset role;
do $$ declare before int := (select count(*) from email_outbox where template = 'affiliate_commission_earned'); begin
  update events set starts_at = now() + interval '40 days', status = 'planned', registration_status = 'open' where id = (select ev from x);
  perform pg_temp.buy((select v from t where k='tok1'), 'cs_quiet');
  assert (select count(*) from email_outbox where template = 'affiliate_commission_earned') = before, 'F15i optional emails off';
end $$;

-- F16 admin tools: commission review, reverse/reinstate, flags, overview, links
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare c uuid := (select id from affiliate_commissions c where status = 'pending' limit 1); o jsonb; begin
  assert (admin_affiliate_commissions()->>'total')::int = 8, 'F16a list';
  assert admin_affiliate_commissions()::text not like '%buyer@shop.test%', 'F16b no buyer email';
  begin perform admin_update_commission(c, 'reverse', ''); raise exception 'F16c no reason'; exception when invalid_parameter_value then null; end;
  perform admin_update_commission(c, 'reverse', 'Fraud: fake buyer');
  assert (select reversal_reason from affiliate_commissions where id = c) = 'fraud', 'F16d fraud';
  perform admin_update_commission(c, 'reinstate', 'Checked with the buyer');
  assert (select status from affiliate_commissions where id = c) = 'pending', 'F16e reinstated';
  begin perform admin_update_commission((select c.id from affiliate_commissions c join payments p on p.id = c.payment_id where p.stripe_session_id = 'cs_aff_2'),
          'reinstate', 'Try it'); raise exception 'F16f reinstated a refunded ticket'; exception when invalid_parameter_value then null; end;
  assert jsonb_array_length(admin_affiliate_flags()) >= 3, 'F16g flags';
  perform admin_resolve_affiliate_flag((admin_affiliate_flags()->0->>'id')::uuid, 'Reviewed');
  o := admin_affiliate_overview();
  assert (o->>'commission_cents')::int > 0 and (o->>'revenue_cents')::int > 0 and (o->>'outstanding_cents')::int >= (o->>'pending_cents')::int, 'F16h overview ' || o::text;
  assert jsonb_array_length(admin_affiliate_links((select v from t where k='a1')::uuid)) = 3, 'F16i links';
  assert jsonb_array_length(admin_affiliates()) = 2, 'F16j affiliates';
  assert (select count(*) from affiliates) = 2, 'F16k MFA admins can read';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal1'); set role authenticated;
do $$ begin
  assert (select count(*) from affiliates) = 0, 'F16l admin without MFA reads nothing';
  begin perform admin_affiliates(); raise exception 'F16m admin without MFA'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- F17 event finance: commissions are an event expense; nothing counted twice
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare f jsonb; xid uuid; begin
  xid := admin_add_event_expense((select ev from x), 'venue', 'Hall rental', 50000, current_date);
  begin perform admin_add_event_expense((select ev from x), 'venue', 'Bad', -5); raise exception 'F17a negative'; exception when invalid_parameter_value then null; end;
  f := admin_event_finance((select ev from x));
  assert (f->>'affiliate_commission_cents')::int = (select sum(amount_cents) from affiliate_commissions where event_id = (select ev from x) and status <> 'reversed'), 'F17b commissions';
  assert (f->>'other_expenses_cents')::int = 50000, 'F17c expenses';
  assert (f->>'net_before_partner_shares_cents')::int = (f->>'ticket_revenue_cents')::int - (f->>'stripe_fees_cents')::int
         - (f->>'affiliate_commission_cents')::int - (f->>'other_expenses_cents')::int, 'F17d net ' || f::text;
  assert (f->>'affiliate_revenue_cents')::int <= (f->>'gross_collected_cents')::int, 'F17e affiliate revenue within revenue';
  perform admin_delete_event_expense(xid);
  assert (admin_event_finance((select ev from x))->>'other_expenses_cents')::int = 0, 'F17f deleted';
end $$;
reset role;
do $$ begin
  perform record_payment_tax('cs_quiet', 400);
  assert (select tax_cents from payments where stripe_session_id = 'cs_quiet') = 400, 'F17g tax recorded';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_event_finance((select ev from x)); raise exception 'F17h city manager'; exception when insufficient_privilege then null; end;
  assert (select count(*) from event_expenses) = 0, 'F17i expenses closed';
end $$;
reset role;

-- F18 the ledger is append-only
do $$ begin
  begin update affiliate_ledger set amount_cents = 0; raise exception 'F18a updated'; exception when insufficient_privilege then null; end;
  begin delete from affiliate_ledger; raise exception 'F18b deleted'; exception when insufficient_privilege then null; end;
end $$;

-- F19 revoking the role ends portal access; earned commissions stay
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_revoke_affiliate((select v from t where k='a2')::uuid); raise exception 'F19a admin revoked'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal2'); set role authenticated;
select admin_revoke_affiliate((select v from t where k='a1')::uuid, 'Program ended');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); set role authenticated;
do $$ begin
  assert my_affiliate() is null, 'F19b no portal';
  begin perform affiliate_portal_stats(); raise exception 'F19c stats after revoke'; exception when insufficient_privilege then null; end;
end $$;
reset role; select pg_temp.as_none();
do $$ begin
  assert (select status from affiliates where id = (select v from t where k='a1')::uuid) = 'deactivated', 'F19d deactivated';
  assert not exists (select 1 from user_roles where user_id = '00000000-0000-0000-0000-0000000000a1' and role = 'affiliate'), 'F19e role removed';
  assert (select count(*) from affiliate_commissions where affiliate_id = (select v from t where k='a1')::uuid) = 8, 'F19f history kept';
  assert exists (select 1 from email_outbox where template = 'affiliate_status_changed' and payload->>'status' = 'deactivated'), 'F19g told';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin perform admin_set_affiliate_status((select v from t where k='a1')::uuid, 'active'); raise exception 'F19h reactivated without the role';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- leave the shared events as other files expect them
update events set starts_at = null, venue_name = null, venue_commercial_ok = false, logistics_published = false,
  registration_status = 'waitlist', status = 'planned' where id in ((select ev from x), (select ev2 from x));
select 'ALL AFFILIATE TESTS PASSED' as result;
