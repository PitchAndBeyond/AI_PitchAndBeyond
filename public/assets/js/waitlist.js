// Waitlist form (homepage, events, event detail). Uses the shared form handling in forms.js.
import { mountForm } from "./forms.js";

export function mountWaitlist(form, preselectSlug){
  if (!form) return;
  form.dataset.fn = "join-waitlist";
  form.dataset.success = "You're on the waitlist. We'll email you when tickets go on sale. Joining the waitlist doesn't reserve a ticket.";
  const sel = form.querySelector("[name=event_slug]");
  if (sel && !sel.dataset.events) sel.dataset.events = "upcoming";
  return mountForm(form, { preselect: preselectSlug });
}
