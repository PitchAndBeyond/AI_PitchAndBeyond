import { esc, money, eventWhen, monthLabel, STATUS_LABEL } from "./util.js";
// Renders the ticket-stub card for one event. Ticket buttons appear ONLY when the backend says registration is open.
export function ticketCard(ev){
  const when = eventWhen(ev);
  const open = ev.registration_status === "open";
  const ga = (ev.ticket_types||[]).find(t => /general/i.test(t.name));
  const facts = [
    ["Month", monthLabel(ev.planned_month)], ["Day", when.date], ["Time", ev.time_label || "TBD"],
    ["Venue", ev.venue_name || "TBD"], ["City", ev.city_name]
  ];
  const stats = ev.event_type === "AI Pitch Night"
    ? `<p class="muted" style="margin:0">${esc(ev.startup_slots||"4–5")} startups · ${ev.expected_attendance||40}+ expected attendees · 3-hour experience</p>` : "";
  const ctas = open
    ? `<a class="btn btn--primary" href="event.html?e=${encodeURIComponent(ev.slug)}">Get your ticket</a>
       <a class="btn btn--ghost" href="pitch.html">Apply to pitch</a>
       <a class="btn btn--ghost" href="investors.html">Investor registration</a>`
    : `<a class="btn btn--primary" href="#waitlist">Join the waitlist</a>
       <a class="btn btn--ghost" href="pitch.html">Apply to pitch</a>
       <a class="btn btn--ghost" href="investors.html">Investor interest</a>`;
  const priceBlock = ga ? `<div><div class="price">${money(ga.price_cents)}</div>
      <div class="price-note">Founding Season price</div>
      ${ga.planned_standard_cents ? `<div class="price-note">Planned standard price: ${money(ga.planned_standard_cents)}</div>` : ""}</div>` : "";
  return `<article class="ticket" aria-labelledby="ev-title">
    <div class="ticket__main">
      <p class="ticket__type">${esc(ev.event_type)} <span class="status${ev.status==="planned"?" status--planned":""}">${esc(STATUS_LABEL[ev.status]||ev.status)}</span></p>
      <h2 id="ev-title" class="ticket__theme">${esc(ev.theme)}</h2>
      <dl class="facts">${facts.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      ${stats}
      <div class="actions">${ctas}</div>
    </div>
    <div class="ticket__stub">${priceBlock}
      <p class="price-note" style="margin:0">${open ? "Tickets available now." : "Tickets go on sale once the date and venue are confirmed."}</p>
    </div></article>`;
}
