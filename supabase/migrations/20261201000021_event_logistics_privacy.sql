-- Unconfirmed event logistics stay private.
-- * Date, start/end time and venue are public only after an admin explicitly publishes them (logistics_published).
--   Until then the public sees title, theme, month/year, city, description, "What to Expect", prices and the
--   waitlist, and nothing else: no placeholder hours, durations or schedules.
-- * The detailed agenda (event_agenda_items) becomes an INTERNAL operational agenda: admins and city managers only.
--   Existing rows are kept, but their times are placeholders, never treated as confirmed.
-- * Visitors and members no longer read public.events directly (that exposed every column, including placeholder
--   times and unpublished venues); they read public.public_events, which masks unpublished logistics. Ticket pages,
--   member pages, emails and SEO structured data use the same rule.

-- ---------- 1. Columns ----------
alter table public.events add column logistics_published boolean not null default false;
alter table public.events add column what_to_expect text check (char_length(what_to_expect) <= 3000);
alter table public.events add column logistics_published_at timestamptz;
-- The placeholder "6:00–9:00 PM" was never confirmed: remove it (and the default) wherever no date is set.
alter table public.events alter column time_label drop default;
update public.events set time_label = null where starts_at is null;
-- Tickets can only be sold for events whose date, time and venue are public.
alter table public.events add constraint open_requires_published_logistics check (registration_status <> 'open' or logistics_published);
alter table public.events add constraint published_logistics_need_date_and_venue check (
  not logistics_published or (starts_at is not null and venue_name is not null));
comment on column public.events.logistics_published is 'Date, time and venue are public only when an admin has confirmed and published them.';
comment on column public.events.what_to_expect is 'Public "What to Expect" text. Blank lines separate paragraphs; lines starting with "- " are list items.';

-- ---------- 2. Who can read what ----------
drop policy events_public_read on public.events;
create policy events_staff_read on public.events for select using (public.manages_city(city_id));   -- admins + city managers
drop policy agenda_read on public.event_agenda_items;
create policy agenda_staff_read on public.event_agenda_items for select using (
  exists (select 1 from public.events e where e.id = event_id and public.manages_city(e.city_id)));

-- Public view (runs with the view owner's rights so visitors don't need table access): published events only,
-- logistics masked until published. Same columns as before (in the same order), plus three at the end.
create or replace view public.public_events with (security_invoker = false) as
select e.id, e.slug, e.event_type, e.theme, e.description, e.planned_month,
       case when e.logistics_published then e.starts_at end as starts_at,
       case when e.logistics_published then e.ends_at end as ends_at,
       e.timezone,
       case when e.logistics_published then e.time_label end as time_label,
       case when e.logistics_published then e.venue_name end as venue_name,
       e.expected_attendance, e.startup_slots, e.status, e.registration_status,
       c.name || coalesce(', ' || c.state, '') as city_name, c.slug as city_slug,
       coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'kind',t.kind,'price_cents',t.price_cents,
                 'planned_standard_cents',t.planned_standard_cents,'currency',t.currency,
                 'state', public.ticket_type_state(t.id)) order by t.price_cents)
                 from public.ticket_types t where t.event_id = e.id and t.is_active and t.kind in ('general','presenter')), '[]') as ticket_types,
       public.event_sales_state(e.id) as sales_state,
       case when e.logistics_published then e.venue_address end as venue_address,
       e.vip_exclusive,
       e.what_to_expect,
       e.logistics_published,
       c.name as city_short
from public.events e join public.cities c on c.id = e.city_id
where e.is_published;
revoke all on public.public_events from anon, authenticated;
grant select on public.public_events to anon, authenticated;

