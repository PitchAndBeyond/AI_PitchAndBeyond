-- Payments & check-in stage, part 1: reservations, tickets, payments, availability, public sales state.
-- Capacity rule: EVERY ticket counts against event capacity (paid, presenter, complimentary), plus active holds
-- (checkout holds, async payments in progress, presenters awaiting payment). reserve_ticket() locks the event row,
-- so two buyers can never both take the last seat.

-- ---------- settings helper ----------
create or replace function public.setting_int(p_key text, p_default int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from public.platform_settings where key = p_key), p_default)
$$;

-- 192-bit random, URL-safe ticket token (32 chars). Unguessable; contains no personal data.
create or replace function public.new_ticket_token() returns text
language sql volatile set search_path = public, extensions as $$   -- Supabase keeps pgcrypto in "extensions"
  select translate(rtrim(encode(gen_random_bytes(24), 'base64'), '='), '+/', '-_')
$$;

-- ---------- reservations ----------
create table public.ticket_reservations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  ticket_type_id uuid not null references public.ticket_types(id),
  kind text not null check (kind in ('ticket','presenter')),
  startup_application_id uuid references public.startup_applications(id) on delete set null,
  price_cents int not null check (price_cents >= 0),          -- snapshot of the database price
  currency text not null default 'usd',
  status text not null default 'held' check (status in ('held','awaiting_payment','converted','expired','released','cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ticket_reservations_active on public.ticket_reservations (event_id, ticket_type_id) where status in ('held','awaiting_payment');
create unique index ticket_reservations_one_presenter_hold on public.ticket_reservations (startup_application_id)
  where kind = 'presenter' and status in ('held','awaiting_payment');
create trigger ticket_reservations_touch before update on public.ticket_reservations for each row execute function public.touch_updated_at();

-- ---------- payments (one row per Stripe Checkout session) ----------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id),
  ticket_type_id uuid references public.ticket_types(id),
  reservation_id uuid references public.ticket_reservations(id),
  startup_application_id uuid references public.startup_applications(id) on delete set null,
  kind text not null check (kind in ('ticket','presenter')),
  stripe_session_id text not null unique,
  stripe_payment_intent_id text unique,
  stripe_charge_id text,
  email citext,
  list_price_cents int not null check (list_price_cents >= 0),
  amount_total_cents int check (amount_total_cents >= 0),      -- what the buyer actually paid (after promo codes)
  discount_cents int check (discount_cents >= 0),
  fee_cents int check (fee_cents >= 0),                        -- Stripe fee, when Stripe reports it
  refunded_cents int not null default 0 check (refunded_cents >= 0),
  currency text not null default 'usd',
  status text not null default 'pending' check (status in
    ('pending','processing','paid','failed','expired','refund_pending','refunded','partially_refunded')),
  livemode boolean not null default false,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.payments (event_id, status);
create trigger payments_touch before update on public.payments for each row execute function public.touch_updated_at();

-- ---------- tickets ----------
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete restrict,
  ticket_type_id uuid references public.ticket_types(id) on delete set null,
  kind text not null check (kind in ('general','presenter','investor','sponsor_guest','speaker','helper','complimentary')),
  source text not null check (source in ('paid','presenter','complimentary')),
  token text not null unique default public.new_ticket_token() check (char_length(token) >= 32),
  attendee_name text not null check (char_length(attendee_name) between 1 and 120),
  email citext not null check (char_length(email) <= 254),
  status text not null default 'valid' check (status in ('valid','refunded','cancelled')),
  payment_id uuid unique references public.payments(id),
  reservation_id uuid unique references public.ticket_reservations(id),
  startup_application_id uuid references public.startup_applications(id) on delete set null,
  investor_interest_id uuid references public.investor_interests(id) on delete set null,
  issued_by uuid references auth.users(id) on delete set null,
  checked_in_at timestamptz,
  checked_in_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason in ('refunded','event_cancelled','admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.tickets (event_id, status);
create index on public.tickets (email);
create unique index tickets_one_presenter_ticket on public.tickets (startup_application_id) where kind = 'presenter' and status = 'valid';
create trigger tickets_touch before update on public.tickets for each row execute function public.touch_updated_at();

-- ---------- RLS: admins + city managers read; nobody writes through the API ----------
alter table public.ticket_reservations enable row level security;
alter table public.payments enable row level security;
alter table public.tickets enable row level security;
create policy tr_manage_read on public.ticket_reservations for select using (public.manages_city((select city_id from public.events e where e.id = event_id)));
create policy pay_admin_read on public.payments for select using (public.is_admin());
create policy tk_manage_read on public.tickets for select using (public.manages_city((select city_id from public.events e where e.id = event_id)));
-- The token is a bearer credential: not readable through the API at all (ticket.html uses get_ticket()).
revoke select on public.tickets from anon, authenticated;
grant select (id, event_id, ticket_type_id, kind, source, attendee_name, email, status, payment_id, reservation_id,
  startup_application_id, investor_interest_id, issued_by, checked_in_at, checked_in_by, cancelled_at, cancel_reason,
  created_at, updated_at) on public.tickets to authenticated;
revoke insert, update, delete on public.tickets, public.payments, public.ticket_reservations from anon, authenticated;

-- ---------- availability ----------
-- Seats taken = valid tickets + active holds. p_type limits the count to one ticket type.
create or replace function public.seats_taken(p_event uuid, p_type uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.tickets t where t.event_id = p_event and t.status = 'valid'
            and (p_type is null or t.ticket_type_id = p_type))::int
       + (select count(*) from public.ticket_reservations r where r.event_id = p_event
            and (p_type is null or r.ticket_type_id = p_type)
            and (r.status = 'awaiting_payment' or (r.status = 'held' and r.expires_at > now())))::int
$$;

-- Public sales state of one ticket type: on_sale | sold_out | not_open | closed
create or replace function public.ticket_type_state(p_type uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare tt record; e record;
begin
  select * into tt from public.ticket_types where id = p_type;
  select * into e from public.events where id = tt.event_id;
  if e.status in ('cancelled','completed') or (e.starts_at is not null and e.starts_at <= now()) then return 'closed'; end if;
  if e.registration_status <> 'open' or not tt.is_active or tt.requires_approval or tt.kind <> 'general' then return 'not_open'; end if;
  if tt.sales_start is not null and now() < tt.sales_start then return 'not_open'; end if;
  if now() >= coalesce(tt.sales_end, e.starts_at) then return 'closed'; end if;
  if e.capacity is not null and public.seats_taken(e.id) >= e.capacity then return 'sold_out'; end if;
  if tt.capacity is not null and public.seats_taken(e.id, tt.id) >= tt.capacity then return 'sold_out'; end if;
  return 'on_sale';
end $$;

-- Event-level public state: waitlist | on_sale | sold_out | closed
create or replace function public.event_sales_state(p_event uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare e record; states text[];
begin
  select * into e from public.events where id = p_event;
  if e.status in ('cancelled','completed') or (e.starts_at is not null and e.starts_at <= now()) then return 'closed'; end if;
  if e.registration_status <> 'open' then return 'waitlist'; end if;
  select array_agg(public.ticket_type_state(id)) into states from public.ticket_types
    where event_id = p_event and is_active and not requires_approval and kind = 'general';
  if 'on_sale' = any(states) then return 'on_sale'; end if;
  if 'sold_out' = any(states) then return 'sold_out'; end if;
  if 'closed' = any(states) then return 'closed'; end if;
  return 'waitlist';
end $$;

-- ---------- public view: add sales state (new columns are appended; existing ones unchanged) ----------
create or replace view public.public_events with (security_invoker = true) as
select e.id, e.slug, e.event_type, e.theme, e.description, e.planned_month, e.starts_at, e.ends_at, e.timezone,
       e.time_label, e.venue_name, e.expected_attendance, e.startup_slots, e.status, e.registration_status,
       c.name || coalesce(', ' || c.state, '') as city_name, c.slug as city_slug,
       coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'kind',t.kind,'price_cents',t.price_cents,
                 'planned_standard_cents',t.planned_standard_cents,'currency',t.currency,
                 'state', public.ticket_type_state(t.id)) order by t.price_cents)
                 from public.ticket_types t where t.event_id = e.id and t.is_active and t.kind in ('general','presenter')), '[]') as ticket_types,
       public.event_sales_state(e.id) as sales_state,
       e.venue_address
