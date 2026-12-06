# DRAFT FOR LEGAL REVIEW: NOT PUBLISHED

> **Reviewer notes**
> - Placeholders are marked **[OWNER: …]** (facts only the owner can supply) and **[LEGAL: …]** (decisions or wording for
>   the lawyer). Nothing in square brackets has been filled in by guesswork.
> - Every factual statement about how the platform works was checked against the code. See
>   [`PRIVACY_AUDIT.md`](PRIVACY_AUDIT.md): section 2 is the data inventory, section 4 the features that don't exist yet.
> - Statements about features that don't exist yet are written as conditions ("if we start…", "once…") or left out. Before
>   publishing, re-check the sections marked ⚑, which depend on gaps G1–G11 in the audit.
> - The published version will replace `public/privacy.html`, but only after the owner approves it.
> - **Owner information supplied (December 2026):**
>   - legal name ACI Ventures, LLC; address 30 Lake Shore Ct, Boston, MA 02135;
>   - photos and video are taken at events and posted on social media, and buying a ticket includes agreement to this;
>   - no newsletter: only emails about upcoming events, to people who ask for them;
>   - LLC formed in Massachusetts; effective date January 1, 2027; minimum age 18.
>
>   Checked on the live site (December 2026): no Cloudflare Web Analytics script or requests, and no cookies set on the
>   main pages. The Media page's YouTube players contact Google servers when the page loads.
>
>   Resend's sending region (US East) was confirmed from the domain's DNS records.
> - **⚠ Photography: points for the lawyer**
>   1. "Agree by buying a ticket" works as a ticket term in the US if the term is shown at purchase. **The site doesn't
>      show it at checkout today**, and the Terms page still has a placeholder there.
>   2. Under the GDPR and UK GDPR, consent bundled with a ticket purchase isn't "freely given". For Europe the draft
>      therefore relies on legitimate interests plus the right to object, not on consent.
>   3. This conflicts with current site text:
>      - the live privacy page says media consent is "never a condition of attending";
>      - the pitch form says presenter media consent is "optional, and not a condition of presenting".
>
>      The owner must choose to keep presenter consent optional (the draft's assumption) or change the pitch form and
>      presenter terms.

---

# Privacy Policy

**Effective date:** January 1, 2027  ·  **Last updated:** January 1, 2027

This policy explains how ACI Ventures, LLC ("AI Pitch & Beyond", "we", "us") collects, uses
and shares personal information when you use aipitchandbeyond.com, create an account, join the VIP Club, apply, register
or buy a ticket for one of our events, or contact us.

AI Pitch & Beyond is based in Boston, Massachusetts, United States. Our first events take place in Boston in 2027. We
plan to expand to other US cities and to Europe, starting with Germany and North Macedonia. Sections marked "Europe and
the UK" apply to people whose personal information is protected by the EU General Data Protection Regulation (GDPR), the
UK GDPR, or North Macedonia's Law on Personal Data Protection. [LEGAL: confirm when and to whom these laws apply, e.g.
from the first event offered in Germany.]

## 1. Who is responsible for your information

ACI Ventures, LLC, a Massachusetts limited liability company, 30 Lake Shore Ct, Boston, MA 02135, United States, operates AI Pitch & Beyond and is responsible for
your personal information. Under the GDPR it is the "controller".

Privacy contact: the contact form at aipitchandbeyond.com/contact.html (choose the topic "Privacy"), or write to us at
the address above. [OWNER (optional): add a privacy email address if you set one up.]

[LEGAL: EU/UK representative under Art. 27 GDPR / UK GDPR, if required: OWNER: name and address.]
[LEGAL: Data Protection Officer: likely not required; confirm.]

## 2. Information we collect

### Information you give us

- **Event waitlists:** your name, email address, the event, how you're attending (for example founder, investor or
  professional), your interests, and whether you want news from us.
- **Startup pitch applications:** founder name, email, startup name, website, LinkedIn URL, industry, stage, location,
  a description of the startup, the problem it solves and how it uses AI, whether a demo is available, what you're
  looking for, an optional pitch-deck link, your acceptance of the presenter terms, and your optional media consent.
  If you're approved, we also keep your payment deadline.