-- ---------- 3. Tickets, member pages and emails follow the same rule ----------
create or replace function public.event_email_details(p_event uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'event_label', e.event_type || ': ' || e.theme,
    'event_when', case when not e.logistics_published or e.starts_at is null
        then trim(to_char(e.planned_month, 'FMMonth YYYY')) || ' · exact date and time to be announced'
        else trim(to_char(e.starts_at at time zone e.timezone, 'FMDay, FMMonth FMDD, YYYY')) || ' · ' ||
             coalesce(e.time_label, trim(to_char(e.starts_at at time zone e.timezone, 'FMHH12:MI AM'))) end,
    'venue', case when e.logistics_published then coalesce(e.venue_name, 'Venue to be announced') else 'Venue to be announced' end,
    'venue_address', case when e.logistics_published then coalesce(e.venue_address, '') else '' end,
    'city', c.name || coalesce(', ' || c.state, ''),
    'event_path', '/event.html?e=' || e.slug)
  from public.events e join public.cities c on c.id = e.city_id where e.id = p_event
$$;

create or replace function public.get_ticket(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('attendee_name', t.attendee_name, 'ticket_kind', public.ticket_kind_label(t.kind),
           'status', t.status, 'checked_in', t.checked_in_at is not null, 'event_status', e.status,
           'event_type', e.event_type, 'theme', e.theme,
           'starts_at', case when e.logistics_published then e.starts_at end, 'timezone', e.timezone,
           'planned_month', e.planned_month, 'time_label', case when e.logistics_published then e.time_label end,
           'venue_name', case when e.logistics_published then e.venue_name end,
           'venue_address', case when e.logistics_published then e.venue_address end, 'slug', e.slug) || public.event_email_details(e.id)
  from public.tickets t join public.events e on e.id = t.event_id
  where char_length(coalesce(p_token, '')) >= 32 and t.token = p_token
$$;

create or replace function public.my_tickets() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('ticket_kind', public.ticket_kind_label(t.kind), 'status', t.status,
           'event_label', e.event_type || ': ' || e.theme, 'starts_at', case when e.logistics_published then e.starts_at end,
           'planned_month', e.planned_month,
           'ticket_path', case when t.status = 'valid' then '/ticket.html?t=' || t.token end) order by e.planned_month), '[]')
  from public.tickets t join public.events e on e.id = t.event_id
  join auth.users u on u.id = auth.uid() and u.email_confirmed_at is not null and lower(u.email) = lower(t.email::text)
$$;

-- 24-hour reminders only for events whose logistics are public.
create or replace function public.queue_event_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare t record; n int := 0;
begin
  for t in select tk.id, tk.email from public.tickets tk join public.events e on e.id = tk.event_id
           where tk.status = 'valid' and e.status not in ('cancelled','completed') and e.starts_at is not null
             and e.logistics_published
             and e.starts_at > now() + interval '2 hours' and e.starts_at <= now() + interval '24 hours' loop
    if public.enqueue_email('reminder24:' || t.id, t.email, 'event_reminder', public.ticket_email_payload(t.id)) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------- 4. Ticket sales checklist: logistics must be published ----------
create or replace function public.event_sales_readiness(p_event uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare e record; missing text[] := '{}';
begin
  select * into e from public.events where id = p_event;
  if not found then return array['Event not found']; end if;
  if e.status in ('cancelled','completed') then missing := missing || ('Event is ' || e.status); end if;
  if not e.is_published then missing := missing || 'Event is not published'::text; end if;
  if e.starts_at is null then missing := missing || 'Date and start time not set'::text;
  elsif e.starts_at <= now() then missing := missing || 'Start time is in the past'::text; end if;
  if e.venue_name is null then missing := missing || 'Venue not set'::text; end if;
  if not e.venue_commercial_ok then missing := missing || 'Venue permission for paid events not confirmed'::text; end if;
  if not e.logistics_published then missing := missing || 'Date, time and venue not published'::text; end if;
  if not exists (select 1 from public.ticket_types where event_id = e.id and is_active and kind = 'general' and not requires_approval) then
    missing := missing || 'No general admission ticket type with a price'::text; end if;
  return missing;
end $$;

-- ---------- 5. Admin controls (admin + MFA, audited) ----------
-- Publish / unpublish the confirmed date, time and venue.
create or replace function public.admin_set_event_logistics_published(p_event uuid, p_published boolean) returns void
language plpgsql security definer set search_path = public as $$
declare e record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event for update;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  if coalesce(p_published, false) and (e.starts_at is null or e.venue_name is null) then
    raise exception 'Set the confirmed date, start time and venue before publishing them.' using errcode = '22023'; end if;
  if not coalesce(p_published, false) and e.registration_status = 'open' then
    raise exception 'Close ticket sales before unpublishing the date, time and venue.' using errcode = '22023'; end if;
  update public.events set logistics_published = coalesce(p_published, false),
    logistics_published_at = case when coalesce(p_published, false) then now() end where id = p_event;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), case when p_published then 'publish_logistics' else 'unpublish_logistics' end, 'events', p_event::text,
          jsonb_build_object('starts_at', e.starts_at, 'ends_at', e.ends_at, 'venue', e.venue_name));
