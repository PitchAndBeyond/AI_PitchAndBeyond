-- Payments & check-in stage, part 5: admin event operations, reminders, ticket resends.
-- Every admin_* function re-checks is_admin() (MFA) and writes audit_logs. Inputs are validated here, not in the browser.

-- ---------- readiness: what still blocks "Open ticket sales" ----------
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
  if e.capacity is null then missing := missing || 'Capacity not set'::text; end if;
  if not exists (select 1 from public.ticket_types where event_id = e.id and is_active and kind = 'general' and not requires_approval) then
    missing := missing || 'No general admission ticket type with a price'::text; end if;
  return missing;
end $$;

-- ---------- event details form ----------
-- Times arrive as local wall-clock text ('2027-01-22T18:00') and are interpreted in the event's timezone.
create or replace function public.parse_local_time(p_value text, p_tz text, p_label text) returns timestamptz
language plpgsql immutable as $$
begin
  if p_value is null or trim(p_value) = '' then return null; end if;
  if trim(p_value) !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$' then
    raise exception '% must be a date and time like 2027-01-22 18:00.', p_label using errcode = '22023'; end if;
  return (replace(trim(p_value), 'T', ' ')::timestamp) at time zone p_tz;
exception when datetime_field_overflow or invalid_datetime_format then
  raise exception '% isn''t a real date.', p_label using errcode = '22023';
end $$;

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
  if e.registration_status = 'open' and (s is null or vn is null or not coalesce(p_venue_ok, false) or p_capacity is null) then
    raise exception 'Ticket sales are open. Close sales before removing the date, venue, venue permission or capacity.' using errcode = '22023'; end if;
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

-- ---------- open / close sales ----------
create or replace function public.admin_open_sales(p_event uuid) returns void
language plpgsql security definer set search_path = public as $$
declare missing text[];
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  missing := public.event_sales_readiness(p_event);
  if array_length(missing, 1) > 0 then
    raise exception 'Ticket sales can''t open yet: %.', array_to_string(missing, '; ') using errcode = '22023'; end if;
  update public.events set registration_status = 'open', status = 'registration_open' where id = p_event;  -- DB rule still applies
  insert into public.audit_logs(actor_id, action, entity, entity_id) values (auth.uid(), 'open_sales', 'events', p_event::text);
end $$;

create or replace function public.admin_close_sales(p_event uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.events set registration_status = 'waitlist', status = 'coming_soon'
  where id = p_event and registration_status = 'open';
  insert into public.audit_logs(actor_id, action, entity, entity_id) values (auth.uid(), 'close_sales', 'events', p_event::text);
end $$;

-- One-time "tickets on sale" email to the event's waitlist. Each person at most once (notified_at + dedupe key).
create or replace function public.admin_email_waitlist(p_event uuid) returns int
language plpgsql security definer set search_path = public as $$
declare w record; n int := 0; details jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if public.event_sales_state(p_event) <> 'on_sale' then
    raise exception 'Tickets must be on sale before emailing the waitlist.' using errcode = '22023'; end if;
  details := public.event_email_details(p_event);
  for w in select * from public.event_waitlist where event_id = p_event and notified_at is null and status = 'waiting'
           order by created_at for update skip locked loop
    perform public.enqueue_email('waitlist_open:' || w.id, w.email, 'waitlist_tickets_on_sale', details || jsonb_build_object('name', w.name));
    update public.event_waitlist set notified_at = now(), status = 'notified', status_changed_at = now() where id = w.id;
    n := n + 1;
  end loop;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'email_waitlist', 'events', p_event::text, jsonb_build_object('emailed', n));
  return n;
end $$;

