// Branded HTML + plain-text email templates. Every dynamic value is HTML-escaped.
// Wording rule: confirm what happened, never promise a ticket, a slot, funding or a partnership.

export interface Rendered { subject: string; text: string; html: string }
type P = Record<string, unknown>;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const s = (v: unknown, max = 200) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
const money = (cents: unknown, cur: unknown = "usd") => new Intl.NumberFormat("en-US",
  { style: "currency", currency: String(cur || "usd").toUpperCase(), minimumFractionDigits: 2 }).format(Number(cents ?? 0) / 100);
// Event block shared by ticket emails: when, where, ticket type.
const eventLines = (p: P) => [
  `When: ${s(p.event_when)}`,
  `Where: ${s(p.venue)}${p.venue_address ? `, ${s(p.venue_address, 300)}` : ""}${p.city ? ` (${s(p.city)})` : ""}`,
];

interface Body { subject: string; heading: string; paragraphs: string[]; cta?: { label: string; path: string } }

const TEMPLATES: Record<string, (p: P) => Body> = {
  waitlist_confirmation: p => ({
    subject: "You're on the AI Pitch & Beyond waitlist",
    heading: `Thanks, ${s(p.name, 80)}. You're on the waitlist.`,
    paragraphs: [
      `You joined the waitlist for ${s(p.event_label)}.`,
      "We'll email you when the date and venue are confirmed and tickets go on sale. Joining the waitlist doesn't reserve a ticket.",
    ],
    cta: { label: "See upcoming events", path: "/events.html" },
  }),
  startup_application_received: p => ({
    subject: `We received your application for ${s(p.startup_name, 80)}`,
    heading: `Thanks, ${s(p.name, 80)}. Your application is in.`,
    paragraphs: [
      `We received the application for ${s(p.startup_name, 120)} (preferred event: ${s(p.event_label)}).`,
      "Our team reviews every application and will email you with an update. Four to five startups present at each AI Pitch Night.",
      "You don't need to pay anything now. If your application is approved, we'll send you the next steps.",
    ],
    cta: { label: "Read the presenter terms", path: "/presenter-terms.html" },
  }),
  investor_interest_received: p => ({
    subject: "We received your investor registration",
    heading: `Thanks, ${s(p.name, 80)}.`,
    paragraphs: [
      `We received your registration as an investor for AI Pitch & Beyond (${s(p.event_label)}).`,
      "Investors attend with a General Admission ticket. Our team will follow up by email.",
    ],
    cta: { label: "See upcoming events", path: "/events.html" },
  }),
  partner_inquiry_received: p => ({
    subject: "Thanks for your partnership inquiry",
    heading: `Thanks, ${s(p.name, 80)}.`,
    paragraphs: [
      `We received your partnership inquiry from ${s(p.company, 160)}.`,
      "Someone from our team will reply by email to talk through what you have in mind.",
    ],
  }),
  // City Partner recruitment: confirms receipt only. Never implies acceptance, a role, pay or equity.
  city_partner_application_received: p => ({
    subject: "We received your City Partner application",
    heading: `Thanks, ${s(p.name, 80)}. Your application is in.`,
    paragraphs: [
      `We received your application to help bring AI Pitch & Beyond to ${s(p.city, 120)}.`,
      "Our team reviews every application personally. If it's a fit for where we are expanding, we'll email you to set up a conversation.",
      "Submitting an application doesn't make you a City Partner, and city launches depend on local partnerships and operational readiness.",
    ],
    cta: { label: "See the 2027 roadmap", path: "/#roadmap" },
  }),
  city_partner_application_admin: p => ({
    subject: `New City Partner application: ${s(p.city, 80)}`,
    heading: "A new City Partner application arrived.",
    paragraphs: [
      `Name: ${s(p.name, 120)}`,
      `City: ${s(p.city, 120)}`,
      `Current role: ${s(p.role, 160)}`,
      `Weekly availability: ${s(p.availability, 60)}`,
      "Review the full application, add notes and set its status in Admin → Partners. Contact details stay in the dashboard.",
    ],
    cta: { label: "Open Admin → Partners", path: "/admin/partners.html#city-partners" },
  }),
};

