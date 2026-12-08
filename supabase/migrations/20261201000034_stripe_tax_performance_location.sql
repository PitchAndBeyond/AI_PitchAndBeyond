-- Stripe Tax for event tickets: every event stores the Stripe Tax "performance location" (taxloc_…) of its venue.
-- Admission tax is based on where the event takes place, not where the buyer lives, so ticket and presenter Checkout
-- send it on the line item (tax_details.performance_location). The location is created in Stripe by the
-- admin-tax-location Edge Function with the app's own key and saved here through set_event_tax_location()
-- (service role only). Admins can't type an ID in directly (trigger below).

alter table public.events
  add column stripe_tax_location_id text
    check (stripe_tax_location_id ~ '^taxloc_[A-Za-z0-9]{6,64}$'),
  add column stripe_tax_location_address jsonb,          -- the venue address sent to Stripe (line1, city, state, postal_code, country)
  add column stripe_tax_location_livemode boolean,        -- false = created with a test key (doesn't exist in live mode)
  add constraint events_tax_location_complete check (
    (stripe_tax_location_id is null) = (stripe_tax_location_address is null)
    and (stripe_tax_location_id is null) = (stripe_tax_location_livemode is null));

-- Only set_event_tax_location() may change these columns (it sets aipb.tax_location_write for its own transaction).
create or replace function public.events_guard_tax_location() returns trigger
language plpgsql set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.stripe_tax_location_id is not null)
     or (tg_op = 'UPDATE' and (new.stripe_tax_location_id, new.stripe_tax_location_address, new.stripe_tax_location_livemode)
         is distinct from (old.stripe_tax_location_id, old.stripe_tax_location_address, old.stripe_tax_location_livemode)) then
    if coalesce(current_setting('aipb.tax_location_write', true), '') <> 'on' then
      raise exception 'Create the tax location from Admin → Event → Stripe Tax location.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger events_guard_tax_location before insert or update on public.events
  for each row execute function public.events_guard_tax_location();

-- Called by the admin-tax-location Edge Function (service role) after it has checked the caller is an admin with MFA
-- and Stripe has created the location. p_actor is that admin (from their own token), for the audit log.
create or replace function public.set_event_tax_location(p_event uuid, p_location text, p_address jsonb,
  p_livemode boolean, p_actor uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_location !~ '^taxloc_[A-Za-z0-9]{6,64}$' then raise exception 'Invalid tax location' using errcode = '22023'; end if;
  if jsonb_typeof(p_address) <> 'object' or coalesce(p_address->>'country', '') = '' then
    raise exception 'Invalid address' using errcode = '22023'; end if;
  perform set_config('aipb.tax_location_write', 'on', true);
  update public.events set stripe_tax_location_id = p_location, stripe_tax_location_address = p_address,
    stripe_tax_location_livemode = coalesce(p_livemode, false) where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  perform set_config('aipb.tax_location_write', 'off', true);
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (p_actor, 'event_tax_location', 'events', p_event::text,
          jsonb_build_object('location', p_location, 'address', p_address, 'livemode', coalesce(p_livemode, false)));
end $$;
revoke all on function public.set_event_tax_location(uuid,text,jsonb,boolean,uuid) from public, anon, authenticated;
grant execute on function public.set_event_tax_location(uuid,text,jsonb,boolean,uuid) to service_role;

-- Presenter Checkout knows only the reservation: the event's performance location for it (service role only).
create or replace function public.checkout_tax_location(p_reservation uuid) returns text
language sql stable security definer set search_path = public as $$
  select e.stripe_tax_location_id from public.ticket_reservations r join public.events e on e.id = r.event_id
   where r.id = p_reservation
$$;
revoke all on function public.checkout_tax_location(uuid) from public, anon, authenticated;
grant execute on function public.checkout_tax_location(uuid) to service_role;

-- Ticket sales can't open without it (same function as migration 10, one line added).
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
  if e.stripe_tax_location_id is null then missing := missing || 'Stripe Tax location for the venue not created'::text; end if;
  if not exists (select 1 from public.ticket_types where event_id = e.id and is_active and kind = 'general' and not requires_approval) then
    missing := missing || 'No general admission ticket type with a price'::text; end if;
  return missing;
end $$;