end $$;

-- Public description and "What to Expect".
create or replace function public.admin_update_event_content(p_event uuid, p_description text, p_what_to_expect text) returns void
language plpgsql security definer set search_path = public as $$
declare d text := nullif(trim(coalesce(p_description, '')), ''); w text := nullif(trim(coalesce(p_what_to_expect, '')), '');
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(d) > 1000 then raise exception 'Keep the description to 1,000 characters.' using errcode = '22023'; end if;
  if char_length(w) > 3000 then raise exception 'Keep "What to Expect" to 3,000 characters.' using errcode = '22023'; end if;
  update public.events set description = d, what_to_expect = w where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id) values (auth.uid(), 'event_content', 'events', p_event::text);
end $$;

-- Replace the internal operational agenda. p_items: [{"time_label": "...", "title": "..."}, ...] (never shown publicly).
create or replace function public.admin_set_event_agenda(p_event uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.events where id = p_event) then raise exception 'Event not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' or jsonb_array_length(coalesce(p_items, '[]')) > 60 then
    raise exception 'Up to 60 agenda items.' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]')) i
             where char_length(trim(coalesce(i->>'title', ''))) not between 1 and 200 or char_length(coalesce(i->>'time_label', '')) > 60) then
    raise exception 'Each agenda item needs a title (up to 200 characters); times up to 60 characters.' using errcode = '22023'; end if;
  delete from public.event_agenda_items where event_id = p_event;
  insert into public.event_agenda_items(event_id, position, time_label, title)
  select p_event, i.ord, trim(coalesce(i.v->>'time_label', '')), trim(i.v->>'title')
  from jsonb_array_elements(coalesce(p_items, '[]')) with ordinality as i(v, ord);
  get diagnostics n = row_count;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_agenda', 'events', p_event::text, jsonb_build_object('items', n));
  return n;
end $$;

revoke all on function public.admin_set_event_logistics_published(uuid,boolean), public.admin_update_event_content(uuid,text,text),
  public.admin_set_event_agenda(uuid,jsonb) from public, anon;
grant execute on function public.admin_set_event_logistics_published(uuid,boolean), public.admin_update_event_content(uuid,text,text),
  public.admin_set_event_agenda(uuid,jsonb) to authenticated;