// ---------- Payments & check-in stage ----------
Object.assign(TEMPLATES, {
  ticket_confirmation: (p: P) => ({
    subject: `Your ticket: ${s(p.event_label)}`,
    heading: `You're going, ${s(p.name, 80)}.`,
    paragraphs: [
      `Here's your ${s(p.ticket_kind, 60).toLowerCase()} ticket for ${s(p.event_label)}.`,
      ...eventLines(p),
      "Open your ticket and show the QR code at the door. The link is your ticket, so don't share it.",
    ],
    cta: { label: "View your ticket", path: s(p.ticket_path, 300) },
  }),
  complimentary_ticket: (p: P) => ({
    subject: `Your complimentary ticket: ${s(p.event_label)}`,
    heading: `You're on the guest list, ${s(p.name, 80)}.`,
    paragraphs: [
      `You've been given a complimentary ticket (${s(p.ticket_kind, 60)}) for ${s(p.event_label)}.`,
      ...eventLines(p),
      "Open your ticket and show the QR code at the door. The link is your ticket, so don't share it.",
    ],
    cta: { label: "View your ticket", path: s(p.ticket_path, 300) },
  }),
  event_reminder: (p: P) => ({
    subject: `Tomorrow: ${s(p.event_label)}`,
    heading: `See you soon, ${s(p.name, 80)}.`,
    paragraphs: [`A reminder that ${s(p.event_label)} is coming up.`, ...eventLines(p),
      "Have your ticket ready on your phone. The QR code is all you need at the door."],
    cta: { label: "View your ticket", path: s(p.ticket_path, 300) },
  }),
  late_payment_refund: (p: P) => ({
    subject: "Your payment has been refunded",
    heading: "Sorry, we couldn't confirm your ticket.",
    paragraphs: [
      p.presenter
        ? `Your presenter payment for ${s(p.event_label)} arrived after the slot could no longer be confirmed.`
        : `Your payment for ${s(p.event_label)} arrived after your seat hold ended, and the event sold out in the meantime.`,
      `We've refunded ${money(p.amount_cents, p.currency)} to your original payment method. Refunds usually appear within 5 to 10 business days.`,
      "No ticket was issued, so there's nothing else you need to do.",
    ],
    cta: p.presenter ? undefined : { label: "Join the waitlist", path: `${s(p.event_path, 300)}#waitlist` },
  }),
  ticket_cancelled: (p: P) => p.reason === "event_cancelled" ? ({
    subject: `Cancelled: ${s(p.event_label)}`,
    heading: "We're sorry: this event has been cancelled.",
    paragraphs: [
      `${s(p.event_label)} (${s(p.event_when)}) won't go ahead, and your ticket is no longer valid.`,
      p.paid ? "We'll refund your ticket to your original payment method. You'll get a confirmation email when the refund is processed."
             : "Your ticket was complimentary, so there's nothing to refund.",
      "We'll let you know about future events.",
    ],
    cta: { label: "See upcoming events", path: "/events.html" },
  }) : ({
    subject: "Your ticket has been refunded",
    heading: "Your refund is on its way.",
    paragraphs: [
      `We've refunded ${money(p.amount_cents, p.currency)} for your ticket to ${s(p.event_label)}. Refunds usually appear within 5 to 10 business days.`,
      "Your ticket has been cancelled and its QR code no longer works.",
    ],
    cta: { label: "See upcoming events", path: "/events.html" },
  }),
  presenter_payment_link: (p: P) => ({
    subject: `You're approved to present ${s(p.startup_name, 80)}`,
    heading: `Congratulations, ${s(p.name, 80)}.`,
    paragraphs: [
      `${s(p.startup_name, 120)} has been approved to present at ${s(p.event_label)}.`,
      ...eventLines(p),
      `To confirm your slot, pay the presenter fee of ${money(p.price_cents, p.currency)} by ${s(p.deadline)}. Your slot is held until then.`,
      "Once you've paid, we'll email your presenter ticket for entry.",
    ],
    cta: { label: "Pay the presenter fee", path: s(p.pay_path, 300) },
  }),
  presenter_payment_reminder: (p: P) => ({
    subject: `Reminder: confirm your presenter slot by ${s(p.deadline, 80)}`,
    heading: `Your slot is still held, ${s(p.name, 80)}.`,
    paragraphs: [
      `The presenter fee for ${s(p.startup_name, 120)} at ${s(p.event_label)} hasn't been paid yet.`,
      `Pay ${money(p.price_cents, p.currency)} by ${s(p.deadline)} to keep your slot. After that, it's released.`,
    ],
    cta: { label: "Pay the presenter fee", path: s(p.pay_path, 300) },
  }),
  waitlist_tickets_on_sale: (p: P) => ({
    subject: `Tickets are on sale: ${s(p.event_label)}`,
    heading: `Tickets are on sale, ${s(p.name, 80)}.`,
    paragraphs: [`You joined the waitlist for ${s(p.event_label)}. Tickets are now available.`, ...eventLines(p),
      "Seats are limited and sold first come, first served."],
    cta: { label: "Get your ticket", path: s(p.event_path, 300) },
  }),
} satisfies Record<string, (p: P) => Body>);

