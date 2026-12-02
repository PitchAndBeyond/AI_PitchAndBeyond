import { nextEvent } from "./data.js";
import { ticketCard, vipViewer } from "./event-card.js";
import { mountWaitlist } from "./waitlist.js";
import { fillOfferText } from "./vip-common.js";
fillOfferText();
const [ev, viewer] = await Promise.all([nextEvent(), vipViewer()]);
document.getElementById("next-event").innerHTML = ev ? ticketCard(ev, { viewer })
  : `<p class="muted">New dates are coming soon. Join the waitlist below to hear first.</p>`;
mountWaitlist(document.getElementById("waitlist-form"), ev?.slug);
