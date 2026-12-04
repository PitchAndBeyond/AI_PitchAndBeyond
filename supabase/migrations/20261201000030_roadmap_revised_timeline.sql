-- Revised 2027 expansion timeline (still 10 cities by December 2027):
--   Q1 Foundation: Boston, New York City · Q2 Regional Expansion: Washington DC, Chicago
--   Q3 National Growth: Miami, Austin, Dallas · Q4 Coast to Coast: Seattle, Los Angeles, San Francisco
-- Only cities that still hold migration 29's defaults are moved, so anything an admin changed in
-- Admin → Partners → 2027 expansion roadmap is kept. Order (roadmap_position) is unchanged. Data only: no schema,
-- policy or permission changes; no events, sales or operating cities (is_active) are touched.
update public.cities c set roadmap_quarter = v.new_q, updated_at = now()
from (values ('new-york', 2, 1), ('chicago', 3, 2), ('dallas', 4, 3)) as v(slug, old_q, new_q)
where c.slug = v.slug and c.roadmap_quarter = v.old_q;

update public.cities set name = 'New York City', updated_at = now() where slug = 'new-york' and name = 'New York';