- **Investor registrations:** name, email, organization, LinkedIn URL, investor category, investment interests and
  preferred stages.
- **Partner and sponsor inquiries:** name, company, email, the kind of partnership, what you could contribute, and your
  message.
- **City Partner applications:** name, email, LinkedIn URL, country and preferred city, your professional role, your
  experience (including events, community and marketing experience), your motivation and your weekly availability.
  Our team may add internal notes while reviewing an application.
- **VIP Club interest list:** name, email, LinkedIn URL, professional title, interests, and whether you want news from us.
- **Contact form:** name, email, topic and message.
- **Your account:** your email address and password, and profile details you choose to add. Passwords are handled
  by our authentication provider (Supabase), which stores only a hash, not the password itself. Team members with
  administrative or event roles also set up an authenticator app for multi-factor sign-in.

### VIP Club and networking profile

If you join the VIP Club, we keep:
- your membership details: when you joined; your subscription status, renewal date and invoice amounts once paid
  membership is active; your acceptance of the Community Guidelines; and any warning or suspension.

If you choose to create a networking profile, you can add:
- your name and a professional headline;
- your LinkedIn profile link;
- what you're looking for and what you can help with;
- an optional note;
- a photo: one you upload, or your LinkedIn photo if you've connected LinkedIn.

You also choose your settings:
- whether you appear in the member directory;
- whether your photo is shown;
- whether you receive membership reminder emails;
- whether we may suggest you to members attending the same events (see "Smart Connections" in section 3).

### Sign in with LinkedIn (optional)

If you choose "Continue with LinkedIn" or connect LinkedIn to your account, LinkedIn shares:
- your name;
- your email address and whether it's verified;
- a link to your profile photo.

We don't receive your LinkedIn headline, connections or messages. We don't call LinkedIn's API, and we never post on
your behalf. LinkedIn shares this information each time you sign in with LinkedIn or choose "Sync LinkedIn
profile"; we never refresh it in the background. We keep it, as part of your account, until you disconnect LinkedIn or
delete your account. Disconnecting removes the LinkedIn connection and your LinkedIn photo from your profile; deleting
your account removes it too. You can also ask us to delete your LinkedIn data. [OWNER: LinkedIn sign-in is not switched on yet; keep
this section only once it is enabled.]

### Tickets and payments

When you get a ticket, we keep:
- the attendee's name and email address;
- the ticket type and status;
- the price paid and any VIP discount;
- whether the ticket was checked in at the door.

Each ticket has a secret code (shown as a QR code) that works as your ticket, so please don't share it.

⚑ **Payments.** Online payments are not active yet. Once they are, payments are processed by Stripe on Stripe's own
checkout pages. We never receive or store your full card number. Stripe sends us:
- the payment status;
- the amount, currency and any refunds;
- your email address;
- Stripe reference numbers;
- for VIP subscriptions, the subscription status and renewal date.

[OWNER: confirm which billing details Stripe Checkout is set to collect, e.g. name, billing address.]

### Photos and video at events

We take photos and video at our events. You may appear in them if you attend (see section 11).

### Information collected automatically

- **IP address, for abuse prevention.** When you submit a form, we use your IP address to limit repeated submissions.
  ⚑ This record is deleted automatically after 2 days.
- **Server logs.** Our hosting and database providers (Cloudflare and Supabase) keep technical logs of requests, such as
  IP address, browser type and time, to run and secure their services.
- **Information on your device.** See section 9.

We do not use analytics, advertising pixels or tracking tools.

### Information from others

- From **LinkedIn**, if you choose to sign in with it (see above).
- From **Stripe**, about payments (see above).
- From other members, if a member reports a profile to us. A report contains the reporter, the reported member, the
  reason and any details given.

We don't collect government ID numbers, dates of birth or precise location, and we don't ask for sensitive information
such as health data.

## 3. How we use your information and our legal bases

The legal bases in brackets apply under the GDPR and UK GDPR. [LEGAL: confirm each basis.]