-- ---------- complimentary tickets (count against capacity) ----------
create or replace function public.event_free_investor_type(p_event uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.ticket_types where event_id = p_event and kind = 'investor' and is_active and price_cents = 0 limit 1
$$;

create or replace function public.admin_issue_comp_ticket(p_event uuid, p_name text, p_email text, p_kind text,
  p_investor_interest uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e record; nm text := nullif(trim(coalesce(p_name, '')), ''); em text := lower(trim(coalesce(p_email, ''))); tid uuid;
        inv record; tt uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if nm is null or char_length(nm) > 120 then raise exception 'Enter the guest''s name (up to 120 characters).' using errcode = '22023'; end if;
  if em !~ '^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$' then raise exception 'Enter a valid email address.' using errcode = '22023'; end if;
  if p_kind not in ('investor','sponsor_guest','speaker','helper','complimentary') then
    raise exception 'Choose a complimentary ticket type.' using errcode = '22023'; end if;
  select * into e from public.events where id = p_event for update;
  if not found or e.status in ('cancelled','completed') or (e.starts_at is not null and e.starts_at <= now()) then
    raise exception 'Choose an upcoming event.' using errcode = '22023'; end if;
  if e.capacity is not null and public.seats_taken(e.id) >= e.capacity then
    raise exception 'The event is at capacity (%), complimentary tickets count too.', e.capacity using errcode = '22023'; end if;
  if p_investor_interest is not null then
    select * into inv from public.investor_interests where id = p_investor_interest for update;
    if not found or inv.status <> 'approved' then raise exception 'Approve the investor first.' using errcode = '22023'; end if;
    if p_kind <> 'investor' then raise exception 'Investor applications get investor tickets.' using errcode = '22023'; end if;
    tt := public.event_free_investor_type(e.id);
    if tt is null then raise exception 'Investor admission isn''t set to free for this event.' using errcode = '22023'; end if;
    if exists (select 1 from public.tickets where investor_interest_id = inv.id and event_id = e.id and status = 'valid') then
      raise exception 'This investor already has a ticket for this event.' using errcode = '22023'; end if;
  end if;
  insert into public.tickets(event_id, ticket_type_id, kind, source, attendee_name, email, investor_interest_id, issued_by)
  values (e.id, tt, p_kind, 'complimentary', nm, em, p_investor_interest, auth.uid()) returning id into tid;
  if p_investor_interest is not null then
    update public.investor_interests set complimentary_admission = true where id = p_investor_interest; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'issue_comp_ticket', 'tickets', tid::text, jsonb_build_object('event_id', e.id, 'kind', p_kind, 'email', em));
  perform public.enqueue_email('ticket:' || tid, em, 'complimentary_ticket', public.ticket_email_payload(tid));
  return jsonb_build_object('ok', true, 'ticket_id', tid);
end $$;

-- Events where approved investors can get a one-click complimentary ticket.
create or replace function public.admin_free_investor_events() returns table (id uuid, label text, planned_month date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query select e.id, e.event_type || ': ' || e.theme, e.planned_month from public.events e
    where public.event_free_investor_type(e.id) is not null and e.status not in ('cancelled','completed')
      and (e.starts_at is null or e.starts_at > now()) order by e.planned_month;
end $$;

-- ---------- resend a ticket ----------
create or replace function public.admin_resend_ticket(p_ticket uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into t from public.tickets where id = p_ticket;
  if not found or t.status <> 'valid' then raise exception 'Only valid tickets can be resent.' using errcode = '22023'; end if;
  perform public.enqueue_email('admin_resend:' || t.id || ':' || floor(extract(epoch from now()) / 60), t.email,
    case when t.source = 'complimentary' then 'complimentary_ticket' else 'ticket_confirmation' end, public.ticket_email_payload(t.id));
  insert into public.audit_logs(actor_id, action, entity, entity_id) values (auth.uid(), 'resend_ticket', 'tickets', t.id::text);
end $$;

-- Public "Resend my ticket" (service role, via the resend-tickets Edge Function). Same outcome whether or not
-- tickets exist; only ever emails the address that was entered; at most once per ticket per hour.
create or replace function public.queue_ticket_resend(p_email text) returns int
language plpgsql security definer set search_path = public as $$
declare t record; n int := 0;
begin
  for t in select tk.* from public.tickets tk join public.events e on e.id = tk.event_id
           where tk.email = lower(trim(p_email)) and tk.status = 'valid' and e.status <> 'cancelled'
             and (e.starts_at is null or coalesce(e.ends_at, e.starts_at + interval '4 hours') > now()) loop
    if public.enqueue_email('resend:' || t.id || ':' || to_char(now(), 'YYYYMMDDHH24'), t.email,
         case when t.source = 'complimentary' then 'complimentary_ticket' else 'ticket_confirmation' end,
         public.ticket_email_payload(t.id)) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------- cancel an event ----------
-- Requires the exact theme as confirmation. Cancels every ticket, emails every holder once, closes sales and
-- returns the paid tickets to refund in the Stripe dashboard (no automatic bulk refunds at this stage).
create or replace function public.admin_cancel_event(p_event uuid, p_confirm text)
returns table (ticket_id uuid, attendee_name text, email text, amount_cents int, stripe_payment_intent_id text)
language plpgsql security definer set search_path = public as $$
declare e record; t record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into e from public.events ev where ev.id = p_event for update;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  if e.status = 'cancelled' then raise exception 'This event is already cancelled.' using errcode = '22023'; end if;
  if lower(trim(coalesce(p_confirm, ''))) <> lower(e.theme) then
    raise exception 'Type the event name exactly ("%") to confirm.', e.theme using errcode = '22023'; end if;
  update public.events set status = 'cancelled', registration_status = 'closed' where id = e.id;
  update public.ticket_reservations r set status = 'cancelled' where r.event_id = e.id and r.status in ('held','awaiting_payment');
  for t in select * from public.tickets tk where tk.event_id = e.id and tk.status = 'valid' loop
    update public.tickets set status = 'cancelled', cancelled_at = now(), cancel_reason = 'event_cancelled' where id = t.id;
    perform public.enqueue_email('event_cancelled:' || t.id, t.email, 'ticket_cancelled',
      public.ticket_email_payload(t.id) || jsonb_build_object('reason', 'event_cancelled', 'paid', t.payment_id is not null));
  end loop;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'cancel_event', 'events', e.id::text,
          jsonb_build_object('tickets_cancelled', (select count(*) from public.tickets tk where tk.event_id = e.id and tk.cancel_reason = 'event_cancelled')));
  return query select tk.id, tk.attendee_name, tk.email::text, p.amount_total_cents - p.refunded_cents, p.stripe_payment_intent_id
    from public.tickets tk join public.payments p on p.id = tk.payment_id
    where tk.event_id = e.id and tk.cancel_reason = 'event_cancelled' and p.amount_total_cents - p.refunded_cents > 0
    order by tk.attendee_name;
end $$;

-- ---------- admin overview: counts and COLLECTED revenue (from webhook records only) ----------
create or replace function public.admin_event_overview(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e record; o jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  select jsonb_build_object(
    'capacity', e.capacity,
    'sold_paid', count(*) filter (where source = 'paid'),
    'sold_presenter', count(*) filter (where source = 'presenter'),
    'sold_comp', count(*) filter (where source = 'complimentary'),
    'checked_in', count(*) filter (where checked_in_at is not null))
  into o from public.tickets where event_id = e.id and status = 'valid';
  o := o || jsonb_build_object(
    'presenter_held', (select count(*) from public.ticket_reservations where event_id = e.id and kind = 'presenter'
                         and (status = 'awaiting_payment' or (status = 'held' and expires_at > now()))),
    'checkout_held', (select count(*) from public.ticket_reservations where event_id = e.id and kind = 'ticket'
                         and (status = 'awaiting_payment' or (status = 'held' and expires_at > now()))),
    'seats_taken', public.seats_taken(e.id),
    'waitlist', (select count(*) from public.event_waitlist where event_id = e.id),
    'waitlist_not_emailed', (select count(*) from public.event_waitlist where event_id = e.id and notified_at is null and status = 'waiting'),
    'sales_state', public.event_sales_state(e.id), 'registration_status', e.registration_status, 'status', e.status,
    'missing', public.event_sales_readiness(e.id),
    'free_investor_admission', public.event_free_investor_type(e.id) is not null);
  o := o || (select jsonb_build_object('revenue', jsonb_build_object(
      'gross_cents', coalesce(sum(amount_total_cents), 0),
      'refunded_cents', coalesce(sum(refunded_cents), 0),
      'fee_cents', coalesce(sum(fee_cents), 0),
      'net_cents', coalesce(sum(amount_total_cents), 0) - coalesce(sum(refunded_cents), 0) - coalesce(sum(fee_cents), 0),
      'payments', count(*),
      'payments_missing_fee', count(*) filter (where fee_cents is null and coalesce(amount_total_cents, 0) > 0)))
    from public.payments where event_id = e.id and status in ('paid','refund_pending','refunded','partially_refunded'));
  return o;
end $$;

create or replace function public.admin_event_list()
returns table (id uuid, slug text, event_type text, theme text, planned_month date, starts_at timestamptz, status text,
               registration_status text, sales_state text, capacity int, sold int, presenter_held int, net_cents bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query select e.id, e.slug, e.event_type, e.theme, e.planned_month, e.starts_at, e.status, e.registration_status,
    public.event_sales_state(e.id), e.capacity,
    (select count(*)::int from public.tickets t where t.event_id = e.id and t.status = 'valid'),
    (select count(*)::int from public.ticket_reservations r where r.event_id = e.id and r.kind = 'presenter'
       and (r.status = 'awaiting_payment' or (r.status = 'held' and r.expires_at > now()))),
    (select coalesce(sum(p.amount_total_cents - p.refunded_cents - coalesce(p.fee_cents, 0)), 0) from public.payments p
       where p.event_id = e.id and p.status in ('paid','refund_pending','refunded','partially_refunded'))
  from public.events e order by e.planned_month, e.starts_at nulls last, e.event_type;
end $$;

create or replace function public.admin_event_attendees(p_event uuid)
returns table (ticket_id uuid, attendee_name text, email text, ticket_kind text, source text, status text,
               checked_in_at timestamptz, created_at timestamptz, paid_cents int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query select t.id, t.attendee_name, t.email::text, public.ticket_kind_label(t.kind), t.source, t.status,
    t.checked_in_at, t.created_at, p.amount_total_cents
  from public.tickets t left join public.payments p on p.id = t.payment_id
  where t.event_id = p_event order by lower(t.attendee_name);
end $$;

-- ---------- scheduled: 24-hour reminders (only events with a confirmed date) ----------
create or replace function public.queue_event_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare t record; n int := 0;
begin
  for t in select tk.id, tk.email from public.tickets tk join public.events e on e.id = tk.event_id
           where tk.status = 'valid' and e.status not in ('cancelled','completed') and e.starts_at is not null
             and e.starts_at > now() + interval '2 hours' and e.starts_at <= now() + interval '24 hours' loop
    if public.enqueue_email('reminder24:' || t.id, t.email, 'event_reminder', public.ticket_email_payload(t.id)) then n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function public.event_sales_readiness(uuid), public.admin_update_event_details(uuid,text,text,text,text,boolean,int,text),
  public.admin_open_sales(uuid), public.admin_close_sales(uuid), public.admin_email_waitlist(uuid),
  public.admin_issue_comp_ticket(uuid,text,text,text,uuid), public.admin_free_investor_events(), public.admin_resend_ticket(uuid),
  public.admin_cancel_event(uuid,text), public.admin_event_overview(uuid), public.admin_event_list(),
  public.admin_event_attendees(uuid) from public, anon;
grant execute on function public.event_sales_readiness(uuid), public.admin_update_event_details(uuid,text,text,text,text,boolean,int,text),
  public.admin_open_sales(uuid), public.admin_close_sales(uuid), public.admin_email_waitlist(uuid),
  public.admin_issue_comp_ticket(uuid,text,text,text,uuid), public.admin_free_investor_events(), public.admin_resend_ticket(uuid),
  public.admin_cancel_event(uuid,text), public.admin_event_overview(uuid), public.admin_event_list(),
  public.admin_event_attendees(uuid) to authenticated;
revoke all on function public.queue_event_reminders(), public.queue_ticket_resend(text), public.event_free_investor_type(uuid),
  public.parse_local_time(text,text,text) from public, anon, authenticated;
grant execute on function public.queue_event_reminders(), public.queue_ticket_resend(text) to service_role;
