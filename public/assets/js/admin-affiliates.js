// Admin → Affiliates. Every call is re-checked in the database: is_admin() (with MFA) for everything, and
// is_super_admin() for assigning/revoking the affiliate role and changing commission rates. The browser only hides
// controls a regular admin can't use; it never decides amounts, balances or permissions.
import { $, downloadCsv, esc, guard, label, say, usd, when } from "./admin-common.js";
import { SITE } from "../../config/site.config.js";

const c = await guard("admin", "admin/affiliates.html");
const PAGE = 100;
const STATUS = { pending: "Pending", available: "Available", paid: "Paid", reversed: "Reversed",
  active: "Active", suspended: "Suspended", deactivated: "Deactivated" };
const FLAG = { self_referral: "Self-referral", inactive_affiliate: "Sale on an inactive account", click_burst: "Many visits from one network",
  chargeback: "Chargeback", manual: "Manual" };
const tag = s => `<span class="aff-tag" data-status="${esc(s)}">${esc(STATUS[s] || label(s))}</span>`;
const stat = (k, v, s = "") => `<div><dt>${esc(k)}</dt><dd>${esc(v)}${s ? `<small>${esc(s)}</small>` : ""}</dd></div>`;
const dollars = cents => cents == null ? "" : (cents / 100).toFixed(2);
const toCents = v => Math.round(Number(v) * 100);
const formMsg = (form, kind, text) => { const m = form.querySelector(".form-msg"); m.dataset.kind = kind; m.textContent = text; m.hidden = false; };
const base = (SITE.siteUrl || "https://aipitchandbeyond.com").replace(/\/$/, "");
const linkUrl = l => l.kind === "event" && l.event_slug ? `${base}/event.html?e=${encodeURIComponent(l.event_slug)}&ref=${l.code}`
  : l.kind === "city" && l.city_slug ? `${base}/events.html?city=${encodeURIComponent(l.city_slug)}&ref=${l.code}` : `${base}/?ref=${l.code}`;

let settings = {}, affiliates = [], cmRows = [], cmTotal = 0, payouts = [];

if (c) {
  $("admin-status").hidden = true;
  $("app").hidden = false;
  wire();
  await Promise.all([loadSettings(), loadAffiliates(), loadOverview(), loadFlags(), loadPayouts()]);
  loadCommissions(false);
}

async function loadOverview(){
  const { data: o, error } = await c.rpc("admin_affiliate_overview");
  if (error) return say("error", error.message);
  $("ov").innerHTML = [
    stat("Active affiliates", String(o.affiliates_active)),
    stat("Affiliate ticket revenue", usd(o.revenue_cents), "Tickets with a commission"),
    stat("Commission expense", usd(o.commission_cents), "Not reversed"),
    stat("Outstanding", usd(o.outstanding_cents), `${usd(o.pending_cents)} pending · ${usd(o.available_cents)} available`),
    stat("Paid out", usd(o.paid_cents)),
    stat("Link visits (30 days)", String(o.clicks_30d)),
    stat("Open flags", String(o.open_flags)),
  ].join("");
}

async function loadSettings(){
  const { data, error } = await c.rpc("admin_affiliate_settings");
  if (error) return say("error", error.message);
  settings = data;
  const f = $("set-form");
  f.ga.value = dollars(data.ga_rate_cents); f.presenter.value = dollars(data.presenter_rate_cents); f.hold.value = data.hold_days;
  [...f.elements].forEach(el => { el.disabled = !data.can_edit; });
  $("set-note").textContent = data.can_edit ? "" : "Only super administrators can change rates or assign and revoke the affiliate role.";
  $("assign-form").hidden = !data.can_edit;
}

