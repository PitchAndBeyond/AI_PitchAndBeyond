// Shared by the partner dashboard and the two admin partner pages. Labels and formatting only: every figure, every
// permission and every access decision comes from the database (migration 39).
import { esc } from "./util.js";

// Data groups an admin switches on per partner (same keys as partner_permissions). All off until an admin turns them on.
export const GROUPS = [
  { key: "tickets_sold", label: "Tickets sold", note: "Number of paid and presenter tickets per event." },
  { key: "gross_sales_refunds", label: "Gross sales and refunds", note: "Ticket sales before deductions, refunds and chargebacks." },
  { key: "event_revenue", label: "Event revenue", note: "Ticket sales after refunds and chargebacks. Never VIP payments." },
  { key: "processing_fees", label: "Processing fees", note: "The actual Stripe fee per payment, in the event's currency." },
  { key: "vat", label: "VAT", note: "VAT rate and amount (ticket prices include VAT)." },
  { key: "cost_details", label: "Cost details", note: "Each cost line, its receipt and status." },
  { key: "profit_split", label: "Distributable profit and the 50/50 split", note: "Shared expenses, profit or loss, and each half." },
  { key: "sponsorships", label: "Sponsorships", note: "Sponsorships the partner secured and their shares." },
  { key: "payouts", label: "Payouts", note: "Payout amounts, due dates, status and adjustment lines." },
  { key: "cost_approvals", label: "Cost approvals", note: "Approve or reject shared costs. The partner's only write action. Needs Cost details." },
];

// Figure columns in display order. A key that isn't in the server's answer isn't shown at all.
export const FIGURES = [
  { key: "tickets_sold", label: "Tickets sold", kind: "count" },
  { key: "gross_sales_cents", label: "Gross sales" },
  { key: "refunds_cents", label: "Refunds" },
  { key: "chargebacks_cents", label: "Chargebacks" },
  { key: "revenue_cents", label: "Event revenue" },
  { key: "processing_fees_cents", label: "Processing fees" },
  { key: "vat_rate_bp", label: "VAT rate", kind: "rate" },
  { key: "vat_cents", label: "VAT" },
  { key: "approved_shared_costs_cents", label: "Approved shared costs" },
  { key: "sponsorships_cents", label: "Sponsorships" },
  { key: "shared_expenses_cents", label: "Shared expenses" },
  { key: "distributable_profit_cents", label: "Distributable profit" },
  { key: "partner_share_cents", label: "Partner share (50%)" },
  { key: "hq_share_cents", label: "HQ share (50%)" },
];

export const COST_CATEGORIES = { venue: "Venue rental", av_production: "Audio, video and production", catering: "Catering",
  marketing: "Marketing", printing: "Printing", travel: "Travel", staff: "Staff", city_partner: "City partner pay",
  insurance: "Insurance", software: "Software", other: "Other" };
export const COST_STATUS = { draft: "Draft", pending: "Pending approval", approved: "Approved", rejected: "Rejected", recorded: "Recorded (individual)" };
export const PAYOUT_STATUS = { scheduled: "Scheduled", paid: "Paid", carried_forward: "Carried to the next payout" };
export const PARTNER_STATE = { active: "Active", scheduled: "Starts later", ended: "Ended", revoked: "Revoked" };
export const LINE_TYPE = { event_share: "Event share", revenue_adjustment: "Refund, fee or VAT adjustment", cost_adjustment: "Cost adjustment",
  sponsorship_adjustment: "Sponsorship adjustment", regional_cost: "Regional cost", regional_sponsorship: "Regional sponsorship",
  carried_balance: "Carried balance" };

export const cash = (cents, cur) => cents == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency",
  currency: String(cur || "usd").toUpperCase(), minimumFractionDigits: 2 }).format(Number(cents) / 100);
export const rate = bp => bp == null ? "Not set" : `${(Number(bp) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
export const fmt = (f, v, cur) => f.kind === "count" ? String(v ?? 0) : f.kind === "rate" ? rate(v) : cash(v, cur);
export const day = d => d ? new Date(String(d).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" }) : "";
export const monthOf = d => d ? new Date(String(d).slice(0, 7) + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "";
export const tag = (status, text) => `<span class="ep-tag" data-status="${esc(status)}">${esc(text)}</span>`;
// Columns present in at least one row (the server leaves out switched-off groups).
export const presentFigures = rows => FIGURES.filter(f => rows.some(r => r && Object.prototype.hasOwnProperty.call(r, f.key)));
// Download a receipt through a short-lived signed URL (the bucket is private; the storage policy decides).
export async function openReceipt(c, path){
  const { data, error } = await c.storage.from("partner-receipts").createSignedUrl(path, 60);
  if (error || !data?.signedUrl) throw new Error("The receipt couldn't be opened.");
  window.open(data.signedUrl, "_blank", "noopener");
}