// ---------- VIP Club / Beyond Network ----------
const dash = (p: P) => s(p.dashboard_path, 100) || "/dashboard.html";
Object.assign(TEMPLATES, {
  vip_welcome: (p: P) => ({
    subject: "Welcome to the Beyond Network",
    heading: `Welcome, ${s(p.name, 80)}.`,
    paragraphs: [
      "You're now a member of the AI Pitch & Beyond VIP Club and its private professional network, the Beyond Network.",
      p.access === "complimentary"
        ? `Your membership is complimentary until ${s(p.complimentary_until)}. No credit card needed. After that it's ${money(p.price_cents)}/month if you choose to continue; you'll never be charged without subscribing.`
        : `To browse the network, subscribe for ${money(p.price_cents)}/month from your dashboard.`,
      "Browse members, see what they're looking for and what they can offer, and connect with them on LinkedIn.",
    ],
    cta: { label: "Open your dashboard", path: dash(p) },
  }),
  vip_promo_reminder: (p: P) => ({
    subject: Number(p.days_left) <= 1 ? "Your complimentary VIP membership ends tomorrow" : `Your complimentary VIP membership ends in ${Number(p.days_left)} days`,
    heading: `A reminder, ${s(p.name, 80)}.`,
    paragraphs: [
      `Your complimentary VIP membership ends on ${s(p.complimentary_until)}.`,
      `To keep access to the Beyond Network, subscribe for ${money(p.price_cents)}/month from your dashboard. If you subscribe now, your first charge is on ${s(p.complimentary_until)}. Cancel anytime.`,
      "If you don't subscribe, nothing happens: you won't be charged, and your account stays open.",
    ],
    cta: { label: "Keep my membership", path: dash(p) },
  }),
  vip_subscription_confirmed: (p: P) => ({
    subject: "Your VIP membership subscription is confirmed",
    heading: `Thank you, ${s(p.name, 80)}.`,
    paragraphs: [
      p.trialing
        ? `Your subscription is set up. Your membership stays complimentary until ${s(p.complimentary_until)}; the first charge of ${money(p.price_cents)} is on that date, then monthly.`
        : `Your subscription of ${money(p.price_cents)}/month is active.`,
      "You can update your card, see invoices or cancel anytime from your dashboard (Manage subscription).",
    ],
    cta: { label: "Open your dashboard", path: dash(p) },
  }),
  vip_membership_expired: (p: P) => ({
    subject: "Your complimentary VIP membership has ended",
    heading: `Thanks for being part of the network, ${s(p.name, 80)}.`,
    paragraphs: [
      `The complimentary period ended on ${s(p.complimentary_until)}, so your access to the Beyond Network directory is paused.`,
      `You can rejoin anytime for ${money(p.price_cents)}/month. Your account and networking profile are still there.`,
    ],
    cta: { label: "Subscribe", path: dash(p) },
  }),
  vip_cancellation_confirmed: (p: P) => ({
    subject: "Your VIP membership subscription has been cancelled",
    heading: "Your cancellation is confirmed.",
    paragraphs: [
      p.ends === "period_end" && p.period_end
        ? `You won't be charged again. You keep access until ${s(p.period_end)}.`
        : p.access === "complimentary"
          ? `You won't be charged. Your membership remains complimentary until ${s(p.complimentary_until)}.`
          : "You won't be charged again, and your access to the Beyond Network directory has ended.",
      "You can subscribe again anytime from your dashboard.",
    ],
    cta: { label: "Open your dashboard", path: dash(p) },
  }),
  vip_payment_failed: (p: P) => ({
    subject: "We couldn't process your VIP membership payment",
    heading: `Please update your payment method, ${s(p.name, 80)}.`,
    paragraphs: [
      `Your ${money(p.price_cents)} membership payment didn't go through. Stripe will retry automatically over the next few days.`,
      "Update your card from your dashboard (Manage subscription) to keep access. Your access continues for 7 days after the end of your paid month while the payment is retried; if it still fails, your access ends until you pay or subscribe again.",
    ],
    cta: { label: "Manage subscription", path: dash(p) },
  }),
  vip_member_warning: (p: P) => ({
    subject: "A note about your Beyond Network membership",
    heading: `Hi ${s(p.name, 80)},`,
    paragraphs: [
      "We received a report about activity connected to your Beyond Network profile. After reviewing it, we're asking you to follow our community guidelines:",
      s(p.note, 500),
      "Beyond Network is built on trust, collaboration and meaningful professional connections. Further violations may result in membership suspension or termination. If you think this is a mistake, reply to this email.",
    ],
    cta: { label: "Read the community guidelines", path: "/community-guidelines.html" },
  }),
} satisfies Record<string, (p: P) => Body>);

