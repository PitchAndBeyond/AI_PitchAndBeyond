-- Migration 30 (revised expansion timeline): moves only cities still on migration 29's defaults, renames New York
-- once, and touches nothing else. Re-runs the migration file against simulated states inside a rolled-back transaction.
begin;
-- simulate: the database before migration 30, except that an admin already moved Chicago to Q4 and renamed Dallas
update cities set roadmap_quarter = 2, name = 'New York', target_month = null where slug = 'new-york';   -- (month: migration 33)
update cities set roadmap_quarter = 4 where slug = 'chicago';
update cities set roadmap_quarter = 4, name = 'Dallas–Fort Worth' where slug = 'dallas';
create temp table before as select slug, is_active, public_status, roadmap_position, show_on_roadmap, launch_date from cities;
create temp table ev_before as select count(*) n, count(*) filter (where registration_status <> 'waitlist') open from events;
\i supabase/migrations/20261201000030_roadmap_revised_timeline.sql
do $$ begin
  assert (select roadmap_quarter from cities where slug = 'new-york') = 1, 'V1 New York moves to Q1';
  assert (select name from cities where slug = 'new-york') = 'New York City', 'V1 renamed New York City';
  assert (select roadmap_quarter from cities where slug = 'chicago') = 4, 'V2 admin-changed Chicago kept';
  assert (select roadmap_quarter from cities where slug = 'dallas') = 3, 'V3 Dallas still on its default moves to Q3';
  assert (select name from cities where slug = 'dallas') = 'Dallas–Fort Worth', 'V3 other names untouched';
  assert not exists (select 1 from cities c join before b using (slug) where (c.is_active, c.public_status, c.roadmap_position, c.show_on_roadmap, c.launch_date)
    is distinct from (b.is_active, b.public_status, b.roadmap_position, b.show_on_roadmap, b.launch_date)), 'V4 status, order, visibility, dates, operating cities unchanged';
  assert (select count(*) from cities where is_active) = 1, 'V4 Boston the only operating city';
  assert (select (count(*), count(*) filter (where registration_status <> 'waitlist')) from events) = (select (n, open) from ev_before), 'V5 no events or sales changed';
end $$;
-- running it again changes nothing
update cities set name = 'NYC' where slug = 'new-york';
\i supabase/migrations/20261201000030_roadmap_revised_timeline.sql
do $$ begin
  assert (select name from cities where slug = 'new-york') = 'NYC', 'V6 a later admin rename is never overwritten';
end $$;
rollback;
select 'ALL ROADMAP REVISION TESTS PASSED' as result;