from public.events e join public.cities c on c.id = e.city_id
where e.is_published;
grant select on public.public_events to anon, authenticated;

-- ---------- reserve a public ticket (service role only: called by create-checkout) ----------
-- Returns {ok, reason?, reservation_id, price_cents, currency, ticket_name, event_label, event_slug, hold_minutes}.
create or replace function public.reserve_ticket(p_event uuid, p_type uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e record; tt record; mins int := greatest(public.setting_int('reservation_minutes', 15), 1); rid uuid; st text;
begin
  select * into e from public.events where id = p_event for update;   -- serialises every seat decision for this event
  if not found or not e.is_published then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  select * into tt from public.ticket_types where id = p_type and event_id = p_event;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  st := public.ticket_type_state(p_type);
  if st <> 'on_sale' then return jsonb_build_object('ok', false, 'reason', st); end if;
  insert into public.ticket_reservations(event_id, ticket_type_id, kind, price_cents, currency, expires_at)
  values (e.id, tt.id, 'ticket', tt.price_cents, tt.currency, now() + make_interval(mins => mins))
  returning id into rid;
  return jsonb_build_object('ok', true, 'reservation_id', rid, 'price_cents', tt.price_cents, 'currency', tt.currency,
    'ticket_name', tt.name, 'event_slug', e.slug, 'hold_minutes', mins,
    'event_label', e.event_type || ': ' || e.theme);
end $$;

create or replace function public.release_reservation(p_reservation uuid) returns void
language sql security definer set search_path = public as $$
  update public.ticket_reservations set status = 'released' where id = p_reservation and status = 'held' and kind = 'ticket';
$$;

-- Record the Stripe session created for a reservation (creates the pending payment row).
create or replace function public.attach_checkout_session(p_reservation uuid, p_session text, p_email text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.ticket_reservations where id = p_reservation;
  if not found then raise exception 'Unknown reservation'; end if;
  insert into public.payments(event_id, ticket_type_id, reservation_id, startup_application_id, kind, stripe_session_id,
                              email, list_price_cents, currency)
  values (r.event_id, r.ticket_type_id, r.id, r.startup_application_id, r.kind, p_session, p_email, r.price_cents, r.currency)
  on conflict (stripe_session_id) do nothing;
end $$;

-- ---------- email templates used from this stage on ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale'));

-- Event details shared by every ticket email (dates formatted in the event's timezone; TBD stays TBD).
create or replace function public.event_email_details(p_event uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'event_label', e.event_type || ': ' || e.theme,
    'event_when', case when e.starts_at is null
        then trim(to_char(e.planned_month, 'FMMonth YYYY')) || ' · date TBD'
        else trim(to_char(e.starts_at at time zone e.timezone, 'FMDay, FMMonth FMDD, YYYY')) || ' · ' ||
             coalesce(e.time_label, trim(to_char(e.starts_at at time zone e.timezone, 'FMHH12:MI AM'))) end,
    'venue', coalesce(e.venue_name, 'Venue TBD'),
    'venue_address', coalesce(e.venue_address, ''),
    'city', c.name || coalesce(', ' || c.state, ''),
    'event_path', '/event.html?e=' || e.slug)
  from public.events e join public.cities c on c.id = e.city_id where e.id = p_event
$$;

create or replace function public.ticket_kind_label(k text) returns text language sql immutable as $$
  select case k when 'general' then 'General admission' when 'presenter' then 'Startup presenter'
    when 'investor' then 'Investor (complimentary)' when 'sponsor_guest' then 'Sponsor guest'
    when 'speaker' then 'Speaker' when 'helper' then 'Event helper' else 'Complimentary' end
$$;

create or replace function public.ticket_email_payload(p_ticket uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.event_email_details(t.event_id) || jsonb_build_object(
    'name', t.attendee_name, 'ticket_kind', public.ticket_kind_label(t.kind),
    'ticket_path', '/ticket.html?t=' || t.token)
  from public.tickets t where t.id = p_ticket
$$;

-- ---------- public lookups ----------
-- ticket.html: everything needed to show one ticket, only for the exact token. No email returned.
create or replace function public.get_ticket(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('attendee_name', t.attendee_name, 'ticket_kind', public.ticket_kind_label(t.kind),
           'status', t.status, 'checked_in', t.checked_in_at is not null, 'event_status', e.status,
           'event_type', e.event_type, 'theme', e.theme, 'starts_at', e.starts_at, 'timezone', e.timezone,
           'planned_month', e.planned_month, 'time_label', e.time_label, 'venue_name', e.venue_name,
           'venue_address', e.venue_address, 'slug', e.slug) || public.event_email_details(e.id)
  from public.tickets t join public.events e on e.id = t.event_id
  where char_length(coalesce(p_token, '')) >= 32 and t.token = p_token
$$;

-- checkout-success.html polls this until the webhook has confirmed the ticket.
create or replace function public.checkout_status(p_session text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object(
      'status', case when t.id is not null and t.status = 'valid' then 'confirmed'
                     when p.status in ('refund_pending','refunded') then 'refunded'
                     when p.status = 'processing' then 'processing'
                     when p.status in ('failed','expired') then 'failed'
                     else 'pending' end,
      'email', p.email)
    from public.payments p left join public.tickets t on t.payment_id = p.id
    where char_length(coalesce(p_session, '')) >= 10 and p.stripe_session_id = p_session),
    jsonb_build_object('status', 'unknown'))
$$;

revoke all on function public.reserve_ticket(uuid,uuid), public.release_reservation(uuid),
  public.attach_checkout_session(uuid,text,text), public.ticket_email_payload(uuid), public.event_email_details(uuid),
  public.setting_int(text,int), public.new_ticket_token(), public.seats_taken(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.reserve_ticket(uuid,uuid), public.release_reservation(uuid),
  public.attach_checkout_session(uuid,text,text), public.ticket_email_payload(uuid), public.event_email_details(uuid),
  public.setting_int(text,int), public.new_ticket_token(), public.seats_taken(uuid,uuid) to service_role;
grant execute on function public.get_ticket(text), public.checkout_status(text),
  public.ticket_type_state(uuid), public.event_sales_state(uuid) to anon, authenticated;
