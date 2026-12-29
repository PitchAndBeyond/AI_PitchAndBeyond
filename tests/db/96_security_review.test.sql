-- Pre-deployment security review (items 3–6 and 9). Runs last, on the fully migrated + seeded database.
\set ON_ERROR_STOP 1
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000031','sec-user@test.dev',now()),
 ('00000000-0000-0000-0000-000000000032','sec-admin@test.dev',now()),
 ('00000000-0000-0000-0000-000000000033','sec-mgr@test.dev',now()),
 ('00000000-0000-0000-0000-000000000034','sec-staff@test.dev',now()),
 ('00000000-0000-0000-0000-000000000035','sec-super2@test.dev',now());
insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-000000000032','admin');
insert into user_roles(user_id, role, city_id) select '00000000-0000-0000-0000-000000000033','city_manager',id from cities where slug='boston';
insert into user_roles(user_id, role, city_id, event_id, expires_at)
  select '00000000-0000-0000-0000-000000000034','event_staff',e.city_id,e.id, now() + interval '1 day' from events e where slug='2027-02-ai-agents-the-digital-workforce';
update profiles set status = 'suspended' where id = '00000000-0000-0000-0000-000000000031';

-- ===== Item 3: profiles — suspended users can't reactivate or edit; admin-controlled fields are protected =====
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000031'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin update profiles set company = 'Sneaky Co' where id = '00000000-0000-0000-0000-000000000031';
  exception when insufficient_privilege then null; end;   -- refused or zero rows: either way no change
  begin update profiles set status = 'active' where id = '00000000-0000-0000-0000-000000000031';
        raise exception 'SR3a suspended user reactivated'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select status = 'suspended' and company is distinct from 'Sneaky Co' from profiles where id = '00000000-0000-0000-0000-000000000031'),
    'SR3b suspended user could still edit their profile';
