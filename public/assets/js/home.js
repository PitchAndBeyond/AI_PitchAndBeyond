import { nextEvent } from "./data.js";
import { ticketCard } from "./event-card.js";
import { mountWaitlist } from "./waitlist.js";
import { fillOfferText } from "./vip-common.js";
fillOfferText();
const ev = await nextEvent();
document.getElementById("next-event").innerHTML = ev ? ticketCard(ev)
  : `<p class="muted">New dates are coming soon. Join the waitlist below to hear first.</p>`;
mountWaitlist(document.getElementById("waitlist-form"), ev?.slug);
