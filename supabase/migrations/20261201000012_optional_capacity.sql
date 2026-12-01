-- Event capacity becomes optional. NULL capacity = no limit (also for ticket_types.capacity, which was already
-- nullable). Ticket sales now require a start time, a venue and confirmed venue permission, but not a capacity.
-- When a capacity IS set, nothing changes: reserve_ticket()/confirm_checkout() still lock the event row and count
-- every valid ticket (paid, presenter, complimentary) plus active holds (checkout + presenters awaiting payment).
-- Every capacity check in earlier migrations is written "capacity is null or seats < capacity", so a NULL
-- capacity never produces "sold out"; only the table rule and the two admin functions below needed changing.

alter table public.events drop constraint open_requires_confirmed;
alter table public.events add constraint open_requires_confirmed check (
  registration_status <> 'open' or (starts_at is not null and venue_name is not null and venue_commercial_ok)
);

comment on column public.events.capacity is 'Maximum tickets (all kinds count, plus active holds). NULL = no limit.';
comment on column public.ticket_types.capacity is 'Maximum tickets of this type (plus active holds). NULL = no limit.';

-- Readiness checklist without "Capacity not set".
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
  if not exists (select 1 from public.ticket_types where event_id = e.id and is_active and kind = 'general' and not requires_approval) then
    missing := missing || 'No general admission ticket type with a price'::text; end if;
  return missing;
end $$;

-- Event details: capacity optional (blank = no limit) even while ticket sales are open.
create or replace function public.admin_update_event_details(p_event uuid, p_starts text, p_ends text, p_venue_name text,
  p_venue_address text, p_venue_ok boolean, p_capacity int, p_sales_end text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e record; s timestamptz; en timestamptz; se timestamptz; vn text := nullif(trim(coalesce(p_venue_name, '')), '');
        va text := nullif(trim(coalesce(p_venue_address, '')), ''); taken int; lbl text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event for update;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  if e.status in ('cancelled','completed') then raise exception 'This event is %, so it can''t be edited.', e.status using errcode = '22023'; end if;
  s := public.parse_local_time(p_starts, e.timezone, 'Start');
  en := public.parse_local_time(p_ends, e.timezone, 'End');
  se := public.parse_local_time(p_sales_end, e.timezone, 'Ticket sales end');
  if s is not null and s <= now() and s is distinct from e.starts_at then raise exception 'Start must be in the future.' using errcode = '22023'; end if;
  if en is not null and s is null then raise exception 'Set a start time before an end time.' using errcode = '22023'; end if;
  if en is not null and en <= s then raise exception 'End must be after the start.' using errcode = '22023'; end if;
  if en is not null and en - s > interval '12 hours' then raise exception 'End must be within 12 hours of the start.' using errcode = '22023'; end if;
  if se is not null and s is null then raise exception 'Set the event start before a ticket sales end.' using errcode = '22023'; end if;
  if se is not null and se > coalesce(en, s + interval '3 hours') then raise exception 'Ticket sales must end before the event ends.' using errcode = '22023'; end if;
  if char_length(vn) > 160 or char_length(va) > 300 then raise exception 'Venue name or address is too long.' using errcode = '22023'; end if;
  if p_capacity is not null and (p_capacity < 1 or p_capacity > 5000) then raise exception 'Capacity must be between 1 and 5,000.' using errcode = '22023'; end if;
  taken := public.seats_taken(e.id);
  if p_capacity is not null and p_capacity < taken then
    raise exception 'Capacity can''t be lower than the % seats already sold or held.', taken using errcode = '22023'; end if;
  if e.registration_status = 'open' and (s is null or vn is null or not coalesce(p_venue_ok, false)) then
    raise exception 'Ticket sales are open. Close sales before removing the date, venue or venue permission.' using errcode = '22023'; end if;
  lbl := case when s is null then e.time_label
              when en is null then trim(to_char(s at time zone e.timezone, 'FMHH12:MI AM'))
              when to_char(s at time zone e.timezone, 'AM') = to_char(en at time zone e.timezone, 'AM')
                then trim(to_char(s at time zone e.timezone, 'FMHH12:MI')) || '–' || trim(to_char(en at time zone e.timezone, 'FMHH12:MI AM'))
              else trim(to_char(s at time zone e.timezone, 'FMHH12:MI AM')) || '–' || trim(to_char(en at time zone e.timezone, 'FMHH12:MI AM')) end;
  update public.events set starts_at = s, ends_at = en, venue_name = vn, venue_address = va,
    venue_commercial_ok = coalesce(p_venue_ok, false), capacity = p_capacity, time_label = lbl,
    planned_month = coalesce(date_trunc('month', s at time zone e.timezone)::date, planned_month)
  where id = e.id;
  update public.ticket_types set sales_end = se where event_id = e.id and kind = 'general';
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_details', 'events', e.id::text, jsonb_build_object(
    'before', jsonb_build_object('starts_at', e.starts_at, 'ends_at', e.ends_at, 'venue', e.venue_name, 'venue_ok', e.venue_commercial_ok, 'capacity', e.capacity),
    'after', jsonb_build_object('starts_at', s, 'ends_at', en, 'venue', vn, 'venue_ok', coalesce(p_venue_ok, false), 'capacity', p_capacity, 'sales_end', se)));
  return jsonb_build_object('ok', true, 'missing', public.event_sales_readiness(e.id));
end $$;
