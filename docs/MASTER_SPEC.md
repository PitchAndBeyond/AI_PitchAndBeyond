# AI Pitch & Beyond — Complete Website Development Master Prompt

> Reference specification for the project. Build stages, scope and conventions are set in CLAUDE.md and the current task prompt; where they differ from this document, they take priority.

## 1. Role and objective

Act as a senior full-stack software engineer, UI/UX designer, DevOps engineer, database architect, cybersecurity specialist and SaaS product manager.

Design and develop a complete, professional, production-ready website and event management platform for **AI Pitch & Beyond**.

You are starting from scratch. Assume there are no existing website files.

Create all necessary source files, database schemas, backend functions, payment integrations, configuration files, deployment instructions and technical documentation.

The completed project must be ready to upload to a GitHub repository and deploy after the required external accounts and credentials are configured.

Do not simply provide recommendations, mockups, pseudocode or isolated code snippets. Create the actual functional project files.

Prioritize:

- Extremely low operating and maintenance costs.
- Security and privacy.
- Professional and premium appearance.
- Mobile responsiveness.
- Simple administration.
- Automated business processes.
- Minimal external dependencies.
- Scalability.
- Future expansion into multiple cities.
- Ease of maintenance by a business owner with limited programming experience.

Keep the public-facing website simple, visually appealing and concise, even though the underlying platform contains advanced functionality.

---

## 2. Business overview

**Brand:** AI Pitch & Beyond

**Primary tagline:** More than an event. A network of opportunities.

**Secondary tagline:** Discover. Connect. Collaborate.

**Initial market:** Boston, Massachusetts, United States.

**Launch:** January 2027.

AI Pitch & Beyond is an entrepreneurial community connecting AI startup founders, investors, entrepreneurs, business professionals, technology enthusiasts and potential collaborators.

The business combines in-person startup presentations, professional networking, founder interviews and a private professional membership community.

The four primary business pillars are:

### AI Pitch Night

Themed in-person events featuring four to five AI startups, product demonstrations, public Q&A and professional networking.

### Beyond Connections

Professional networking events focused on introductions, collaboration, business opportunities and meaningful professional relationships.

### VIP Club

A private professional membership community where members discover and connect with one another through LinkedIn and help each other establish valuable professional connections.

### Media

Founder interviews, startup stories, AI-related content, educational videos and event recaps.

AI Pitch & Beyond is not a startup competition.

There are:

- No judges.
- No rankings.
- No formal challenges.
- No competitive startup evaluations.
- No guaranteed investment or funding.

Presenting startups receive exposure, public questions, networking opportunities and potential business connections.

---

## 3. Branding and visual identity

Create a premium, minimalist, modern visual identity.

### Color palette

- Primary background: #0A0A0A
- Secondary background: #141414
- Card background: #1A1A1A
- Primary gold: #D4AF37
- Secondary gold: #B99A54
- Primary text: #FFFFFF
- Secondary text: #B3B3B3
- Border color: #292929

### Design requirements

- Premium black, gold and white aesthetic.
- Strong typography and visual hierarchy.
- Clean, spacious layouts.
- Minimal text on the homepage.
- Professional entrepreneurial and technology appearance.
- Subtle animations and transitions.
- No excessive gradients.
- No unnecessary decorative elements.
- No generic corporate stock photography.
- No overwhelming visual effects.
- Consistent buttons, cards and form components.
- Responsive navigation.
- Mobile-first design.
- Accessible color contrast.
- Visible keyboard focus indicators.
- Reduced-motion support.

Prefer system fonts or self-hosted open-source fonts to reduce external dependencies.

Create a professional SVG wordmark and favicon that can be replaced easily later.

The website should look like a premium entrepreneurial community, not a generic event registration platform.

---

## 4. Technology architecture

Use a low-cost, serverless architecture.

### Preferred technology stack

- HTML5.
- CSS3.
- Vanilla JavaScript using ES modules.
- Supabase PostgreSQL database.
- Supabase Authentication.
- Supabase Row Level Security.
- Supabase Edge Functions.
- Stripe Checkout.
- Stripe Billing.
- Stripe Customer Portal.
- Resend for transactional emails.
- GitHub for source code and version control.
- Cloudflare Pages for preferred production hosting.
- GitHub Pages compatibility for permitted static previews.
- Optional privacy-conscious analytics.

### Architecture requirements

The frontend must not require:

- Mandatory npm installation.
- Mandatory frontend build commands.
- React, Angular or Vue.
- WordPress.
- Dedicated servers.
- Paid website builders.
- Expensive membership plugins.
- Paid event registration platforms.

Supabase Edge Functions may use the required backend deployment tooling.

Use official libraries where necessary and pin dependency versions.

Separate:

1. Public frontend.
2. Authentication.
3. Database.
4. Backend functions.
5. Payment processing.
6. Email notifications.
7. Administrative operations.

All sensitive operations must execute securely on the backend.

Never expose private API keys, service-role credentials or payment secrets in frontend JavaScript.

Use GitHub as the central repository.

Use Cloudflare Pages as the preferred commercial production hosting platform because GitHub Pages may restrict websites primarily facilitating commercial transactions.

Verify current hosting terms and provider pricing before production deployment.

---

## 5. Official social media accounts

Use the following exact social media URLs:

- Instagram: https://www.instagram.com/ai_businessmindset/reels/
- TikTok: https://www.tiktok.com/@ai.business.minds
- YouTube: https://www.youtube.com/@ai.businessmindset
- LinkedIn: TBD

The existing usernames reflect the previous AI Business Mindset branding. These are the official social media accounts associated with AI Pitch & Beyond.

Do not change, shorten or invent social media URLs.

Store them in centralized configuration and allow administrators to update them through the admin dashboard.

Hide LinkedIn and any other social media platform until a valid URL is configured.

Use recognizable, lightweight SVG social media icons.

All external links must:

- Open in a new tab.
- Use appropriate secure external link attributes.
- Include accessibility labels.
- Work on desktop and mobile.

Do not require paid social media APIs.

Do not scrape social media platforms.

---

## 6. Website navigation

Create a responsive navigation menu containing:

- Home
- Events
- Pitch Your Startup
- VIP Club
- Media
- Partners
- About
- Sign In

Include a prominent upcoming event or registration CTA.

For authenticated users, replace Sign In with an account menu containing:

- My Dashboard
- My Tickets
- My Applications
- VIP Membership
- My Profile
- Account Settings
- Sign Out

Display the Admin Dashboard link only to authorized administrators.

The mobile navigation must be clean, accessible and easy to use.

---

## 7. Homepage

The homepage should be concise, premium and conversion-focused.

### Hero section

Display:

**AI PITCH & BEYOND**

**More than an event. A network of opportunities.**

Discover emerging AI startups, meet the founders and build meaningful professional connections.

Primary CTA: Explore Upcoming Event

