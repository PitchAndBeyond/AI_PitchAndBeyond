-- Unconfirmed event logistics stay private (migration 21): no placeholder hours or agendas in public data; date,
-- time and venue appear in the public view, tickets, member pages and emails only after an admin publishes them.
-- Negative tests: anonymous, standard user, city manager, admin without MFA.
\set ON_ERROR_STOP 1
create function pg_temp.as_user(uid text, aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); perform set_config('request.jwt.claims', case when aal = 'aal2' then '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}' else format('{"aal":"%s"}', aal) end, false); end $$;
insert into auth.users(id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000071','guest@logistics.test', now());
create temp table x as select id ev from events where slug = '2027-08-the-ai-creator-economy';
grant select on x to anon, authenticated;
-- Stripe Tax performance location (migration 33): this file tests other readiness items, so give the event one.
select set_event_tax_location(ev, 'taxloc_test0094', '{"country":"US"}', false, null) from x;
insert into tickets(event_id, kind, source, attendee_name, email) values ((select ev from x), 'investor', 'complimentary', 'Guest', 'guest@logistics.test');
create temp table tk as select token from tickets where email = 'guest@logistics.test';
grant select on tk to anon, authenticated;
create temp table agenda_backup as select * from event_agenda_items where event_id = (select ev from x);
create temp table pubcount as select count(*) n from events where is_published;
grant select on pubcount to anon, authenticated;

-- G1 no placeholder hours anywhere public; every event has a description and "What to Expect"
do $$ begin
  assert not exists (select 1 from events where time_label = '6:00–9:00 PM' and not logistics_published), 'G1a placeholder hours kept';
  assert not exists (select 1 from public_events p where not p.logistics_published and p::text ~ '[0-9]:[0-9]{2}|[0-9] ?(AM|PM)\M|hour'), 'G1b times in the public view';
  assert (select count(*) from events where slug ~ '^2027-(0[1-9]|1[0-2])-' and description is not null and what_to_expect is not null) = 21, 'G1c content';
  assert not exists (select 1 from events where what_to_expect ~* 'compet|judg|prize|guarantee'), 'G1d no competitions/prizes/guarantees';
  assert (select count(*) from events where event_type = 'AI Pitch Night' and what_to_expect like '%Live startup presentations%') = 12, 'G1e pitch content';
  assert (select count(*) from event_agenda_items) >= 132, 'G1f internal agenda preserved';
  assert (select description from public_events where slug = '2027-01-ai-beyond-the-hype') like 'Our first AI Pitch Night%', 'G1g first event';
end $$;

-- G2 visitors and members can't read the events table or the internal agenda
select pg_temp.as_user(''); set role anon;
do $$ begin
  assert (select count(*) from events) = 0, 'G2a anon reads events table';
  assert (select count(*) from event_agenda_items) = 0, 'G2b anon reads agenda';
  assert (select count(*) from public_events) = (select n from pubcount), 'G2c public view lists every published event';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000071'); set role authenticated;
do $$ begin
  assert (select count(*) from events) = 0 and (select count(*) from event_agenda_items) = 0, 'G2d member reads events/agenda';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000013', 'aal2'); set role authenticated;   -- Boston city manager
do $$ begin
  assert (select count(*) from event_agenda_items a join events e on e.id = a.event_id where e.id = (select ev from x)) > 0, 'G2e manager reads agenda';
end $$;
reset role;

-- G3 admin confirms date + venue: still private until published
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare r jsonb; begin
  begin perform admin_set_event_logistics_published((select ev from x), true); raise exception 'G3a published without a date';
  exception when invalid_parameter_value then null; end;
  r := admin_update_event_details((select ev from x), to_char(now() + interval '90 days', 'YYYY-MM-DD"T"18:30'), null,
         'Secret Hall', '1 Hidden St', true, null, null);
  assert r->'missing' ? 'Date, time and venue not published', 'G3b readiness lists publishing ' || r::text;
  begin perform admin_open_sales((select ev from x)); raise exception 'G3c sales opened with unpublished logistics';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
select pg_temp.as_user(''); set role anon;
do $$ declare p record; t jsonb; begin
  select * into p from public_events where id = (select ev from x);
  assert p.starts_at is null and p.ends_at is null and p.time_label is null and p.venue_name is null and p.venue_address is null
     and not p.logistics_published, 'G3d unpublished logistics in the public view';
  t := get_ticket((select token from tk));
  assert t->'starts_at' = 'null'::jsonb and t->'venue_name' = 'null'::jsonb and t->'time_label' = 'null'::jsonb, 'G3e ticket page ' || t::text;
  assert t::text !~ 'Secret Hall|Hidden St|6:30', 'G3f ticket leaks logistics ' || t::text;
  assert t->>'event_when' ~ '^[A-Z][a-z]+ 2027 · exact date and time to be announced$' and t->>'venue' = 'Venue to be announced', 'G3g ticket wording ' || t::text;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000071'); set role authenticated;
do $$ begin assert (my_tickets()->0->'starts_at') = 'null'::jsonb, 'G3h member page leaks date'; end $$;
reset role;
do $$ begin
  assert public.ticket_email_payload((select id from tickets where email = 'guest@logistics.test'))::text !~ 'Secret Hall|6:30', 'G3i email leaks logistics';
end $$;

-- G4 only admins with MFA publish logistics, edit content and the internal agenda
do $$ declare who text; begin
  foreach who in array array[':aal1', '00000000-0000-0000-0000-000000000071:aal2', '00000000-0000-0000-0000-000000000013:aal2', '00000000-0000-0000-0000-000000000012:aal1'] loop
    perform pg_temp.as_user(split_part(who, ':', 1), split_part(who, ':', 2));
    if split_part(who, ':', 1) = '' then set local role anon; else set local role authenticated; end if;
    begin perform admin_set_event_logistics_published((select ev from x), true); raise exception 'G4a % published', who;
    exception when insufficient_privilege then null; end;
    begin perform admin_update_event_content((select ev from x), 'hacked', 'hacked'); raise exception 'G4b % edited content', who;
    exception when insufficient_privilege then null; end;
    begin perform admin_set_event_agenda((select ev from x), '[{"time_label":"1 PM","title":"hacked"}]'); raise exception 'G4c % edited agenda', who;
    exception when insufficient_privilege then null; end;
    begin update events set logistics_published = true where id = (select ev from x); exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
do $$ begin
  assert not (select logistics_published from events where id = (select ev from x)), 'G4d someone published';
  assert not exists (select 1 from events where description = 'hacked') and not exists (select 1 from event_agenda_items where title = 'hacked'), 'G4e edited';
end $$;

-- (an earlier test file changed this event's ticket types: make sure a general admission type is on offer)
update ticket_types set is_active = true, requires_approval = false where event_id = (select ev from x) and kind = 'general';
insert into ticket_types(event_id, name, kind, price_cents) select ev, 'General Admission', 'general', 2900 from x
  where not exists (select 1 from ticket_types where event_id = (select ev from x) and kind = 'general');
-- G5 admin edits content + internal agenda, publishes; everything appears; unpublish blocked while on sale
select pg_temp.as_user('00000000-0000-0000-0000-000000000012', 'aal2'); set role authenticated;
do $$ declare n int; begin
  begin perform admin_update_event_content((select ev from x), repeat('x', 1001), null); raise exception 'G5a long description';
  exception when invalid_parameter_value then null; end;
  perform admin_update_event_content((select ev from x), '  New description ', E'Para one.\n\n- Item');
  begin perform admin_set_event_agenda((select ev from x), '[{"time_label":"x","title":""}]'); raise exception 'G5b empty title';
  exception when invalid_parameter_value then null; end;
  n := admin_set_event_agenda((select ev from x), '[{"time_label":"Doors","title":"Welcome"},{"title":"Pitches"}]');
  assert n = 2 and (select string_agg(title, ',' order by position) from event_agenda_items where event_id = (select ev from x)) = 'Welcome,Pitches', 'G5c agenda';
  perform admin_set_event_logistics_published((select ev from x), true);
  perform admin_open_sales((select ev from x));
  begin perform admin_set_event_logistics_published((select ev from x), false); raise exception 'G5d unpublished while on sale';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
select pg_temp.as_user(''); set role anon;
do $$ declare p record; begin
  select * into p from public_events where id = (select ev from x);
  assert p.logistics_published and p.venue_name = 'Secret Hall' and p.starts_at is not null and p.time_label = '6:30 PM', 'G5e published ' || p.time_label;
  assert p.description = 'New description' and p.what_to_expect = E'Para one.\n\n- Item', 'G5f content';
  assert (select count(*) from event_agenda_items) = 0, 'G5g agenda public after publishing';
  assert get_ticket((select token from tk))->>'venue_name' = 'Secret Hall', 'G5h ticket shows published venue';
end $$;
reset role;
do $$ begin
  assert (select count(*) from audit_logs where entity_id = (select ev::text from x) and action in ('publish_logistics','event_content','event_agenda')) = 3, 'G5i audited';
end $$;
-- clean up (later test files expect this event untouched)
update events set registration_status = 'waitlist', status = 'planned', logistics_published = false, starts_at = null, ends_at = null,
  time_label = null, venue_name = null, venue_address = null, venue_commercial_ok = false where id = (select ev from x);
delete from tickets where email = 'guest@logistics.test';
delete from event_agenda_items where event_id = (select ev from x);
insert into event_agenda_items select * from agenda_backup;
select pg_temp.as_user(''); select set_config('request.jwt.claims', '', false);
select 'ALL EVENT LOGISTICS TESTS PASSED' as result;
