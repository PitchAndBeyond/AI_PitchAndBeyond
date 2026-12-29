// Admin → Partner finance (super administrators only). Costs (submit, edit, delete, filter, receipts), event VAT and
// currency, figures, partner sponsorships and payouts. The database re-checks the super administrator role (with MFA)
// on every call and computes every figure; this page never calculates money itself.
import { $, errText, esc, guard, say, when } from "./admin-common.js";
import { cash, COST_CATEGORIES, COST_STATUS, day, fmt, FIGURES, LINE_TYPE, openReceipt, PAYOUT_STATUS, tag } from "./partner-common.js";

const c = await guard("admin", "admin/partner-finance.html");
let partners = [], fin = null, costs = [], selected = null;
const formMsg = (form, kind, text) => { const m = form.querySelector(".form-msg"); m.dataset.kind = kind; m.textContent = text; m.hidden = false; };
const toCents = v => Math.round(Number(v) * 100);
const dec = cents => (Number(cents) / 100).toFixed(2);
const safeName = n => String(n || "receipt").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-80) || "receipt";

if (c) {
  const { data: isSuper } = await c.rpc("is_super_admin");
  if (isSuper !== true) say("error", "Partner finance is for super administrators only. Ask a super administrator for access.");
  else {
    $("admin-status").hidden = true;
    $("app").hidden = false;
    $("co-category").innerHTML = Object.entries(COST_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("");
    wire();
    await loadPartners();
  }
}

async function loadPartners(){
  const { data, error } = await c.rpc("admin_partners");
  if (error) return say("error", errText(error));
  partners = data || [];
  $("pf-partner").innerHTML = partners.length ? partners.map(p => `<option value="${esc(p.id)}">${esc(p.person?.name || "Deleted account")} (${esc(p.state)})</option>`).join("")
    : `<option value="">No managing partners yet</option>`;
  selected = partners[0]?.id || null;
  await Promise.all([loadFinance(), loadCosts()]);
}

async function loadFinance(){
  if (!selected) { fin = null; render(); return; }
  const { data, error } = await c.rpc("admin_partner_finance", { p_assignment: selected });
  if (error) return say("error", errText(error));
  fin = data;
  render();
}

function eventOptions(withRegional){
  return (withRegional ? `<option value="">Regional (not tied to one event)</option>` : "") +
    (fin?.events || []).map(e => `<option value="${esc(e.id)}" data-currency="${esc(e.figures?.currency || "")}">${esc(e.label)}</option>`).join("");
}

function render(){
  for (const id of ["co-event", "sp-event"]) $(id).innerHTML = eventOptions(true);
  $("cf-event").innerHTML = `<option value="">Any event</option>` + eventOptions(false);
  const evs = fin?.events || [];
  $("vat-list").innerHTML = evs.length ? `<table class="data"><thead><tr><th scope="col">Event</th><th scope="col">Country</th><th scope="col">Currency</th><th scope="col">VAT rate (%)</th><th scope="col"><span class="sr-only">Save</span></th></tr></thead><tbody>${evs.map(e =>
    `<tr><td>${esc(e.label)}</td><td>${esc(e.country_code || "")}</td>
      <td><input aria-label="Currency for ${esc(e.label)}" data-vat-cur="${esc(e.id)}" maxlength="3" value="${esc(String(e.figures.currency).toUpperCase())}"></td>
      <td><input aria-label="VAT rate for ${esc(e.label)}" data-vat-rate="${esc(e.id)}" type="number" min="0" max="50" step="0.01" inputmode="decimal" value="${e.figures.vat_rate_bp == null ? "" : esc(e.figures.vat_rate_bp / 100)}"></td>
      <td><button type="button" class="btn btn--ghost btn--small" data-vat-save="${esc(e.id)}">Save</button></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No events at this partner's locations.</p>`;
  $("fig-list").innerHTML = evs.length ? `<table class="data"><thead><tr><th scope="col">Event</th>${FIGURES.map(f => `<th scope="col" class="ep-num">${esc(f.label)}</th>`).join("")}<th scope="col">Checks</th></tr></thead><tbody>${evs.map(e => {
    const f = e.figures || {};
    const checks = [f.vat_rate_missing ? "VAT rate not set" : "", f.payments_without_fee ? `${f.payments_without_fee} payment(s) without a Stripe fee yet` : "",
      f.payments_in_other_currency ? `${f.payments_in_other_currency} payment(s) in another currency (not counted)` : "",
      e.pending_costs ? `${e.pending_costs} cost(s) pending` : ""].filter(Boolean);
    return `<tr><td>${esc(e.label)}</td>${FIGURES.map(x => `<td class="ep-num${typeof f[x.key] === "number" && f[x.key] < 0 && x.kind !== "count" ? " ep-neg" : ""}">${esc(fmt(x, f[x.key], f.currency))}</td>`).join("")}
      <td>${esc(checks.join("; ") || "OK")}</td></tr>`;
  }).join("")}</tbody></table>` : `<p class="admin-empty">No events at this partner's locations.</p>`;
  const sp = fin?.sponsorships || [];
  $("sp-list").innerHTML = sp.length ? `<table class="data"><thead><tr><th scope="col">Sponsor</th><th scope="col">Event</th><th scope="col">Received</th><th scope="col" class="ep-num">Amount</th><th scope="col">Settled</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${sp.map(s =>
    `<tr><td>${esc(s.sponsor_name)}${s.notes ? `<br><small>${esc(s.notes)}</small>` : ""}</td><td>${esc(s.event)}</td><td>${esc(day(s.received_on))}</td>
      <td class="ep-num">${esc(cash(s.amount_cents, s.currency))}</td><td>${s.settled_payout_id ? "In a payout" : "Not yet"}</td>
      <td class="ep-row-actions"><button type="button" class="btn btn--ghost btn--small" data-sp-edit="${esc(s.id)}">Edit</button>
      ${s.settled_payout_id ? "" : `<button type="button" class="btn btn--ghost btn--small" data-sp-del="${esc(s.id)}">Delete</button>`}</td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No sponsorships recorded for this partner.</p>`;
  renderPayouts();
}

function renderPayouts(){
  const evs = (fin?.events || []).filter(e => e.has_taken_place && !e.payout_id);
  const prev = (fin?.adjustments_preview || []).filter(p => (p.lines || []).length);
  $("po-preview").innerHTML = (evs.length ? `<h3>Ready for a payout</h3><ul class="checklist">${evs.map(e => `<li>${esc(e.label)}: partner share ${esc(cash(e.figures?.partner_share_cents, e.figures?.currency))}
      <button type="button" class="btn btn--ghost btn--small" data-po-event="${esc(e.id)}"${e.figures?.vat_rate_missing ? " disabled" : ""}>Create payout</button>${e.figures?.vat_rate_missing ? " <small>Set the VAT rate first</small>" : ""}</li>`).join("")}</ul>` : "")
    + (prev.length ? `<h3>Adjustments waiting for the next payout</h3>${prev.map(p => `<div class="ep-panel"><p><strong>${esc(String(p.currency).toUpperCase())}</strong></p><ul>${p.lines.map(l =>
      `<li>${esc(LINE_TYPE[l.line_type] || l.line_type)}: ${esc(l.description)} — ${esc(cash(l.amount_cents, p.currency))}</li>`).join("")}</ul>
      <p class="muted">They're added to the next event payout in ${esc(String(p.currency).toUpperCase())} automatically, or you can settle them on their own.</p>
      <button type="button" class="btn btn--ghost btn--small" data-po-adj="${esc(p.currency)}">Create an adjustments-only payout</button></div>`).join("")}` : "");
  const pos = fin?.payouts || [];
  $("po-list").innerHTML = pos.length ? `<table class="data"><thead><tr><th scope="col">For</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col" class="ep-num">Amount</th><th scope="col">Lines</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${pos.map(p =>
    `<tr><td>${esc(p.event || "Adjustments")}</td><td>${esc(day(p.due_on))}</td>
      <td>${tag(p.status, PAYOUT_STATUS[p.status] || p.status)}${p.paid_on ? `<br><small>Paid ${esc(day(p.paid_on))}${p.reference ? ` · ${esc(p.reference)}` : ""}</small>` : ""}</td>
      <td class="ep-num${p.total_cents < 0 ? " ep-neg" : ""}">${esc(cash(p.total_cents, p.currency))}</td>
      <td><details><summary>${(p.lines || []).length} line(s)</summary><dl>${(p.lines || []).map(l => `<dt>${esc(LINE_TYPE[l.type] || l.type)}</dt><dd>${esc(l.description)}: ${esc(cash(l.amount_cents, p.currency))}</dd>`).join("")}</dl></details></td>
      <td>${p.status === "scheduled" ? `<form class="row-action" data-po-pay="${esc(p.id)}"><label>Paid on<input type="date" name="paid_on" required value="${new Date().toISOString().slice(0, 10)}"></label>
        <label>Reference<input name="reference" maxlength="120"${p.total_cents > 0 ? " required" : ""}></label><button class="btn btn--ghost" type="submit">Record payment</button></form>` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No payouts yet.</p>`;
}

async function loadCosts(){
  const scope = $("cf-scope").value === "selected" ? selected : null;
  const { data, error } = await c.rpc("admin_partner_costs", { p_status: $("cf-status").value || null, p_assignment: scope, p_event: $("cf-event").value || null });
  if (error) return say("error", errText(error));
  costs = data.costs || [];
  const w = data.warnings || [];
  $("warnings").innerHTML = w.map(x => `<div class="notice notice--warning"><p><strong>${esc(x.partner || "A partner")}</strong> has ${esc(String(x.pending))} shared cost(s) waiting for approval, but ${x.reason === "inactive"
    ? "their partner access is not active, so nobody can approve them." : "the Cost approvals data group is off, so they can't approve them. Turn it on in Admin → Managing partners."}</p></div>`).join("");
  $("cost-list").innerHTML = costs.length ? `<table class="data"><thead><tr><th scope="col">Cost</th><th scope="col">Partner and event</th><th scope="col" class="ep-num">Amount</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Submitted / decided</th><th scope="col">Receipt</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${costs.map(x =>
    `<tr><td>${esc(COST_CATEGORIES[x.category] || x.category)}<br><small>${esc(x.description)}</small></td><td>${esc(x.partner || "")}<br><small>${esc(x.event)}</small></td>
      <td class="ep-num">${esc(cash(x.amount_cents, x.currency))}</td><td>${x.cost_type === "shared" ? "Shared" : "Individual"}<br><small>${x.incurred_by === "hq" ? "HQ" : "Partner"}</small></td>
      <td>${tag(x.status, COST_STATUS[x.status] || x.status)}${x.rejection_reason ? `<br><small>Reason: ${esc(x.rejection_reason)}</small>` : ""}${x.settled ? "<br><small>Settled in a payout</small>" : ""}</td>
      <td><small>${x.submitted_at ? `Submitted ${esc(when(x.submitted_at))}${x.submitted_by ? ` by ${esc(x.submitted_by)}` : ""}` : `Created ${esc(when(x.created_at))}`}${x.decided_at ? `<br>${x.status === "approved" ? "Approved" : "Decided"} ${esc(when(x.decided_at))}${x.decided_by ? ` by ${esc(x.decided_by)}` : ""}` : ""}</small></td>
      <td>${x.receipt_path ? `<button type="button" class="btn btn--ghost btn--small" data-receipt="${esc(x.id)}">Open</button>` : "None"}</td>
      <td class="ep-row-actions"><button type="button" class="btn btn--ghost btn--small" data-cost-edit="${esc(x.id)}">Edit</button>
        ${["draft", "rejected"].includes(x.status) ? `<button type="button" class="btn btn--ghost btn--small" data-cost-submit="${esc(x.id)}">Submit for approval</button>` : ""}
        <button type="button" class="btn btn--ghost btn--small" data-cost-versions="${esc(x.id)}">History</button>
        ${x.settled ? "" : `<button type="button" class="btn btn--ghost btn--small" data-cost-del="${esc(x.id)}">Delete</button>`}</td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No costs match.</p>`;
}

function resetCostForm(){
  const f = $("cost-form"); f.reset(); f.id.value = ""; $("co-cancel").hidden = true; $("cost-form-h").textContent = "Add a cost";
  syncCurrency(f.event, f.currency);
}
function syncCurrency(sel, input){
  const cur = sel.selectedOptions[0]?.dataset.currency;
  if (cur) { input.value = cur.toUpperCase(); input.readOnly = true; } else input.readOnly = false;
}

async function saveCost(f, submit, cost){
  const body = { p_cost: cost?.id || f.id.value || null, p_assignment: cost?.assignment_id || selected, p_event: (cost ? cost.event_id : f.event.value) || null,
    p_amount_cents: cost ? cost.amount_cents : toCents(f.amount.value), p_currency: (cost ? cost.currency : f.currency.value).trim().toLowerCase(),
    p_category: cost ? cost.category : f.category.value, p_description: cost ? cost.description : f.description.value.trim(),
    p_cost_type: cost ? cost.cost_type : f.type.value, p_incurred_by: cost ? cost.incurred_by : f.incurred_by.value, p_submit: submit };
  if (!body.p_assignment) throw new Error("Choose a partner first.");
  if (!cost && (!(body.p_amount_cents > 0) || body.p_description.length < 2)) throw new Error("Enter the amount and a description.");
  const { data, error } = await c.rpc("admin_save_partner_cost", body);
  if (error) throw new Error(errText(error));
  const file = !cost && f.receipt.files?.[0];
  if (file) {
    if (file.size > 10 * 1024 * 1024) throw new Error("The cost was saved, but the receipt is larger than 10 MB.");
    const old = costs.find(x => x.id === data.id)?.receipt_path;
    const path = `${data.id}/${Date.now()}-${safeName(file.name)}`;
    const up = await c.storage.from("partner-receipts").upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) throw new Error(`The cost was saved, but the receipt didn't upload: ${up.error.message}`);
    const { error: re } = await c.rpc("admin_set_partner_cost_receipt", { p_cost: data.id, p_path: path });
    if (re) throw new Error(`The cost was saved, but the receipt couldn't be attached: ${errText(re)}`);
    if (old && old !== path) await c.storage.from("partner-receipts").remove([old]);
  }
  return data;
}