Secondary CTA: Join the VIP Club

### Upcoming event section

The upcoming event must be prominently visible on the homepage.

Automatically display the next relevant published event based on administrator-controlled database records.

Initial event:

- Event theme: AI Beyond the Hype
- Event type: AI Pitch Night
- City: Boston, Massachusetts
- Month: January 2027
- Day: TBD
- Exact date: TBD
- Venue: TBD
- Time: 6:00–9:00 PM
- Duration: Three hours
- Presenting startups: 4–5
- Expected attendance: 40+
- Status: Coming Soon

Do not invent an exact day, date, venue or address.

Fridays are preferred internally, but no specific day should be advertised until confirmed.

Display:

- 4–5 Startups
- 40+ Expected Attendees
- 3-Hour Experience

Display the introductory pricing.

Until the date and venue are confirmed, show:

- Join the Waitlist
- Apply to Pitch
- Investor Interest Registration

Do not accept event ticket payments while the date or venue remains unconfirmed.

Once an administrator confirms the event and opens registration, display:

- Get Your Ticket
- Apply to Pitch
- Investor Registration

Automatically update the upcoming event section as new events become available.

### How it works

Display three simple pillars:

**Discover**

Explore emerging AI startups and innovative products.

**Connect**

Meet founders, investors, entrepreneurs and professionals.

**Collaborate**

Build meaningful relationships beyond the event.

### VIP Club section

Display:

**Your Network. Your Next Opportunity.**

First three months free.

Then $5/month.

Cancel anytime.

Highlight:

- Private professional member directory.
- LinkedIn connections.
- Warm introductions.
- Professional collaboration.
- Priority event registration.
- Cross-city networking.

CTA: Become a Founding Member.

### Media section

Display configurable featured founder interviews.

Use lightweight, privacy-conscious YouTube embeds or video thumbnails linking to YouTube.

### Partners section

Display only confirmed and approved partners.

Hide this section or display a partnership invitation when no partners have been confirmed.

Do not invent sponsors or display unapproved corporate logos.

---

## 8. Website footer

Create a reusable, consistent footer across all website pages.

Include:

### Brand

AI Pitch & Beyond

More than an event. A network of opportunities.

### Quick links

- Upcoming Events
- Pitch Your Startup
- VIP Club
- Media
- Partners
- About
- Contact

### Social media links

Include recognizable Instagram, TikTok and YouTube icons linked to:

Instagram:

https://www.instagram.com/ai_businessmindset/reels/

TikTok:

https://www.tiktok.com/@ai.business.minds

YouTube:

https://www.youtube.com/@ai.businessmindset

LinkedIn must remain hidden until configured.

### Legal links

- Privacy Policy
- Terms of Service
- Refund Policy
- VIP Membership Terms
- Community Guidelines
- Accessibility Statement

### Copyright

Automatically display the current year.

Example:

© 2027 AI Pitch & Beyond. All rights reserved.

Use the premium black and gold branding throughout the footer.

All contact details, social links and legal links must be centrally configurable.

---

## 9. Event formats

### AI Pitch Night

Standard event configuration:

- Duration: Three hours.
- Time: 6:00–9:00 PM.
- Expected attendance: 40+.
- Presenting startups: Four to five.
- Investors are welcome.
- Public audience Q&A.
- Professional networking.
- Light refreshments, when confirmed.

### Standard agenda

| Time | Activity |
|---|---|
| 6:00–6:25 PM | Registration and networking |
| 6:25–6:35 PM | Opening remarks and sponsor recognition |
| 6:35–6:50 PM | Startup 1 and public Q&A |
| 6:50–7:05 PM | Startup 2 and public Q&A |
| 7:05–7:20 PM | Startup 3 and public Q&A |
| 7:20–7:35 PM | Refreshment break |
| 7:35–7:50 PM | Startup 4 and public Q&A |
| 7:50–8:05 PM | Startup 5 and public Q&A |
| 8:05–8:20 PM | The Beyond Round |
| 8:20–8:25 PM | VIP Club introduction and announcements |
| 8:25–9:00 PM | Professional networking |

Each startup receives approximately:

- Eight minutes for presentation and product demonstration.
- Six minutes for public Q&A.
- One minute for closing and transition.

If four startups are presenting, the remaining slot may be used for a guest speaker, fireside chat or additional networking.

Allow administrators to modify agendas.

### The Beyond Round

A signature networking activity where selected attendees briefly introduce themselves and explain:

- Who they are.
- What they are working on.
- Who they would like to meet.

This creates more purposeful networking opportunities.

### Beyond Connections

A professional networking event focused on:

- Warm introductions.
- Finding collaborators.
- Finding co-founders.
- Business opportunities.
- Professional development.
- Founder and investor connections.
- Member spotlights.
- Structured networking.
- Informal networking.

Planned launch: April 2027, subject to validation of the first three events.

Duration: Three hours.

Time: 6:00–9:00 PM.

Day, exact date and venue: TBD.

Pricing must be independently configurable.

Do not invent or publish unapproved Beyond Connections ticket prices.

---

## 10. Annual event calendar

Create the following provisional 2027 event schedule.

| Month | AI Pitch Night | Beyond Connections |
|---|---|---|
| January | AI Beyond the Hype | — |
| February | AI Agents: The Digital Workforce | — |
| March | The One-Person Startup | — |
| April | Reinventing Education with AI | Find Your Next Collaborator |
| May | AI and the Future of Healthcare | Connect Across Industries |
| June | Beyond Software: AI & Robotics | Meet Your Next Co-Founder |
| July | Small Business. Big AI. | Business Meets Technology |
| August | The AI Creator Economy | Build Your Personal Brand |
| September | Money Meets AI | Founders Meet Investors |
| October | Can We Trust AI? | Building Trusted Networks |
| November | The Future of Work | Your Next Career Opportunity |
| December | The Annual AI Gathering | VIP Appreciation Night |

Event frequency:

- January–March: One event per month.
- April–December: Two events per month, subject to successful validation.

Annual planned targets:

- 21 events.
- 12 AI Pitch Nights.
- 9 Beyond Connections events.
- 48–60 startup presentation slots.

These are provisional plans, not confirmed bookings or historical achievements.

All exact days, dates and venues must initially display TBD.

### Calendar functionality

Include:

- Upcoming events.
- Planned events.
- Past events.
- Event type filters.
- City filters.
- Event status.
- Event descriptions.
- Ticket availability.
- Waitlists.
- Startup applications.
- Investor registration.

Future events should display Coming Soon until registration opens.

The administrator must be able to change themes, dates, locations, agendas and event formats without modifying source code.

---

## 11. Pricing and Founding Season

Create a flexible, administrator-controlled pricing system.

### January–March 2027

**General Admission**

- Founding Season price: $29.
- Planned standard price: $49.

**Startup Presenter**

- Founding Season price: $59.
- Planned standard price: $99.