| Purpose | Information used | Legal basis (Europe and the UK) |
|---|---|---|
| Running events: waitlists, tickets, check-in, reminders, changes and cancellations | waitlist and ticket information | Performance of a contract or steps at your request |
| Reviewing pitch applications, investor registrations, partner inquiries and City Partner applications, and replying to you | form answers | Steps at your request before a contract; legitimate interests in selecting presenters and partners |
| Your account and VIP membership, including billing once paid membership is active | account, membership and payment information | Performance of a contract |
| Showing your networking profile to other VIP members | the profile fields you choose to show | Consent: the directory visibility setting, which you can turn off at any time |
| **Smart Connections**: suggesting members to each other based on what you're looking for and can offer, and, only if you turn it on, other members attending the same upcoming Beyond Connections events | profile fields; your tickets for upcoming Beyond Connections events | Consent for event-based matching (the opt-in setting); [LEGAL: consent or legitimate interests for profile-based suggestions]. Suggestions are for networking only and have no legal or similarly significant effect on you. |
| Community safety: reviewing reports, warnings and suspensions. A person always makes the decision, never an automated process | reports and moderation notes | Legitimate interests in a safe community; performance of the membership terms |
| Transactional emails (confirmations, tickets, reminders, payment and membership notices) | name, email, event and order details | Performance of a contract; legitimate interests |
| News about future events, only if you opted in | name, email | Consent |
| Photos and video of our events, posted on our website and social media to show and promote our events | images and recordings of attendees and the venue | US: the ticket terms you accept when you buy a ticket. Europe and the UK: legitimate interests in documenting and promoting our events; you can object (section 11). [LEGAL: confirm] |
| Close-up photos or recordings of a presenter's pitch, only if the presenter gave media consent | images and recordings | Consent |
| Security and abuse prevention | IP address, logs, audit records of staff actions | Legitimate interests in protecting the platform and our users |
| Accounting, tax and legal obligations | payment and invoice records | Legal obligation |

We don't sell your personal information, and we don't share it for targeted (cross-context behavioral) advertising.
[LEGAL: confirm wording under any US state law that applies.]

## 4. Who can see your information

### Our team

- **Administrators** can see the information needed to run the platform. They must sign in with multi-factor
  authentication.
- **City managers** can see only the information for their city:
  - pitch applications and investor registrations for events in their city;
  - partner inquiries filed under their city (not City Partner applications);
  - waitlists and tickets for events in their city.

  They must sign in with multi-factor authentication.
- **Door staff** are assigned to a single event for a limited time and must sign in with multi-factor authentication.
  They can see attendee names and ticket status for that event only, never email addresses.
- **City Partner applicants** get no access to personal information. If an approved City Partner is later given a city
  manager role, the city manager rules above apply.

Actions that change records, such as status changes, role changes and moderation, are recorded in an internal audit log.

### Other VIP members

If you turn on directory visibility, other members who have VIP access, a verified email and have accepted the
Community Guidelines can see:
- your name and headline;
- your photo, if you've chosen to show it;
- your LinkedIn link;
- what you're looking for and what you can help with.

They never see your email address.

### Service providers (processors)

They handle information for us under contract:

| Provider | What they do | Location of processing |
|---|---|---|
| Supabase | Database, accounts and sign-in, file storage, server functions | United States (AWS region US East, Ohio) |
| Cloudflare | Website hosting, content delivery and security | Global network [LEGAL/OWNER: confirm] |
| Resend | Sending our emails | United States (AWS region US East, N. Virginia) |
| Stripe | Payments, once activated | [OWNER: confirm]; Stripe is also an independent controller for some purposes, such as fraud prevention |
| LinkedIn | Optional sign-in, once enabled | LinkedIn is an independent controller of your LinkedIn account |
| Google (YouTube) | Video players embedded on our Media page | Google is responsible for the data it collects through its players (see section 9) |

[OWNER: add any other provider before publishing.]

### Other recipients

- **The public:** photos and video from our events are posted on our website and our social media channels, where
  anyone can see them. The social media platforms (for example Instagram, TikTok, LinkedIn and YouTube) handle that
  content under their own privacy policies. Our channels are the ones linked at the bottom of every page of our
  website.
