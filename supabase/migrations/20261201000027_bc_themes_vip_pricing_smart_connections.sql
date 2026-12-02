-- Beyond Connections themes, VIP event pricing (automatic, server-side) and event-aware connection suggestions.
--
-- Pricing (cents, USD; admin-editable in Admin → Events → Manage → Ticket prices):
--   Pitch Nights Jan–Mar 2027 (Founding Season): GA 2900, VIP 2900 (no VIP discount: never combined with the promotion)
--   Pitch Nights from April 2027:                 GA 4900, VIP 3900
--   Beyond Connections:                           GA 2900, VIP 1900
--   Presenter: 5900 (Jan–Mar), 9900 (from April); no VIP discount
-- VIP pricing is decided ONLY in the database (apply_vip_price), after the seat hold, from the caller's verified
-- identity and computed membership access. The browser never sends a price or a membership status.

-- ---------- 1. Columns ----------
alter table public.ticket_types add column vip_price_cents int check (vip_price_cents >= 0);
alter table public.ticket_types add constraint vip_price_not_above_price check (vip_price_cents is null or vip_price_cents <= price_cents);
alter table public.ticket_reservations add column vip_user_id uuid references auth.users(id) on delete set null;
alter table public.ticket_reservations add column vip_discount_cents int not null default 0 check (vip_discount_cents >= 0);
alter table public.payments add column vip_user_id uuid references auth.users(id) on delete set null;
alter table public.payments add column vip_discount_cents int not null default 0 check (vip_discount_cents >= 0);
alter table public.tickets add column vip_member_id uuid references auth.users(id) on delete set null;
alter table public.tickets add column price_paid_cents int check (price_paid_cents >= 0);
alter table public.tickets add column vip_discount_cents int not null default 0 check (vip_discount_cents >= 0);
alter table public.member_profiles add column event_matching boolean not null default false;   -- consent: suggest me to co-attendees

-- ---------- 2. Prices ----------
-- Regular Pitch Nights and Beyond Connections get ticket types (idempotent; existing types are never overwritten).
insert into public.ticket_types (event_id, name, kind, price_cents, vip_price_cents, requires_approval)
select e.id, t.name, t.kind, t.price, t.vip, t.appr
from public.events e,
 (values ('General Admission','general',4900,3900,false),
         ('Startup Presenter','presenter',9900,null,true),
         ('Investor','investor',0,null,true)) as t(name,kind,price,vip,appr)
where e.event_type = 'AI Pitch Night' and e.planned_month >= '2027-04-01'
on conflict (event_id, name) do nothing;
insert into public.ticket_types (event_id, name, kind, price_cents, vip_price_cents, requires_approval)
select e.id, 'General Admission', 'general', 2900, 1900, false
from public.events e where e.event_type = 'Beyond Connections'
on conflict (event_id, name) do nothing;

-- ---------- 3. Beyond Connections themes and content (only where still the launch default) ----------
with t(slug, old_theme, theme, description) as (values
 ('2027-04-find-your-next-collaborator', 'Find Your Next Collaborator', 'Find Your Next Co-Founder',
  'For founders looking for a co-founder or first teammates, and for people ready to build something together.'),
 ('2027-05-connect-across-industries', 'Connect Across Industries', 'Founders Meet Investors',
  'Founders and people interested in early-stage investing meet in a relaxed setting to start real conversations.'),
 ('2027-06-meet-your-next-co-founder', 'Meet Your Next Co-Founder', 'AI Meets Business',
  'Business leaders and AI practitioners explore where AI can create real value, and who to build it with.'),
 ('2027-07-business-meets-technology', 'Business Meets Technology', 'Talent Meets Opportunity',
  'Professionals exploring their next move meet startups and teams that are growing.'),
 ('2027-08-build-your-personal-brand', 'Build Your Personal Brand', 'From Ideas to Partnerships',
  'Bring an idea or a need and leave with people who can help move it forward.'),
 ('2027-09-founders-meet-investors', 'Founders Meet Investors', 'The Entrepreneur Exchange',
  'Founders and operators trade experience, contacts and practical advice.'),
 ('2027-10-building-trusted-networks', 'Building Trusted Networks', 'AI Builders & Business Leaders',
  'People building with AI meet the leaders who want to put it to work.'),
 ('2027-11-your-next-career-opportunity', 'Your Next Career Opportunity', 'Growth, Sales & Strategy',
  'Founders and professionals focused on customers, revenue and the next stage of growth.'),
 ('2027-12-vip-appreciation-night', 'VIP Appreciation Night', 'Connections for 2028',
  'Close the year by meeting the people you want to work with in 2028.'))