**Investors**

- Investors are welcome.
- Complimentary admission may be offered subject to approval.
- Investor admission pricing and eligibility must be configurable.

### April onward

Planned standard pricing:

- General admission: $49.
- Startup presenter: $99.

Administrators must explicitly approve pricing changes.

Do not automatically increase prices based solely on the current month.

Do not describe the planned standard prices as historical prices previously charged.

Use wording such as:

Founding Season Price: $29

Planned Standard Price: $49

### General admission benefits

- Three-hour event.
- Four to five startup presentations.
- Product demonstrations.
- Public Q&A.
- Professional networking.
- Refreshments when confirmed.
- Eligibility for the complimentary VIP membership offer.

### Startup presenter benefits

- Approximately 15-minute presentation slot.
- Product demonstration.
- Public Q&A.
- Website startup listing.
- Social media exposure where available.
- Professional networking.
- Eligibility for the complimentary VIP membership offer.

Do not guarantee social media reach, investor attendance, funding or business outcomes.

### Pricing functionality

Support:

- Per-event pricing.
- Multiple ticket categories.
- Early-bird pricing.
- Promotional codes.
- Complimentary tickets.
- Sponsor guest tickets.
- Ticket capacity.
- Registration opening and closing.
- Refund eligibility.
- Sold-out status.
- Waitlists.
- Currency configuration.

Use USD initially.

All monetary amounts must be stored as integer cents.

---

## 12. Account management

Implement complete account management using Supabase Authentication.

Include:

- Email registration.
- Email verification.
- Secure login.
- Password reset.
- Password change.
- Profile editing.
- Session management.
- Secure logout.
- Account deletion requests.
- Personal data export requests.

Optional:

- Google OAuth.
- LinkedIn OpenID Connect authentication if supported and approved.

The website must function without optional social login integrations.

### User profile information

Collect only necessary information:

- First name.
- Last name.
- Email address.
- City.
- Professional title.
- Company.
- Industry.
- LinkedIn profile URL.
- Professional interests.
- Optional profile photo.

Separate private account information from information voluntarily shared in the VIP directory.

### Roles and permissions

Support:

- Standard user.
- VIP member.
- Startup applicant.
- Approved investor.
- Event staff.
- City manager.
- Administrator.
- Super administrator.

Users may hold multiple roles.

Do not allow users to assign themselves privileged roles.

VIP access must be calculated from verified membership records, not user-editable profile fields.

### European Managing Partner (migration 39)

A European Managing Partner is an existing VIP member whom an administrator assigns to run events in specific European
locations. Built so a later `city_partner` role can reuse the same tables (`partner_assignments.role_key`).

**Assignment and access**
- Admin → Managing partners: search VIP members, assign with a start date and an optional end date (inclusive), change
  the dates, or revoke. Revoking or removing a location takes effect on the partner's next request, including for past events.
- A revoked partner can be deleted (`admin_delete_managing_partner()`, migration 41) unless costs, sponsorships or payouts
  point at them. Locations, single-event settings and data-group switches go with it; the account, VIP membership and
  audit history stay, and the audit log records a snapshot of what was deleted.
- Access is computed on every request (`partner_state()`: revoked / scheduled / active / ended), never stored as a status.
- The partner must sign in with the authenticator code (the same `has_mfa()` rule as admins). Super admins already need it.
- Partner roles can't be granted through `user_roles`: only the Managing partners page assigns them.

**Locations**
- Manual only: cities ticked by an admin. There is no access by country or region; a new city stays invisible until ticked.
- Optional single-event overrides: give access to one event elsewhere, or hide one event of an assigned city.
- A city or event belongs to at most one open assignment.
- Visible events = events in assigned cities + granted events − excluded events (`partner_event_ids()`).

**Data groups** (all off by default; one-click "European partnership model" preset turns all on)
Tickets sold · Gross sales and refunds · Event revenue · Processing fees · VAT · Cost details · Distributable profit and the
50/50 split · Sponsorships · Payouts · Cost approvals (needs Cost details). Enforced in the database: a group that is off is
absent from every answer, not zeroed. Every change is in the audit log with who, when, before and after.

**Figures** (each event in its own currency, integer cents)
- Revenue = ticket sales − refunds − chargebacks. VIP membership payments never count.
- Processing fees = the actual Stripe fee per payment and per dispute, converted to the event currency with Stripe's
  exchange rate on that balance transaction (recorded by the webhook).
- VAT = revenue × rate ÷ (1 + rate), using the rate a super admin sets for the event (prices include VAT). No rate, no payout.
- Shared expenses = processing fees + VAT + approved shared costs. Sponsorships the partner secured add to the profit.
- Distributable profit = revenue + partner sponsorships − shared expenses. Split 50/50; a loss is shared too.
- Rounding: converted fees and VAT round half up; each payout line gives the partner its amount ÷ 2 rounded toward zero, and
  HQ keeps the odd cent.

