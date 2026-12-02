-- Initial business data comes from a tracked migration (production never runs seed.sql). Re-applying it is a no-op.
\set ON_ERROR_STOP 1
create temp table before_counts as select
  (select count(*) from cities) c, (select count(*) from events) e,
  (select count(*) from ticket_types tt join events ev on ev.id = tt.event_id where ev.slug in
     ('2027-01-ai-beyond-the-hype','2027-02-ai-agents-the-digital-workforce','2027-03-the-one-person-startup')) t,
  (select count(*) from event_agenda_items) a, (select count(*) from platform_settings) s,
  (select value from platform_settings where key = 'reservation_minutes') rm;
do $$ begin
  assert (select count(*) from events where planned_month between '2027-01-01' and '2027-12-01' and city_id = (select id from cities where slug='boston')) >= 21, 'D1 2027 calendar';
  assert (select count(*) from event_agenda_items a join events e on e.id = a.event_id where e.slug = '2027-01-ai-beyond-the-hype') = 11, 'D2 agenda';
  assert (select price_cents from ticket_types t join events e on e.id = t.event_id where e.slug = '2027-02-ai-agents-the-digital-workforce' and t.kind = 'presenter') = 5900, 'D3 presenter price';
  assert (select planned_standard_cents from ticket_types t join events e on e.id = t.event_id where e.slug = '2027-01-ai-beyond-the-hype' and t.kind = 'general') = 4900, 'D4 planned standard';
  assert (select value->>'instagram' from platform_settings where key = 'social') = 'https://www.instagram.com/ai_businessmindset/reels/', 'D5 social';
  assert (select value->>'linkedin' from platform_settings where key = 'social') = 'https://www.linkedin.com/company/ai-pitch-beyond/'
     and (select value->>'tiktok' from platform_settings where key = 'social') = 'https://www.tiktok.com/@ai.business.minds', 'D5b LinkedIn company page (migration 28), others kept';
  assert (select value->>'linkedin' from public_settings where key = 'social') = 'https://www.linkedin.com/company/ai-pitch-beyond/', 'D5c public';
  assert (select value #>> '{}' from platform_settings where key = 'contact_email') = '', 'D6 contact email empty until configured';
  assert not exists (select 1 from platform_settings where value::text like '%example.com%'), 'D7 placeholder email in settings';
  assert (select expected_attendance from events where slug = '2027-01-ai-beyond-the-hype') = 40, 'D8 expected attendance';
end $$;
\ir ../../supabase/migrations/20261201000014_initial_business_data.sql
do $$ begin
  -- (ticket types compared for the original Jan–Mar events; earlier test files move other events' dates around)
  assert (select (select count(*) from cities) = c and (select count(*) from events) = e
            and (select count(*) from ticket_types tt join events ev on ev.id = tt.event_id where ev.slug in
                 ('2027-01-ai-beyond-the-hype','2027-02-ai-agents-the-digital-workforce','2027-03-the-one-person-startup')) = t
            and (select count(*) from event_agenda_items) = a and (select count(*) from platform_settings) = s from before_counts), 'D9 re-apply duplicated data';
  assert (select value from platform_settings where key = 'reservation_minutes') = (select rm from before_counts), 'D10 re-apply overwrote a setting';
end $$;
select 'ALL INITIAL DATA TESTS PASSED' as result;
