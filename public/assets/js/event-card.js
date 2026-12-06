import { attendanceLabel, esc, money, eventWhen, monthLabel, STATUS_LABEL } from "./util.js";
import { getClient, getSession, isConfigured } from "./supabase.js";
// Renders the ticket-stub card for one event. "Get your ticket" appears ONLY when the database says the
// event is on sale (sales_state, computed server-side from registration status, capacity and sales window).
// opts.buy: render the checkout button itself (event page); otherwise link to the event page.
const SALES_PILL = { on_sale: "Tickets on sale", sold_out: "Sold out", closed: "Sales closed" };
const VIP_ACCESS = ["complimentary", "active", "canceling", "past_due"];

// Who is looking, ONLY to choose the wording next to the VIP price. The price charged is decided by the server
// (create-checkout → apply_vip_price) from the signed-in member's verified token; nothing here can change it.
// "signed_out" | "member" (signed in, no VIP access) | "unverified" (VIP, email not verified) | "vip"
export async function vipViewer(){
  if (!isConfigured()) return "signed_out";
  const session = await getSession().catch(() => null);
  if (!session) return "signed_out";
  const { data } = await (await getClient()).rpc("my_vip").catch(() => ({ data: null }));
  if (!VIP_ACCESS.includes(data?.access)) return "member";
  return session.user?.email_confirmed_at ? "vip" : "unverified";
}

function vipLine(ev, ga, viewer){
  const vip = ga.vip_price_cents;
  if (vip == null || !(vip < ga.price_cents)) return "";
  const next = `event.html?e=${encodeURIComponent(ev.slug)}`;
  const cta = {
    vip: `<p class="price-note m0">Applied automatically at checkout, for your own admission.</p>`,
    unverified: `<p class="price-note m0">Verify your email to unlock it. <a href="dashboard.html">My account</a></p>`,
    member: `<p class="price-note m0"><a href="vip.html#join">Join the VIP Club</a> to unlock it.</p>`,
    signed_out: `<p class="price-note m0"><a href="login.html?next=${esc(encodeURIComponent(next))}">Sign in to unlock your VIP price</a></p>`,
  }[viewer] || "";
  return `<div class="vip-price-line${viewer === "vip" ? " vip-price-line--yours" : ""}">
      <div class="price price--vip">${money(vip)}</div>
      <div class="price-note">${viewer === "vip" ? "Your VIP price" : "VIP member price"}</div>${cta}</div>`;
}

export function ticketCard(ev, { h = 2, buy = false, viewer = "signed_out" } = {}){
  const when = eventWhen(ev);
  const state = ev.sales_state || "waitlist";
  const types = ev.ticket_types || [];
  const ga = types.find(t => t.kind === "general" && t.state === "on_sale") || types.find(t => t.kind === "general" || /general/i.test(t.name));
  // Date, time and venue only once an admin has confirmed and published them (the database masks them until then).
  const city = ev.city_short || String(ev.city_name || "").split(",")[0];
  const confirmed = Boolean(ev.logistics_published && ev.starts_at);
  const time = ev.time_label || (ev.starts_at ? new Date(ev.starts_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ev.timezone || "America/New_York" }) : "");
  const logistics = confirmed
    ? `<dl class="facts">${[["Date", when.date], ["Time", time], ["Venue", ev.venue_name], ["City", ev.city_name]]
        .filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`
    : `<p class="ticket__when">${esc(monthLabel(ev.planned_month))} · ${esc(city)}</p>
       <p class="muted m0">Exact date, time and venue to be announced.</p>`;
  const stats = ev.event_type === "AI Pitch Night"
    ? `<p class="muted m0">${esc(ev.startup_slots||"4–5")} startups · ${esc(attendanceLabel(ev.expected_attendance ?? 40))}</p>` : "";
  // Beyond Connections has no pitches, so no "Apply to pitch" there.
  const extra = ev.event_type === "AI Pitch Night" ? `<a class="btn btn--ghost" href="pitch.html">Apply to pitch</a>
       <a class="btn btn--ghost" href="investors.html">${state === "on_sale" ? "Investor registration" : "Investor interest"}</a>` : "";
  let primary;
  if (state === "on_sale" && ga && buy) {
    primary = `<form class="buy" data-fn="create-checkout" data-success="Taking you to secure checkout…" novalidate>
        <input type="hidden" name="event_slug" value="${esc(ev.slug)}"><input type="hidden" name="ticket_type_id" value="${esc(ga.id)}">
        <div class="hp" aria-hidden="true"><label>Leave blank<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <button class="btn btn--primary" type="submit">Get your ticket</button>
        <p class="buy__note">Photos and video are taken at this event and posted on our website and social media. By getting a ticket, you agree that you may appear in them. <a href="privacy.html">Privacy Policy</a></p>
        <p class="form-msg" role="status" aria-live="polite" hidden></p></form>`;
  } else if (state === "on_sale") {
    primary = `<a class="btn btn--primary" href="event.html?e=${encodeURIComponent(ev.slug)}#tickets">Get your ticket</a>`;
  } else if (state === "closed") {
    primary = "";
  } else {
    primary = `<a class="btn btn--primary" href="${buy ? "" : `event.html?e=${encodeURIComponent(ev.slug)}`}#waitlist">Join the waitlist</a>`;
  }
  const note = {
    on_sale: "Tickets available now. One ticket per checkout.",
    sold_out: "Sold out. Join the waitlist and we'll email you if seats open up.",
    closed: ev.status === "cancelled" ? "This event has been cancelled." : "Ticket sales for this event have closed.",
  }[state] || "Tickets go on sale once the date and venue are confirmed.";
  const founding = String(ev.planned_month) < "2027-04-01";
  // Presentation only: Pitch Night prices after the Founding Season aren't announced until tickets go on sale. The
  // price in the database (and what checkout charges) is unchanged; once on sale, the real price is always shown.
  const announced = founding || state === "on_sale" || ev.event_type !== "AI Pitch Night";
  const vipLabel = ga && announced ? vipLine(ev, ga, viewer) : "";
  const priceBlock = !ga ? "" : announced ? `<div><div class="price">${money(ga.price_cents)}</div>
      <div class="price-note">${founding ? "Founding Season price" : vipLabel ? "Standard price" : "Ticket price"}</div></div>
      ${vipLabel}` : `<div class="price-note">Ticket prices to be announced</div>`;
  const pill = SALES_PILL[state] || STATUS_LABEL[ev.status] || ev.status;
  return `<article class="ticket" aria-labelledby="ev-title" id="tickets">
    <div class="ticket__main">
      <p class="ticket__type">${esc(ev.event_type)}${ev.vip_exclusive ? ' <span class="status">VIP members</span>' : ""} <span class="status${ev.status==="planned" && state==="waitlist"?" status--planned":""}">${esc(pill)}</span></p>
      <h${h} id="ev-title" class="ticket__theme">${esc(ev.theme)}</h${h}>
      ${logistics}
      ${stats}
      <div class="actions">${primary}${extra}</div>
    </div>
    <div class="ticket__stub">${priceBlock}
      <p class="price-note m0">${esc(note)}</p>
    </div></article>`;
}
