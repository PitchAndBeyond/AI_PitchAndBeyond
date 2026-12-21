-- 2027 expansion roadmap: Houston, Texas as a planned Q1 market (February 2027), on the owner's request.
-- A roadmap target only: is_active stays false, no events, no sales (CLAUDE.md roadmap rules).
-- Idempotent: inserts the city only if no market named "houston" exists, so a row an admin already created or edited
-- (Admin → Partners → roadmap) is never overwritten. Position 15 lists it between Boston (10) and New York City (20).
insert into public.cities (slug, name, state, timezone, is_active, country_code, region, market_level, target_month,
                           roadmap_quarter, public_status, roadmap_position, show_on_roadmap, latitude, longitude)
values ('houston', 'Houston', 'Texas', 'America/Chicago', false, 'US', 'united_states', 'city', 2,
        1, 'planned', 15, true, 29.76040, -95.36980)
on conflict (slug) do nothing;