// ---------- Contact confirmations and team notifications (migration 36) ----------
// The confirmation never repeats the message (the form can't be used to send text to someone else's inbox).
// Team emails carry a short summary only: contact details and message text stay in the admin dashboard.
const CONTACT_TOPIC_LABEL: Record<string, string> = {
  general: "General question", events: "Events and tickets", pitching: "Pitching", investors: "Investors", vip: "VIP Club",
  partnerships: "Partnerships and sponsorship", media: "Media and press", accessibility: "Accessibility",
  privacy: "Privacy and my data", other: "Something else",
};
const REPORT_REASON_LABEL: Record<string, string> = { spam: "Spam", harassment: "Harassment", fake: "Fake profile", other: "Other" };
const topicLabel = (v: unknown) => CONTACT_TOPIC_LABEL[String(v)] ?? s(v, 60);

const TEAM: Record<string, (p: P) => { subject: string; heading: string; lines: string[]; path: string; where: string }> = {
  startup_application: p => ({
    subject: `New pitch application: ${s(p.startup_name, 80)}`, heading: "A new pitch application arrived.",
    lines: [`Startup: ${s(p.startup_name, 120)}`, `Founder: ${s(p.name, 120)}`, `Event: ${s(p.event_label, 160)}`],
    path: "/admin/index.html", where: "Admin → Startup applications",
  }),
  investor_interest: p => ({
    subject: "New investor registration", heading: "A new investor registration arrived.",
    lines: [`Name: ${s(p.name, 120)}`, `Event: ${s(p.event_label, 160)}`],
    path: "/admin/index.html", where: "Admin → Investor interest",
  }),
  partner_inquiry: p => ({
    subject: `New partner inquiry: ${s(p.company, 80)}`, heading: "A new partnership inquiry arrived.",
    lines: [`Name: ${s(p.name, 120)}`, `Company: ${s(p.company, 160)}`, `Interest: ${s(p.interest, 80).replace(/_/g, " ")}`],
    path: "/admin/index.html", where: "Admin → Partner inquiries",
  }),
  contact_message: p => ({
    subject: `New contact message: ${topicLabel(p.topic)}`, heading: "A new contact message arrived.",
    lines: [`From: ${s(p.name, 120)}`, `Topic: ${topicLabel(p.topic)}`],
    path: "/admin/index.html", where: "Admin → Contact messages",
  }),
  member_report: p => ({
    subject: "New member report", heading: "A member was reported in the Beyond Network.",
    lines: [`Reason: ${REPORT_REASON_LABEL[String(p.reason)] ?? s(p.reason, 40)}`],
    path: "/admin/vip.html", where: "Admin → VIP (Reports)",
  }),
};

