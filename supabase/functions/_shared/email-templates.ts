// Branded HTML + plain-text email templates. Every dynamic value is HTML-escaped.
// Wording rule: confirm what happened, never promise a ticket, a slot, funding or a partnership.

export interface Rendered { subject: string; text: string; html: string }
type P = Record<string, unknown>;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const s = (v: unknown, max = 200) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);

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
