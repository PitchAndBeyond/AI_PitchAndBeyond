-- VIP Club + Beyond Network: enrollment, validation, directory access at the database level, expiry by date,
-- the June 1 / America/New_York boundary, subscriptions (Stripe webhook functions), admin tools, emails, deletion.
\set ON_ERROR_STOP 1
-- Test-local helper: act as a user (aal1 is fine for members; admins need aal2).
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;

insert into auth.users(id, email, email_confirmed_at, created_at) values
 ('00000000-0000-0000-0000-000000000041','ann@vip.test', now(), now() - interval '2 days'),   -- complimentary member
 ('00000000-0000-0000-0000-000000000042','bob@vip.test', now(), now()),                       -- complimentary member
 ('00000000-0000-0000-0000-000000000043','cy@vip.test',  now(), now()),                       -- will pay
 ('00000000-0000-0000-0000-000000000044','dee@vip.test', now(), now()),                       -- will be suspended
 ('00000000-0000-0000-0000-000000000045','eve@vip.test', now(), now()),                       -- ordinary account (no VIP)
 ('00000000-0000-0000-0000-000000000046','fay@vip.test', null,  now()),                       -- unverified email
 ('00000000-0000-0000-0000-000000000047','gus@vip.test', now(), now());                       -- withdraws consent
update profiles set first_name = 'Eve', last_name = 'Existing', linkedin_url = 'https://www.linkedin.com/in/eve-existing/'
 where id = '00000000-0000-0000-0000-000000000045';
