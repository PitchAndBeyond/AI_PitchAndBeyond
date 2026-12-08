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
// The section is hidden until its data loads, so a visitor arriving from "2027 Vision" (index.html#roadmap) is
// taken there once it's shown.
mountRoadmap(document.getElementById("roadmap"))
  .then(() => { if (location.hash === "#roadmap") document.getElementById("roadmap")?.scrollIntoView(); })
  .catch(e => console.warn("roadmap", e));
