-- Checkout holds last 30 minutes (was 15), matching Stripe's minimum Checkout session length.
-- Stripe needs a session to stay open at least 30 minutes, and create-checkout asks for slightly more (31) to
-- allow for clock and network delay. So after the session is created, the hold is also extended to the
-- session's expiry plus a 2-minute margin: a buyer can never pay on a Checkout page whose seat hold has lapsed.
-- (The late-payment path stays in place as a safety net, e.g. for delayed webhooks.)
insert into public.platform_settings (key, value, is_public) values ('reservation_minutes', '30', false)
on conflict (key) do update set value = '30', updated_at = now();

create or replace function public.extend_hold_to_session(p_reservation uuid, p_session_expires timestamptz) returns void
language sql security definer set search_path = public as $$
  update public.ticket_reservations
  set expires_at = greatest(expires_at, p_session_expires + interval '2 minutes')
  where id = p_reservation and kind = 'ticket' and status = 'held'
    and p_session_expires <= now() + interval '24 hours';   -- never longer than Stripe's maximum session
$$;
revoke all on function public.extend_hold_to_session(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.extend_hold_to_session(uuid, timestamptz) to service_role;
