-- Initial business data for production: Boston, the 2027 calendar, Founding Season ticket prices, standard
-- agenda, official social links and platform settings.
-- Why a migration and not seed.sql: Supabase's GitHub integration applies migrations to the production database
-- but does NOT run seed.sql there (seed files are only for preview branches / local development).
-- Every insert is idempotent (ON CONFLICT DO NOTHING), so this is safe on a database that already has the data
-- (e.g. if seed.sql was run by hand) and never overwrites values an admin has changed since.
-- No fake sponsors, attendees, presenters or testimonials.
insert into public.cities (slug, name, state, timezone, is_active)
values ('boston','Boston','Massachusetts','America/New_York',true) on conflict (slug) do nothing;

insert into public.platform_settings (key, value, is_public) values
  ('social', '{"instagram":"https://www.instagram.com/ai_businessmindset/reels/","tiktok":"https://www.tiktok.com/@ai.business.minds","youtube":"https://www.youtube.com/@ai.businessmindset","linkedin":""}', true),
  ('contact_email', '""', true),   -- empty = hidden on the site until a real address is set (see README)
  ('vip_offer', '{"trial_days":90,"monthly_price_cents":500,"currency":"usd","enabled":true}', true),
  ('payments_mode', '"test"', false),
  ('reservation_minutes', '30', false),
  ('presenter_payment_deadline_days', '5', false)
on conflict (key) do nothing;

with c as (select id from public.cities where slug='boston'),
src(m, type, theme) as (values
  ('2027-01-01','AI Pitch Night','AI Beyond the Hype'),
  ('2027-02-01','AI Pitch Night','AI Agents: The Digital Workforce'),
  ('2027-03-01','AI Pitch Night','The One-Person Startup'),
  ('2027-04-01','AI Pitch Night','Reinventing Education with AI'),
  ('2027-04-01','Beyond Connections','Find Your Next Collaborator'),
  ('2027-05-01','AI Pitch Night','AI and the Future of Healthcare'),
  ('2027-05-01','Beyond Connections','Connect Across Industries'),
  ('2027-06-01','AI Pitch Night','Beyond Software: AI & Robotics'),
  ('2027-06-01','Beyond Connections','Meet Your Next Co-Founder'),
  ('2027-07-01','AI Pitch Night','Small Business. Big AI.'),
  ('2027-07-01','Beyond Connections','Business Meets Technology'),
  ('2027-08-01','AI Pitch Night','The AI Creator Economy'),
  ('2027-08-01','Beyond Connections','Build Your Personal Brand'),
  ('2027-09-01','AI Pitch Night','Money Meets AI'),
  ('2027-09-01','Beyond Connections','Founders Meet Investors'),
  ('2027-10-01','AI Pitch Night','Can We Trust AI?'),
  ('2027-10-01','Beyond Connections','Building Trusted Networks'),
  ('2027-11-01','AI Pitch Night','The Future of Work'),
  ('2027-11-01','Beyond Connections','Your Next Career Opportunity'),
  ('2027-12-01','AI Pitch Night','The Annual AI Gathering'),
  ('2027-12-01','Beyond Connections','VIP Appreciation Night'))
insert into public.events (city_id, slug, event_type, theme, planned_month, expected_attendance, startup_slots, status, registration_status, is_published)
select c.id,
  to_char(m::date,'YYYY-MM') || '-' || trim(both '-' from regexp_replace(lower(replace(theme,'&','and')),'[^a-z0-9]+','-','g')),
  type, theme, m::date,
  case when type='AI Pitch Night' then 40 end,
  case when type='AI Pitch Night' then '4–5' end,
  case when m='2027-01-01' then 'coming_soon' else 'planned' end,
  'waitlist', true
from src, c
on conflict (slug) do nothing;

-- Founding Season pricing on Jan–Mar Pitch Nights; planned standard shown for reference only.
insert into public.ticket_types (event_id, name, kind, price_cents, planned_standard_cents, requires_approval)
select e.id, t.name, t.kind, t.price, t.std, t.appr
from public.events e,
 (values ('General Admission','general',2900,4900,false),
         ('Startup Presenter','presenter',5900,9900,true),
         ('Investor','investor',0,null,true)) as t(name,kind,price,std,appr)
where e.event_type='AI Pitch Night' and e.planned_month < '2027-04-01'
on conflict (event_id, name) do nothing;

-- Standard agenda for every Pitch Night (admins can edit per event)
insert into public.event_agenda_items (event_id, position, time_label, title)
select e.id, a.pos, a.t, a.title from public.events e,
 (values (1,'6:00–6:25 PM','Registration and networking'),(2,'6:25–6:35 PM','Opening remarks and sponsor recognition'),
         (3,'6:35–6:50 PM','Startup 1 and public Q&A'),(4,'6:50–7:05 PM','Startup 2 and public Q&A'),
         (5,'7:05–7:20 PM','Startup 3 and public Q&A'),(6,'7:20–7:35 PM','Refreshment break'),
         (7,'7:35–7:50 PM','Startup 4 and public Q&A'),(8,'7:50–8:05 PM','Startup 5 and public Q&A'),
         (9,'8:05–8:20 PM','The Beyond Round'),(10,'8:20–8:25 PM','VIP Club introduction and announcements'),
         (11,'8:25–9:00 PM','Professional networking')) as a(pos,t,title)
where e.event_type='AI Pitch Night'
on conflict (event_id, position) do nothing;
