-- VIP membership: $4.99/month (499 cents, USD) after the complimentary period (June 1, 2027, America/New_York).
-- The price lives in ONE place: platform_settings.vip_offer.monthly_price_cents (admin-editable, audited). Every page,
-- email and new Stripe Checkout reads it from there (Checkout sends it as inline price_data, so no Stripe Price object
-- needs to be created). Existing Stripe subscriptions are NOT changed by this migration.
-- Only the launch default of 500 is replaced, so a price an admin set deliberately is never overwritten.
update public.platform_settings
set value = jsonb_set(value, '{monthly_price_cents}', '499'::jsonb), updated_at = now()
where key = 'vip_offer' and coalesce((value->>'monthly_price_cents')::int, 500) = 500;

-- Fallback when the setting is missing also becomes 499.
create or replace function public.vip_price_cents() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'monthly_price_cents')::int from public.platform_settings where key = 'vip_offer'), 499)
$$;