function wire(){
  $("pf-partner").addEventListener("change", async e => { selected = e.target.value || null; resetCostForm(); await Promise.all([loadFinance(), loadCosts()]); });
  $("cf-load").addEventListener("click", loadCosts);
  $("co-event").addEventListener("change", e => syncCurrency(e.target, $("co-currency")));
  $("sp-event").addEventListener("change", e => syncCurrency(e.target, $("sp-currency")));
  $("co-cancel").addEventListener("click", resetCostForm);
  $("sp-cancel").addEventListener("click", () => { const f = $("sp-form"); f.reset(); f.id.value = ""; $("sp-cancel").hidden = true; });
  $("cost-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.currentTarget, submit = e.submitter?.dataset.submit === "1";
    try {
      const r = await saveCost(f, submit);
      formMsg(f, "ok", r.status === "pending" ? "Cost submitted. The partner was asked to approve it." : r.status === "recorded" ? "Individual cost recorded. It doesn't affect the split." : "Draft saved.");
      resetCostForm(); f.querySelector(".form-msg").hidden = false;
      await Promise.all([loadFinance(), loadCosts()]);
    } catch (err) { formMsg(f, "error", err.message); }
  });
  $("sp-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.currentTarget;
    const { error } = await c.rpc("admin_save_partner_sponsorship", { p_id: f.id.value || null, p_assignment: selected, p_event: f.event.value || null,
      p_sponsor: f.sponsor.value.trim(), p_amount_cents: toCents(f.amount.value), p_currency: f.currency.value.trim().toLowerCase(),
      p_received_on: f.received.value || null, p_notes: f.notes.value.trim() || null });
    if (error) return formMsg(f, "error", errText(error));
    f.reset(); f.id.value = ""; $("sp-cancel").hidden = true;
    formMsg(f, "ok", "Sponsorship saved.");
    await loadFinance();
  });
  document.addEventListener("click", async e => {
    const t = e.target.closest("button"); if (!t) return;
    const d = t.dataset;
    try {
      if (d.receipt) { await openReceipt(c, costs.find(x => x.id === d.receipt).receipt_path); return; }
      if (d.costEdit) {
        const x = costs.find(k => k.id === d.costEdit), f = $("cost-form");
        if (x.assignment_id !== selected) { $("pf-partner").value = x.assignment_id; selected = x.assignment_id; await loadFinance(); }
        f.id.value = x.id; f.event.value = x.event_id || ""; syncCurrency(f.event, f.currency); f.currency.value = x.currency.toUpperCase();
        f.amount.value = dec(x.amount_cents); f.category.value = x.category; f.description.value = x.description;
        f.type.value = x.cost_type; f.incurred_by.value = x.incurred_by; $("co-cancel").hidden = false;
        $("cost-form-h").textContent = x.status === "approved" ? "Edit an approved cost (it goes back for approval)" : "Edit cost";
        $("cost-form-h").scrollIntoView({ block: "start" }); f.amount.focus();
        return;
      }
      if (d.costSubmit) { await saveCost(null, true, costs.find(k => k.id === d.costSubmit)); await Promise.all([loadFinance(), loadCosts()]); return; }
      if (d.costDel) {
        const x = costs.find(k => k.id === d.costDel);
        if (!confirm(`Delete the cost "${x.description}"? Its history stays in the audit log.`)) return;
        if (x.receipt_path) await c.storage.from("partner-receipts").remove([x.receipt_path]);
        const { error } = await c.rpc("admin_delete_partner_cost", { p_cost: x.id });
        if (error) throw new Error(errText(error));
        await Promise.all([loadFinance(), loadCosts()]); return;
      }
      if (d.costVersions) {
        const { data, error } = await c.rpc("admin_partner_cost_versions", { p_cost: d.costVersions });
        if (error) throw new Error(errText(error));
        $("cost-versions").innerHTML = `<div class="ep-panel"><h3>Cost history</h3><table class="data"><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Change</th><th scope="col">Version</th><th scope="col" class="ep-num">Amount</th><th scope="col">Status</th></tr></thead><tbody>${(data || []).map(v =>
          `<tr><td>${esc(when(v.at))}</td><td>${esc(v.by || "")}</td><td>${esc(v.action)}</td><td>${esc(String(v.version))}</td><td class="ep-num">${esc(cash(v.snapshot?.amount_cents, v.snapshot?.currency))}</td><td>${esc(COST_STATUS[v.snapshot?.status] || v.snapshot?.status || "")}</td></tr>`).join("")}</tbody></table></div>`;
        return;
      }
      if (d.spEdit) {
        const s = fin.sponsorships.find(k => k.id === d.spEdit), f = $("sp-form");
        f.id.value = s.id; f.event.value = s.event_id || ""; syncCurrency(f.event, f.currency); f.currency.value = s.currency.toUpperCase();
        f.sponsor.value = s.sponsor_name; f.amount.value = dec(s.amount_cents); f.received.value = s.received_on || ""; f.notes.value = s.notes || "";
        $("sp-cancel").hidden = false; f.sponsor.focus(); return;
      }
      if (d.spDel) {
        if (!confirm("Delete this sponsorship?")) return;
        const { error } = await c.rpc("admin_delete_partner_sponsorship", { p_id: d.spDel });
        if (error) throw new Error(errText(error));
        await loadFinance(); return;
      }
      if (d.vatSave) {
        const pct = document.querySelector(`[data-vat-rate="${d.vatSave}"]`).value, cur = document.querySelector(`[data-vat-cur="${d.vatSave}"]`).value.trim();
        const { error } = await c.rpc("admin_set_event_finance", { p_event: d.vatSave, p_currency: cur.toLowerCase(), p_vat_rate_bp: pct === "" ? null : Math.round(Number(pct) * 100) });
        if (error) throw new Error(errText(error));
        await loadFinance(); say("ok", "VAT and currency saved.", $("po-msg")); return;
      }
      if (d.poEvent || d.poAdj) {
        if (!confirm(d.poEvent ? "Create the payout for this event? Its lines are frozen once created." : "Create a payout for the waiting adjustments?")) return;
        const { error } = await c.rpc("admin_create_partner_payout", { p_assignment: selected, p_event: d.poEvent || null, p_currency: d.poAdj || null });
        if (error) throw new Error(errText(error));
        await Promise.all([loadFinance(), loadCosts()]); say("ok", "Payout created.", $("po-msg")); return;
      }
    } catch (err) { say("error", err.message, $("po-msg")); $("po-msg").scrollIntoView({ block: "center" }); }
  });
  document.addEventListener("submit", async e => {
    const f = e.target.closest("[data-po-pay]"); if (!f) return;
    e.preventDefault();
    const { error } = await c.rpc("admin_mark_partner_payout_paid", { p_payout: f.dataset.poPay, p_paid_on: f.paid_on.value, p_reference: f.reference.value.trim() || null });
    if (error) return say("error", errText(error), $("po-msg"));
    say("ok", "Payment recorded.", $("po-msg"));
    await loadFinance();
  });
}