update public.events e set
  theme = case when e.theme = t.old_theme then t.theme else e.theme end,
  description = case when e.description is null or e.description like 'A thank-you to our VIP Club members%' or e.description in (
      'Meet people you could build something with: potential collaborators, partners and teammates for your next project.',
      'Professionals from different industries share how AI is changing their work, and find unexpected ways to work together.',
      'For founders and builders looking for a co-founder or early teammate, and for people ready to join a startup.',
      'Business leaders and technologists meet to turn ideas into practical projects.',
      'Conversations about building a professional presence and getting your work seen.',
      'An informal setting for founders and people interested in early-stage investing to get to know each other.',
      'Building lasting, trust-based professional relationships in the AI and startup community.',
      'Explore career opportunities in AI and startups and meet the people and teams behind them.')
    then t.description else e.description end,
  what_to_expect = case when e.what_to_expect is null or e.what_to_expect like 'A Beyond Connections event focused on%' then
    'Meet with purpose. Connect with value.' || E'\n\n' ||
    'Beyond Connections brings together founders, investors, entrepreneurs and professionals through facilitated networking, '
    || 'targeted introductions and collaborative conversations. Find people who need what you offer — and offer what you need.' || E'\n\n' ||
    E'- Connection circles\n- Targeted professional introductions\n- Collaboration opportunities\n- Opportunity spotlights\n- Open networking'
    else e.what_to_expect end
from t where e.slug = t.slug and e.event_type = 'Beyond Connections';

-- ---------- 4. Public view: VIP price in the ticket list ----------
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
                 'vip_price_cents', t.vip_price_cents,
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