end $$;
-- Defence in depth: even if a column grant were widened by mistake, the trigger blocks admin-controlled fields.
grant update (status, email) on profiles to authenticated;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin update profiles set status = 'suspended' where id = '00000000-0000-0000-0000-000000000011';
        raise exception 'SR3c user changed own status'; exception when insufficient_privilege then null; end;
  begin update profiles set email = 'other@test.dev' where id = '00000000-0000-0000-0000-000000000011';
        raise exception 'SR3d user changed own email'; exception when insufficient_privilege then null; end;
  update profiles set company = 'Allowed Again' where id = '00000000-0000-0000-0000-000000000011';   -- ordinary field still fine
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
revoke update (status, email) on profiles from authenticated;
do $$ begin assert (select company from profiles where id = '00000000-0000-0000-0000-000000000011') = 'Allowed Again', 'SR3e normal edit'; end $$;
-- New sign-ups without an email (e.g. phone auth) must not break the auth trigger.
insert into auth.users(id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000039', null, now());
do $$ begin assert exists (select 1 from profiles where id = '00000000-0000-0000-0000-000000000039'), 'SR3f signup without email'; end $$;

-- ===== Item 4: role trigger — ordinary admins can't touch super-admin grants by updating them =====
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000032'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin update user_roles set role = 'event_staff', event_id = (select id from events limit 1)
          where role = 'super_admin';
        if exists (select 1 from user_roles where role = 'super_admin') is false then raise exception 'SR4a admin demoted the super admin'; end if;
        raise exception 'SR4a admin demoted the super admin';
  exception when others then if sqlerrm like 'SR4a%' then raise; end if; end;
  begin delete from user_roles where role = 'super_admin';
        if not exists (select 1 from user_roles where role = 'super_admin') then raise exception 'SR4b admin deleted the super admin'; end if;
  exception when others then if sqlerrm like 'SR4b%' then raise; end if; end;
  begin update user_roles set role = 'admin' where user_id = '00000000-0000-0000-0000-000000000033';
        raise exception 'SR4c admin promoted to admin'; exception when others then if sqlerrm like 'SR4c%' then raise; end if; end;
  begin update user_roles set user_id = '00000000-0000-0000-0000-000000000031' where user_id = '00000000-0000-0000-0000-000000000033';
        raise exception 'SR4d grant moved to another user'; exception when others then if sqlerrm like 'SR4d%' then raise; end if; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert (select count(*) from user_roles where role = 'super_admin') = 1, 'SR4e super admin intact';
  assert (select role from user_roles where user_id = '00000000-0000-0000-0000-000000000033') = 'city_manager', 'SR4f manager intact';
end $$;
-- A super admin can manage admin roles, but can't remove the last super admin.
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin delete from user_roles where role = 'super_admin' and user_id = '00000000-0000-0000-0000-00000000000a';
        raise exception 'SR4g last super admin removed'; exception when others then if sqlerrm like 'SR4g%' then raise; end if; end;
  insert into user_roles(user_id, role) values ('00000000-0000-0000-0000-000000000035', 'super_admin');
  delete from user_roles where role = 'super_admin' and user_id = '00000000-0000-0000-0000-000000000035';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
do $$ begin
  assert exists (select 1 from audit_logs where entity = 'user_roles' and details ? 'old_role'), 'SR4h old/new role audited';
end $$;

-- ===== Item 5: event staff and city managers can't manage events or prices directly =====
create temp table investor_types_before as select count(*) n from ticket_types where kind = 'investor';
do $$ declare who text; begin
  foreach who in array array['00000000-0000-0000-0000-000000000033', '00000000-0000-0000-0000-000000000034'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    perform set_config('request.jwt.claims', '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}', true);
    set local role authenticated;
    update ticket_types set price_cents = 1 where kind = 'general';
    update events set registration_status = 'waitlist', theme = theme || ' (edited)' where slug = '2027-02-ai-agents-the-digital-workforce';
    update event_agenda_items set title = 'hacked';
    begin insert into events(city_id, slug, event_type, theme, planned_month) select id, 'rogue-event', 'AI Pitch Night', 'Rogue', '2027-12-01' from cities where slug='boston';
          raise exception 'SR5a % created an event', who; exception when insufficient_privilege then null; end;
    begin delete from ticket_types where kind = 'investor';
          if not found then null; end if; exception when others then null; end;
    reset role;
  end loop;
end $$;
do $$ begin
  assert not exists (select 1 from ticket_types where price_cents = 1), 'SR5b non-admin changed a price';
  assert not exists (select 1 from events where theme like '% (edited)'), 'SR5c non-admin edited an event';
  assert not exists (select 1 from event_agenda_items where title = 'hacked'), 'SR5d non-admin edited an agenda';
  assert (select count(*) from ticket_types where kind = 'investor') = (select n from investor_types_before), 'SR5e non-admin deleted a ticket type';
end $$;
-- …but city managers can still READ their city's events (including unpublished) and door staff can still check in.
update events set is_published = false where slug = '2027-11-the-future-of-work';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000033'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin assert exists (select 1 from events where slug = '2027-11-the-future-of-work'), 'SR5f manager reads unpublished event'; end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000034'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert not exists (select 1 from events where slug = '2027-11-the-future-of-work'), 'SR5g door staff read unpublished event';
  assert (staff_counts((select id from public_events where slug = '2027-02-ai-agents-the-digital-workforce')) ? 'sold'), 'SR5h staff check-in still works';
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
update events set is_published = true where slug = '2027-11-the-future-of-work';
-- Admins (MFA) can still manage events and prices.
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000032'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
update ticket_types set price_cents = price_cents where kind = 'general';
do $$ begin assert (select count(*) from ticket_types where kind = 'general') > 0, 'SR5i admin sees ticket types'; end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- ===== Item 6: the service role (Edge Functions) can run what it needs; anon/authenticated can't =====
set role service_role;
do $$ begin
  assert rate_limit_hit('sr6:test', 5, 60), 'SR6a service role rate_limit_hit';
  assert enqueue_email('sr6:1', 'x@test.dev', 'waitlist_confirmation', '{}') is not null, 'SR6b service role enqueue_email';
  perform claim_emails(1);
  perform release_expired_reservations();
  perform queue_ticket_resend('nobody@test.dev');
end $$;
reset role;
set role anon;
do $$ begin
  begin perform rate_limit_hit('x', 1, 60); raise exception 'SR6c anon rate_limit_hit'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000032'; set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  begin perform rate_limit_hit('x', 1, 60); raise exception 'SR6d admin rate_limit_hit'; exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- ===== Item 9: sweeps that fail if a future migration forgets a rule =====
do $$ declare bad text; begin
  -- every table in public has RLS on
  select string_agg(c.relname, ', ') into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  assert bad is null, 'SR9a tables without RLS: ' || bad;
  -- the only policies that allow writes through the API (reviewed list)
  select string_agg(policyname, ', ' order by policyname) into bad from pg_policies
   where schemaname = 'public' and cmd <> 'SELECT'
     and policyname not in ('cities_admin','profiles_self_update','profiles_admin_update','user_roles_admin_write',
                            'events_manage','agenda_manage','tt_manage','settings_admin_write');
  assert bad is null, 'SR9b unreviewed write policies: ' || bad;
  -- SECURITY DEFINER functions anon can call (reviewed list: public read paths only)
  select string_agg(p.proname, ', ' order by p.proname) into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
     and p.prorettype <> 'trigger'::regtype
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')   -- extension-owned (test-only dblink)
     and p.proname not in ('has_role','is_admin','manages_city','has_mfa','default_city_id','get_ticket','checkout_status',
                           'ticket_type_state','event_sales_state','get_presenter_payment',
                           'vip_complimentary_until','vip_price_cents');
  assert bad is null, 'SR9c anon can call: ' || bad;
  -- SECURITY DEFINER functions signed-in users can call: each must check is_admin()/staffs_event() itself,
  -- or be harmless (reviewed list)
  select string_agg(p.proname, ', ' order by p.proname) into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
     and p.prorettype <> 'trigger'::regtype
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')   -- extension-owned (test-only dblink)
     and p.proname not in ('has_role','is_admin','manages_city','has_mfa','default_city_id','get_ticket','checkout_status',
                           'ticket_type_state','event_sales_state','get_presenter_payment','event_sales_readiness',
                           'staffs_event','my_checkin_events','check_in_ticket','staff_search','staff_counts',
                           'vip_complimentary_until','vip_price_cents',
                           -- VIP: each checks auth.uid() and membership access itself (see tests/db/98_vip.test.sql)
                           'vip_join','vip_update_profile','my_vip','directory_search','directory_suggestions','my_tickets',
                           -- VIP photos, guidelines, reports (see tests/db/92_vip_moderation.test.sql); the two storage-policy helpers return only the caller's own status
                           'vip_set_photo','vip_accept_guidelines','my_vip_extras','report_member','my_member_folder','can_view_member_photos',
                           -- storage-policy helper (migration 31): only says whether a folder belongs to a listed member showing a photo
                           'member_photo_visible',
                           'vip_set_event_matching',
                           -- Affiliate Program (migration 37): each checks the caller's own affiliate record (tests/db/94_affiliates.test.sql)
                           'is_super_admin','my_affiliate','affiliate_create_link','affiliate_set_link_active','affiliate_set_notifications',
                           'affiliate_portal_stats','affiliate_portal_transactions','affiliate_portal_payouts',
                           -- European partner (migration 39): each checks the caller's own active assignment + MFA and the
                           -- data permissions (tests/db/95_european_partner.test.sql); the receipt helpers answer for one object name
                           'my_partner_access','partner_me','partner_dashboard','partner_costs_list','partner_decide_cost',
                           'can_read_partner_receipt','can_upload_partner_receipt')
     and p.proname not like 'admin\_%';
  assert bad is null, 'SR9d authenticated can call: ' || bad;
  -- every admin_* function really checks is_admin() in its body
  select string_agg(p.proname, ', ') into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'admin\_%' and p.prosrc not like '%is_admin()%';
  assert bad is null, 'SR9e admin functions without is_admin(): ' || bad;
  -- service-only functions are callable by service_role
  select string_agg(f, ', ') into bad from unnest(array['rate_limit_hit(text,int,int)','enqueue_email(text,text,text,jsonb)',
    'reserve_ticket(uuid,uuid)','confirm_checkout(text,text,text,int,int,int,text,text,text,boolean)','record_refund(text,text,int)',
    'webhook_begin(text,text,boolean)','extend_hold_to_session(uuid,timestamptz)','queue_ticket_resend(text)','auth_user_exists(text)',
    'set_event_tax_location(uuid,text,jsonb,boolean,uuid)','checkout_tax_location(uuid)',
    'queue_team_notification(text,jsonb)',
    'affiliate_record_click(text,boolean,text)','affiliate_attach(text,uuid,uuid,uuid)','record_payment_tax(text,int)','affiliate_jobs()',
    'record_payment_fee_details(text,text,numeric)','record_dispute_fee(text,int,text,numeric)']) f
   where not has_function_privilege('service_role', ('public.' || f)::regprocedure, 'execute');
  assert bad is null, 'SR9f service role missing: ' || bad;
end $$;
-- anon can write nothing anywhere (direct table writes)
set role anon;
do $$ declare t text; n int; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' loop
    begin execute format('update public.%I set created_at = created_at', t); get diagnostics n = row_count;
          if n > 0 then raise exception 'SR9g anon updated %', t; end if;
    exception when undefined_column or insufficient_privilege then null; end;
    begin execute format('delete from public.%I', t); get diagnostics n = row_count;
          if n > 0 then raise exception 'SR9h anon deleted from %', t; end if;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
select 'ALL SECURITY REVIEW TESTS PASSED' as result;
