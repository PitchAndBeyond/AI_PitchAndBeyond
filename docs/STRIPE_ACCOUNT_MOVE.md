# Moving to a different Stripe account (test mode)

Done on December 29, 2026: from the old sandbox (ACI Ventures, LLC) to the **EraOrbit LLC sandbox**. The old account held
test data only (owner's answer), so IDs saved from it are cleared, not migrated. Nothing here touches live mode.

## 1. Already set up in the new sandbox (via the API, test mode)
- Tax settings: head office 2800 E Enterprise Ave, Ste 333, Appleton, WI 54913; tax behavior **inclusive**;
  default tax code `txcd_20030000` (General - Services, same as the old account; VIP checkout needs it).
- No tax registrations yet (owner's choice): checkout works and collects no tax (`not_collecting`).
- Webhook endpoint → `https://dattdlihrzfntmuqtjgx.supabase.co/functions/v1/stripe-webhook`, 13 events, API `2026-12-16.endive`.
- Customer Portal (default): cancel at period end with a reason, update payment method, invoice history, billing address;
  links to the privacy policy and membership terms; returns to `dashboard.html`.

## 2. Owner: switch the live site to the new account
1. Stripe Dashboard (EraOrbit LLC sandbox) → Developers → Webhooks → the endpoint above → **Reveal signing secret**.
2. Supabase → Edge Functions → Secrets: set `STRIPE_SECRET_KEY` (the new `sk_test_…`) and `STRIPE_WEBHOOK_SECRET`
   (that `whsec_…`). No redeploy needed. Never paste either into a chat, a file in this repository or `public/`.
3. Run the check in section 3, then the cleanup in section 4 (Supabase → SQL Editor).
4. Old account: Developers → Webhooks → disable its endpoint for the same URL (its events would now fail the signature check).
5. Admin → each event with a venue → **Stripe Tax location** → save the venue address again (creates it in the new account).
6. Test: join VIP with test card 4242 4242 4242 4242, open "Manage subscription", buy a ticket on a published event.

## 3. Check (read-only)
```sql
select
  (select count(*) from public.vip_memberships where stripe_customer_id is not null)     as members_with_customer,
  (select count(*) from public.vip_memberships where stripe_subscription_id is not null) as members_with_subscription,
  (select count(*) from public.events where stripe_tax_location_id is not null)          as events_with_tax_location;
```

## 4. Cleanup of old-account IDs (test data only; run once, after step 2)
Members keep their accounts, profiles and the promotional VIP access; only the links to the old Stripe account go.
A member with a test subscription on the old account loses that test subscription's access and can subscribe again.
```sql
begin;
set local aipb.tax_location_write = 'on';   -- the events guard allows this transaction to clear tax locations
update public.vip_memberships
   set stripe_customer_id = null, stripe_subscription_id = null, subscription_status = null,
       current_period_end = null, cancel_at_period_end = false, stripe_updated_at = null
 where stripe_customer_id is not null or stripe_subscription_id is not null;
update public.events
   set stripe_tax_location_id = null, stripe_tax_location_address = null, stripe_tax_location_livemode = null
 where stripe_tax_location_id is not null;
commit;
```
Ticket, payment and invoice history rows are kept as records (their Stripe IDs point to the old account).