-- ---------- 5. Automatic VIP price (service role; called by create-checkout with the caller's VERIFIED user id) ----------
-- One VIP-priced ticket per member per event (valid tickets + active VIP holds count). Anything else: standard price.
create or replace function public.apply_vip_price(p_reservation uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; tt record; email text; std jsonb;
begin
  select * into r from public.ticket_reservations where id = p_reservation;
  if not found or r.kind <> 'ticket' or r.status <> 'held' then return jsonb_build_object('applied', false, 'reason', 'not_held'); end if;
  std := jsonb_build_object('applied', false, 'price_cents', r.price_cents);
  if p_user is null then return std || '{"reason":"signed_out"}'; end if;
  perform 1 from public.events where id = r.event_id for update;          -- same lock as every seat/price decision
  select * into tt from public.ticket_types where id = r.ticket_type_id;
  if tt.vip_price_cents is null or tt.vip_price_cents >= tt.price_cents then return std || '{"reason":"no_vip_price"}'; end if;
  if not public.vip_has_access(p_user) then return std || '{"reason":"not_member"}'; end if;   -- active, complimentary or paid; not expired/suspended/unverified
  if exists (select 1 from public.tickets where event_id = r.event_id and vip_member_id = p_user and status = 'valid')
     or exists (select 1 from public.ticket_reservations where event_id = r.event_id and vip_user_id = p_user and id <> r.id
                and status in ('held','awaiting_payment') and expires_at > now()) then
    return std || '{"reason":"already_used"}'; end if;
  select u.email into email from auth.users u where u.id = p_user and u.email_confirmed_at is not null;
  if email is null then return std || '{"reason":"not_member"}'; end if;
  update public.ticket_reservations set price_cents = tt.vip_price_cents, vip_user_id = p_user,
    vip_discount_cents = tt.price_cents - tt.vip_price_cents where id = r.id;
  return jsonb_build_object('applied', true, 'price_cents', tt.vip_price_cents, 'list_price_cents', tt.price_cents,
    'discount_cents', tt.price_cents - tt.vip_price_cents, 'email', email);
end $$;

-- Payments and tickets record the applied price and discount; a VIP ticket is always the member's own admission.
create or replace function public.payments_copy_vip() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select vip_user_id, vip_discount_cents, price_cents into r from public.ticket_reservations where id = new.reservation_id;
  if r.vip_user_id is not null then
    new.vip_user_id := r.vip_user_id; new.vip_discount_cents := r.vip_discount_cents;
    new.list_price_cents := r.price_cents + r.vip_discount_cents;   -- standard price; the reservation holds the VIP price
    new.email := coalesce(new.email, (select email from auth.users where id = r.vip_user_id));
  end if;
  return new;
end $$;
create trigger payments_copy_vip before insert on public.payments for each row execute function public.payments_copy_vip();

create or replace function public.tickets_copy_price() returns trigger
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if new.payment_id is null then return new; end if;
  select vip_user_id, vip_discount_cents, amount_total_cents, list_price_cents into p from public.payments where id = new.payment_id;
  new.price_paid_cents := coalesce(p.amount_total_cents, p.list_price_cents - coalesce(p.vip_discount_cents, 0));
  if p.vip_user_id is not null then
    new.vip_member_id := p.vip_user_id; new.vip_discount_cents := p.vip_discount_cents;
    new.email := coalesce((select email from auth.users where id = p.vip_user_id), new.email);   -- not transferable
  end if;
  return new;
end $$;
create trigger tickets_copy_price before insert on public.tickets for each row execute function public.tickets_copy_price();

-- ---------- 6. Admin: prices and themes (MFA admins; audited) ----------
create or replace function public.admin_update_ticket_prices(p_type uuid, p_price_cents int, p_vip_price_cents int) returns void
language plpgsql security definer set search_path = public as $$
declare before record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_price_cents is null or p_price_cents < 0 or p_price_cents > 100000 then raise exception 'Enter a price between $0 and $1,000.' using errcode = '22023'; end if;
  if p_vip_price_cents is not null and (p_vip_price_cents < 50 or p_vip_price_cents > p_price_cents) then
    -- $0.50 is Stripe's smallest card charge; a free VIP admission would be a complimentary ticket instead.
    raise exception 'The VIP price must be at least $0.50 and at most the standard price (leave it empty for no VIP price).' using errcode = '22023'; end if;
  select * into before from public.ticket_types where id = p_type for update;
  if not found then raise exception 'Ticket type not found' using errcode = 'P0002'; end if;
  update public.ticket_types set price_cents = p_price_cents, vip_price_cents = p_vip_price_cents where id = p_type;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'ticket_prices', 'ticket_types', p_type::text, jsonb_build_object(
    'before', jsonb_build_object('price', before.price_cents, 'vip', before.vip_price_cents),
    'after', jsonb_build_object('price', p_price_cents, 'vip', p_vip_price_cents)));
end $$;

create or replace function public.admin_set_event_theme(p_event uuid, p_theme text) returns void
language plpgsql security definer set search_path = public as $$
declare t text := regexp_replace(trim(coalesce(p_theme, '')), '\s+', ' ', 'g'); old text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(t) not between 3 and 80 then raise exception 'The theme must be 3–80 characters.' using errcode = '22023'; end if;
  select theme into old from public.events where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  update public.events set theme = t where id = p_event;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_theme', 'events', p_event::text, jsonb_build_object('before', old, 'after', t));
end $$;

-- ---------- 7. Smart Connections: co-attendees of the same upcoming Beyond Connections event first ----------
create or replace function public.vip_set_event_matching(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  update public.member_profiles set event_matching = coalesce(p_on, false) where user_id = auth.uid();
  if not found then raise exception 'Join the VIP Club first.' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true, 'event_matching', coalesce(p_on, false));
end $$;

create or replace function public.my_vip_extras() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'guidelines_accepted', m.guidelines_accepted_at is not null,
    'warned_at', m.warned_at, 'warning_note', m.warning_note,
    'photo_path', p.photo_path, 'public_id', p.public_id, 'event_matching', coalesce(p.event_matching, false))
  from public.vip_memberships m left join public.member_profiles p on p.user_id = m.user_id
  where m.user_id = auth.uid()
