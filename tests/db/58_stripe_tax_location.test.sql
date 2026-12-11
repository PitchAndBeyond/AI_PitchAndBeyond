-- Stripe Tax performance location on events (migration 34). Only set_event_tax_location() (service role, called by
-- the admin-tax-location Edge Function after its admin + MFA check) can set it; nobody can type an ID in directly.
-- Negative tests: anonymous, standard user, city manager of another city, Boston city manager, admin without MFA,
-- admin with MFA (direct update). Uses the users created in 10_launch_forms.test.sql.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
create temp table tx as select id ev from events where slug = '2027-01-ai-beyond-the-hype';
grant select on tx to anon, authenticated, service_role;

-- T1 columns start empty; sales readiness lists the missing location
do $$ begin
  assert (select stripe_tax_location_id from events where id = (select ev from tx)) is null, 'T1a no location yet';
  assert 'Stripe Tax location for the venue not created' = any(public.event_sales_readiness((select ev from tx))), 'T1b readiness';
end $$;

-- T2 nobody but the service role may call the setter or the checkout lookup
do $$ begin
  assert not has_function_privilege('anon', 'public.set_event_tax_location(uuid,text,jsonb,boolean,uuid)', 'execute'), 'T2a anon setter';
  assert not has_function_privilege('authenticated', 'public.set_event_tax_location(uuid,text,jsonb,boolean,uuid)', 'execute'), 'T2b user setter';
  assert not has_function_privilege('anon', 'public.checkout_tax_location(uuid)', 'execute'), 'T2c anon lookup';
  assert not has_function_privilege('authenticated', 'public.checkout_tax_location(uuid)', 'execute'), 'T2d user lookup';
  assert has_function_privilege('service_role', 'public.set_event_tax_location(uuid,text,jsonb,boolean,uuid)', 'execute'), 'T2e service setter';
  assert has_function_privilege('service_role', 'public.checkout_tax_location(uuid)', 'execute'), 'T2f service lookup';
end $$;

-- T3 direct writes are refused for everyone, including an admin with MFA (the API's events_manage policy)
select pg_temp.as_user(''); set role anon;
do $$ declare n int; begin
  update events set stripe_tax_location_id = 'taxloc_forged1' where id = (select ev from tx); get diagnostics n = row_count;
  assert n = 0, 'T3a anon updated events';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000011', 'aal2'); set role authenticated;   -- standard user
do $$ declare n int; begin
  update events set stripe_tax_location_id = 'taxloc_forged1' where id = (select ev from tx); get diagnostics n = row_count;
  assert n = 0, 'T3b standard user updated events';
  assert (select count(*) from events) = 0, 'T3c user reads the events table';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000014', 'aal2'); set role authenticated;   -- manager of another city
do $$ declare n int; begin
  update events set stripe_tax_location_id = 'taxloc_forged1' where id = (select ev from tx); get diagnostics n = row_count;
  assert n = 0, 'T3d wrong city manager updated events';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal1'); set role authenticated;   -- admin without MFA
do $$ declare n int; begin
  update events set stripe_tax_location_id = 'taxloc_forged1' where id = (select ev from tx); get diagnostics n = row_count;
  assert n = 0, 'T3e admin without MFA updated events';
end $$;
reset role;
-- Boston manager: either RLS or the trigger stops it.
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;
do $$ declare n int := 0; begin
  begin
    update events set stripe_tax_location_id = 'taxloc_forged1' where id = (select ev from tx); get diagnostics n = row_count;
  exception when insufficient_privilege then null; end;
  assert n = 0, 'T3f Boston manager set a tax location directly';
end $$;
reset role;
-- An admin with MFA passes RLS, so the trigger is what stops them.
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ begin
  begin
    update events set stripe_tax_location_id = 'taxloc_forged1', stripe_tax_location_address = '{"country":"US"}',
      stripe_tax_location_livemode = false where id = (select ev from tx);
    raise exception 'T3g admin set a tax location directly';
  exception when insufficient_privilege then null; end;
  -- other event edits still work for admins (the trigger only guards the tax columns)
  update events set venue_name = venue_name where id = (select ev from tx);
end $$;
reset role;

-- T4 the service-role setter validates, saves and audits; the lookup returns it for a reservation
set role service_role;
do $$ begin
  begin perform public.set_event_tax_location((select ev from tx), 'nope', '{"country":"US"}', false, null);
    raise exception 'T4a bad id accepted'; exception when sqlstate '22023' then null; end;
  begin perform public.set_event_tax_location((select ev from tx), 'taxloc_abc123', '[]', false, null);
    raise exception 'T4b bad address accepted'; exception when sqlstate '22023' then null; end;
  begin perform public.set_event_tax_location(gen_random_uuid(), 'taxloc_abc123', '{"country":"US"}', false, null);
    raise exception 'T4c unknown event accepted'; exception when sqlstate 'P0002' then null; end;
  perform public.set_event_tax_location((select ev from tx), 'taxloc_abc123',
    '{"line1":"1 City Hall Sq","city":"Boston","state":"MA","postal_code":"02201","country":"US"}', false,
    '00000000-0000-0000-0000-000000000012');
end $$;
reset role;
do $$ declare r uuid; begin
  assert (select stripe_tax_location_id from events where id = (select ev from tx)) = 'taxloc_abc123', 'T4d saved';
  assert (select stripe_tax_location_livemode from events where id = (select ev from tx)) = false, 'T4e test mode';
  assert exists (select 1 from audit_logs where action = 'event_tax_location' and entity_id = (select ev from tx)::text
                 and actor_id = '00000000-0000-0000-0000-000000000012' and details->>'location' = 'taxloc_abc123'), 'T4f audited';
  assert not ('Stripe Tax location for the venue not created' = any(public.event_sales_readiness((select ev from tx)))), 'T4g readiness';
  -- the write switch doesn't leak past the setter
  assert coalesce(current_setting('aipb.tax_location_write', true), '') <> 'on', 'T4h switch left on';
  insert into ticket_reservations(event_id, ticket_type_id, kind, price_cents, currency, expires_at)
  select e.id, t.id, 'ticket', t.price_cents, 'usd', now() + interval '30 minutes'
    from events e join ticket_types t on t.event_id = e.id and t.kind = 'general' where e.id = (select ev from tx)
  returning id into r;
  assert public.checkout_tax_location(r) = 'taxloc_abc123', 'T4i lookup by reservation';
  assert public.checkout_tax_location(gen_random_uuid()) is null, 'T4j unknown reservation';
  delete from ticket_reservations where id = r;
end $$;

-- T5 the constraint keeps id, address and mode together; the trigger also guards INSERT
do $$ begin
  begin
    perform set_config('aipb.tax_location_write', 'on', true);
    update events set stripe_tax_location_address = null where id = (select ev from tx);
    raise exception 'T5a id without address';
  exception when check_violation then null; end;
  perform set_config('aipb.tax_location_write', 'off', true);
end $$;

-- clean up so later tests see the seed state
do $$ begin
  perform set_config('aipb.tax_location_write', 'on', true);
  update events set stripe_tax_location_id = null, stripe_tax_location_address = null, stripe_tax_location_livemode = null
   where id = (select ev from tx);
  perform set_config('aipb.tax_location_write', 'off', true);
end $$;
select 'ALL STRIPE TAX LOCATION TESTS PASSED' as result;