Object.assign(TEMPLATES, {
  contact_message_received: (p: P) => ({
    subject: "We received your message",
    heading: `Thanks, ${s(p.name, 80)}.`,
    paragraphs: [
      `We received your message about "${topicLabel(p.topic)}". Someone from our team will reply to this email address.`,
      "You don't need to send it again. If you have more to add, reply to this email.",
    ],
  }),
  team_new_submission: (p: P) => {
    const k = TEAM[String(p.kind)];
    if (!k) throw new Error(`Unknown team notification: ${String(p.kind)}`);
    const t = k(p);
    return {
      subject: t.subject, heading: t.heading,
      paragraphs: [...t.lines, `Contact details and the full submission are in ${t.where}.`],
      cta: { label: `Open ${t.where.split(" (")[0]}`, path: t.path },
    };
  },
} satisfies Record<string, (p: P) => Body>);

// ---------- Affiliate Program (migration 37) ----------
// Affiliates never receive buyers' names, emails or payment details.
const AFF_PORTAL = "/affiliate.html";
Object.assign(TEMPLATES, {
  affiliate_activated: (p: P) => ({
    subject: "Your AI Pitch & Beyond affiliate account is active",
    heading: `Welcome to the Affiliate Program, ${s(p.name, 80)}.`,
    paragraphs: [
      "Your affiliate account is active. Open your Affiliate Portal to copy your referral links, create links for events, cities and campaigns, and follow your results.",
      `You earn ${money(p.ga_rate_cents)} for each General Admission ticket and ${money(p.presenter_rate_cents)} for each presenter ticket paid through your links. Complimentary tickets, VIP memberships and refunded tickets don't earn commission.`,
      "When you share a link, say that you earn a commission, as the Affiliate Program Terms require.",
    ],
    cta: { label: "Open the Affiliate Portal", path: AFF_PORTAL },
  }),
  affiliate_commission_earned: (p: P) => ({
    subject: `You earned ${money(p.amount_cents, p.currency)} in commission`,
    heading: "A ticket was bought through your link.",
    paragraphs: [
      `${s(p.ticket_kind, 60)} for ${s(p.event_label)}${p.city ? ` (${s(p.city, 80)})` : ""}: ${money(p.amount_cents, p.currency)} commission.`,
      "The commission is pending until the event has taken place and the refund period has passed. If the ticket is refunded or cancelled, the commission is reversed.",
      "You can turn off these emails in your Affiliate Portal.",
    ],
    cta: { label: "Open the Affiliate Portal", path: AFF_PORTAL },
  }),
  affiliate_commissions_available: (p: P) => ({
    subject: `${money(p.amount_cents, p.currency)} in commission is now available`,
    heading: `Good news, ${s(p.name, 80)}.`,
    paragraphs: [
      `${Number(p.count) === 1 ? "One commission" : `${Number(p.count)} commissions`} totalling ${money(p.amount_cents, p.currency)} ${Number(p.count) === 1 ? "is" : "are"} now available for payout.`,
      "Payouts are made by our team outside the platform. You'll get an email when a payout is recorded.",
      "You can turn off these emails in your Affiliate Portal.",
    ],
    cta: { label: "See your earnings", path: AFF_PORTAL },
  }),
  affiliate_payout_recorded: (p: P) => ({
    subject: `Payout of ${money(p.amount_cents, p.currency)} recorded`,
    heading: `Your payout is on its way, ${s(p.name, 80)}.`,
    paragraphs: [
      `We recorded a payout of ${money(p.amount_cents, p.currency)} on ${s(p.paid_on, 40)} (reference ${s(p.reference, 120)}).`,
      "Depending on the payment method, it can take a few business days to arrive. If it doesn't, reply to this email with the reference.",
    ],
    cta: { label: "See your payout history", path: AFF_PORTAL },
  }),
  affiliate_status_changed: (p: P) => ({
    subject: p.status === "suspended" ? "Your affiliate account has been suspended" : "Your affiliate account has been closed",
    heading: `Hi ${s(p.name, 80)},`,
    paragraphs: [
      p.status === "suspended"
        ? "Your affiliate account has been suspended. While it's suspended, your links don't earn commission and you can't create new ones."
        : "Your affiliate account has been closed. Your links no longer earn commission.",
      "Commissions you already earned stay in your history and are handled under the Affiliate Program Terms. If you think this is a mistake, reply to this email.",
    ],
    cta: { label: "Read the Affiliate Program Terms", path: "/affiliate-terms.html" },
  }),
} satisfies Record<string, (p: P) => Body>);