$$;

-- Upcoming Beyond Connections events a user holds a valid ticket for (by verified account email).
create or replace function public.vip_upcoming_bc_events(p_user uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct t.event_id), '{}')
  from public.tickets t join public.events e on e.id = t.event_id
  join auth.users u on u.id = p_user and u.email_confirmed_at is not null and lower(u.email) = lower(t.email::text)
  where t.status = 'valid' and e.event_type = 'Beyond Connections' and e.status not in ('completed','cancelled')
    and (e.starts_at is null or e.starts_at > now() - interval '1 day')
$$;

create or replace function public.directory_suggestions(p_limit int default 6) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); me record; lim int := least(greatest(coalesce(p_limit, 6), 1), 12); my_wants text[]; my_events uuid[];
begin
  perform public.directory_guard(uid);
  select * into me from public.member_profiles where user_id = uid;
  select coalesce(array_agg(distinct x), '{}') into my_wants
    from public.network_categories c, unnest(c.matches) x where c.kind = 'seeking' and c.is_active and c.key = any(me.seeking);
  -- Only members who BOTH opted in to event matching are matched by event attendance.
  my_events := case when me.event_matching then public.vip_upcoming_bc_events(uid) else '{}' end;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.public_id, 'full_name', s.full_name, 'headline', s.headline,
             'photo_url', case when s.photo_path is null then public.vip_member_photo(s.user_id, s.show_photo) end,
             'photo_path', s.photo_path, 'linkedin_url', s.linkedin_url,
             'seeking', s.seeking, 'offering', s.offering, 'score', s.score,
             'they_offer', s.they_offer, 'they_want', s.they_want, 'attending', s.attending)
             order by (s.attending is not null) desc, s.score desc, lower(s.full_name), s.public_id)
    from (select * from (
      select p.user_id, p.public_id, p.full_name, p.headline, p.show_photo, p.photo_path, p.linkedin_url, p.seeking, p.offering,
             x.they_offer, x.they_want, cardinality(x.they_offer) + cardinality(x.they_want) score,
             (select e.theme from public.events e where e.id = any(my_events) and p.event_matching
                and e.id = any(public.vip_upcoming_bc_events(p.user_id)) order by e.planned_month limit 1) attending
      from public.member_profiles p
      cross join lateral (select
          array(select unnest(p.offering) intersect select unnest(my_wants)) they_offer,
          array(select unnest(me.offering) intersect select y from public.network_categories c2, unnest(c2.matches) y
                where c2.kind = 'seeking' and c2.is_active and c2.key = any(p.seeking)) they_want) x
      where p.user_id <> uid and p.directory_consent and not p.hidden_by_admin
        and cardinality(p.seeking) > 0 and cardinality(p.offering) > 0
        and public.vip_has_access(p.user_id)) c
      where c.score > 0 or c.attending is not null
      order by (c.attending is not null) desc, c.score desc, lower(c.full_name), c.public_id
      limit lim) s), '[]');
end $$;

-- ---------- 8. Privileges ----------
revoke all on function public.apply_vip_price(uuid, uuid), public.payments_copy_vip(), public.tickets_copy_price(),
  public.vip_upcoming_bc_events(uuid) from public, anon, authenticated;
grant execute on function public.apply_vip_price(uuid, uuid) to service_role;
revoke all on function public.admin_update_ticket_prices(uuid,int,int), public.admin_set_event_theme(uuid,text),
  public.vip_set_event_matching(boolean) from public, anon;
grant execute on function public.admin_update_ticket_prices(uuid,int,int), public.admin_set_event_theme(uuid,text),
  public.vip_set_event_matching(boolean) to authenticated;