- **Sponsors and partners** don't receive attendee or member information unless you agree to it.
- We may disclose information if the law requires it, to protect rights and safety, or as part of a sale or
  reorganization of the business (we will tell you if that happens).

## 5. International transfers

We are based in the United States, and our main providers store data in the United States. If you are in Europe or
the UK, your information is transferred to the United States. We rely on:
- [LEGAL/OWNER: for each provider, the EU-US Data Privacy Framework (and UK Extension) where the provider is certified,
  or the European Commission's Standard Contractual Clauses (and UK Addendum) in its data processing agreement];
- for showing your networking profile to members in other countries, your choice to make your profile visible.

You can ask us for a copy of the relevant safeguards (section 8).

## 6. How long we keep information

⚑ **What happens automatically today:**
- IP addresses used for rate limiting are deleted after 2 days.
- The content of sent emails is removed from our email queue 30 days after sending (90 days if sending failed). The
  recipient address and email type stay.
- Payment-provider event logs are deleted after 180 days.

**Other information** is kept until it is no longer needed for the purpose it was collected for, and then deleted or
anonymized. [OWNER/LEGAL: set the periods for each data set. Suggestions to discuss:
- contact messages: 24 months;
- waitlist entries not converted to tickets: 12 months after the event;
- applications and registrations not accepted: 12 months;
- accepted presenters: [ ];
- City Partner applications: [ ];
- tickets, payments and invoices: as required for tax and accounting, e.g. [ ] years;
- consent records: as long as needed to prove consent;
- member reports: [ ].]

⚑ [Before publishing: until these periods are applied by the system (audit gap G4), this section must say that deletion
happens on review or on request, not automatically.]

If you delete your account, see section 7.

## 7. Deleting your account

You can delete your account yourself from your account page. When you do:
- any active VIP subscription is cancelled first, so you aren't charged again;
- your login, profile, VIP membership, networking profile and roles are deleted.

We keep, without the link to your deleted account:
- tickets and payment records, for the event and for accounting;
- invoices, for accounting;
- forms you submitted under the same email (waitlists, applications, messages), until their retention period ends or you
  ask us to delete them;
- records of the consents you gave;
- reports about the community, and a note that an account was deleted.

⚑ [Before publishing: uploaded profile photos must also be deleted with the account (audit gap G6). Until that's fixed,
say that we delete them on request.]

Administrator accounts must have their role removed by another administrator before they can be deleted.

## 8. Your choices and rights

**Choices you can make yourself at any time:**
- Turn directory visibility, your photo, Smart Connections and membership reminder emails on or off in your account.
- Disconnect LinkedIn from your account.
- Update your profile or delete your account.
- Withdraw your consent to news emails. ⚑ [Before sending any marketing email: describe the unsubscribe link (audit gap
  G5). Until it exists, withdrawal is by contacting us.]

**Rights you can ask us about:** to access, correct, delete or receive a copy of your information. Contact us
(section 1); we'll confirm your identity, usually by replying from or to the email address on file, and answer within
[LEGAL: e.g. one month in Europe and the UK; 45 days where a US state law applies].

**Europe and the UK.** You also have the right to:
- restrict processing;
- object to processing based on legitimate interests;
- data portability;
- withdraw consent at any time, without affecting processing that took place before;
- complain to a data protection authority, for example where you live or work, or where you believe a breach of law
  occurred.

[LEGAL/OWNER: name the relevant authority, e.g. the authority of the German federal state concerned, North Macedonia's
Personal Data Protection Agency, the UK Information Commissioner's Office.]

**United States.** [LEGAL: describe any rights under state law that applies at our scale; confirm the status of
Massachusetts consumer-privacy legislation at the effective date.]

We won't treat you differently for exercising your rights.

## 9. Cookies, local storage and embedded content

- **Our own code sets no cookies.** If you sign in, your session is kept in your browser's local storage so you stay
  signed in. It's removed when you sign out. During sign-in, the page you came from is kept in session storage so we
  can return you there.
- **Cloudflare** hosts the site. It doesn't set cookies on our pages in normal use, but it may set a strictly necessary
  security cookie if it needs to check for automated traffic. Cloudflare Web Analytics is not enabled.
- **Spam protection.** If we turn on Cloudflare Turnstile to protect our forms, it runs only on pages with forms.
- **YouTube.** Our Media page embeds videos through YouTube's privacy-enhanced mode (youtube-nocookie.com). The player
  is provided by Google. When the Media page loads, your browser connects to Google's servers (for example youtube-nocookie.com,
  google.com and gstatic.com), and the player may store or read information on your device. [⚑ LEGAL: for visitors in
  Europe this may require consent before loading; see audit gap G7.]
- **No analytics or advertising tracking.** We don't use analytics, advertising cookies or tracking pixels. If that
  changes, we'll update this policy first and ask for consent where the law requires it.

## 10. Emails about upcoming events

We don't send a newsletter. If you tick the box asking for news about future events, we may email you about upcoming
AI Pitch & Beyond events. That box is never required to attend, apply or register. Every such email includes a link to
unsubscribe and our postal address, and you can also unsubscribe by contacting us. Transactional emails are part of the
service and are sent regardless of this choice. They include ticket confirmations, reminders for an event you have a
ticket for, and a notice that tickets are on sale for an event whose waitlist you joined.

⚑ [Reviewer note: the platform doesn't send these announcement emails yet and has no unsubscribe feature (audit gap
G5). Both must exist before the first announcement is sent. They are commercial emails under CAN-SPAM: unsubscribe link,
postal address, opt-outs honored within 10 business days.]

