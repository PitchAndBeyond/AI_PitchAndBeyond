# International readiness review (December 2026)

This is a review with recommendations only. Nothing here is implemented: no payment, tax or legal change was made.
The 2027 roadmap now includes European **targets** (Germany, North Macedonia, United Kingdom, Netherlands, Slovenia).
None of them runs events, sells tickets or holds member data yet. Each item below should be settled before the first
event **outside the United States** goes on sale.

Status key: **Ready** = works today without changes. **Partly** = the structure exists, but something has to be added.
**Gap** = needs a decision and work.

| Area | Status | What exists today | Recommendation |
|---|---|---|---|
| Multi-currency | Partly | `ticket_types.currency`, `tickets.currency` and `payments.currency` exist (default `usd`); Checkout sends the row's currency to Stripe, prices are integer cents, and emails format the stored currency | Price European events in EUR (GBP for the UK; MKD is optional, since EUR is widely accepted). Allow only a fixed list of currencies in a CHECK constraint, and keep one currency per event. Show the currency symbol from the row everywhere (event cards, VIP prices and reports format USD today). VIP stays USD unless a separate EUR Stripe Price is created. Reports must never add amounts in different currencies together |
| Time zones | Partly | `cities.timezone` is set for every market (migration 33 sets the European ones); `events.timezone` exists; event cards use the event's time zone | Several screens still format times in `America/New_York`: admin lists, check-in, the dashboard, presenter payment and `util.js`. Use the event's or city's time zone there, and show the zone on European event pages. Scheduled jobs (reminders, holds) already work in UTC |
| Country-specific pricing | Gap | Prices live per ticket type in the database (admin-only); VIP event prices are per ticket type; VIP membership has one price (`platform_settings.vip_offer`) | Set prices per event in local currency through the existing admin price editor; no code change is needed for that. Decide whether VIP gets regional prices (it needs a Stripe Price per currency and a currency field on `vip_offer`). Keep the rule that prices come only from the database |
| Tax / VAT | Gap | No tax handling; Stripe test mode only | EU ticket sales to consumers usually carry VAT in the country where the event takes place, and the UK has its own VAT. Get advice from an accountant before the first European sale, then consider Stripe Tax (it has a per-transaction cost, so it needs the owner's decision). Show prices including VAT on the page |
| International partner permissions | Partly | Roles are per city (`city_manager`, `event_staff`); city managers see only their city; City Partner applications are admin-only | A city partner in Europe can be made `city_manager` for their city once it is a city market (convert the country target first). If country-level managers are needed (e.g. "Germany" before a city), add a country scope to `user_roles`. Don't widen `manages_city()` |
| Regional reporting | Gap | Admin reports group by event and city; `cities.region` and `country_code` now exist | Add filters or groupings by region and country to Admin reports and the operations page, with revenue grouped by currency. Read-only views; no change to the money tables |
| GDPR / UK GDPR | Gap | Privacy policy written for the United States; consent checkboxes on forms; data minimised (door staff never get emails); deletion handled by an admin; Supabase project region set at creation | Before collecting European attendees' data: update the privacy policy (legal basis, controller details, data subject rights, international transfers via the Supabase, Resend and Stripe DPAs / Standard Contractual Clauses), keep a record of processing, define retention periods (e.g. applications and waitlists), offer a self-service data export/deletion request, and check whether an EU representative is required (Art. 27). City Partner applications already state their purpose. No cookie banner is needed while there is no analytics or marketing cookie (analytics is off) |
| Language | Ready for English | All content is English | English is fine for launch; translated pages can come later and need no database change |
| Email deliverability | Ready | Resend domain verified (SPF, DKIM) | Nothing country-specific; watch bounce rates for European domains |

## Suggested order

1. Before any European sale: currency list and display, time-zone fixes, VAT advice, privacy policy update.
2. When the first European city is confirmed: convert the country target to the city (Admin → Partners), set its
   time zone, and grant the City Partner a `city_manager` role for that city.
3. Later: regional reporting, regional VIP prices, translations.
