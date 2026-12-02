import { listEvents, nextEvent } from "./data.js";
import { ticketCard, vipViewer } from "./event-card.js";
import { mountWaitlist } from "./waitlist.js";
import { esc, monthLabel, STATUS_LABEL } from "./util.js";

const [events, next, viewer] = await Promise.all([listEvents(), nextEvent(), vipViewer()]);
if (next) document.getElementById("next-event").innerHTML = ticketCard(next, { viewer });
const cal = document.getElementById("calendar");
function render(filter){
  const shown = events.filter(e => filter === "all" || e.event_type === filter);
  const byMonth = Map.groupBy ? Map.groupBy(shown, e => e.planned_month.slice(0,7))
    : shown.reduce((m,e)=>{const k=e.planned_month.slice(0,7);(m.get(k)||m.set(k,[]).get(k)).push(e);return m;}, new Map());
  cal.innerHTML = [...byMonth].map(([m, list]) => `<section class="cal-month"><h3>${esc(monthLabel(m))}</h3><div class="cal-items">
    ${list.map(e => `<div class="cal-item"><a href="event.html?e=${encodeURIComponent(e.slug)}"><span class="kind">${esc(e.event_type)}</span><strong>${esc(e.theme)}</strong></a>
      <span class="status${e.status==="planned"?" status--planned":""}">${esc(STATUS_LABEL[e.status]||e.status)}</span></div>`).join("")}
  </div></section>`).join("") || `<p class="muted">No events match this filter yet.</p>`;
}
document.querySelectorAll(".chip").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".chip").forEach(x => x.setAttribute("aria-pressed", x === b));
  render(b.dataset.f);
}));
render("all");
mountWaitlist(document.getElementById("waitlist-form"), next?.slug);