## 11. Event photography and recording

We take photos and video at our events, including of attendees, speakers and presenters. We post them on our website
and our social media channels to show and promote AI Pitch & Beyond. By buying a ticket or attending an event, you
agree that you may appear in these photos and videos. This is part of our ticket terms. [OWNER: add this to the Terms
of Use and show it at checkout; see the reviewer note at the top.]

- **Presenters:** close-up photos or recordings of an individual pitch are used only if the presenter gave media consent
  in their application. It's optional and not a condition of presenting. [OWNER: keep or change; see the reviewer note.]
- **Removal:** if you'd prefer a photo or video of you not to be used, contact us (section 1). We'll remove it from our
  website and our own social media posts. We can't remove copies others have shared.
- **Europe and the UK:** you have the right to object to the use of images of you (section 8). [LEGAL: decide whether an
  on-site way to opt out is needed, e.g. a "no photos" lanyard or sticker at check-in and signage at the venue (audit
  gap G9).]
- **Other attendees:** our Community Guidelines ask everyone to get permission before photographing or recording
  another person.

## 12. Security

We protect information with:
- encrypted connections (HTTPS);
- database access rules that limit each role to the records it needs;
- multi-factor authentication for every team role (administrators, city managers, door staff);
- a private storage area for member photos, shown to members only through short-lived links;
- secret ticket codes;
- audit logs of staff actions.

No system is completely secure.

If a breach affects your personal information, we will notify you and the authorities when and as the law requires.
For example:
- under Massachusetts law (M.G.L. c. 93H), as soon as practicable and without unreasonable delay;
- under the GDPR, the supervisory authority within 72 hours where required, and you without undue delay if there is a
  high risk to you.

[LEGAL: confirm; OWNER: written incident plan, audit gap G8.]

## 13. Children

Our website and events are for adults. You must be 18 or older to use our website and attend our events. We don't
knowingly collect information from anyone under 18. If you believe a child has given us information, contact us and
we'll delete it. [LEGAL: decide whether an age confirmation is needed, audit gap G11.]

## 14. Complaints

If you have a concern, please contact us first (section 1), and we'll try to resolve it. You can also complain to a data
protection authority (section 8) or, in the United States, to your state attorney general.

## 15. Changes to this policy

When we change this policy, we'll update the "Last updated" date at the top. For significant changes, we'll also tell
account holders by email or with a notice on the site before the change takes effect. [OWNER: confirm.]
