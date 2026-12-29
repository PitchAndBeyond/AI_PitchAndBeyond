# European Managing Partner — how it works and how to use it

Built in migration 39 (`supabase/migrations/20261201000039_european_partner.sql`), the Stripe webhook (fee currency and
exchange rate), `public/partner.html`, `public/admin/managing-partners.html` and `public/admin/partner-finance.html`.
Product rules: `docs/MASTER_SPEC.md` → "European Managing Partner". Tests: `tests/db/95_european_partner.test.sql`,
`tests/browser/managing-partners.test.mjs`, `tests/functions/payments.test.ts`.

Everything below needs the deployed Supabase project (not yet in production). Nothing here sends money: payouts are
recorded after you pay outside the website.

## Who can do what

| | Admin | Super admin | Partner | Anyone else |
|---|---|---|---|---|
| Assign / revoke / delete a revoked partner, dates, locations, single events | Yes | Yes | No | No |
| Switch data groups on/off, apply the preset, read the audit log | Yes | Yes | No | No |
| Costs: submit, edit, delete, receipts | No | Yes | No | No |
| Sponsorships, event VAT rate and currency, payouts | No | Yes | No | No |
| Approve or reject a shared cost | No | No (unless also the partner, and never their own) | With Cost approvals on | No |
| See figures | All (Partner finance: super admin) | All | Only switched-on groups, only assigned locations | No |

Every one of these needs the authenticator-app code in the current session.

## Step by step

### 1. Assign a partner
1. Sign in with your authenticator code and open **Admin → Managing partners**.
2. Search for the person by name or email. Only current VIP members appear.
3. Click **Choose**, set the start date (and an end date if the agreement has one: it's the last day of access), then
   **Assign as European Managing Partner**.
4. They receive a welcome email (queued for Resend) with a link to the dashboard and how to sign in. It never states an
   end date. They'll be asked to set up an authenticator app the first time, then land on the
   **Partner dashboard**. Until you switch data groups on they see only their event list.

### 2. Choose locations
1. In the partners table, click **Manage**.
2. Under **Locations**, tick each city they run. A city already assigned to another partner is greyed out.
3. Optional: under **Single events**, give access to one event outside those cities, or hide one event inside them.
4. Unticking a city removes access immediately, past events included.

Only ticked cities count. A new city on the roadmap or a new event in another country stays invisible until you tick it.

### 3. Choose what they can see
1. Under **Data access**, tick the groups to share, then **Save data access**. All ten start off.
2. Or click **Apply the European partnership model (all groups on)**.
3. **Cost approvals** needs **Cost details**. Without Cost approvals, shared costs stay pending and the Partner finance
   page warns you.
4. Every change is in the **Audit log** below with who, when, before and after.

### 4. Set the event's currency and VAT rate (super admin)
1. Open **Admin → Partner finance** and choose the partner.
2. Under **Event VAT and currency**, enter the currency (e.g. EUR) and the VAT rate in percent (e.g. 19), then **Save**.
   The currency can't change once a payment exists. No payout can be created until the VAT rate is set.

### 5. Submit a cost (super admin)
1. In **Add a cost**, choose the event (or **Regional** for a cost not tied to one event). The currency follows the event.
2. Enter the amount, category and description; choose **Shared** (counts in the 50/50 split once approved) or
   **Individual** (recorded only); choose who incurred it; attach the receipt (PDF, JPEG, PNG or WebP, up to 10 MB).
3. **Submit for approval** emails the partner (if their access is active and Cost approvals is on). **Save as draft** keeps it
   private until you submit it.
4. Edit with **Edit**: editing an approved cost sends it back for approval. **History** shows every version.
   **Delete** is refused once a cost is in a payout.

### 6. The partner approves or rejects
On their dashboard, under **Costs to approve**, the partner opens the receipt and clicks **Approve this cost** or
**Reject this cost** (a reason is required). You get an email either way. Nobody can approve a cost they submitted.

### 7. Record sponsorships the partner secured (super admin)
Under **Sponsorships secured by the partner**, add the sponsor, amount, currency, event (or regional) and date. Only
financial sponsorships the partner secured belong here — not HQ's sponsorships and not refreshment sponsorships.

### 8. Payouts (super admin)
1. After the event, **Ready for a payout** lists it with the partner's share. Click **Create payout**: the lines are frozen
   and the payout is due 14 days after the event.
2. Pay outside the website (bank transfer), then fill in **Paid on** and **Reference** and click **Record payment**.
3. Anything that changes later (late refunds, chargebacks, fee or VAT changes, costs approved after the payout,
   sponsorships) appears under **Adjustments waiting for the next payout** and is added to the next payout in that
   currency, or settle it alone with **Create an adjustments-only payout**. A negative payout is carried into the next one.

### 9. Revoke
Under **Revoke access**, add an optional reason and click **Revoke partner access now**. Access ends immediately; their
history stays. To give access again, assign them again.

### 10. Delete a revoked partner
A revoked partner stays in the list until you delete them: click **Delete** next to them (or **Delete this partner** in
their panel) and confirm. Their locations, single-event settings and data access are removed; their account and VIP
membership aren't touched, and the audit log keeps a record of what was deleted. Only revoked partners can be deleted, and
not if they have costs, sponsorships or payouts on record (those records must keep their partner).

## How the numbers are calculated
Per event, in the event's currency, in cents:

- Revenue = ticket sales − refunds − chargebacks (VIP payments are never included).
- Processing fees = Stripe's actual fee per payment and per dispute, converted with Stripe's exchange rate on that
  payment (rounded half up).
- VAT = revenue × rate ÷ (1 + rate) (rounded half up).
- Shared expenses = processing fees + VAT + approved shared costs.
- Distributable profit = revenue + partner sponsorships − shared expenses. Split 50/50 (losses too). The partner's half
  of each payout line is rounded toward zero; HQ keeps the odd cent.

The partner VAT figure uses the rate you enter, which may differ slightly from Stripe Tax's own calculation per order.

## Known limits
- A payout can't be cancelled; corrections are adjustment lines.
- Selling tickets in EUR needs EUR ticket types and EU tax registrations in Stripe; not set up.
- Dates on the dashboard are shown as calendar dates; payout due dates use the event's time zone.
- Receipt uploads, emails (Resend) and the webhook's fee currency need the deployed Supabase project and Stripe test
  events; they're covered by local tests only.