// ---------- European Managing Partner (migration 39) ----------
// Sent to the partner when a shared cost waits for their approval, and to the super administrator who submitted it
// when it is approved or rejected. Amounts, the cost's own description and the event name only: no attendee details.
const COST_CATEGORY: Record<string, string> = { venue: "Venue rental", av_production: "Audio, video and production",
  catering: "Catering", marketing: "Marketing", printing: "Printing", travel: "Travel", staff: "Staff",
  city_partner: "City partner pay", insurance: "Insurance", software: "Software", other: "Other" };
Object.assign(TEMPLATES, {
  partner_cost_pending: (p: P) => ({
    subject: `A cost of ${money(p.amount_cents, p.currency)} is waiting for your approval`,
    heading: `Hi ${s(p.name, 80)},`,
    paragraphs: [
      `AI Pitch & Beyond submitted a shared cost for your approval: ${money(p.amount_cents, p.currency)} for ${COST_CATEGORY[String(p.category)] ?? "Other"} (${s(p.description, 300)}).`,
      `Event: ${s(p.event)}.`,
      "Shared costs only count toward the 50/50 split after you approve them. Open your partner dashboard to see the receipt and approve or reject the cost.",
    ],
    cta: { label: "Review costs to approve", path: "/partner.html" },
  }),
  partner_cost_decided: (p: P) => ({
    subject: p.decision === "approved" ? `Cost approved: ${money(p.amount_cents, p.currency)}` : `Cost rejected: ${money(p.amount_cents, p.currency)}`,
    heading: p.decision === "approved" ? "The partner approved a cost." : "The partner rejected a cost.",
    paragraphs: [
      `${s(p.partner, 120)} ${p.decision === "approved" ? "approved" : "rejected"} the cost of ${money(p.amount_cents, p.currency)} (${s(p.description, 300)}) for ${s(p.event)}.`,
      ...(p.decision === "approved"
        ? ["It now counts toward the event's distributable profit. If its event was already paid out, it is added to the partner's next payout as an adjustment."]
        : [`Reason: ${s(p.reason, 500)}`, "A rejected cost never counts toward the split. You can edit it and submit it again."]),
    ],
    cta: { label: "Open partner costs", path: "/admin/partner-finance.html" },
  }),
  // Welcome on assignment. Deliberately never mentions an end date (owner decision); the start date only if it's later.
  partner_assigned: (p: P) => {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(String(p.starts_on)) ? String(p.starts_on) : "";
    const later = start && start > new Date().toISOString().slice(0, 10);
    const when = later ? ` Your access starts on ${new Date(start + "T12:00:00Z").toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}.` : "";
    return {
      subject: "You're now an AI Pitch & Beyond European Managing Partner",
      heading: `Hi ${s(p.name, 80)},`,
      paragraphs: [
        `AI Pitch & Beyond has given you access to the partner dashboard as a European Managing Partner.${when}`,
        "To open it, sign in with your usual account. The first time, you'll be asked to set up an authenticator app (such as Google Authenticator or 1Password); you'll need its 6-digit code every time you sign in.",
        "Your dashboard shows the events at the locations assigned to you and the figures the team has shared with you. If you can approve costs, they'll appear there too.",
      ],
      cta: { label: "Open your partner dashboard", path: "/partner.html" },
    };
  },
} satisfies Record<string, (p: P) => Body>);