async function loadAffiliates(){
  const { data, error } = await c.rpc("admin_affiliates");
  if (error) return say("error", error.message);
  affiliates = data;
  const sel = $("cm-aff"), cur = sel.value;
  sel.innerHTML = `<option value="">All affiliates</option>` + data.map(a => `<option value="${esc(a.id)}">${esc(a.name || a.email || "Deleted account")}</option>`).join("");
  sel.value = cur;
  const rate = (v, def) => v == null ? `${usd(def)} (default)` : usd(v);
  $("aff-list").innerHTML = data.length ? `<table class="data data--stack"><thead><tr><th scope="col">Affiliate</th><th scope="col">Status</th>
    <th scope="col">Rates (GA / presenter)</th><th scope="col">Visits</th><th scope="col">Tickets</th><th scope="col">Revenue</th>
    <th scope="col">Pending</th><th scope="col">Available</th><th scope="col">Paid</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${
    data.map(a => `<tr><td data-label="Affiliate"><strong>${esc(a.name || "—")}</strong><br><small>${esc(a.email || "Deleted account")}</small>
        ${a.open_flags ? `<br><small class="aff-tag" data-status="suspended">${esc(String(a.open_flags))} open flag${a.open_flags === 1 ? "" : "s"}</small>` : ""}</td>
      <td data-label="Status">${tag(a.status)}${a.has_role ? "" : `<br><small class="muted">Role revoked</small>`}${a.status_reason ? `<br><small class="muted">${esc(a.status_reason)}</small>` : ""}</td>
      <td data-label="Rates">${esc(rate(a.ga_rate_cents, settings.ga_rate_cents))}<br>${esc(rate(a.presenter_rate_cents, settings.presenter_rate_cents))}</td>
      <td data-label="Visits">${esc(String(a.clicks))}</td><td data-label="Tickets">${esc(String(a.tickets))}</td><td data-label="Revenue">${esc(usd(a.revenue_cents))}</td>
      <td data-label="Pending">${esc(usd(a.pending_cents))}</td><td data-label="Available">${esc(usd(a.available_cents))}</td><td data-label="Paid">${esc(usd(a.paid_cents))}</td>
      <td data-label="Actions"><button class="btn btn--ghost btn--small" type="button" data-open="${esc(a.id)}">Manage<span class="sr-only"> ${esc(a.name || a.email || "")}</span></button></td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No affiliates yet.</p>`;
}

async function openDetail(id){
  const a = affiliates.find(x => x.id === id); if (!a) return;
  const { data: links, error } = await c.rpc("admin_affiliate_links", { p_affiliate: id });
  if (error) return say("error", error.message);
  const sup = settings.can_edit;
  const statusOpts = ["active", "suspended", "deactivated"].filter(s => s !== a.status);
  $("aff-detail").innerHTML = `<section class="aff-panel" aria-labelledby="det-h">
    <h3 id="det-h">${esc(a.name || a.email || "Affiliate")}</h3>
    <p class="muted">${esc(a.email || "")}${a.activated_at ? ` · affiliate since ${esc(when(a.activated_at))}` : ""}</p>

    <h4>Links</h4>
    ${links.length ? `<ul class="aff-links">${links.map(l => `<li><div>${tag(l.is_active ? "active" : "deactivated")}
      <strong>${esc(l.kind === "event" ? l.event_label || "Event" : l.kind === "city" ? `${l.city || "City"} events` : "Website")}</strong>
      ${l.campaign ? ` · campaign <code>${esc(l.campaign)}</code>` : ""} <span class="muted">· ${esc(String(l.clicks))} visits · ${esc(String(l.tickets))} tickets</span></div>
      <div class="aff-url"><code>${esc(linkUrl(l))}</code></div></li>`).join("")}</ul>` : `<p class="muted">No links.</p>`}

    <form class="form form--wide" data-act="status" novalidate>
      <h4>Status</h4>
      <div class="admin-bar">
        <div class="field"><label for="d-status">Change to</label><select id="d-status" name="status">${statusOpts.map(s => `<option value="${s}">${esc(STATUS[s])}</option>`).join("")}</select></div>
        <div class="field"><label for="d-reason">Reason <span class="hint">(shared with the affiliate)</span></label><input id="d-reason" name="reason" maxlength="300"></div>
        <button class="btn btn--ghost" type="submit">Change status</button>
      </div>
      <p class="form-msg" role="status" aria-live="polite" hidden></p>
    </form>

    ${sup ? `<form class="form form--wide" data-act="rates" novalidate>
      <h4>Rates for this affiliate</h4>
      <div class="admin-bar">
        <div class="field"><label for="d-ga">General Admission (USD) <span class="hint">(empty = default)</span></label><input id="d-ga" name="ga" type="number" min="0" max="1000" step="0.01" value="${esc(dollars(a.ga_rate_cents))}"></div>
        <div class="field"><label for="d-pr">Presenter (USD) <span class="hint">(empty = default)</span></label><input id="d-pr" name="presenter" type="number" min="0" max="1000" step="0.01" value="${esc(dollars(a.presenter_rate_cents))}"></div>
        <button class="btn btn--ghost" type="submit">Save rates</button>
      </div>
      <p class="form-note">Applies to tickets bought from now on.</p>
      <p class="form-msg" role="status" aria-live="polite" hidden></p>
    </form>` : ""}

    <form class="form form--wide" data-act="payout" novalidate>
      <h4>Record a payout</h4>
      <p>Available to pay: <strong>${esc(usd(a.available_cents))}</strong>${a.unsettled_adjustments_cents ? ` (includes ${esc(usd(a.unsettled_adjustments_cents))} in adjustments)` : ""}.
        Record it only after you have sent the money.</p>
      ${a.available_cents > 0 ? `<div class="admin-bar">
        <div class="field"><label for="d-paid">Paid on</label><input id="d-paid" name="paid_on" type="date" required value="${new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })}"></div>
        <div class="field"><label for="d-ref">Payment reference</label><input id="d-ref" name="reference" required maxlength="120"></div>
        <div class="field"><label for="d-notes">Internal notes <span class="hint">(optional, never shown to the affiliate)</span></label><input id="d-notes" name="notes" maxlength="1000"></div>
        <button class="btn btn--primary" type="submit">Record payout of ${esc(usd(a.available_cents))}</button>
      </div>` : ""}
      <p class="form-msg" role="status" aria-live="polite" hidden></p>
    </form>

    ${sup && a.has_role ? `<form class="form form--wide" data-act="revoke" novalidate>
      <h4>Revoke the affiliate role</h4>
      <div class="admin-bar">
        <div class="field"><label for="d-rv">Reason <span class="hint">(shared with the affiliate)</span></label><input id="d-rv" name="reason" maxlength="300"></div>
        <button class="btn btn--danger" type="submit">Revoke affiliate role</button>
      </div>
      <p class="form-note">Their links stop earning and they lose the portal. Earned commissions stay on record and can still be paid out.</p>
      <p class="form-msg" role="status" aria-live="polite" hidden></p>
    </form>` : ""}
  </section>`;
  $("aff-detail").dataset.id = id;
  $("aff-detail").querySelector("h3").scrollIntoView({ block: "start" });
}

async function refreshAll(){
  await Promise.all([loadAffiliates(), loadOverview(), loadPayouts(), loadFlags()]);
  loadCommissions(false);
}

async function detailAction(f){
  const id = $("aff-detail").dataset.id, act = f.dataset.act, a = affiliates.find(x => x.id === id);
  let r;
  if (act === "status") {
    if (!confirm(`Change this affiliate to ${STATUS[f.status.value].toLowerCase()}? They get an email.`)) return;
    r = await c.rpc("admin_set_affiliate_status", { p_affiliate: id, p_status: f.status.value, p_reason: f.reason.value.trim() || null });
  } else if (act === "rates") {
    const ga = f.ga.value === "" ? null : toCents(f.ga.value), pr = f.presenter.value === "" ? null : toCents(f.presenter.value);
    r = await c.rpc("admin_set_affiliate_rates", { p_affiliate: id, p_ga_rate_cents: ga, p_presenter_rate_cents: pr });
  } else if (act === "payout") {
    if (!f.checkValidity()) { f.reportValidity(); return; }
    if (!confirm(`Record a payout of ${usd(a.available_cents)} with reference "${f.reference.value.trim()}"? The affiliate gets an email.`)) return;
    r = await c.rpc("admin_record_payout", { p_affiliate: id, p_expected_cents: a.available_cents, p_paid_on: f.paid_on.value,
      p_reference: f.reference.value.trim(), p_notes: f.notes.value.trim() || null });
  } else if (act === "revoke") {
    if (!confirm("Revoke the affiliate role? They get an email and lose the portal.")) return;
    r = await c.rpc("admin_revoke_affiliate", { p_affiliate: id, p_reason: f.reason.value.trim() || null });
  }
  if (r.error) return formMsg(f, "error", r.error.message);
  await refreshAll();
  await openDetail(id);
  say("ok", act === "payout" ? "Payout recorded." : act === "rates" ? "Rates saved." : act === "revoke" ? "Affiliate role revoked." : "Status changed.");
}

async function loadCommissions(more){
  const { data, error } = await c.rpc("admin_affiliate_commissions", { p_affiliate: $("cm-aff").value || null, p_status: $("cm-status").value || null,
    p_from: $("cm-from").value || null, p_to: $("cm-to").value || null, p_limit: PAGE, p_offset: more ? cmRows.length : 0 });
  if (error) return say("error", error.message);
  cmRows = more ? cmRows.concat(data.rows) : data.rows; cmTotal = data.total;
  $("cm-count").textContent = `${cmTotal} commission${cmTotal === 1 ? "" : "s"}`;
  $("cm-list").innerHTML = cmRows.length ? `<table class="data data--stack"><thead><tr><th scope="col">Date</th><th scope="col">Affiliate</th>
    <th scope="col">Event</th><th scope="col">Ticket</th><th scope="col">Paid</th><th scope="col">Commission</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${
    cmRows.map(r => `<tr><td data-label="Date">${esc(when(r.earned_at))}</td><td data-label="Affiliate">${esc(r.affiliate_email || "")}${r.campaign ? `<br><small class="muted">${esc(r.campaign)}</small>` : ""}</td>
      <td data-label="Event">${esc(r.event)}<br><small class="muted">${esc(r.city)}</small></td>
      <td data-label="Ticket">${esc(r.kind === "presenter" ? "Presenter" : "General Admission")}${r.stripe_payment_intent_id ? `<br><small class="muted">${esc(r.stripe_payment_intent_id)}</small>` : ""}</td>
      <td data-label="Paid">${esc(usd(r.ticket_revenue_cents))}</td><td data-label="Commission">${esc(usd(r.amount_cents))}</td>
      <td data-label="Status">${tag(r.status)}${r.reversal_reason ? `<br><small class="muted">${esc(label(r.reversal_reason))}</small>` : ""}</td>
      <td data-label="Actions">${r.status === "pending" || r.status === "available" ? `<button class="btn btn--ghost btn--small" type="button" data-cm="${esc(r.id)}" data-act="reverse">Reverse</button>`
        : r.status === "reversed" && !r.paid_at ? `<button class="btn btn--ghost btn--small" type="button" data-cm="${esc(r.id)}" data-act="reinstate">Reinstate</button>`
        : r.status === "paid" ? `<button class="btn btn--ghost btn--small" type="button" data-cm="${esc(r.id)}" data-act="reverse">Reverse (deduct)</button>` : ""}</td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No commissions match.</p>`;
  $("cm-more").hidden = cmRows.length >= cmTotal;
}

async function exportCommissions(){
  const rows = [];
  for (let off = 0; ; off += 2000) {
    const { data, error } = await c.rpc("admin_affiliate_commissions", { p_affiliate: $("cm-aff").value || null, p_status: $("cm-status").value || null,
      p_from: $("cm-from").value || null, p_to: $("cm-to").value || null, p_limit: 2000, p_offset: off });
    if (error) return say("error", error.message);
    rows.push(...data.rows);
    if (!data.rows.length || rows.length >= data.total) break;
  }
  downloadCsv("affiliate-commissions.csv", ["Earned at", "Affiliate", "Event", "City", "Ticket", "Ticket revenue (USD)", "Commission (USD)", "Status",
    "Reversal reason", "Available at", "Paid at", "Campaign", "Link", "Stripe payment"],
    rows.map(r => [r.earned_at, r.affiliate_email, r.event, r.city, r.kind, dollars(r.ticket_revenue_cents), dollars(r.amount_cents), r.status,
      r.reversal_reason || "", r.available_at || "", r.paid_at || "", r.campaign || "", r.link_code, r.stripe_payment_intent_id || ""]));
}

async function loadFlags(){
  const { data, error } = await c.rpc("admin_affiliate_flags", { p_open_only: !$("fl-all").checked });
  if (error) return say("error", error.message);
  const detail = d => Object.entries(d || {}).filter(([k]) => !/token|ip/i.test(k)).map(([k, v]) => `${label(k)}: ${v}`).join(" · ");
  $("fl-list").innerHTML = data.length ? `<table class="data data--stack"><thead><tr><th scope="col">When</th><th scope="col">Affiliate</th><th scope="col">Flag</th>
    <th scope="col">Details</th><th scope="col">Resolution</th></tr></thead><tbody>${
    data.map(f => `<tr><td data-label="When">${esc(when(f.created_at))}</td><td data-label="Affiliate">${esc(f.affiliate_email || "")}</td>
      <td data-label="Flag">${esc(FLAG[f.kind] || label(f.kind))}</td><td data-label="Details"><small>${esc(detail(f.details))}</small></td>
      <td data-label="Resolution">${f.resolved_at ? `${esc(f.resolution || "Resolved")}<br><small class="muted">${esc(when(f.resolved_at))}</small>`
        : `<button class="btn btn--ghost btn--small" type="button" data-flag="${esc(f.id)}">Mark as reviewed</button>`}</td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No open flags.</p>`;
}

async function loadPayouts(){
  const { data, error } = await c.rpc("admin_affiliate_payouts", { p_affiliate: null });
  if (error) return say("error", error.message);
  payouts = data;
  $("po-list").innerHTML = data.length ? `<table class="data data--stack"><thead><tr><th scope="col">Paid on</th><th scope="col">Affiliate</th><th scope="col">Amount</th>
    <th scope="col">Reference</th><th scope="col">Internal notes</th><th scope="col">Recorded</th></tr></thead><tbody>${
    data.map(p => `<tr><td data-label="Paid on">${esc(p.paid_on)}</td><td data-label="Affiliate">${esc(p.affiliate_email || "")}</td><td data-label="Amount">${esc(usd(p.amount_cents))}</td>
      <td data-label="Reference">${esc(p.reference)}</td><td data-label="Internal notes">${esc(p.notes || "")}</td><td data-label="Recorded">${esc(when(p.created_at))}</td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No payouts recorded.</p>`;
}

function wire(){
  $("set-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    if (!confirm("Save the new rates? They apply to tickets bought from now on.")) return;
    const { error } = await c.rpc("admin_set_affiliate_settings", { p_ga_rate_cents: toCents(f.ga.value), p_presenter_rate_cents: toCents(f.presenter.value),
      p_hold_days: Number(f.hold.value) });
    formMsg(f, error ? "error" : "ok", error ? error.message : "Saved. New rates apply to new purchases.");
    if (!error) { await loadSettings(); loadAffiliates(); }
  });
  $("assign-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    if (!confirm(`Make ${f.email.value.trim()} an affiliate? They get an activation email.`)) return;
    const { error } = await c.rpc("admin_assign_affiliate", { p_email: f.email.value.trim() });
    formMsg(f, error ? "error" : "ok", error ? error.message : "Affiliate added. The activation email is queued.");
    if (!error) { f.reset(); refreshAll(); }
  });
  $("aff-list").addEventListener("click", e => { const b = e.target.closest("button[data-open]"); if (b) openDetail(b.dataset.open); });
  $("aff-detail").addEventListener("submit", e => { e.preventDefault(); const f = e.target.closest("form[data-act]"); if (!f) return;
    const b = f.querySelector("button[type=submit]"); b.disabled = true; detailAction(f).finally(() => { b.disabled = false; }); });
  $("aff-csv").addEventListener("click", () => downloadCsv("affiliates.csv",
    ["Name", "Email", "Status", "GA rate (USD)", "Presenter rate (USD)", "Visits", "Tickets", "Revenue (USD)", "Pending (USD)", "Available (USD)", "Paid (USD)", "Open flags"],
    affiliates.map(a => [a.name || "", a.email || "", a.status, dollars(a.ga_rate_cents ?? settings.ga_rate_cents), dollars(a.presenter_rate_cents ?? settings.presenter_rate_cents),
      a.clicks, a.tickets, dollars(a.revenue_cents), dollars(a.pending_cents), dollars(a.available_cents), dollars(a.paid_cents), a.open_flags])));
  $("cm-load").addEventListener("click", () => loadCommissions(false));
  $("cm-more").addEventListener("click", () => loadCommissions(true));
  $("cm-csv").addEventListener("click", exportCommissions);
  $("cm-list").addEventListener("click", async e => {
    const b = e.target.closest("button[data-cm]"); if (!b) return;
    const act = b.dataset.act;
    const reason = prompt(act === "reverse" ? "Why are you reversing this commission? (Include the word fraud if it is fraud.)" : "Why are you reinstating this commission?");
    if (!reason || !reason.trim()) return;
    b.disabled = true;
    const { error } = await c.rpc("admin_update_commission", { p_commission: b.dataset.cm, p_action: act, p_reason: reason.trim() });
    if (error) { b.disabled = false; return say("error", error.message); }
    say("ok", act === "reverse" ? "Commission reversed." : "Commission reinstated.");
    refreshAll();
  });
  $("fl-all").addEventListener("change", loadFlags);
  $("fl-list").addEventListener("click", async e => {
    const b = e.target.closest("button[data-flag]"); if (!b) return;
    const note = prompt("What did you find? (Saved in the audit log.)");
    if (note === null) return;
    b.disabled = true;
    const { error } = await c.rpc("admin_resolve_affiliate_flag", { p_flag: b.dataset.flag, p_resolution: note.trim() || "Reviewed" });
    if (error) { b.disabled = false; return say("error", error.message); }
    loadFlags(); loadOverview(); loadAffiliates();
  });
  $("po-csv").addEventListener("click", () => downloadCsv("affiliate-payouts.csv", ["Paid on", "Affiliate", "Amount (USD)", "Reference", "Internal notes", "Recorded at"],
    payouts.map(p => [p.paid_on, p.affiliate_email || "", dollars(p.amount_cents), p.reference, p.notes || "", p.created_at])));
}
