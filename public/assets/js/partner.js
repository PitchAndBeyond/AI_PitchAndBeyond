// Partner dashboard (European Managing Partner). Read-only, apart from approving or rejecting costs when allowed.
// The database decides everything: partner_me() / partner_dashboard() return only the assigned locations' events and
// only the data groups an admin switched on (a switched-off group is absent, so nothing about it is shown here).
// Approving or rejecting goes through partner_decide_cost(), which re-checks the permission and the location.
import { getClient, totpVerified } from "./supabase.js";
import { esc } from "./util.js";
import { cash, COST_CATEGORIES, COST_STATUS, day, fmt, LINE_TYPE, monthOf, openReceipt, PAYOUT_STATUS, presentFigures, tag } from "./partner-common.js";

const $ = id => document.getElementById(id);
const say = (el, kind, text) => { el.dataset.kind = kind; el.textContent = text; el.hidden = false; };
const status = $("pt-status");
let c, me;

const num = (f, v, cur) => `<td class="ep-num${typeof v === "number" && v < 0 && f.kind !== "count" ? " ep-neg" : ""}">${esc(fmt(f, v, cur))}</td>`;
const table = (head, rows, empty) => rows.length
  ? `<table class="data"><thead><tr>${head.map(h => `<th scope="col"${h.num ? ' class="ep-num"' : ""}>${esc(h.label ?? h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`
  : `<p class="admin-empty">${esc(empty)}</p>`;

async function start(){
  c = await getClient();
  if (!c) { say(status, "error", "The partner dashboard needs the database connection. The site is in preview mode."); return; }
  const { data: s } = await c.auth.getSession();
  if (!s.session) { location.href = "login.html?next=partner.html"; return; }
  const { data: aal } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  const { data: pa } = await c.rpc("my_partner_access");
  if (pa?.role && !totpVerified(aal)) { location.href = "login.html?next=partner.html"; return; }   // partners need the authenticator code
  const { data, error } = await c.rpc("partner_me");
  if (error) { say(status, "error", `Couldn't check your access: ${error.message}`); return; }
  if (!data?.access) {
    say(status, "info", "This page is for AI Pitch & Beyond managing partners. Access is assigned by the AI Pitch & Beyond team.");
    return;
  }
  me = data;
  status.hidden = true; $("pt").hidden = false;
  $("pt-who").textContent = `${me.name || "Partner"} · European Managing Partner`;
  const locs = (me.locations || []).map(l => l.name).join(", ");
  $("pt-scope").textContent = `${locs ? `Your locations: ${locs}.` : "No locations are assigned to you yet."} Access ${me.ends_on ? `until ${day(me.ends_on)}` : "has no end date"}.`;
  await load();
}

async function load(){
  const { data: d, error } = await c.rpc("partner_dashboard");
  if (error) { say(status, "error", `Couldn't load your figures: ${error.message}`); $("pt").hidden = true; return; }
  const groups = new Set(me.groups || []);
  $("pt-none").hidden = groups.size > 0;
  renderEvents(d.events || []);
  renderTotals(d.totals_to_date, d.totals_by_month);
  renderRegional(d.regional);
  renderSponsorships(d.sponsorships);
  renderPayouts(d.payouts);
  if (groups.has("cost_details")) await loadCosts(groups.has("cost_approvals"));
  else { $("pt-costs-sec").hidden = true; $("pt-approve-sec").hidden = true; }
}

function renderEvents(events){
  const figs = presentFigures(events);
  const head = ["Event", "Location", "Date", ...figs.map(f => ({ label: f.label, num: true }))];
  $("pt-events").innerHTML = table(head, events.map(e => `<tr><td>${esc(e.title)}</td><td>${esc(e.city)}${e.country_code ? ` (${esc(e.country_code)})` : ""}</td>
    <td>${esc(e.date ? day(e.date) : monthOf(e.month) + " (date to be confirmed)")}</td>${figs.map(f => num(f, e[f.key], e.currency)).join("")}</tr>`),
    "No events at your locations yet.");
}

function renderTotals(toDate, byMonth){
  const has = Array.isArray(toDate) && toDate.length;
  $("pt-totals-sec").hidden = !Array.isArray(toDate);
  $("pt-months-sec").hidden = !Array.isArray(byMonth);
  if (Array.isArray(toDate)) {
    $("pt-totals").innerHTML = has ? toDate.map(t => {
      const figs = presentFigures([t]);
      return `<h3 class="sr-only">${esc(String(t.currency).toUpperCase())}</h3><dl class="stats">${figs.map(f =>
        `<div><dt>${esc(f.label)}${toDate.length > 1 ? ` (${esc(String(t.currency).toUpperCase())})` : ""}</dt><dd>${esc(fmt(f, t[f.key], t.currency))}</dd></div>`).join("")}</dl>`;
    }).join("") : `<p class="admin-empty">No figures yet.</p>`;
  }
  if (Array.isArray(byMonth)) {
    const figs = presentFigures(byMonth);
    $("pt-months").innerHTML = table(["Month", "Currency", ...figs.map(f => ({ label: f.label, num: true }))],
      byMonth.map(m => `<tr><td>${esc(monthOf(m.month))}</td><td>${esc(String(m.currency).toUpperCase())}</td>${figs.map(f => num(f, m[f.key], m.currency)).join("")}</tr>`),
      "No figures yet.");
  }
}

function renderRegional(regional){
  $("pt-regional-sec").hidden = !Array.isArray(regional) || !regional.length;
  if (!Array.isArray(regional) || !regional.length) return;
  const figs = presentFigures(regional);
  $("pt-regional").innerHTML = table(["Currency", ...figs.map(f => ({ label: f.label, num: true }))],
    regional.map(r => `<tr><td>${esc(String(r.currency).toUpperCase())}</td>${figs.map(f => num(f, r[f.key], r.currency)).join("")}</tr>`), "");
}

function renderSponsorships(list){
  $("pt-spons-sec").hidden = !Array.isArray(list);
  if (!Array.isArray(list)) return;
  $("pt-spons").innerHTML = table(["Sponsor", "Event", "Received", { label: "Amount", num: true }, { label: "Your share (50%)", num: true }],
    list.map(s => `<tr><td>${esc(s.sponsor)}</td><td>${esc(s.event)}</td><td>${esc(day(s.received_on))}</td>
      <td class="ep-num">${esc(cash(s.amount_cents, s.currency))}</td><td class="ep-num">${esc(cash(s.partner_share_cents, s.currency))}</td></tr>`),
    "No sponsorships recorded yet.");
}

function renderPayouts(list){
  $("pt-payouts-sec").hidden = !Array.isArray(list);
  if (!Array.isArray(list)) return;
  $("pt-payouts").innerHTML = table(["For", "Due", "Status", { label: "Amount", num: true }, "Lines"],
    list.map(p => `<tr><td>${esc(p.event || "Adjustments")}</td><td>${esc(day(p.due_on))}</td>
      <td>${tag(p.status, PAYOUT_STATUS[p.status] || p.status)}${p.paid_on ? `<br><small>Paid ${esc(day(p.paid_on))}</small>` : ""}</td>
      <td class="ep-num${p.total_cents < 0 ? " ep-neg" : ""}">${esc(cash(p.total_cents, p.currency))}</td>
      <td><details><summary>${(p.lines || []).length} line${(p.lines || []).length === 1 ? "" : "s"}</summary><dl>${(p.lines || []).map(l =>
        `<dt>${esc(LINE_TYPE[l.type] || l.type)}</dt><dd>${esc(l.description)}: ${esc(cash(l.amount_cents, p.currency))}</dd>`).join("")}</dl></details></td></tr>`),
    "No payouts yet.");
}

let costs = [];
async function loadCosts(canApprove){
  const { data, error } = await c.rpc("partner_costs_list");
  if (error) { say($("pt-approve-msg"), "error", error.message); return; }
  costs = data || [];
  $("pt-costs-sec").hidden = false;
  $("pt-costs").innerHTML = table(["Cost", "Event", "Type", { label: "Amount", num: true }, "Status", "Receipt"],
    costs.map(x => `<tr><td>${esc(COST_CATEGORIES[x.category] || x.category)}<br><small>${esc(x.description)}</small></td><td>${esc(x.event)}</td>
      <td>${x.cost_type === "shared" ? "Shared" : "Individual (yours)"}</td><td class="ep-num">${esc(cash(x.amount_cents, x.currency))}</td>
      <td>${tag(x.status, COST_STATUS[x.status] || x.status)}${x.rejection_reason ? `<br><small>Reason: ${esc(x.rejection_reason)}</small>` : ""}</td>
      <td>${x.receipt_path ? `<button type="button" class="btn btn--ghost btn--small" data-receipt="${esc(x.id)}">Open receipt</button>` : "None"}</td></tr>`),
    "No costs recorded for your locations.");
  const pending = costs.filter(x => x.status === "pending");
  $("pt-approve-sec").hidden = !canApprove;
  if (canApprove) {
    $("pt-approve").innerHTML = pending.length ? pending.map(x => `<article class="ep-approve" data-cost="${esc(x.id)}">
      <h3>${esc(cash(x.amount_cents, x.currency))} · ${esc(COST_CATEGORIES[x.category] || x.category)}</h3>
      <p>${esc(x.description)}</p><p class="muted">${esc(x.event)} · submitted ${esc(day(x.submitted_at))}${x.submitted_by ? ` by ${esc(x.submitted_by)}` : ""}</p>
      ${x.receipt_path ? `<p><button type="button" class="btn btn--ghost btn--small" data-receipt="${esc(x.id)}">Open receipt</button></p>` : `<p class="muted">No receipt attached.</p>`}
      ${x.can_decide ? `<div class="field"><label for="rj-${esc(x.id)}">Reason (needed to reject)</label><textarea id="rj-${esc(x.id)}" maxlength="500"></textarea></div>
      <div class="ep-actions"><button type="button" class="btn btn--primary" data-approve="${esc(x.id)}">Approve this cost</button>
      <button type="button" class="btn btn--ghost" data-reject="${esc(x.id)}">Reject this cost</button></div>`
      : `<p class="muted">You can't decide on this cost (you submitted it).</p>`}</article>`).join("")
      : `<p class="admin-empty">Nothing is waiting for your approval.</p>`;
  }
}

document.addEventListener("click", async e => {
  const r = e.target.closest("[data-receipt]");
  if (r) {
    const x = costs.find(k => k.id === r.dataset.receipt);
    try { await openReceipt(c, x.receipt_path); } catch (err) { say($("pt-approve-msg"), "error", err.message); }
    return;
  }
  const btn = e.target.closest("[data-approve],[data-reject]");
  if (!btn) return;
  const id = btn.dataset.approve || btn.dataset.reject, approve = Boolean(btn.dataset.approve);
  const reason = ($(`rj-${id}`)?.value || "").trim();
  const msg = $("pt-approve-msg");
  if (!approve && reason.length < 2) { say(msg, "error", "Write the reason for rejecting this cost first."); $(`rj-${id}`)?.focus(); return; }
  btn.disabled = true;
  const { error } = await c.rpc("partner_decide_cost", { p_cost: id, p_approve: approve, p_reason: approve ? null : reason });
  btn.disabled = false;
  if (error) { say(msg, "error", error.message); return; }
  say(msg, "ok", approve ? "Cost approved. The figures below include it now." : "Cost rejected. It doesn't count toward the split.");
  await load();
});

start();
