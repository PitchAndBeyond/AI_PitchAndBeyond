// Event detail: event.html?e=<slug>. Shows the ticket card, description, "What to Expect" and the waitlist.
// No schedules or times: the agenda is internal, and date/time/venue appear only once an admin publishes them.
import { getEvent } from "./data.js";
import { ticketCard, vipViewer } from "./event-card.js";
import { mountWaitlist } from "./waitlist.js";
import { mountForm } from "./forms.js";
import { esc, monthLabel } from "./util.js";
import { DEFAULT_WHAT_TO_EXPECT, SITE } from "../../config/site.config.js";

const slug = new URLSearchParams(location.search).get("e") || "";
const [ev, viewer] = await Promise.all([getEvent(slug), vipViewer()]);
const main = document.getElementById("event");

function setMeta(title, description){
  document.title = `${title} — ${SITE.brand}`;
  document.querySelector('meta[name="description"]')?.setAttribute("content", description);
  document.querySelector('meta[property="og:title"]')?.setAttribute("content", title);
  document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
  const url = `${SITE.siteUrl}/event.html?e=${encodeURIComponent(slug)}`;
  document.querySelector('link[rel="canonical"]')?.setAttribute("href", url);
  document.querySelector('meta[property="og:url"]')?.setAttribute("content", url);
}

// "What to Expect" text: blank lines separate paragraphs, lines starting with "- " are list items. Escaped.
export function expectHtml(text){
  return String(text || "").trim().split(/\n\s*\n/).map(block => {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    return lines.every(l => l.startsWith("- "))
      ? `<ul class="expect">${lines.map(l => `<li>${esc(l.slice(2))}</li>`).join("")}</ul>`
      : `<p>${esc(lines.join(" "))}</p>`;
  }).join("");
}

// Event structured data only when the date and venue are confirmed AND published (spec §30: never invent them).
function structuredData(e){
  if (!e.logistics_published || !e.starts_at || !e.venue_name) return;
  const s = document.createElement("script");
  s.type = "application/ld+json";
  s.textContent = JSON.stringify({
    "@context":"https://schema.org", "@type":"Event", name:`${e.event_type}: ${e.theme}`,
    startDate:e.starts_at, ...(e.ends_at ? { endDate:e.ends_at } : {}),
    eventStatus: e.status === "cancelled" ? "https://schema.org/EventCancelled" : "https://schema.org/EventScheduled",
    eventAttendanceMode:"https://schema.org/OfflineEventAttendanceMode",
    location:{ "@type":"Place", name:e.venue_name, address:e.city_name },
    organizer:{ "@type":"Organization", name:SITE.brand, url:SITE.siteUrl }
  });
  document.head.append(s);
}

if (!ev) {
  setMeta("Event not found", "This event isn't on the calendar.");
  main.innerHTML = `<section class="hero hero--page"><div class="wrap">
    <h1>Event not found</h1>
    <p class="lede">This event isn't on the calendar, or the link is incomplete.</p>
    <div class="actions"><a class="btn btn--primary" href="events.html">See all events</a></div></div></section>`;
} else {
  const label = `${ev.event_type}: ${ev.theme}`;
  setMeta(label, `${ev.event_type} in ${ev.city_name}, ${monthLabel(ev.planned_month)}. ${ev.logistics_published && ev.starts_at ? "" : "Exact date, time and venue to be announced. "}Join the waitlist.`);
  structuredData(ev);
  const expect = ev.what_to_expect || DEFAULT_WHAT_TO_EXPECT[ev.event_type] || "";
  const closed = ["completed","cancelled"].includes(ev.status) || ev.sales_state === "closed";
  const isPitch = ev.event_type === "AI Pitch Night";
  main.innerHTML = `
  <section class="hero hero--page"><div class="wrap">
    <p class="muted"><a href="events.html">All events</a></p>
    ${ticketCard(ev, { h: 1, buy: true, viewer })}
  </div></section>
  ${ev.description ? `<section class="section--tight"><div class="wrap prose"><p class="lede">${esc(ev.description)}</p></div></section>` : ""}
  ${expect ? `<section class="section" aria-labelledby="expect-h"><div class="wrap prose">
    <h2 id="expect-h">What to Expect</h2>
    ${expectHtml(expect)}
  </div></section>` : ""}
  ${isPitch ? `<section class="section"><div class="wrap">
    <h2>Presenting startups</h2>
    <p class="muted">To be announced. Presenters are confirmed after review, and only confirmed startups are listed here.</p>
    <div class="actions"><a class="btn btn--ghost" href="pitch.html">Apply to pitch</a><a class="btn btn--ghost" href="investors.html">Register investor interest</a></div>
  </div></section>` : ""}
  ${closed ? "" : `<section class="section" id="waitlist"><div class="wrap">
    <h2>Join the waitlist</h2>
    <p class="muted">${ev.sales_state === "sold_out" ? "This event is sold out. We'll email you if seats open up." : ev.sales_state === "on_sale" ? "Not ready to buy? Join the waitlist for updates about this event." : "Be first to hear when the date and venue are confirmed and tickets go on sale."}</p>
    <p class="muted">Already bought a ticket? <a href="ticket.html">Resend my ticket</a></p>
    ${document.getElementById("waitlist-template").innerHTML}
  </div></section>`}`;
  mountForm(document.querySelector("form.buy"));
  if (!closed) mountWaitlist(document.getElementById("waitlist-form"), ev.slug);
}
