// One event: seats, collected revenue, sales readiness + open/close, waitlist email, details form,
// attendees (CSV, resend), complimentary tickets, door staff, cancel. All actions are database functions
// that re-check admin + MFA and write audit_logs; this page only displays results.
import { callFunction } from "./supabase.js";
import { $, downloadCsv, esc, guard, label, say, usd, when } from "./admin-common.js";

const slug = new URLSearchParams(location.search).get("e") || "";
const c = await guard("admin", `admin/event.html?e=${slug}`);
let ev, attendees = [];

// A datetime-local value is wall-clock time in the event's timezone (Boston). Convert it to a UTC instant.
export function zonedToUtc(local, tz){
  const asUtc = new Date(local + ":00Z");
  const wall = new Date(asUtc.toLocaleString("sv-SE", { timeZone: tz }).replace(" ", "T") + "Z");
  return new Date(asUtc.getTime() - (wall.getTime() - asUtc.getTime())).toISOString();
}
const localInput = v => v ? new Date(v).toLocaleString("sv-SE", { timeZone: ev.timezone }).slice(0, 16).replace(" ", "T") : "";
// "X sold" with no limit, "X of Y sold" with a capacity.
export const soldLabel = (sold, capacity) => capacity == null ? `${sold} sold` : `${sold} of ${capacity} sold`;
const formMsg = (form, kind, text) => { const m = form.querySelector(".form-msg"); m.dataset.kind = kind; m.textContent = text; m.hidden = false; };
const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } finally { btn.disabled = false; } };

async function loadEvent(){
  const { data, error } = await c.from("events").select("*").eq("slug", slug).maybeSingle();
  if (error || !data) { say("error", "Event not found."); return false; }
  ev = data;
  $("ev-title").textContent = `${ev.event_type}: ${ev.theme}`;
  $("x-theme").textContent = ev.theme;
  $("ev-links").innerHTML = `<a class="btn btn--ghost" href="../event.html?e=${encodeURIComponent(ev.slug)}">View public page</a>
    <a class="btn btn--ghost" href="check-in.html?e=${encodeURIComponent(ev.slug)}">Open check-in</a>`;
  return true;
}

async function renderOverview(){
  const { data: o, error } = await c.rpc("admin_event_overview", { p_event: ev.id });
  if (error) { say("error", error.message); return; }
  const sold = o.sold_paid + o.sold_presenter + o.sold_comp;
  const available = o.capacity == null ? "No limit" : Math.max(o.capacity - o.seats_taken, 0);
  $("stats").innerHTML = [
    ["Sold", soldLabel(sold, o.capacity), `${o.sold_paid} paid · ${o.sold_presenter} presenter · ${o.sold_comp} complimentary`],
    ["Presenter seats held", o.presenter_held, "Approved, awaiting payment"],
    ["Held in checkout", o.checkout_held, "Released if not paid"],
    ["Available", available, o.capacity == null ? "No capacity set" : "Capacity minus sold and held"],
    ["Checked in", o.checked_in, `of ${sold}`],
    ["Waitlist", o.waitlist, `${o.waitlist_not_emailed} not yet emailed`],
  ].map(([k, v, s]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}<small>${esc(s)}</small></dd></div>`).join("");
  const r = o.revenue;
  $("revenue").innerHTML = [["Collected", usd(r.gross_cents), `${r.payments} payments`], ["Refunded", usd(r.refunded_cents), ""],
    ["Stripe fees", usd(r.fee_cents), r.payments_missing_fee ? `${r.payments_missing_fee} payment(s) without a reported fee yet` : ""],
    ["Net collected", usd(r.net_cents), "Collected − refunds − fees"]]
    .map(([k, v, s]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}<small>${esc(s)}</small></dd></div>`).join("");

  const ALL = ["Date and start time not set", "Venue not set", "Venue permission for paid events not confirmed",
    "Date, time and venue not published", "No general admission ticket type with a price"];
  const missing = o.missing || [];
  const done = { "Date and start time not set": "Date and start time set", "Venue not set": "Venue set",
    "Venue permission for paid events not confirmed": "Venue permission confirmed",
    "Date, time and venue not published": "Date, time and venue published",
    "No general admission ticket type with a price": "General admission ticket type ready" };
  const open = o.registration_status === "open";
  $("readiness").innerHTML = open ? `<p><span class="status">Tickets on sale</span> ${o.sales_state === "sold_out" ? '<span class="status">Sold out</span>' : ""}</p>`
    : `<p class="muted">Ticket sales open only when every item is ticked:</p>
      <ul class="checklist">${ALL.map(m => `<li class="${missing.includes(m) ? "" : "done"}">${esc(missing.includes(m) ? m : done[m])}</li>`).join("")}
      ${missing.filter(m => !ALL.includes(m)).map(m => `<li>${esc(m)}</li>`).join("")}</ul>`;
  $("sales-actions").innerHTML = o.status === "cancelled" ? `<p class="muted">This event is cancelled.</p>` : open
    ? `<div class="actions">${o.waitlist_not_emailed ? `<button class="btn btn--primary" id="email-waitlist">Email the waitlist (${o.waitlist_not_emailed})</button>` : `<p class="muted">Everyone on the waitlist has been emailed.</p>`}
       <button class="btn btn--ghost" id="close-sales">Close ticket sales</button></div>
       <p class="form-msg" id="sales-msg" role="status" aria-live="polite" hidden></p>`
    : `<button class="btn btn--primary" id="open-sales"${missing.length ? " disabled" : ""}>Open ticket sales</button>
       ${missing.length ? `<p class="muted">Complete the checklist first.</p>` : ""}
       <p class="form-msg" id="sales-msg" role="status" aria-live="polite" hidden></p>`;
  const act = (id, fn, ok) => $(id)?.addEventListener("click", e => busy(e.target, async () => {
    const { data, error } = await fn();
    const m = $("sales-msg"); m.hidden = false; m.dataset.kind = error ? "error" : "ok"; m.textContent = error ? error.message : ok(data);
    if (!error) setTimeout(renderOverview, 1200);
  }));
  act("open-sales", () => c.rpc("admin_open_sales", { p_event: ev.id }),
    () => "Ticket sales are open. You can now email the waitlist (each person is emailed once).");
  act("close-sales", () => c.rpc("admin_close_sales", { p_event: ev.id }), () => "Ticket sales are closed.");
  act("email-waitlist", () => c.rpc("admin_email_waitlist", { p_event: ev.id }), n => `Emailed ${n} people on the waitlist.`);
}