-- ---------- 6. Event descriptions and "What to Expect" (only where none was written yet) ----------
with copy(slug, description, focus) as (values
 ('2027-01-ai-beyond-the-hype', 'Our first AI Pitch Night looks past the buzz to AI startups building practical products that solve real problems.',
  'practical AI that solves real problems, beyond the buzzwords'),
 ('2027-02-ai-agents-the-digital-workforce', 'Meet founders building AI agents that take on real work, from automating everyday tasks to supporting entire teams.',
  'AI agents that automate work and support teams'),
 ('2027-03-the-one-person-startup', 'How far can one founder go with AI? Meet lean founders using AI to build, launch and grow with very small teams.',
  'AI tools that let solo founders and small teams build and scale'),
 ('2027-04-reinventing-education-with-ai', 'Startups rethinking how people learn, teach and build skills with the help of AI.',
  'AI for learning, teaching and skills development'),
 ('2027-05-ai-and-the-future-of-healthcare', 'Founders applying AI to health and care, and the questions that come with building in a sensitive field.',
  'AI in health and care'),
 ('2027-06-beyond-software-ai-and-robotics', 'AI moves into the physical world: startups working on robotics, hardware and intelligent automation.',
  'robotics, hardware and intelligent automation'),
 ('2027-07-small-business-big-ai', 'AI that helps small businesses work smarter, serve customers better and compete with bigger players.',
  'AI tools built for small businesses'),
 ('2027-08-the-ai-creator-economy', 'Startups building AI for creators, media and content, and the new opportunities it opens up.',
  'AI for creators, media and content'),
 ('2027-09-money-meets-ai', 'Where AI meets finance: startups working on fintech, financial tools and smarter ways to manage money.',
  'AI in finance and financial technology'),
 ('2027-10-can-we-trust-ai', 'Trust, safety and responsibility: founders building AI that people can rely on.',
  'trustworthy, safe and responsible AI'),
 ('2027-11-the-future-of-work', 'How AI is changing jobs, teams and workplaces, presented by the founders shaping that change.',
  'how AI is changing jobs, teams and workplaces'),
 ('2027-12-the-annual-ai-gathering', 'Our year-end AI Pitch Night brings the community together around a year of AI innovation.',
  'the most exciting AI ideas from across the community'),
 ('2027-04-find-your-next-collaborator', 'Meet people you could build something with: potential collaborators, partners and teammates for your next project.',
  'finding collaborators, partners and teammates'),
 ('2027-05-connect-across-industries', 'Professionals from different industries share how AI is changing their work, and find unexpected ways to work together.',
  'connections across industries'),
 ('2027-06-meet-your-next-co-founder', 'For founders and builders looking for a co-founder or early teammate, and for people ready to join a startup.',
  'meeting potential co-founders and early teammates'),
 ('2027-07-business-meets-technology', 'Business leaders and technologists meet to turn ideas into practical projects.',
  'bringing business and technology together'),
 ('2027-08-build-your-personal-brand', 'Conversations about building a professional presence and getting your work seen.',
  'building your professional presence'),
 ('2027-09-founders-meet-investors', 'An informal setting for founders and people interested in early-stage investing to get to know each other.',
  'relationships between founders and the investment community'),
 ('2027-10-building-trusted-networks', 'Building lasting, trust-based professional relationships in the AI and startup community.',
  'lasting, trust-based professional relationships'),
 ('2027-11-your-next-career-opportunity', 'Explore career opportunities in AI and startups and meet the people and teams behind them.',
  'career opportunities in AI and startups'),
 ('2027-12-vip-appreciation-night', 'A thank-you to our VIP Club members: a relaxed opportunity to connect with fellow members of the Beyond Network.',
  'connecting with fellow VIP Club members'))
update public.events e set
  description = coalesce(e.description, copy.description),
  what_to_expect = coalesce(e.what_to_expect, case when e.event_type = 'AI Pitch Night' then
    'Discover innovative AI startups focused on ' || copy.focus || ', hear directly from founders, explore emerging technologies, '
    || 'and participate in interactive Q&A sessions. Connect with entrepreneurs, investors, industry professionals, and technology '
    || 'enthusiasts in an environment designed to encourage meaningful conversations, collaboration, and new opportunities.' || E'\n\n'
    || E'- Live startup presentations\n- Interactive Q&A with founders\n- AI innovation and emerging technologies\n'
    || E'- Professional networking\n- Entrepreneurial connections\n- Collaboration and knowledge sharing'
  else
    'A Beyond Connections event focused on ' || copy.focus || '. Meet entrepreneurs, professionals and technology enthusiasts '
    || 'in an environment designed for meaningful conversations, collaboration, knowledge sharing and new business opportunities.' || E'\n\n'
    || E'- Professional networking\n- Meaningful conversations\n- Collaboration and knowledge sharing\n- New business opportunities'
  end)
from copy where e.slug = copy.slug;