-- Promotional end 60 days from today (so these tests don't depend on the calendar date).
update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') + interval '60 days', 'YYYY-MM-DD'))
 where key = 'vip_offer';

-- V1 configuration replaced the 90-day trial
do $$ begin
  assert not ((select value from platform_settings where key = 'vip_offer') ? 'trial_days'), 'V1a trial_days still configured';
  assert (select value->>'timezone' from platform_settings where key = 'vip_offer') = 'America/New_York', 'V1b timezone';
  assert vip_price_cents() = 499, 'V1c $4.99 (499 cents)';
  assert (select count(*) from network_categories where kind = 'seeking') = 11 and (select count(*) from network_categories where kind = 'offering') = 15, 'V1d categories';
  assert (select count(*) from ticket_types t join events e on e.id = t.event_id where e.slug = '2027-01-ai-beyond-the-hype' and t.price_cents = 2900) = 1, 'V1e event pricing unchanged';
end $$;

-- V2 enrollment validation (as Ann)
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ declare r jsonb; bad text; begin
  foreach bad in array array['https://www.linkedin.com/company/acme', 'https://evil.com/in/ann', 'javascript:alert(1)', 'linkedin', '',
                             'https://www.linkedin.com/in/', 'https://www.linkedin.com/in/a b c'] loop
    begin perform vip_join('Ann Able', bad, '{investors}', '{mentorship}', null, true); raise exception 'V2a accepted LinkedIn %', bad;
    exception when invalid_parameter_value then null; end;
  end loop;
  begin perform vip_join('Ann Able', 'https://www.linkedin.com/in/ann', '{}', '{mentorship}', null, true); raise exception 'V2b no seeking';
  exception when invalid_parameter_value then null; end;
  begin perform vip_join('Ann Able', 'https://www.linkedin.com/in/ann', '{investors}', '{}', null, true); raise exception 'V2c no offering';
  exception when invalid_parameter_value then null; end;
  begin perform vip_join('Ann Able', 'https://www.linkedin.com/in/ann', '{world_domination}', '{mentorship}', null, true); raise exception 'V2d unknown tag';
  exception when invalid_parameter_value then null; end;
  begin perform vip_join('Ann Able', 'https://www.linkedin.com/in/ann', '{investors}', '{mentorship}', null, false); raise exception 'V2e no consent';
  exception when invalid_parameter_value then null; end;
  begin perform vip_join('A', 'https://www.linkedin.com/in/ann', '{investors}', '{mentorship}', null, true); raise exception 'V2f short name';
  exception when invalid_parameter_value then null; end;
  r := vip_join('  Ann   Able ', 'linkedin.com/in/Ann-Able?trk=public', '{investors,cofounders,investors}', '{mentorship}', 'Building <b>AI</b> for clinics', true);
  assert (r->>'ok')::bool and r->>'access' = 'complimentary' and (r->>'new')::bool, 'V2g join ' || r::text;
end $$;
reset role;
do $$ begin
  assert (select full_name || '|' || linkedin_url || '|' || array_to_string(seeking, ',') from member_profiles where user_id = '00000000-0000-0000-0000-000000000041')
       = 'Ann Able|https://www.linkedin.com/in/ann-able/|cofounders,investors', 'V2h normalised';
  assert (select note from member_profiles where user_id = '00000000-0000-0000-0000-000000000041') = 'Building <b>AI</b> for clinics', 'V2i note stored as text (escaped when displayed)';
  assert (select joined_at from vip_memberships where user_id = '00000000-0000-0000-0000-000000000041') < now() - interval '1 day', 'V2j joined = account creation';
  assert (select count(*) from email_outbox where template = 'vip_welcome' and to_email = 'ann@vip.test') = 1, 'V2k welcome email';
end $$;
-- anonymous visitors can't join
set role anon;
do $$ begin
  begin perform vip_join('X Y', 'https://www.linkedin.com/in/xyz', '{investors}', '{mentorship}', null, true); raise exception 'V2l anon joined';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- V3 more members
select pg_temp.as_user('00000000-0000-0000-0000-000000000042'); set role authenticated;
select vip_join('Bob Builder', 'https://www.linkedin.com/in/bob-builder', '{investors,mentors_advisors}', '{software_development,ai_technical}', null, true);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000043'); set role authenticated;
select vip_join('Cy Payer', 'https://www.linkedin.com/in/cy-payer', '{customers}', '{investment,mentorship}', 'Angel investor', true);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000044'); set role authenticated;
select vip_join('Dee Suspended', 'https://www.linkedin.com/in/dee-s', '{investors}', '{mentorship}', null, true);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000046'); set role authenticated;
select vip_join('Fay Unverified', 'https://www.linkedin.com/in/fay-u', '{investors}', '{mentorship}', null, true);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000047'); set role authenticated;
select vip_join('Gus Private', 'https://www.linkedin.com/in/gus-p', '{investors}', '{mentorship}', null, true);
select vip_update_profile('Gus Private', 'https://www.linkedin.com/in/gus-p', '{investors}', '{mentorship}', null, false, true);
reset role;

-- V4 existing account: VIP enrollment reuses stored information; an ordinary account grants nothing
select pg_temp.as_user('00000000-0000-0000-0000-000000000045'); set role authenticated;
do $$ declare me jsonb := my_vip(); begin
  assert me->>'access' = 'none', 'V4a ordinary account has VIP access';
  assert me->'prefill'->>'full_name' = 'Eve Existing' and me->'prefill'->>'linkedin_url' = 'https://www.linkedin.com/in/eve-existing/', 'V4b prefill ' || me::text;
  begin perform directory_search(); raise exception 'V4c ordinary user browsed the directory'; exception when insufficient_privilege then null; end;
  assert (select count(*) from member_profiles) = 0, 'V4d ordinary user reads member profiles';
  assert (select count(*) from vip_memberships) = 0, 'V4e ordinary user reads memberships';
end $$;
reset role;

-- (migration 25: browsing requires accepted community guidelines; tested in 92_vip_moderation)
update vip_memberships set guidelines_accepted_at = now() where guidelines_accepted_at is null;
-- V5 directory: active, consented, complete members only; public fields only
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ declare r jsonb; names text; begin
  r := directory_search();
  select string_agg(m->>'full_name', ',' order by m->>'full_name') into names from jsonb_array_elements(r->'members') m;
  assert names = 'Ann Able,Bob Builder,Cy Payer,Dee Suspended', 'V5a listed: ' || names;   -- not Fay (unverified), not Gus (no consent), not Eve (not a member)
  assert (r->>'total')::int = 4, 'V5b total';
  assert not ((r->'members'->0) ? 'email') and position('@vip.test' in r::text) = 0, 'V5c email leaked';
  assert position('00000000-0000-0000-0000-00000000004' in r::text) = 0, 'V5d auth ids leaked';
  assert (select count(*) from jsonb_array_elements(r->'members') m where (m->>'is_me')::bool) = 1, 'V5e is_me';
  assert (directory_search('BOB')->>'total')::int = 1, 'V5f name search';
  assert (directory_search(null, '{customers}')->>'total')::int = 1, 'V5g seeking filter';
  assert (directory_search(null, null, '{ai_technical,investment}')->>'total')::int = 2, 'V5h offering filter (any of)';
  r := directory_search(null, null, null, 2, 3);
  assert jsonb_array_length(r->'members') = 1 and (r->>'page')::int = 2, 'V5i pagination';
  assert (directory_search(null, null, null, 1, 500)->>'page_size')::int = 24, 'V5j page size capped';
  assert (directory_search('%')->>'total')::int = 4, 'V5k wildcard input is literal-safe';
  -- suggestions (complementary): Ann seeks investors → Cy offers investment; Bob seeks mentors → Ann offers mentorship.
  -- Dee seeks investors but offers mentorship only and Ann offers no investment: no match.
  r := directory_suggestions();
  assert (select string_agg(x->>'full_name', ',' order by x->>'full_name') from jsonb_array_elements(r) x) = 'Bob Builder,Cy Payer', 'V5l suggestions ' || r::text;
  assert (select x->'they_offer' from jsonb_array_elements(r) x where x->>'full_name' = 'Cy Payer') = '["investment"]', 'V5l2 why Cy';
  assert (select x->'they_want' from jsonb_array_elements(r) x where x->>'full_name' = 'Bob Builder') = '["mentorship"]', 'V5l3 why Bob';
  assert position('Ann Able' in r::text) = 0, 'V5m suggests self';
  -- direct reads of other members: nothing
  assert (select count(*) from member_profiles) = 1, 'V5n reads others directly';
  assert (select count(*) from vip_memberships) = 1, 'V5o reads other memberships';
  -- members can't touch their own status or roles
  begin update vip_memberships set subscription_status = 'active', suspended_at = null; raise exception 'V5p updated membership';
  exception when insufficient_privilege then null; end;
  begin update member_profiles set hidden_by_admin = false; raise exception 'V5q updated profile directly';
  exception when insufficient_privilege then null; end;
  begin perform vip_apply_subscription('00000000-0000-0000-0000-000000000041', 'cus_x', 'sub_x', 'active', now() + interval '1 year', false, now());
        raise exception 'V5r member set own subscription'; exception when insufficient_privilege then null; end;
  begin insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-000000000041', 'admin'); raise exception 'V5s self-admin';
  exception when others then if sqlerrm like 'V5s%' then raise; end if; end;
end $$;
reset role;
-- consent withdrawn: hidden AND can't browse (give to get); unverified can't browse
select pg_temp.as_user('00000000-0000-0000-0000-000000000047'); set role authenticated;
do $$ begin begin perform directory_search(); raise exception 'V5t no-consent member browsed'; exception when insufficient_privilege then null; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000046'); set role authenticated;
do $$ begin assert my_vip()->>'access' = 'unverified', 'V5u unverified';
  begin perform directory_search(); raise exception 'V5v unverified browsed'; exception when insufficient_privilege then null; end; end $$;
reset role;
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
set role anon;
do $$ begin
  begin perform directory_search(); raise exception 'V5w anon browsed'; exception when insufficient_privilege then null; end;
  assert (select count(*) from member_profiles) = 0 and (select count(*) from vip_memberships) = 0, 'V5x anon reads';
end $$;
reset role;

-- V6 rate limit on directory reads (bulk extraction)
select pg_temp.as_user('00000000-0000-0000-0000-000000000042'); set role authenticated;
do $$ declare i int; begin
  for i in 1..118 loop perform directory_search(); end loop;   -- 120 allowed per hour since migration 25 (was 240)
  perform directory_search(); perform directory_search();
  begin perform directory_search(); raise exception 'V6 no rate limit'; exception when program_limit_exceeded then null; end;
end $$;
reset role;

-- V7 admin tools (MFA admin = ...12 from earlier tests); others refused
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;   -- city manager
do $$ begin
  begin perform admin_vip_members(); raise exception 'V7a manager listed members'; exception when insufficient_privilege then null; end;
  begin perform admin_update_vip_offer('2027-07-01', 700); raise exception 'V7b manager changed offer'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal1'); set role authenticated;
do $$ begin begin perform admin_vip_stats(); raise exception 'V7c admin without MFA'; exception when insufficient_privilege then null; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare v jsonb; begin
  assert (select count(*) from admin_vip_members()) = 6, 'V7d members';
  assert (select email from admin_vip_members('ann')) = 'ann@vip.test', 'V7e admin sees email + search';
  assert (select count(*) from admin_vip_members(null, 'unverified')) = 1, 'V7f filter by access';
  perform admin_vip_set_suspended('00000000-0000-0000-0000-000000000044', true, 'Spam');
  perform admin_vip_moderate_profile('00000000-0000-0000-0000-000000000042', true, 'Profile under review');
  begin perform admin_update_vip_offer('2027-06-01', 50); raise exception 'V7g price too low'; exception when invalid_parameter_value then null; end;
  perform admin_upsert_network_category('seeking', 'board_members', 'Board members', 95, true);
  perform admin_upsert_network_category('offering', 'legal_expertise', 'Legal expertise', 110, false);
  begin perform admin_upsert_network_category('seeking', 'Bad Key', 'x', 1, true); raise exception 'V7h bad key'; exception when invalid_parameter_value then null; end;
  v := admin_vip_stats();
  assert (v->'by_access'->>'complimentary')::int = 4 and (v->'by_access'->>'suspended')::int = 1, 'V7i stats ' || v::text;
end $$;
reset role;
do $$ begin
  assert exists (select 1 from audit_logs where action = 'vip_suspend' and actor_id = '00000000-0000-0000-0000-000000000012'), 'V7j audited';
  assert exists (select 1 from audit_logs where action = 'vip_hide_profile'), 'V7k moderation audited';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000044'); set role authenticated;
do $$ begin
  assert my_vip()->>'access' = 'suspended', 'V7l suspended';
  begin perform directory_search(); raise exception 'V7m suspended browsed'; exception when insufficient_privilege then null; end;
  begin perform vip_join('Dee Again', 'https://www.linkedin.com/in/dee-s', '{investors}', '{mentorship}', null, true);
        -- re-joining doesn't lift a suspension
        assert my_vip()->>'access' = 'suspended', 'V7n re-join lifted suspension';
  end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ declare names text; begin
  select string_agg(m->>'full_name', ',' order by m->>'full_name') into names from jsonb_array_elements(directory_search()->'members') m;
  assert names = 'Ann Able,Cy Payer', 'V7o hidden + suspended members not listed: ' || names;
  begin perform vip_join('Ann Able', 'https://www.linkedin.com/in/ann-able', '{board_members}', '{legal_expertise}', null, true);
        raise exception 'V7p inactive category accepted'; exception when invalid_parameter_value then null; end;
  perform vip_update_profile('Ann Able', 'https://www.linkedin.com/in/ann-able', '{board_members,investors}', '{mentorship}', 'Updated', true, true);
end $$;
reset role;

-- V8 subscriptions: checkout context, Stripe state, duplicates, out-of-order, cancellation, failed payment
do $$ declare c jsonb; r jsonb; begin
  c := vip_checkout_context('00000000-0000-0000-0000-000000000043');
  assert (c->>'ok')::bool and (c->>'price_cents')::int = 499 and (c->>'trial_end')::timestamptz = vip_complimentary_until(), 'V8a context ' || c::text;
  assert vip_checkout_context('00000000-0000-0000-0000-000000000044')->>'reason' = 'suspended', 'V8b suspended';
  assert vip_checkout_context('00000000-0000-0000-0000-000000000045')->>'reason' = 'not_member', 'V8c not member';
  perform vip_set_customer('00000000-0000-0000-0000-000000000043', 'cus_cy');
  r := vip_apply_subscription('00000000-0000-0000-0000-000000000043', 'cus_cy', 'sub_cy1', 'trialing', vip_complimentary_until(), false, now());
  assert r->>'result' = 'applied' and r->>'access' = 'active', 'V8d trialing = active ' || r::text;
  assert vip_checkout_context('00000000-0000-0000-0000-000000000043')->>'reason' = 'already_subscribed', 'V8e duplicate checkout blocked';
  r := vip_apply_subscription('00000000-0000-0000-0000-000000000043', 'cus_cy', 'sub_cy2', 'active', now() + interval '30 days', false, now());
  assert r->>'result' = 'duplicate' and r->>'keep' = 'sub_cy1', 'V8f second subscription flagged ' || r::text;
  r := vip_apply_subscription('00000000-0000-0000-0000-000000000043', 'cus_cy', 'sub_cy1', 'incomplete', null, false, now() - interval '1 hour');
  assert r->>'result' = 'stale', 'V8g older event ignored';
  r := vip_apply_subscription(null, 'cus_cy', 'sub_cy1', 'active', now() + interval '30 days', true, now() + interval '1 second');
  assert r->>'access' = 'canceling', 'V8h cancel at period end keeps access ' || r::text;
  assert (select count(*) from email_outbox where template = 'vip_cancellation_confirmed' and to_email = 'cy@vip.test') = 1, 'V8i cancel email';
  assert (select count(*) from email_outbox where template = 'vip_subscription_confirmed' and to_email = 'cy@vip.test') = 1, 'V8j confirmation email once';
  r := vip_apply_subscription(null, 'cus_cy', 'sub_cy1', 'active', now() + interval '30 days', false, now() + interval '2 seconds');
  assert r->>'access' = 'active', 'V8k resumed';
  perform vip_record_invoice('in_1', 'sub_cy1', 'cus_cy', 499, 'usd', 'paid', now(), now() + interval '30 days');
  perform vip_record_invoice('in_1', 'sub_cy1', 'cus_cy', 499, 'usd', 'paid', now(), now() + interval '30 days');
  perform vip_record_invoice('in_2', 'sub_cy1', 'cus_cy', 0, 'usd', 'failed', now(), now());
  perform vip_record_invoice('in_2', 'sub_cy1', 'cus_cy', 0, 'usd', 'failed', now(), now());
  assert (select count(*) from membership_invoices) = 2 and (select sum(amount_paid_cents) from membership_invoices) = 499, 'V8l invoices';
  assert (select count(*) from email_outbox where template = 'vip_payment_failed' and to_email = 'cy@vip.test') = 1, 'V8m failed email once';
  assert vip_record_invoice('in_3', 'sub_nobody', 'cus_nobody', 499, 'usd', 'paid', now(), now())->>'result' = 'unknown_member', 'V8n unknown';
end $$;

-- V9 the promotional end date (enforced live, no job): complimentary members expire, paid members keep access
update platform_settings set value = value || '{"complimentary_until":"2027-06-01"}' where key = 'vip_offer';
do $$ declare ann uuid := '00000000-0000-0000-0000-000000000041'; begin
  assert vip_access_at(ann, '2027-05-31 23:59:59 America/New_York') = 'complimentary', 'V9a May 31 23:59:59 Boston';
  assert vip_access_at(ann, '2027-06-01 00:00:00 America/New_York') = 'expired', 'V9b June 1 00:00 Boston';
  assert vip_access_at(ann, '2027-06-01 03:59:59+00') = 'complimentary', 'V9c 03:59:59 UTC is still May 31 in Boston (EDT)';
  assert vip_access_at(ann, '2027-06-01 04:00:00+00') = 'expired', 'V9d 04:00 UTC = midnight Boston';
  assert vip_complimentary_until() = '2027-06-01 04:00:00+00', 'V9e instant';
end $$;
update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') - interval '1 day', 'YYYY-MM-DD'))
 where key = 'vip_offer';
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ begin
  assert my_vip()->>'access' = 'expired', 'V9f expired after the date';
  begin perform directory_search(); raise exception 'V9g expired member browsed'; exception when insufficient_privilege then null; end;
  -- expired members still reach their own account
  assert my_vip()->'profile'->>'full_name' = 'Ann Able', 'V9h own account still readable';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000043'); set role authenticated;
do $$ declare names text; begin
  assert my_vip()->>'access' = 'active', 'V9i paid member keeps access';
  select string_agg(m->>'full_name', ',') into names from jsonb_array_elements(directory_search()->'members') m;
  assert names = 'Cy Payer', 'V9j expired members hidden from paid members: ' || names;
end $$;
reset role;
do $$ declare cy uuid := '00000000-0000-0000-0000-000000000043'; r jsonb; begin
  -- failed renewal: past_due keeps access 7 days after the paid period, then expires
  perform vip_apply_subscription(cy, 'cus_cy', 'sub_cy1', 'past_due', now() - interval '2 days', false, now() + interval '3 seconds');
  assert vip_access(cy) = 'past_due', 'V9k past_due grace';
  perform vip_apply_subscription(cy, 'cus_cy', 'sub_cy1', 'past_due', now() - interval '8 days', false, now() + interval '4 seconds');
  assert vip_access(cy) = 'expired', 'V9l grace over';
  r := vip_apply_subscription(cy, 'cus_cy', 'sub_cy1', 'canceled', now() - interval '8 days', false, now() + interval '5 seconds');
  assert r->>'access' = 'expired', 'V9m canceled after the period = expired';
  -- an admin changing the date extends everyone (fixed promotional period, not per-member)
  update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') + interval '10 days', 'YYYY-MM-DD'))
   where key = 'vip_offer';
  assert vip_access('00000000-0000-0000-0000-000000000041') = 'complimentary', 'V9n date change applies to all';
end $$;

-- V10 reminder and expiry emails: once each, respecting preferences
do $$ declare j jsonb; begin
  update member_profiles set email_reminders = false where user_id = '00000000-0000-0000-0000-000000000042';
  j := vip_membership_jobs();
  -- complimentary members with reminders on: Ann, Gus (hidden from the directory but still a member) and Cy (his
  -- subscription was cancelled, so he's back on complimentary access while the promotion lasts). Not Bob (opted
  -- out), Dee (suspended) or Fay (unverified).
  assert (j->>'bucket')::int = 30 and (j->>'reminders')::int = 3, 'V10a ' || j::text;
  assert (select string_agg(to_email::text, ',' order by to_email) from email_outbox where template = 'vip_promo_reminder')
         = 'ann@vip.test,cy@vip.test,gus@vip.test', 'V10a2 recipients';
  j := vip_membership_jobs();
  assert (j->>'reminders')::int = 0, 'V10b no duplicates';
  update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') + interval '1 day', 'YYYY-MM-DD'))
   where key = 'vip_offer';
  j := vip_membership_jobs();
  assert (j->>'bucket')::int in (1, 7), 'V10c later bucket ' || j::text;
  update platform_settings set value = value || jsonb_build_object('complimentary_until', to_char((now() at time zone 'America/New_York') - interval '1 day', 'YYYY-MM-DD'))
   where key = 'vip_offer';
  j := vip_membership_jobs(); assert (j->>'expired_notices')::int >= 1, 'V10d expiry notices ' || j::text;
  j := vip_membership_jobs(); assert (j->>'expired_notices')::int = 0, 'V10e expiry notice once';
end $$;

-- V11 my tickets: only my own (by verified email); account deletion context
insert into tickets(event_id, kind, source, attendee_name, email) select id, 'general', 'paid', 'Ann Able', 'ANN@vip.test' from events where slug = '2027-02-ai-agents-the-digital-workforce';
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ declare t jsonb := my_tickets(); begin
  assert jsonb_array_length(t) = 1 and t->0->>'ticket_path' like '/ticket.html?t=%', 'V11a my ticket ' || t::text;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000042'); set role authenticated;
do $$ begin assert jsonb_array_length(my_tickets()) = 0, 'V11b someone else''s ticket'; end $$;
reset role;
do $$ begin
  assert (account_deletion_context('00000000-0000-0000-0000-000000000012')->>'is_admin')::bool, 'V11c admin flagged';
  assert not (account_deletion_context('00000000-0000-0000-0000-000000000041')->>'is_admin')::bool, 'V11d member not admin';
  delete from auth.users where id = '00000000-0000-0000-0000-000000000047';
  assert not exists (select 1 from member_profiles where user_id = '00000000-0000-0000-0000-000000000047')
     and not exists (select 1 from vip_memberships where user_id = '00000000-0000-0000-0000-000000000047'), 'V11e deletion cascades';
end $$;
-- service-only functions refused to members
select pg_temp.as_user('00000000-0000-0000-0000-000000000041'); set role authenticated;
do $$ begin
  begin perform vip_membership_jobs(); raise exception 'V11f member ran jobs'; exception when insufficient_privilege then null; end;
  begin perform vip_checkout_context('00000000-0000-0000-0000-000000000041'); raise exception 'V11g member read context'; exception when insufficient_privilege then null; end;
  begin perform vip_access_at('00000000-0000-0000-0000-000000000043', now()); raise exception 'V11h member probed access'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL VIP TESTS PASSED' as result;
