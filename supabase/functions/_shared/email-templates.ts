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
    subject: "We received your investor interest",
    heading: `Thanks, ${s(p.name, 80)}.`,
    paragraphs: [
      `We received your interest in attending AI Pitch & Beyond (${s(p.event_label)}) on behalf of ${s(p.organization, 160)}.`,
      "Our team will review it and follow up by email. Complimentary admission for investors is subject to approval.",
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
    "—", "AI Pitch & Beyond", "More than an event. A network of opportunities.", base,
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
<a href="${esc(base)}" style="color:#D4AF37;">${esc(base.replace(/^https?:\/\//, ""))}</a> · Boston, Massachusetts<br>
You're receiving this because you submitted a form on our website.</td></tr>
</table></td></tr></table></body></html>`;

  return { subject: b.subject, text, html };
}
