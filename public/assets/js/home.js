import { nextEvent } from "./data.js";
import { ticketCard, vipViewer } from "./event-card.js";
import { mountWaitlist } from "./waitlist.js";
import { fillOfferText } from "./vip-common.js";
import { mountRoadmap } from "./roadmap.js";
fillOfferText();
const [ev, viewer] = await Promise.all([nextEvent(), vipViewer()]);
document.getElementById("next-event").innerHTML = ev ? ticketCard(ev, { viewer })
  : `<p class="muted">New dates are coming soon. Join the waitlist below to hear first.</p>`;
mountWaitlist(document.getElementById("waitlist-form"), ev?.slug);
// Expansion roadmap: last on the page, never ahead of events (it must not hold up the event card above).
mountRoadmap(document.getElementById("roadmap")).catch(e => console.warn("roadmap", e));