**Costs** (super admins submit, edit and delete; the partner approves)
- Fields: amount, currency (= the event's), category, description, event or regional, shared or individual, incurred by HQ or partner, receipt.
- Receipts live in the private `partner-receipts` bucket under the cost id; read through 60-second signed URLs.
- Shared: draft → pending → approved or rejected (reason required). Individual: recorded only, never in the split.
- Editing a pending or approved cost sends it back to pending; every version is kept (`partner_cost_versions`).
- Nobody approves a cost they submitted, created or last edited. Super admins see a warning when a partner has pending costs
  but Cost approvals is off or their access isn't active.
- Emails (queued for Resend): a welcome email when a partner is assigned (dashboard link and authenticator setup; the start date only if it is later, never an end date), "cost waiting for approval" to the partner, "cost approved/rejected" to the submitter.

**Sponsorships**: entered by super admins only, and only financial sponsorships the partner secured. HQ's own sponsorships
and refreshment sponsorships are not recorded.

**Payouts**: one per event, due 14 days after the event (in the event's time zone). Lines are frozen when created. Anything
that changes later (late refunds, chargebacks, fee or VAT changes, costs approved or edited after the payout, sponsorships)
becomes an adjustment line on the next payout in the same currency. A negative total is carried into the next payout.
Payments happen outside the website and are recorded with a reference.

**Partner dashboard** (`partner.html`): read-only apart from cost approvals. Per event, totals by month and to date,
regional items, sponsorships, costs and payouts — only for the groups switched on. Partners never see attendee personal
data, VIP revenue, HQ's individual costs, drafts or other partners' data.

---

## 13. User dashboard

Create a personalized dashboard displaying:

- Upcoming registered events.
- My tickets.
- Ticket QR codes.
- Past event attendance.
- Startup applications.
- Application statuses.
- Investor application status.
- VIP membership status.
- Free trial expiration date.
- Membership renewal date.
- Billing management.
- Receipts and payment history.
- Profile completion.
- Professional introduction requests.
- Notification preferences.
- Account settings.

Use clear, professional status indicators.

Users must only access their own private records.

---

## 14. Event registration and ticketing

Implement the following workflow:

1. User selects an event.
2. User selects an available ticket category.
3. User signs in or creates an account.
4. Backend verifies eligibility, price and availability.
5. Backend reserves the ticket temporarily.
6. Backend creates a Stripe Checkout session.
7. User completes payment.
8. Verified Stripe webhook confirms payment.
9. Registration becomes confirmed.
10. Unique ticket and QR code are generated.
11. Confirmation email is sent.
12. Ticket appears in the user's dashboard.

Implement:

- Secure ticket identifiers.
- Duplicate registration prevention.
- Capacity management.
- Temporary reservations.
- Reservation expiration.
- Waitlist promotion.
- Complimentary registrations.
- Event cancellation.
- Refund processing.
- Ticket cancellation.
- QR code check-in.
- Manual check-in.
- Duplicate check-in prevention.
- Payment failure handling.
- Duplicate webhook protection.

Never mark a registration as paid based on a frontend redirect.

Use verified Stripe webhook events as the payment source of truth.

Prevent overselling through transactional database operations.

Ensure reservation expiration and late payment scenarios are handled safely.

Do not expose private attendee lists publicly.

---

## 15. Waitlist management

Allow visitors to join the waitlist before an event date and venue are confirmed.

Collect:

- Name.
- Email.
- Event of interest.
- Attendee category.
- Optional professional interests.
- Optional marketing consent.

Allow people to join a waitlist without completing a paid transaction.

Prevent duplicate submissions.

Provide administrators with:

- Waitlist counts.
- Search and filtering.
- CSV export.
- Registration opening notifications.
- Waitlist conversion tracking.

Notify waitlisted users when registration opens.

Do not guarantee a ticket merely because someone joined the waitlist.

---

## 16. Startup application system

Create a dedicated Pitch Your Startup page.

Explain:

- Four to five startups are selected per event.
- Presentations include product demonstrations and public Q&A.
- Presenting is not a competition.
- Investors and business professionals are welcome.
- Funding and investor attendance are not guaranteed.

### Application form

Collect:

- Founder name.
- Email.
- Startup name.
- Startup website.
- LinkedIn URL.
- Industry.
- Startup stage.
- Company location.
- Short startup description.
- Problem being solved.
- AI application.
- Product demonstration availability.
- Preferred event.
- What the founder is looking for.
- Optional pitch deck link.
- Agreement to presenter terms.
- Optional media consent.

### Application statuses

- Submitted.
- Under review.
- Waitlisted.
- Approved.
- Payment pending.
- Confirmed.
- Rejected.
- Withdrawn.

Applicants must not pay until approved.

Upon approval, send a secure payment invitation.

Reserve presentation slots with configurable payment deadlines.

Allow administrators to select four to five presenting startups and backup presenters.

Only display confirmed startup profiles publicly after approval and payment or authorized complimentary registration.

---

## 17. Investor registration

Create a dedicated investor registration page.

Investors are welcome at AI Pitch & Beyond events.

Collect:

- Name.
- Professional email.
- Company or investment organization.
- LinkedIn URL.
- Investor category.
- Investment interests.
- Preferred startup stages.
- Preferred event.

Support:

- Angel investors.
- Venture capital representatives.
- Corporate investors.
- Accelerator representatives.
- Other relevant investment professionals.

Allow administrators to approve, reject or request additional information.

Complimentary admission must be configurable and subject to approval.

Do not claim that an investor is accredited unless appropriately verified and legally relevant.

Do not facilitate securities transactions, investment brokerage, fundraising commissions or investment-based compensation.

---

## 18. VIP Club

Create a premium VIP Club page.

### Membership positioning

**Your Network. Your Next Opportunity.**

Connect with people who open doors — and open doors for others.

Community principle:

Give a connection. Get a connection. Grow together.

### Membership pricing

- First three months free.
- Then $5 per month.
- Cancel anytime.

The complimentary membership offer must be administrator-configurable.

### Preferred free membership implementation

Allow eligible members to activate their three-month complimentary membership without entering payment information.

When the complimentary period expires, invite them to activate a paid Stripe subscription.

Do not automatically charge users without explicit authorization.

Prevent repeated free trials using reasonable account-based eligibility controls.

### Membership benefits

- Private professional member directory.
- LinkedIn-based networking.
- Warm introduction requests.
- Professional collaboration opportunities.
- Priority event registration.
- Access to VIP networking opportunities.
- Member spotlights.
- Cross-city professional networking.

Future event discounts must be configurable.

Do not advertise unapproved discounts.

### Membership statuses

- Complimentary trial.
- Active paid membership.
- Payment pending.
- Past due.
- Canceled.
- Expired.
- Complimentary membership.
- Suspended.

Calculate access from verified backend membership records.

Protect premium content through backend authorization and database policies.

Do not rely solely on frontend visibility controls.

---

## 19. VIP member directory

Create a private, authenticated member directory.

Members may voluntarily publish:

- Name.
- Profile photo.
- Professional title.
- Company.
- City.
- Industry.
- Expertise.
- Professional interests.
- LinkedIn profile URL.
- What they can help others with.
- What connections they are looking for.

### Directory filters

- City.
- Industry.
- Expertise.
- Founder.
- Investor.
- Mentor.
- Professional.
- Business owner.
- Career interests.
- Collaboration interests.

### Member cards

Each member card should display:

- Professional information.
- I Can Help With.
- I'm Looking For.
- Connect on LinkedIn button.
- Request an Introduction button.

Do not expose private email addresses by default.

Members must explicitly opt into directory visibility.

Allow members to hide their profiles at any time.

Do not scrape LinkedIn.

Do not import unauthorized LinkedIn connection lists.

Do not automate LinkedIn connection requests or messages.

Use LinkedIn as the external communication channel.

The website serves as the member discovery and introduction platform.

---

## 20. Professional introduction requests

Implement a lightweight introduction request system.

A VIP member can ask another member for assistance with a professional introduction.

The request includes:

- Recipient.
- Type of connection sought.
- Short explanation.
- Optional target person or company.
- Request status.

### Statuses

- Pending.
- Accepted.
- Declined.
- Completed.
- Withdrawn.

Recipients must be able to decline without explanation.

Do not disclose third-party contact information without permission.

Include:

- Request limits.
- Spam prevention.
- Blocking.
- Reporting.
- Notification preferences.

Do not build an expensive internal messaging system.

Members should primarily communicate through LinkedIn.

### Community principles

- Give before you ask.
- No unsolicited sales messages.
- No spam.
- Obtain permission before introductions.
- Respect member privacy.
- Contribute whenever possible.

---

## 21. Stripe payment integration

Implement Stripe through secure server-side Supabase Edge Functions.

Support:

- One-time event ticket payments.
- Startup presenter payments.
- VIP recurring subscriptions.
- Promotional codes.
- Complimentary registrations.
- Refunds.
- Payment confirmations.
- Failed payments.
- Subscription cancellations.
- Subscription renewals.
- Billing management.
- Stripe receipts.

Use Stripe-hosted Checkout and Customer Portal to minimize PCI compliance scope.

Never store credit card information.

### Backend functions

Create secure functions for:

- Creating event Checkout sessions.
- Creating approved presenter Checkout sessions.
- Creating VIP subscription Checkout sessions.
- Creating Customer Portal sessions.
- Processing verified Stripe webhooks.
- Processing authorized refunds.
- Reconciling payment records.

### Webhook events

Handle relevant events, including:

- checkout.session.completed
- checkout.session.async_payment_succeeded
- checkout.session.async_payment_failed
- checkout.session.expired
- payment_intent.payment_failed
- customer.subscription.created
- customer.subscription.updated
- customer.subscription.deleted
- invoice.paid
- invoice.payment_failed
- charge.refunded

Verify webhook signatures using the original raw request body.

Implement:

- Idempotency.
- Duplicate event protection.
- Out-of-order event handling.
- Secure payment reconciliation.
- Appropriate refund handling.
- Subscription entitlement synchronization.

Never trust prices, roles, user IDs, quantities or payment eligibility supplied by the frontend.

Retrieve trusted values from backend records.

Support separate test and production environments.

Use Stripe test mode initially.

Provide complete Stripe configuration instructions covering:

- Account setup.
- Business verification.
- Bank account configuration.
- Products and prices.
- Checkout.
- Webhooks.
- Customer Portal.
- Test transactions.
- Refunds.
- Tax considerations.
- Production activation.

Do not activate live payments until required business, banking, tax and legal configurations are completed.

---

## 22. Administrative dashboard

Create a secure administrative dashboard that allows the business to operate without regularly modifying source code.

### Dashboard overview

Display:

- Upcoming events.
- Total registrations.
- Waitlist registrations.
- Pending startup applications.
- Pending investor applications.
- Confirmed presenters.
- VIP membership statistics.
- Revenue.
- Refunds.
- Event expenses.
- Recent administrative activity.

### Event management

Allow administrators to:

- Create events.
- Edit events.
- Duplicate events.
- Configure event themes.
- Configure event formats.
- Configure city.
- Set dates and times.
- Keep dates and venues as TBD.
- Configure ticket prices.
- Configure capacity.
- Open or close registration.
- Manage waitlists.
- Publish or unpublish events.
- Cancel events.
- Manage agendas.
- Add confirmed startups.
- Add approved sponsors.
- Upload event images.

### User management

- Search users.
- Review profiles.
- Manage authorized roles.
- Review investor applications.
- Review membership status.
- Suspend accounts.
- Review reports.
- Process account deletion requests.

### Startup management

- Review applications.
- Approve or reject applications.
- Assign presentation slots.
- Send payment invitations.
- Manage backup presenters.
- Track payments.
- Publish confirmed startup profiles.

### Financial management

- Ticket revenue.
- Presenter revenue.
- VIP membership revenue.
- Sponsorship revenue.
- Refunds.
- Payment processing fees.
- Event expenses.
- Net operating estimates.
- CSV exports.

Clearly distinguish actual collected revenue from projected revenue.

### Membership management

- Complimentary trial members.
- Active paying members.
- Expired memberships.
- Canceled memberships.
- Complimentary memberships.
- Trial conversion.
- Member retention.
- Introduction request statistics.

### Content management

Allow administrators to update:

- Homepage content.
- Upcoming event information.
- Founder interviews.
- Sponsor logos.
- FAQs.
- Announcements.
- Contact details.
- Instagram URL.
- TikTok URL.
- YouTube URL.
- LinkedIn URL.
- Pricing information.
- Legal page content.

### Operational tools

- Event attendee lists.
- QR code check-in.
- Manual check-in.
- Duplicate check-in prevention.
- CSV attendee exports.
- Event feedback.
- Attendance statistics.
- Audit logs.

Every administrative operation must be protected by server-side authorization and appropriate database policies.

---

## 23. Multi-city architecture

Design the platform for future expansion.

Initial city:

- Boston, Massachusetts.

Potential future cities:

- New York City.
- Other US cities.

Each city must support:

- Local events.
- Local venue partners.
- Local sponsors.
- Local city managers.
- Local financial reporting.
- Local attendees.
- Local startup applications.

City managers must only access records associated with their assigned cities.

Super administrators may access all cities.

VIP membership should support cross-city directory access according to membership permissions.

Include city-level financial reporting to support potential future local operator compensation and profit-sharing arrangements.

Do not implement automated profit-sharing payments or Stripe Connect at launch.

Keep multi-city management disabled until needed.

---

## 24. Sponsorship and partnerships

Create a Partners page.

> **Updated (2027 Boston Founding Sponsorship Prospectus):** the options below are replaced on the site by three one-time Single-City Sponsorship levels for Boston (Level I Innovation Supporter $500, Level II Growth Partner $1,500, Level III Strategic Vision Partner $5,000 — 12 months from an agreed activation date, step-and-repeat backdrop logo (exclusive to this level, contracted markets only), all regularly scheduled events in the contracted city, max four per city, no guaranteed media impressions; additional cities at 30% off, $350 / $1,050 / $3,500), founding rates until June 1, 2027, and a venue partnership option. Inquiries go to the contact form (topic "Partnerships and sponsorship") or contact@aipitchandbeyond.com; there is no online payment for sponsorships. "City Partner" keeps its meaning (a local event organizer) and is never used for sponsorship.

Explain partnership opportunities for:

- Founding Venue Partner.
- Event Sponsor.
- Monthly Partner.
- Quarterly Partner.
- Strategic Partner.

The initial business objective is to secure sponsored corporate event space at no venue rental cost.

Create a partnership inquiry form collecting:

- Name.
- Company.
- Email.
- Partnership interest.
- City.
- Proposed contribution.
- Message.

Support:

- Cash sponsorship.
- In-kind venue sponsorship.
- Equipment sponsorship.
- Refreshment sponsorship.
- Marketing partnerships.

Allow administrators to review and manage partnership inquiries.

Do not publish unconfirmed partners.

Do not imply that venue partners endorse presenting startups.

Do not share attendee information with sponsors without appropriate consent.

Include an internal administrative confirmation that a venue permits commercial events and paid admission before ticket sales can open.

---

## 25. Media section

Create a Media page featuring:

- Founder interviews.
- Startup stories.
- AI-related videos.
- Educational content.
- Event recaps.

Allow administrators to manage:

- Video title.
- Founder name.
- Startup name.
- Description.
- Thumbnail.
- YouTube URL.
- Publication date.
- Featured status.

Include official links to:

Instagram:

https://www.instagram.com/ai_businessmindset/reels/

TikTok:

https://www.tiktok.com/@ai.business.minds

YouTube:

https://www.youtube.com/@ai.businessmindset

Use privacy-conscious, click-to-load YouTube embeds.

Do not require expensive video hosting.

Do not require paid social media APIs.

Do not automatically scrape social media content.

---

## 26. Email notifications

Integrate Resend through secure backend functions.

Create branded HTML and plain-text email templates for:

- Account welcome.
- Email verification where configured.
- Event waitlist confirmation.
- Registration opening notification.
- Event registration confirmation.
- Payment confirmation.
- Event reminders.
- Event updates.
- Event cancellation.
- Waitlist promotion.
- Startup application received.
- Startup application approved.
- Startup application rejected.
- Presenter payment reminder.
- Investor approval.
- VIP trial activation.
- VIP trial expiration reminder.
- VIP subscription confirmation.
- Failed subscription payment.
- Membership cancellation.
- Introduction requests.
- Event feedback requests.

### Automated reminders

Support configurable reminders:

- Seven days before an event.
- Twenty-four hours before an event.
- Three days before VIP trial expiration.
- On VIP trial expiration.

Do not schedule event reminders for unconfirmed dates.

Use an email queue or outbox with retry handling and duplicate prevention.

Use Supabase scheduled jobs or another documented low-cost scheduling mechanism.

Separate transactional and marketing emails.

Include:

- Marketing consent.
- Unsubscribe functionality.
- Notification preferences.
- Email delivery logs.

Provide SPF, DKIM and DMARC configuration instructions.

Never expose the Resend API key.

---

## 27. Database architecture

Create complete SQL migrations and seed data.

Include appropriately normalized tables for:

- Profiles.
- User roles.
- Role assignments.
- Cities.
- City manager assignments.
- Events.
- Event agendas.
- Ticket types.
- Ticket reservations.
- Event registrations.
- Tickets.
- Event waitlists.
- Startup applications.
- Startup profiles.
- Investor applications.
- Memberships.
- Membership trial eligibility.
- Member directory profiles.
- Introduction requests.
- User blocks.
- User reports.
- Stripe customers.
- Payments.
- Refunds.
- Stripe webhook events.
- Sponsors.
- Sponsorship inquiries.
- Sponsorship agreements.
- Event expenses.
- Media content.
- Notifications.
- Email outbox.
- Email delivery logs.
- Consent records.
- Feedback.
- Check-ins.
- Platform settings.
- Audit logs.

Use:

- UUID primary keys.
- Foreign keys.
- Appropriate indexes.
- Unique constraints.
- Check constraints.
- Created and updated timestamps.
- Database transactions.
- Row Level Security.
- Secure database functions.
- Appropriate data retention rules.

Use timezone-aware timestamps.

Store the event timezone separately.

Boston timezone: America/New_York.

Support nullable event dates and venues.

Use a separate planned month field for events without exact dates.

Do not create artificial dates for provisional events.

Seed:

- Boston city record.
- 2027 event themes.
- Initial pricing.
- Initial platform configuration.
- Official social media URLs.

Do not seed fake sponsors, investors, attendees, presenters or testimonials.

---

## 28. Security requirements

Security is mandatory.

Implement:

- Supabase Row Level Security.
- Least-privilege permissions.
- Server-side role validation.
- Secure administrator authorization.
- Input validation.
- Output escaping.
- XSS prevention.
- SQL injection prevention.
- Rate limiting.
- CSRF protection where applicable.
- Restricted CORS.
- Secure HTTP headers.
- Content Security Policy.
- Secure session handling.
- Webhook signature verification.
- Idempotency.
- Audit logging.
- Abuse prevention.
- Secure storage policies.
- Restricted file uploads.
- Secret management.
- Privilege escalation protection.
- Unauthorized record access prevention.
- Account deletion and data export workflows.

Require stronger authentication for administrators, including MFA where supported.

Provide a secure server-side method for creating the first super administrator.

Never implement hardcoded administrator passwords.

Never use client-side role checks as the only authorization mechanism.

Never expose:

- Supabase service-role keys.
- Stripe secret keys.
- Stripe webhook signing secrets.
- Resend API keys.
- Private user information.
- Administrative credentials.

Document which frontend keys are intentionally public and how database policies protect their usage.

Ensure users cannot manipulate:

- Ticket prices.
- Membership status.
- User roles.
- Complimentary access.
- Payment confirmation.
- Event capacity.
- Presenter approval.
- Investor approval.

Add reasonable anti-bot protection to public forms.

Use privacy-conscious and low-cost solutions.

---

## 29. Privacy and legal pages

Create configurable starter pages for:

- Privacy Policy.
- Terms of Service.
- Event Refund and Cancellation Policy.
- VIP Membership Terms.
- Community Guidelines.
- Presenter Terms.
- Accessibility Statement.
- Cookie and Analytics Notice.

Clearly mark these as templates requiring business-specific legal review before launch.

Address:

- Event cancellations.
- Event rescheduling.
- Refund eligibility.
- Presenter cancellations.
- Recurring membership payments.
- Membership cancellation.
- Professional introductions.
- No guaranteed employment, investment or business outcomes.
- User-generated profile information.
- Data privacy.
- Marketing consent.
- Event photography and recording.
- Community conduct.
- Reporting and suspension.

Do not require marketing or media consent as a condition of ordinary registration unless legally justified.

Do not implement investment brokerage, securities transactions or investment-based compensation.

Include a prelaunch checklist covering:

- Business registration.
- Banking.
- Payment processor verification.
- Insurance.
- Tax obligations.
- Employment authorization.
- Commercial venue permissions.
- Legal policy review.

Keep unconfigured legal policies clearly identified in the administrative launch checklist.

---

## 30. SEO and accessibility

Implement:

- Page titles.
- Meta descriptions.
- Open Graph metadata.
- Social sharing previews.
- Canonical URLs.
- robots.txt.
- sitemap.xml.
- Semantic HTML.
- Accessible forms.
- Keyboard navigation.
- Screen reader support.
- Visible focus indicators.
- Appropriate ARIA attributes.
- Reduced-motion support.
- Responsive images.
- Lazy loading.

Target WCAG 2.2 AA accessibility.

Do not claim accessibility compliance without testing.

Include Organization structured data.

Include official social media URLs in the Organization sameAs property where appropriate.

Include Event structured data only when the required event information is confirmed.

Do not invent dates or venues for SEO purposes.

Prevent search engines from indexing private account and administrative pages.

Do not treat robots.txt or noindex directives as security controls.

---

## 31. Analytics and business metrics

Include optional, configurable analytics.

Track:

- Homepage visits.
- Event page visits.
- Waitlist registrations.
- Ticket purchase conversions.
- Startup applications.
- Investor applications.
- VIP registrations.
- Trial-to-paid conversion.
- Event attendance.
- Member retention.
- Referral sources.
- Introduction requests.
- Repeat event attendance.

Use privacy-conscious analytics.

Do not send personal profile information, email addresses or sensitive payment data to analytics providers.

Provide an option to disable analytics entirely.

Use backend business records for authoritative financial and registration reporting.

---

## 32. Required website pages

Create at minimum the following pages or equivalent lightweight routes.

### Public pages

- index.html
- events.html
- event.html
- pitch.html
- investors.html
- vip.html
- media.html
- partners.html
- about.html
- contact.html

### Authentication pages

- login.html
- register.html
- forgot-password.html
- reset-password.html

### Account pages

- dashboard.html
- profile.html
- membership.html
- directory.html
- connections.html
- tickets.html
- applications.html
- settings.html

### Payment pages

- checkout-success.html
- checkout-cancel.html

### Legal pages

- privacy.html
- terms.html
- refunds.html
- membership-terms.html
- community-guidelines.html
- presenter-terms.html
- accessibility.html

### Administration

- admin/index.html
- admin/check-in.html

### System pages

- 404.html

Reuse shared layouts, styles and components to avoid unnecessary code duplication.

If combining closely related account pages into one modular dashboard significantly reduces maintenance, do so and document the decision.

---

## 33. Repository structure

Create a clean and maintainable GitHub repository.

Recommended structure:

ai-pitch-and-beyond/

- public/
  - Public HTML pages
  - Account HTML pages
  - Legal pages
  - admin/
  - assets/
    - css/
    - js/
    - images/
    - icons/
  - config/
  - favicon.svg
  - robots.txt
  - sitemap.xml
  - 404.html
  - _headers
  - _redirects
- supabase/
  - migrations/
  - functions/
  - seed.sql
  - config.toml
- tests/
- scripts/
- docs/
- .github/workflows/
- README.md
- SETUP.md
- ADMIN_GUIDE.md
- SECURITY.md
- ARCHITECTURE.md
- DEPLOYMENT.md
- TESTING.md
- COSTS.md
- LAUNCH_CHECKLIST.md
- TROUBLESHOOTING.md
- CHANGELOG.md
- .gitignore
- .env.example

Adapt the structure if necessary, but keep it straightforward and clearly documented.

Only the public frontend directory should be deployed as the production website.

Never accidentally deploy database migrations, backend source files, private documentation or secrets as public website assets.

Do not commit real credentials.

Keep generated test files, local configuration and secrets out of Git.

---

## 34. Centralized configuration

Create a public configuration file containing only non-sensitive values:

- Brand name.
- Tagline.
- Website URL.
- Public Supabase URL.
- Supabase publishable key.
- Official Instagram URL.
- Official TikTok URL.
- Official YouTube URL.
- Optional LinkedIn URL.
- Public contact email.
- Default city.
- Default timezone.
- Analytics configuration.
- Feature flags.

Use the following social media values:

Instagram:

https://www.instagram.com/ai_businessmindset/reels/

TikTok:

https://www.tiktok.com/@ai.business.minds

YouTube:

https://www.youtube.com/@ai.businessmindset

LinkedIn:

Empty until configured.

Store dynamic business information in administrator-controlled database settings:

- Event pricing.
- Membership pricing.
- Trial duration.
- Event capacity.
- Registration availability.
- Event themes.
- Event dates.
- Venue information.
- Sponsor information.
- Social media links.
- Refund rules.
- Email settings.

Define a clear configuration precedence:

Database settings override public configuration defaults.

Keep sensitive credentials in backend environment secrets.

Do not require editing multiple files to change business information.

---

## 35. Deployment requirements

Prepare the project for deployment from GitHub.

Preferred production deployment:

Cloudflare Pages connected to GitHub.

Support GitHub Pages static previews where appropriate and permitted.

Requirements:

- No mandatory frontend build command.
- Custom-domain-ready.
- HTTPS.
- Correct relative paths.
- GitHub project subdirectory compatibility for previews.
- Correct authentication redirect URLs.
- Correct Stripe success and cancellation URLs.
- Environment-specific configuration.
- Custom 404 page.
- Automated deployment checks.

Provide complete, beginner-friendly instructions explaining:

1. How to create a GitHub repository.
2. How to upload all project files.
3. How to connect GitHub to Cloudflare Pages.
4. How to configure the public deployment directory.
5. How to configure GitHub Pages for a permitted preview.
6. How to create a Supabase project.
7. How to execute database migrations.
8. How to configure Supabase Authentication.
9. How to deploy Edge Functions.
10. How to configure backend secrets.
11. How to create the first super administrator.
12. How to create and configure a Stripe account.
13. How to configure Stripe products and prices.
14. How to configure Stripe webhooks.
15. How to configure Stripe Customer Portal.
16. How to configure Resend.
17. How to configure email DNS records.
18. How to connect a custom domain.
19. How to configure optional OAuth providers.
20. How to configure scheduled jobs.
21. How to test the complete platform.
22. How to switch from test mode to production.
23. How to update the website after deployment.
24. How to back up and restore important data.

Write instructions for a business owner with limited software development experience.

Include exact commands and dashboard navigation where applicable.

Do not assume that any external account has already been created.

---

## 36. Testing requirements

Test the following workflows:

- Account registration.
- Email verification.
- Login and logout.
- Password recovery.
- Event waitlist registration.
- Event ticket purchase.
- Failed payments.
- Duplicate payments.
- Sold-out events.
- Concurrent ticket purchases.
- Expired ticket reservations.
- Startup application submission.
- Startup approval and payment.
- Investor approval.
- VIP trial activation.
- VIP trial expiration.
- VIP paid subscription.
- Subscription cancellation.
- Failed subscription renewal.
- Unauthorized directory access.
- Professional introduction requests.
- Blocking and reporting.
- Administrator authorization.
- City manager isolation.
- Refund processing.
- Event cancellation.
- QR code check-in.
- Duplicate check-in.
- Email delivery.
- Mobile responsiveness.
- Broken links.
- Social media footer links.
- Accessibility.
- Security policies.

Include negative tests for unauthorized access and privilege escalation.

Use Stripe test mode.

Do not claim tests passed unless actually executed.

Clearly distinguish:

- Implemented functionality.
- Tested functionality.
- Functionality requiring external credentials.
- Functionality requiring production verification.

---

## 37. Cost optimization

Keep initial operating costs as low as possible.

Prefer free-tier infrastructure where appropriate.

Avoid:

- Dedicated servers.
- Paid membership plugins.
- Paid event registration platforms.
- Expensive CRM systems.
- Internal messaging infrastructure.
- Unnecessary AI APIs.
- Large media storage.
- Mandatory paid automation platforms.
- Expensive frontend frameworks or hosting subscriptions.

Use:

- Efficient database queries.
- Pagination.
- Optimized assets.
- SVG icons.
- Lightweight JavaScript.
- Lazy loading.
- External YouTube hosting.
- Stripe-hosted payment pages.
- Automated email workflows.
- Reusable components.

Document:

- Expected fixed monthly costs.
- Domain registration costs.
- Transaction-based costs.
- Stripe payment processing fees.
- Stripe Billing fees.
- Database limits.
- Authentication limits.
- Email limits.
- Storage limits.
- Edge Function limits.
- Scheduled job limits.
- Backup limitations.
- Upgrade thresholds.

Provide estimated operating costs at:

- 100 users.
- 500 users.
- 1,000 users.
- 5,000 users.

Distinguish registered users from monthly active users and paying members.

Verify current provider pricing and free-tier limitations when internet access is available.

Otherwise, clearly identify estimates requiring verification.

Do not assume that free-tier infrastructure provides production-grade uptime, backups or support.

Include a low-cost backup and recovery strategy.

---

## 38. Automation and ongoing maintenance

Minimize manual administrative work.

Automate where practical:

- Upcoming event display.
- Registration confirmations.
- Payment confirmations.
- Ticket generation.
- Membership expiration.
- Subscription synchronization.
- Trial expiration notifications.
- Event reminders.
- Presenter payment reminders.
- Waitlist notifications.
- Revenue reporting.
- Email retry handling.
- Expired reservation cleanup.

Do not automatically:

- Increase ticket prices.
- Approve startup applications.
- Approve investors.
- Publish sponsors.
- Open ticket sales for unconfirmed events.
- Activate paid subscriptions without authorization.
- Expand to new cities.

These decisions require administrator approval.

Create a maintenance guide explaining:

- Weekly administrative tasks.
- Monthly administrative tasks.
- Database backups.
- Dependency updates.
- Payment reconciliation.
- Security reviews.
- Provider usage monitoring.

---

## 39. Initial launch configuration

Configure the initial platform exactly as follows:

**Brand:** AI Pitch & Beyond

**Tagline:** More than an event. A network of opportunities.

**Launch city:** Boston, Massachusetts

**First event theme:** AI Beyond the Hype

**Launch month:** January 2027

**Day:** TBD

**Exact date:** TBD

**Venue:** TBD

**Time:** 6:00–9:00 PM

**Duration:** Three hours

**Expected attendance:** 40+

**Presenting startups:** 4–5

**General admission Founding Season price:** $29

**Planned standard general admission price:** $49

**Startup presenter Founding Season price:** $59

**Planned standard startup presenter price:** $99

**Investors:** Welcome; complimentary admission subject to configurable approval.

**VIP Club:** Three months free, then $5/month.

**Event frequency:**

- January–March: One event per month.
- April–December: Two events per month, subject to validation.

**Initial event registration status:** Waitlist only.

**Initial payment mode:** Stripe test mode.

**Initial sponsor status:** No confirmed sponsors.

**Initial venue status:** TBD.

**Instagram:**

https://www.instagram.com/ai_businessmindset/reels/

**TikTok:**

https://www.tiktok.com/@ai.business.minds

**YouTube:**

https://www.youtube.com/@ai.businessmindset

**LinkedIn:** TBD.

Do not publish fabricated attendance numbers, testimonials, sponsors, presenters or investors.

---

## 40. Implementation priorities

Develop the platform in three logical phases using one consistent architecture.

### Phase 1 — Launch-ready core

Implement fully:

- Public website.
- Responsive navigation.
- Official social media footer.
- Upcoming event display.
- Annual event calendar.
- Waitlist management.
- Account registration and authentication.
- User dashboard.
- Startup applications.
- Investor applications.
- Event ticketing.
- Stripe payment processing.
- VIP trial management.
- VIP paid subscriptions.
- Member directory.
- Introduction requests.
- Essential administrative dashboard.
- Essential transactional emails.
- Privacy and security controls.

### Phase 2 — Operational improvements

Prepare or implement:

- Advanced financial reporting.
- Automated reminders.
- Event feedback.
- Enhanced QR check-in.
- Sponsor management.
- Promotional codes.
- Advanced content management.
- Enhanced membership reporting.

### Phase 3 — Expansion

Prepare architecture for:

- Multi-city administration.
- City-level financial reporting.
- Additional event formats.
- Advanced membership analytics.
- Advanced sponsorship management.
- Local event operator management.

Use feature flags to hide unfinished or disabled functionality.

Do not make optional future features a prerequisite for launching the core platform.

Avoid building unnecessary enterprise-level complexity for the initial Boston launch.

---

## 41. Final deliverables

Deliver the following:

1. Complete website source code.
2. Complete GitHub repository folder structure.
3. All required HTML, CSS and JavaScript files.
4. Shared navigation and footer components.
5. Official social media integrations.
6. Database migrations.
7. Initial seed data.
8. Supabase Edge Functions.
9. Stripe payment integration.
10. Authentication integration.
11. Membership management.
12. Private member directory.
13. Professional introduction system.
14. Administrative dashboard.
15. Email templates and notification functions.
16. Deployment configurations.
17. Automated tests.
18. Technical documentation.
19. Security checklist.
20. Production launch checklist.
21. Cost and maintenance guide.
22. Administrator user guide.
23. ZIP archive containing the complete project, if the environment supports file creation.

Before final delivery:

- Review all files for missing dependencies.
- Review imports and relative paths.
- Review authentication flows.
- Review payment workflows.
- Review database permissions.
- Review mobile layouts.
- Review administrator security.
- Review event capacity logic.
- Review privacy controls.
- Review error handling.
- Review official social media links.
- Review deployment instructions.
- Review configuration consistency.
- Review operational costs.

Do not leave essential functions as TODO placeholders.

External credentials, business verification, domain ownership, legal review and provider account setup may remain user-configurable.

If a feature cannot be implemented or tested in your environment, explicitly document the limitation.

---

## 42. Execution instructions

Begin by establishing the architecture and repository structure.

Then create the actual project files.

Do not stop after presenting a development plan.

Do not generate only a visual mockup.

Do not require me to manually reconstruct the project from disconnected code snippets.

Use your available file creation and execution tools.

If the project exceeds your output or execution limits, implement it in logical stages while preserving the existing files and architecture.

Maintain a progress checklist indicating:

- Completed.
- In progress.
- Pending.
- Requires external configuration.
- Requires testing.

Prioritize a working, secure launch-ready platform over unnecessary advanced functionality.

When finished, provide:

- A concise project summary.
- A complete file inventory.
- A ZIP archive if supported.
- Deployment instructions.
- Required external accounts.
- Required configuration values.
- Estimated operating costs.
- Known limitations.
- Remaining production verification steps.

The final product must be a professional, secure, low-maintenance and scalable platform that AI Pitch & Beyond can use to launch its Boston community in January 2027 and eventually expand to other cities.