// Stripe Tax performance location for the venue (created by the admin-tax-location Edge Function).
const CATEGORY = { venue: "Venue", catering: "Catering", av_equipment: "AV equipment", marketing: "Marketing", staff: "Staff",
  travel: "Travel", insurance: "Insurance", other: "Other" };
async function renderFinance(){
  const { data: f, error } = await c.rpc("admin_event_finance", { p_event: ev.id });
  if (error || !f) { $("finance").innerHTML = ""; $("finance-notes").textContent = error ? error.message : "Event finances aren't available."; $("expenses").innerHTML = ""; return; }
  $("finance").innerHTML = [
    ["Ticket revenue", usd(f.ticket_revenue_cents), `${f.paid_tickets} paid tickets · after refunds and sales tax`],
    ["Affiliate-generated revenue", usd(f.affiliate_revenue_cents), "Already included in ticket revenue"],
    ["Affiliate commissions", usd(f.affiliate_commission_cents), "Not reversed"],
    ["Payment processing fees", usd(f.stripe_fees_cents), "Stripe"],
    ["Other event expenses", usd(f.other_expenses_cents), `${f.expenses.length} entries`],
    ["Net event profit", usd(f.net_before_partner_shares_cents), "Before partner shares"],
  ].map(([k, v, s]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}<small>${esc(s)}</small></dd></div>`).join("");
  const notes = [`Collected ${usd(f.gross_collected_cents)}, refunded ${usd(f.refunded_cents)}, sales tax ${usd(f.sales_tax_cents)}.`];
  if (f.payments_without_tax_record) notes.push(`${f.payments_without_tax_record} payment(s) have no sales tax record (paid before tax was recorded); their tax is still inside ticket revenue.`);
  if (f.payments_without_fee_record) notes.push(`${f.payments_without_fee_record} payment(s) have no Stripe fee reported yet.`);
  $("finance-notes").textContent = notes.join(" ");
  $("expenses").innerHTML = f.expenses.length ? `<table class="data"><thead><tr><th scope="col">Date</th><th scope="col">Category</th>
    <th scope="col">Description</th><th scope="col">Amount</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${
    f.expenses.map(x => `<tr><td>${esc(x.incurred_on || "")}</td><td>${esc(CATEGORY[x.category] || x.category)}</td><td>${esc(x.description)}</td>
      <td>${esc(usd(x.amount_cents))}</td><td><button class="btn btn--ghost btn--small" type="button" data-expense="${esc(x.id)}">Delete expense</button></td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No expenses entered.</p>`;
}

function renderTaxLocation(){
  const el = $("taxloc-state"); if (!el) return;
  const a = ev.stripe_tax_location_address;
  el.innerHTML = ev.stripe_tax_location_id
    ? `Created: <code>${esc(ev.stripe_tax_location_id)}</code> for ${esc([a?.line1, a?.line2, a?.city, [a?.state, a?.postal_code].filter(Boolean).join(" "), a?.country].filter(Boolean).join(", "))}${ev.stripe_tax_location_livemode ? "" : " (Stripe test mode)"}.`
    : "Not created yet. Ticket sales can't open until it is.";
  const f = $("taxloc-form");
  if (a) for (const k of ["line1", "line2", "city", "state", "postal_code", "country"]) f[k].value = a[k] || (k === "country" ? "US" : "");
}

async function fillDetails(){
  const f = $("details-form");
  f.starts.value = localInput(ev.starts_at); f.ends.value = localInput(ev.ends_at);
  f.venue_name.value = ev.venue_name || ""; f.venue_address.value = ev.venue_address || "";
  f.venue_ok.checked = ev.venue_commercial_ok; f.capacity.value = ev.capacity ?? "";
  // The ticket sales end lives on the general ticket type. Shown here so saving the form keeps it (an empty field clears it).
  const { data } = await c.from("ticket_types").select("sales_end").eq("event_id", ev.id).eq("kind", "general").maybeSingle();
  f.sales_end.value = localInput(data?.sales_end);
}

// Payments still owed back to buyers after a cancellation (until Stripe's refund is recorded by the webhook).
async function renderRefundsDue(){
  const box = $("refunds-due");
  if (!box || ev.status !== "cancelled") return;
  const { data, error } = await c.rpc("admin_refunds_due", { p_event: ev.id });
  if (error) { box.innerHTML = `<p class="form-msg" data-kind="error">${esc(error.message)}</p>`; return; }
  box.innerHTML = data?.length ? `<h3>Refunds still to make</h3>
    <p class="muted">Refund each one in the Stripe dashboard (Payments → search the payment ID → Refund). A payment leaves this list once Stripe reports the refund.</p>
    <div class="table-wrap"><table class="data"><caption class="sr-only">Refunds still to make</caption><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Amount due</th><th scope="col">Stripe payment ID</th></tr></thead>
    <tbody>${data.map(t => `<tr><td>${esc(t.attendee_name || "")}</td><td>${esc(t.email || "")}</td><td>${esc(usd(t.amount_due_cents))}</td><td><code>${esc(t.stripe_payment_intent_id || "")}</code></td></tr>`).join("")}</tbody></table></div>`
    : `<p class="muted">Every payment for this event has been refunded.</p>`;
}

// Publication of the confirmed date, time and venue (the public view masks them until this is on).
function renderLogistics(){
  const published = !!ev.logistics_published, ready = ev.starts_at && ev.venue_name;
  $("logistics-state").innerHTML = published
    ? `<span class="status">Published</span> The public site shows the date, time and venue.`
    : `<span class="status status--planned">Not published</span> ${ready ? "Details are saved but private." : "Set the confirmed date, start time and venue above first."}`;
  const b = $("logistics-btn");
  b.textContent = published ? "Unpublish date, time and venue" : "Publish date, time and venue";
  b.className = `btn ${published ? "btn--ghost" : "btn--primary"}`;
  b.disabled = !published && !ready;
}

async function loadAgenda(){
  const { data } = await c.from("event_agenda_items").select("position,time_label,title").eq("event_id", ev.id).order("position");
  $("agenda-form").items.value = (data || []).map(a => a.time_label ? `${a.time_label} | ${a.title}` : a.title).join("\n");
}

async function renderAttendees(){
  const { data, error } = await c.rpc("admin_event_attendees", { p_event: ev.id });
  if (error) { $("attendees").innerHTML = `<p class="admin-empty">${esc(error.message)}</p>`; return; }
  attendees = data; drawAttendees();
}
function drawAttendees(){
  const q = $("att-q").value.trim().toLowerCase();
  const list = attendees.filter(a => !q || a.attendee_name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q));
  $("att-summary").textContent = `${list.length} of ${attendees.length} tickets shown.`;
  $("attendees").innerHTML = list.length ? `<table class="data"><caption class="sr-only">Attendees</caption>
    <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Ticket type</th><th scope="col">Status</th><th scope="col">Checked in</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${list.map(a => `<tr><td>${esc(a.attendee_name)}</td><td>${esc(a.email)}</td><td>${esc(a.ticket_kind)}</td>
      <td>${esc(label(a.status))}</td><td>${a.checked_in_at ? esc(when(a.checked_in_at, ev.timezone)) : "—"}</td>
      <td>${a.status === "valid" ? `<button class="btn btn--ghost btn--small" data-resend="${esc(a.ticket_id)}">Resend ticket<span class="sr-only"> to ${esc(a.attendee_name)}</span></button>` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No tickets yet.</p>`;
}

// Ticket prices: read the event's ticket types (admins only, RLS) and save through admin_update_ticket_prices(),
// which validates and audits. Dollars in the form, integer cents in the database.
export const toCents = v => { const s = String(v ?? "").trim(); if (!s) return null; const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
const dollars = cents => cents == null ? "" : (cents / 100).toFixed(cents % 100 ? 2 : 0);
async function renderPrices(){
  const { data, error } = await c.from("ticket_types").select("id,name,kind,price_cents,vip_price_cents").eq("event_id", ev.id).order("price_cents", { ascending: false });
  const box = $("prices");
  if (error) { box.innerHTML = `<p class="form-msg" data-kind="error">${esc(error.message)}</p>`; return; }
  box.innerHTML = data.length ? `<div class="table-wrap"><table class="data"><caption class="sr-only">Ticket prices</caption><thead><tr><th scope="col">Ticket type</th><th scope="col">Standard price ($)</th><th scope="col">VIP price ($)</th><th scope="col"><span class="sr-only">Save</span></th></tr></thead><tbody>
    ${data.map(t => `<tr data-type="${esc(t.id)}"><th scope="row">${esc(t.name)}</th>
      <td><input class="price-input" name="price" type="number" min="0" max="1000" step="0.01" inputmode="decimal" value="${esc(dollars(t.price_cents))}" aria-label="Standard price for ${esc(t.name)}"></td>
      <td><input class="price-input" name="vip" type="number" min="0" max="1000" step="0.01" inputmode="decimal" value="${esc(dollars(t.vip_price_cents))}" aria-label="VIP price for ${esc(t.name)}"></td>
      <td><button class="btn btn--ghost btn--small" type="button" data-save-price>Save<span class="sr-only"> ${esc(t.name)} prices</span></button></td></tr>`).join("")}
    </tbody></table></div>` : `<p class="admin-empty">No ticket types for this event yet.</p>`;
}

async function renderStaff(){
  const { data, error } = await c.rpc("admin_list_event_staff", { p_event: ev.id });
  if (error) { $("staff").innerHTML = `<p class="admin-empty">${esc(error.message)}</p>`; return; }
  $("staff").innerHTML = data.length ? `<table class="data"><caption class="sr-only">Door staff</caption>
    <thead><tr><th scope="col">Email</th><th scope="col">Access expires</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${data.map(s => `<tr><td>${esc(s.email)}</td><td>${esc(when(s.expires_at, ev.timezone))}</td><td>${s.active ? "Active" : "Expired"}</td>
      <td><button class="btn btn--ghost btn--small" data-revoke="${esc(s.role_id)}">Remove access<span class="sr-only"> for ${esc(s.email)}</span></button></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No door staff yet.</p>`;
}

if (c && await loadEvent()) {
  $("admin-status").hidden = true; $("app").hidden = false;
  await fillDetails(); renderLogistics(); loadAgenda(); renderRefundsDue();
  $("theme-form").theme.value = ev.theme || "";
  $("theme-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    busy(f.querySelector("button"), async () => {
      const { error } = await c.rpc("admin_set_event_theme", { p_event: ev.id, p_theme: f.theme.value });
      formMsg(f, error ? "error" : "ok", error ? error.message : "Saved. The calendar and event page show the new theme.");
      if (!error) await loadEvent();
    });
  });
  renderPrices();
  $("prices").addEventListener("click", e => {
    const b = e.target.closest("[data-save-price]"); if (!b) return;
    const row = b.closest("tr"), m = $("prices-msg");
    const price = toCents(row.querySelector('[name="price"]').value), vip = toCents(row.querySelector('[name="vip"]').value);
    const fail = text => { m.hidden = false; m.dataset.kind = "error"; m.textContent = text; };
    if (price == null || Number.isNaN(price)) return fail("Enter a standard price (0 or more).");
    if (Number.isNaN(vip)) return fail("The VIP price must be a number, or blank for none.");
    if (vip != null && (vip < 50 || vip > price)) return fail("The VIP price must be at least $0.50 and no higher than the standard price, or blank for none.");
    busy(b, async () => {
      const { error } = await c.rpc("admin_update_ticket_prices", { p_type: row.dataset.type, p_price_cents: price, p_vip_price_cents: vip });
      m.hidden = false; m.dataset.kind = error ? "error" : "ok";
      m.textContent = error ? error.message : `Saved ${row.querySelector("th").textContent} prices. New checkouts use them now.`;
    });
  });
  $("content-form").description.value = ev.description || ""; $("content-form").what_to_expect.value = ev.what_to_expect || "";
  $("logistics-btn").addEventListener("click", e => busy(e.target, async () => {
    const publish = !ev.logistics_published;
    if (publish && !confirm("Publish this date, time and venue on the public site? Only do this once they're confirmed.")) return;
    const { error } = await c.rpc("admin_set_event_logistics_published", { p_event: ev.id, p_published: publish });
    const m = $("logistics-msg"); m.hidden = false; m.dataset.kind = error ? "error" : "ok";
    m.textContent = error ? error.message : publish ? "Published. The event page now shows the date, time and venue." : "Unpublished. The public site shows month and city only.";
    if (!error) { await loadEvent(); renderLogistics(); await renderOverview(); }
  }));
  $("content-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    busy(f.querySelector("button"), async () => {
      const { error } = await c.rpc("admin_update_event_content", { p_event: ev.id, p_description: f.description.value, p_what_to_expect: f.what_to_expect.value });
      formMsg(f, error ? "error" : "ok", error ? error.message : "Saved. The public event page shows it now.");
    });
  });
  $("agenda-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    const items = f.items.value.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
      const i = l.indexOf("|");
      return i < 0 ? { time_label: "", title: l } : { time_label: l.slice(0, i).trim(), title: l.slice(i + 1).trim() };
    });
    busy(f.querySelector("button"), async () => {
      const { data, error } = await c.rpc("admin_set_event_agenda", { p_event: ev.id, p_items: items });
      formMsg(f, error ? "error" : "ok", error ? error.message : `Saved ${data} internal agenda item${data === 1 ? "" : "s"}.`);
    });
  });
  $("vip-exclusive").checked = !!ev.vip_exclusive;
  $("vip-exclusive").addEventListener("change", async e => {
    const { error } = await c.rpc("admin_set_event_vip_exclusive", { p_event: ev.id, p_exclusive: e.target.checked });
    const m = $("vip-msg"); m.hidden = false; m.dataset.kind = error ? "error" : "ok";
    m.textContent = error ? error.message : (e.target.checked ? "Marked as a VIP networking event." : "No longer marked as VIP-only.");
    if (error) e.target.checked = !e.target.checked;
  });
  await Promise.all([renderOverview(), renderAttendees(), renderStaff()]);
  renderFinance();
  $("expense-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    busy(f.querySelector("button"), async () => {
      const { error } = await c.rpc("admin_add_event_expense", { p_event: ev.id, p_category: f.category.value,
        p_description: f.description.value.trim(), p_amount_cents: Math.round(Number(f.amount.value) * 100), p_incurred_on: f.incurred_on.value || null });
      if (error) return formMsg(f, "error", error.message);
      formMsg(f, "ok", "Expense added."); f.reset(); await renderFinance();
    });
  });
  $("expenses").addEventListener("click", e => { const b = e.target.closest("button[data-expense]"); if (!b) return;
    if (!confirm("Delete this expense? This is recorded in the audit log.")) return;
    busy(b, async () => {
      const { error } = await c.rpc("admin_delete_event_expense", { p_expense: b.dataset.expense });
      say(error ? "error" : "ok", error ? error.message : "Expense deleted.");
      await renderFinance();
    });
  });

  $("details-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    busy(f.querySelector("button"), async () => {
      const { data, error } = await c.rpc("admin_update_event_details", { p_event: ev.id, p_starts: f.starts.value || null,
        p_ends: f.ends.value || null, p_venue_name: f.venue_name.value, p_venue_address: f.venue_address.value,
        p_venue_ok: f.venue_ok.checked, p_capacity: f.capacity.value ? Number(f.capacity.value) : null, p_sales_end: f.sales_end.value || null });
      if (error) return formMsg(f, "error", error.message);
      formMsg(f, "ok", data.missing.length ? `Saved. Still needed before sales can open: ${data.missing.join("; ")}.` : "Saved. Everything needed to open ticket sales is in place.");
      await loadEvent(); renderLogistics(); await renderOverview();
    });
  });

  renderTaxLocation();
  $("taxloc-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    busy(f.querySelector("button"), async () => {
      try {
        const r = await callFunction("admin-tax-location", { event_id: ev.id, line1: f.line1.value, line2: f.line2.value,
          city: f.city.value, state: f.state.value, postal_code: f.postal_code.value, country: f.country.value });
        formMsg(f, "ok", `Stripe Tax location ${r.location_id} saved for this event.`);
        await loadEvent(); renderTaxLocation(); await renderOverview();
      } catch (err) { formMsg(f, "error", err.message); }
    });
  });

  $("att-q").addEventListener("input", drawAttendees);
  $("att-csv").addEventListener("click", () => downloadCsv(`attendees-${ev.slug}.csv`,
    ["Name", "Email", "Ticket type", "Source", "Status", "Checked in", "Ticket issued", "Paid (USD)"],
    attendees.map(a => [a.attendee_name, a.email, a.ticket_kind, label(a.source), label(a.status),
      a.checked_in_at ? when(a.checked_in_at, ev.timezone) : "", when(a.created_at, ev.timezone), a.paid_cents == null ? "" : (a.paid_cents / 100).toFixed(2)])));
  $("attendees").addEventListener("click", e => { const b = e.target.closest("button[data-resend]"); if (!b) return;
    busy(b, async () => {
      const { error } = await c.rpc("admin_resend_ticket", { p_ticket: b.dataset.resend });
      say(error ? "error" : "ok", error ? error.message : "Ticket email queued. It usually arrives within two minutes.");
    });
  });

  $("comp-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    busy(f.querySelector("button"), async () => {
      const { error } = await c.rpc("admin_issue_comp_ticket", { p_event: ev.id, p_name: f.name.value, p_email: f.email.value, p_kind: f.kind.value });
      if (error) return formMsg(f, "error", error.message);
      formMsg(f, "ok", `Complimentary ticket sent to ${f.email.value}.`); f.reset();
      await Promise.all([renderOverview(), renderAttendees()]);
    });
  });

  $("staff-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    busy(f.querySelector("button"), async () => {
      const expires = f.expires.value ? zonedToUtc(f.expires.value, ev.timezone) : null;
      try {
        const r = await callFunction("admin-invite-staff", { email: f.email.value, event_id: ev.id, expires_at: expires });
        formMsg(f, "ok", `${r.invited ? "Invitation sent. " : ""}${f.email.value} can check people in until ${when(r.expires_at, ev.timezone)}.`);
        f.reset(); await renderStaff();
      } catch (err) { formMsg(f, "error", err.message); }
    });
  });
  $("staff").addEventListener("click", e => { const b = e.target.closest("button[data-revoke]"); if (!b) return;
    busy(b, async () => {
      const { error } = await c.rpc("admin_revoke_event_staff", { p_role: b.dataset.revoke });
      say(error ? "error" : "ok", error ? error.message : "Check-in access removed.");
      await renderStaff();
    });
  });

  $("cancel-form").addEventListener("submit", e => { e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    busy(f.querySelector("button"), async () => {
      const { data, error } = await c.rpc("admin_cancel_event", { p_event: ev.id, p_confirm: f.confirm.value });
      if (error) return formMsg(f, "error", error.message);
      formMsg(f, "ok", "Event cancelled. Every ticket holder is being emailed.");
      $("refund-list").innerHTML = data.length ? `<h3>Refund these in the Stripe dashboard</h3>
        <p class="muted">Stripe → Payments → search the payment ID → Refund. Each refund is recorded here automatically.</p>
        <div class="table-wrap"><table class="data"><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Amount</th><th scope="col">Stripe payment ID</th></tr></thead>
        <tbody>${data.map(t => `<tr><td>${esc(t.attendee_name)}</td><td>${esc(t.email)}</td><td>${esc(usd(t.amount_cents))}</td><td><code>${esc(t.stripe_payment_intent_id || "")}</code></td></tr>`).join("")}</tbody></table></div>`
        : `<p class="muted">No paid tickets to refund.</p>`;
      await Promise.all([loadEvent(), renderOverview(), renderAttendees()]);
    });
  });
}