// ---------- Operations (Phase A) ----------
// Sent only to the address an administrator set in Admin → Operations. Issue texts are written by ops_health()
// and contain counts and job names only, never customer details.
Object.assign(TEMPLATES, {
  ops_alert: (p: P) => {
    const issues = (Array.isArray(p.issues) ? p.issues : []) as P[];
    const critical = issues.filter(i => i.level === "error").length;
    return {
      subject: `Operations: ${issues.length} item${issues.length === 1 ? "" : "s"} need${issues.length === 1 ? "s" : ""} attention${critical ? " (action needed)" : ""}`,
      heading: "The hourly operations check found something to look at.",
      paragraphs: [
        ...issues.slice(0, 20).map(i => `${i.level === "error" ? "Action needed" : "Warning"}: ${s(i.text, 300)}`),
        "You'll get this email at most once a day for the same set of issues. Nothing was changed automatically.",
      ],
      cta: { label: "Open Admin → Operations", path: "/admin/operations.html" },
    };
  },
} satisfies Record<string, (p: P) => Body>);

// Why the recipient is getting the email (footer). Forms were the only source when the footer was written.
export function footerReason(template: string): string {
  if (template === "ops_alert") return "You're receiving this because this address is set for operations alerts in the admin dashboard.";
  if (template.startsWith("vip_")) return "You're receiving this because you're a member of the Beyond Network.";
  if (/^(ticket_|complimentary_|event_reminder|late_payment|presenter_)/.test(template)) {
    return "You're receiving this because of a ticket or presenter booking made with this email address.";
  }
  if (template === "city_partner_application_admin") return "You're receiving this because this address receives City Partner notifications.";
  if (template.startsWith("affiliate_")) return "You're receiving this because you have an AI Pitch & Beyond affiliate account.";
  if (template === "partner_cost_pending") return "You're receiving this because you're an AI Pitch & Beyond managing partner with cost approval access.";
  if (template === "partner_assigned") return "You're receiving this because AI Pitch & Beyond assigned you as a managing partner.";
  if (template === "partner_cost_decided") return "You're receiving this because you submitted this cost for partner approval.";
  if (template === "team_new_submission") return "You're receiving this because this address is set for team notifications in the admin dashboard.";
  return "You're receiving this because you submitted a form on our website.";
}

export const TEMPLATE_NAMES = Object.keys(TEMPLATES);

export function renderEmail(template: string, payload: P, siteUrl: string): Rendered {
  const t = TEMPLATES[template];
  if (!t) throw new Error(`Unknown email template: ${template}`);
  const b = t(payload ?? {});
  const base = siteUrl.replace(/\/+$/, "");
  const ctaUrl = b.cta ? base + b.cta.path : "";

  const text = [
    b.heading, "", ...b.paragraphs.flatMap(p => [p, ""]),
    ...(b.cta ? [`${b.cta.label}: ${ctaUrl}`, ""] : []),
    "—", "AI Pitch & Beyond", "More than an event. A network of opportunities.", base, footerReason(template),
  ].join("\n");

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><title>${esc(b.subject)}</title></head>
<body style="margin:0;padding:0;background:#0A0A0A;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0A0A0A;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#1A1A1A;border:1px solid #292929;border-radius:10px;">
<tr><td style="padding:28px 32px;border-bottom:2px dashed #292929;font:600 20px Georgia,serif;color:#FFFFFF;">
AI Pitch <span style="color:#D4AF37;">&amp;</span> Beyond</td></tr>
<tr><td style="padding:28px 32px;font:16px/1.6 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#B3B3B3;">
<h1 style="margin:0 0 16px;font:600 24px/1.25 Georgia,serif;color:#FFFFFF;">${esc(b.heading)}</h1>
${b.paragraphs.map(p => `<p style="margin:0 0 16px;">${esc(p)}</p>`).join("\n")}
${b.cta ? `<p style="margin:24px 0 8px;"><a href="${esc(ctaUrl)}" style="display:inline-block;background:#D4AF37;color:#0A0A0A;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:6px;">${esc(b.cta.label)}</a></p>` : ""}
</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #292929;font:13px/1.5 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#B3B3B3;">
More than an event. A network of opportunities.<br>
<a href="${esc(base)}" style="color:#D4AF37;">${esc(base.replace(/^https?:\/\//, ""))}</a> · Appleton, Wisconsin<br>
${esc(footerReason(template))}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject: b.subject, text, html };
}
