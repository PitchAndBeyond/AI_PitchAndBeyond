// Events list for admins: sales state, sold vs capacity, presenter holds, collected net revenue.
import { $, esc, eventLabel, guard, label, usd } from "./admin-common.js";

const c = await guard("admin", "admin/events.html");
if (c) {
  const { data, error } = await c.rpc("admin_event_list");
  if (error) { $("admin-status").textContent = error.message; }
  else {
    $("admin-status").hidden = true; $("app").hidden = false;
    $("table").innerHTML = `<table class="data"><caption class="sr-only">Events</caption>
      <thead><tr><th scope="col">Event</th><th scope="col">Date</th><th scope="col">Ticket sales</th><th scope="col">Sold</th>
        <th scope="col">Presenter seats held</th><th scope="col">Net collected</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${data.map(e => `<tr>
        <td>${esc(eventLabel(e))}</td>
        <td>${e.starts_at ? esc(new Date(e.starts_at).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "America/New_York" })) : "TBD"}</td>
        <td>${esc(e.status === "cancelled" ? "Cancelled" : label(e.sales_state === "waitlist" ? "Waitlist only" : e.sales_state))}</td>
        <td>${e.capacity == null ? `${e.sold} sold` : `${e.sold} of ${e.capacity} sold`}</td>
        <td>${e.presenter_held}</td>
        <td>${esc(usd(e.net_cents))}</td>
        <td><a href="event.html?e=${encodeURIComponent(e.slug)}">Manage<span class="sr-only"> ${esc(e.theme)}</span></a></td></tr>`).join("")}</tbody></table>`;
  }
}
