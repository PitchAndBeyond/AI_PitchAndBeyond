// Admin → Managing partners. Assign or revoke the European Managing Partner role, choose the locations (and single
// events) each partner sees, switch data groups on or off, and read the audit log. Every call is re-checked in the
// database (is_admin() with MFA); a partner's access is recomputed on each of their requests, so changes here take
// effect immediately. The browser never decides access.
import { $, errText, esc, eventLabel, guard, say, when } from "./admin-common.js";
import { day, GROUPS, PARTNER_STATE, tag } from "./partner-common.js";

const c = await guard("admin", "admin/managing-partners.html");
let partners = [], cities = [], events = [], selected = null, candidate = null;
const formMsg = (form, kind, text) => { const m = form.querySelector(".form-msg"); m.dataset.kind = kind; m.textContent = text; m.hidden = false; };
const ACTION = { partner_assigned: "Assigned", partner_dates_changed: "Dates changed", partner_revoked: "Revoked",
  partner_location_added: "Location added", partner_location_removed: "Location removed", partner_event_access: "Event access changed",
  partner_permissions_changed: "Data access changed", partner_cost_created: "Cost created", partner_cost_edited: "Cost edited",
  partner_cost_approved: "Cost approved", partner_cost_rejected: "Cost rejected", partner_cost_deleted: "Cost deleted",
  partner_cost_receipt: "Receipt changed", partner_sponsorship_added: "Sponsorship added", partner_sponsorship_edited: "Sponsorship edited",
  partner_sponsorship_deleted: "Sponsorship deleted", partner_payout_created: "Payout created", partner_payout_paid: "Payout marked paid",
  partner_deleted: "Deleted" };

if (c) {
  $("admin-status").hidden = true;
  $("app").hidden = false;
  $("as-start").value = new Date().toISOString().slice(0, 10);
  const [ci, ev] = await Promise.all([
    c.from("cities").select("id,name,country_code,market_level").order("name"),
    c.from("events").select("id,theme,event_type,planned_month,city_id,starts_at").order("planned_month")]);
  cities = ci.data || []; events = ev.data || [];
  wire();
  await loadPartners();
}

async function loadPartners(){
  const { data, error } = await c.rpc("admin_partners");
  if (error) return say("error", errText(error));
  partners = data || [];
  $("pa-list").innerHTML = partners.length ? `<table class="data"><thead><tr><th scope="col">Partner</th><th scope="col">Access</th><th scope="col">Dates</th>
    <th scope="col">Locations</th><th scope="col">Events visible</th><th scope="col">Data groups on</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${partners.map(p => {
      const on = GROUPS.filter(g => p.permissions?.[g.key]).length;
      const warn = p.pending_shared_costs > 0 && !p.permissions?.cost_approvals && p.state === "active";
      return `<tr><td>${esc(p.person?.name || "Deleted account")}<br><small>${esc(p.person?.email || "")}</small></td>
        <td>${tag(p.state, PARTNER_STATE[p.state] || p.state)}</td>
        <td>${esc(day(p.starts_on))} – ${esc(p.ends_on ? day(p.ends_on) : "no end date")}</td>
        <td>${esc((p.locations || []).map(l => l.name).join(", ") || "None")}</td><td>${esc(String(p.events_visible))}</td>
        <td>${on} of ${GROUPS.length}${warn ? `<br><small class="ep-neg">${p.pending_shared_costs} cost(s) waiting, but Cost approvals is off</small>` : ""}</td>
        <td class="ep-row-actions"><button type="button" class="btn btn--ghost btn--small" data-manage="${esc(p.id)}">Manage</button>${p.state === "revoked"
          ? ` <button type="button" class="btn btn--ghost btn--small" data-delete="${esc(p.id)}">Delete</button>` : ""}</td></tr>`;
    }).join("")}</tbody></table>` : `<p class="admin-empty">No managing partners yet. Search for a VIP member above to assign one.</p>`;
  if (selected) renderDetail(partners.find(p => p.id === selected));
}

function openPartnersFor(cityId, exceptId){
  const p = partners.find(x => x.id !== exceptId && ["active", "scheduled"].includes(x.state) && (x.locations || []).some(l => l.city_id === cityId));
  return p ? (p.person?.name || "another partner") : null;
}

function renderDetail(p){
  const box = $("pa-detail");
  if (!p) { box.innerHTML = ""; return; }
  const closed = p.state === "revoked";
  const byCountry = {};
  for (const ci of cities) (byCountry[ci.country_code] ||= []).push(ci);
  const assigned = new Set((p.locations || []).map(l => l.city_id));
  const cityName = id => cities.find(x => x.id === id)?.name || "";
  box.innerHTML = `<section class="ep-panel" aria-labelledby="pd-h">
    <h3 id="pd-h">${esc(p.person?.name || "Deleted account")} ${tag(p.state, PARTNER_STATE[p.state] || p.state)}</h3>
    ${closed ? `<p class="muted">Access was revoked ${esc(when(p.revoked_at))}${p.revoke_reason ? ` (${esc(p.revoke_reason)})` : ""}. To give access again, assign the member again.</p>
    <h4>Delete this partner</h4>
    <p class="muted">Removes this revoked partner from the list, with their locations and data access settings. Their account and VIP membership aren't affected, and the audit log keeps a record. Partners with costs, sponsorships or payouts on record can't be deleted.</p>
    <div class="ep-actions"><button type="button" class="btn btn--danger" data-delete="${esc(p.id)}">Delete this partner</button></div>` : `
    <h4>Access dates</h4>
    <form class="form form--wide" id="dates-form" novalidate><div class="admin-bar">
      <div class="field"><label for="pd-start">Start date</label><input id="pd-start" name="start" type="date" required value="${esc(p.starts_on)}"></div>
      <div class="field"><label for="pd-end">End date (optional, last day of access)</label><input id="pd-end" name="end" type="date" value="${esc(p.ends_on || "")}"></div>
      <button class="btn btn--ghost" type="submit">Save dates</button></div>
      <p class="form-msg" role="status" aria-live="polite" hidden></p></form>

    <h4>Locations</h4>
    <p class="muted">The partner sees every event at the locations ticked here, past and future, and nothing else. There is no access by country or region: a new location stays invisible until you tick it. Unticking removes access at once.</p>
    <div class="ep-locations">${Object.keys(byCountry).sort().map(cc => `<fieldset><legend>${esc(cc)}</legend>${byCountry[cc].map(ci => {
      const other = openPartnersFor(ci.id, p.id);
      return `<label class="check"><input type="checkbox" data-city="${esc(ci.id)}"${assigned.has(ci.id) ? " checked" : ""}${other && !assigned.has(ci.id) ? " disabled" : ""}>
        <span>${esc(ci.name)}${ci.market_level === "country" ? " (whole country)" : ""}${other && !assigned.has(ci.id) ? ` <small>assigned to ${esc(other)}</small>` : ""}</span></label>`;
    }).join("")}</fieldset>`).join("")}</div>
    <p class="form-msg" id="loc-msg" role="status" aria-live="polite" hidden></p>

    <h4>Single events (optional)</h4>
    <p class="muted">Give access to one event outside the assigned locations, or hide one event of an assigned location.</p>
    <form class="form form--wide" id="ov-form" novalidate><div class="admin-bar">
      <div class="field"><label for="ov-event">Event</label><select id="ov-event" name="event" required><option value="">Choose an event</option>${events.map(e =>
        `<option value="${esc(e.id)}">${esc(eventLabel(e))} (${esc(cityName(e.city_id))})</option>`).join("")}</select></div>
      <div class="field"><label for="ov-mode">Access</label><select id="ov-mode" name="mode"><option value="grant">Give access to this event</option><option value="exclude">Hide this event</option></select></div>
      <button class="btn btn--ghost" type="submit">Save event access</button></div>
      <p class="form-msg" role="status" aria-live="polite" hidden></p></form>
    ${(p.overrides || []).length ? `<ul class="checklist">${p.overrides.map(o => `<li class="done">${o.mode === "grant" ? "Access to" : "Hidden:"} ${esc(o.label || "")}
      <button type="button" class="linklike" data-ov-remove="${esc(o.event_id)}">Remove</button></li>`).join("")}</ul>` : ""}

    <h4>Data access</h4>
    <p class="muted">Switched-off groups aren't sent to the partner at all; the database leaves them out of every answer.</p>
    <form id="perm-form" novalidate>
      <div class="ep-perms">${GROUPS.map(g => `<label class="check"><input type="checkbox" name="${esc(g.key)}"${p.permissions?.[g.key] ? " checked" : ""}>
        <span>${esc(g.label)}<small>${esc(g.note)}</small></span></label>`).join("")}</div>
      <div class="ep-actions"><button class="btn btn--primary" type="submit">Save data access</button>
        <button class="btn btn--ghost" type="button" id="preset-btn">Apply the European partnership model (all groups on)</button></div>
      <p class="form-msg" role="status" aria-live="polite" hidden></p>
    </form>

    <h4>Revoke access</h4>
    <form class="form form--wide" id="revoke-form" novalidate><div class="admin-bar">
      <div class="field"><label for="rv-reason">Reason (optional, kept in the audit log)</label><input id="rv-reason" name="reason" maxlength="300"></div>
      <button class="btn btn--danger" type="submit">Revoke partner access now</button></div>
      <p class="form-msg" role="status" aria-live="polite" hidden></p></form>`}

    <h4>Audit log</h4>
    <div class="table-wrap" id="pd-audit"><p class="admin-empty">Loading…</p></div>
  </section>`;
  loadAudit(p.id);
}

const brief = v => v == null ? "—" : typeof v === "object"
  ? Object.entries(v).filter(([k]) => !["id", "assignment_id", "version", "updated_at", "updated_by", "created_by"].includes(k))
      .map(([k, x]) => `${k}: ${x === null ? "—" : typeof x === "object" ? JSON.stringify(x) : x}`).join("\n")
  : String(v);
async function loadAudit(id){
  const { data, error } = await c.rpc("admin_partner_audit", { p_assignment: id, p_limit: 200 });
  const el = $("pd-audit");
  if (!el) return;
  if (error) { el.innerHTML = `<p class="admin-empty">${esc(errText(error))}</p>`; return; }
  el.innerHTML = (data || []).length ? `<table class="data ep-audit"><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Change</th>
    <th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>${data.map(a => `<tr><td>${esc(when(a.at))}</td><td>${esc(a.actor || "System")}</td>
    <td>${esc(ACTION[a.action] || a.action)}</td><td><code>${esc(brief(a.before))}</code></td><td><code>${esc(brief(a.after))}</code></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No changes recorded yet.</p>`;
}

async function call(name, args, msgEl){
  const { data, error } = await c.rpc(name, args);
  if (error) { if (msgEl) { msgEl.dataset.kind = "error"; msgEl.textContent = errText(error); msgEl.hidden = false; } return { error }; }
  return { data };
}

function wire(){
  $("find-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.currentTarget, q = f.q.value.trim();
    if (q.length < 2) return formMsg(f, "error", "Type at least 2 characters.");
    const { data, error } = await c.rpc("admin_partner_candidates", { p_query: q });
    if (error) return formMsg(f, "error", errText(error));
    f.querySelector(".form-msg").hidden = true;
    const list = $("find-list"); list.hidden = false;
    list.innerHTML = (data || []).length ? `<table class="data"><thead><tr><th scope="col">Member</th><th scope="col">VIP access</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>${data.map(m =>
      `<tr><td>${esc(m.name)}<br><small>${esc(m.email)}</small></td><td>${esc(m.vip_access)}</td><td>${m.has_open_assignment ? "Already a partner"
        : `<button type="button" class="btn btn--ghost btn--small" data-pick="${esc(m.user_id)}" data-name="${esc(m.name)}">Choose</button>`}</td></tr>`).join("")}</tbody></table>`
      : `<p class="admin-empty">No current VIP member matches. Only VIP members can be assigned.</p>`;
  });
  $("assign-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.currentTarget;
    if (!candidate) return;
    if (!f.start.value) return formMsg(f, "error", "Choose a start date.");
    const { data, error } = await c.rpc("admin_assign_partner", { p_user: candidate.id, p_starts: f.start.value, p_ends: f.end.value || null });
    if (error) return formMsg(f, "error", errText(error));
    formMsg(f, "ok", `${candidate.name} is now a European Managing Partner. Choose their locations and data access below.`);
    $("find-list").hidden = true; candidate = null;
    selected = data;
    await loadPartners();
  });
  document.addEventListener("click", async e => {
    const pick = e.target.closest("[data-pick]");
    if (pick) {
      candidate = { id: pick.dataset.pick, name: pick.dataset.name };
      $("assign-form").hidden = false; $("assign-who").textContent = `Assign ${candidate.name}:`;
      $("assign-form").querySelector(".form-msg").hidden = true;
      $("as-start").focus();
      return;
    }
    const del = e.target.closest("[data-delete]");
    if (del) {
      const p = partners.find(x => x.id === del.dataset.delete), msg = $("pa-msg");
      if (!p || !confirm(`Delete ${p.person?.name || "this partner"} from managing partners? Their locations and data access settings are removed. This can't be undone.`)) return;
      del.disabled = true;
      const { error } = await c.rpc("admin_delete_managing_partner", { p_assignment: p.id });
      del.disabled = false;
      if (error) { msg.dataset.kind = "error"; msg.textContent = errText(error); msg.hidden = false; msg.scrollIntoView({ block: "center" }); return; }
      if (selected === p.id) selected = null;
      msg.dataset.kind = "ok"; msg.textContent = `${p.person?.name || "The partner"} was deleted.`; msg.hidden = false;
      await loadPartners();
      return;
    }
    const m = e.target.closest("[data-manage]");
    if (m) { selected = m.dataset.manage; renderDetail(partners.find(p => p.id === selected)); $("pd-h")?.scrollIntoView({ block: "start" }); return; }
    const rm = e.target.closest("[data-ov-remove]");
    if (rm) { const r = await call("admin_set_partner_event_access", { p_assignment: selected, p_event: rm.dataset.ovRemove, p_mode: null }, $("loc-msg")); if (!r.error) await loadPartners(); return; }
    if (e.target.id === "preset-btn") {
      const f = $("perm-form");
      const r = await call("admin_apply_partner_preset", { p_assignment: selected, p_preset: "european_partnership_model" }, f.querySelector(".form-msg"));
      if (!r.error) { await loadPartners(); formMsg($("perm-form"), "ok", "Every data group is on (European partnership model)."); }
    }
  });
  document.addEventListener("change", async e => {
    const box = e.target.closest("[data-city]");
    if (!box) return;
    box.disabled = true;
    const r = await call("admin_set_partner_location", { p_assignment: selected, p_city: box.dataset.city, p_assigned: box.checked }, $("loc-msg"));
    if (r.error) { box.checked = !box.checked; box.disabled = false; return; }
    await loadPartners();
    const msg = $("loc-msg"); msg.dataset.kind = "ok"; msg.textContent = box.checked ? "Location added." : "Location removed. The partner no longer sees its events."; msg.hidden = false;
  });
  document.addEventListener("submit", async e => {
    const f = e.target;
    if (!["dates-form", "ov-form", "perm-form", "revoke-form"].includes(f.id)) return;
    e.preventDefault();
    const msg = f.querySelector(".form-msg");
    if (f.id === "dates-form") {
      const r = await call("admin_update_partner_dates", { p_assignment: selected, p_starts: f.start.value, p_ends: f.end.value || null }, msg);
      if (!r.error) { await loadPartners(); formMsg($("dates-form"), "ok", "Dates saved."); }
    } else if (f.id === "ov-form") {
      if (!f.event.value) return formMsg(f, "error", "Choose an event.");
      const r = await call("admin_set_partner_event_access", { p_assignment: selected, p_event: f.event.value, p_mode: f.mode.value }, msg);
      if (!r.error) await loadPartners();
    } else if (f.id === "perm-form") {
      const perms = Object.fromEntries(GROUPS.map(g => [g.key, f.elements[g.key].checked]));
      const r = await call("admin_set_partner_permissions", { p_assignment: selected, p_permissions: perms }, msg);
      if (!r.error) { await loadPartners(); formMsg($("perm-form"), "ok", "Data access saved. It applies to the partner's next request."); }
    } else if (f.id === "revoke-form") {
      const p = partners.find(x => x.id === selected);
      if (!confirm(`Revoke ${p?.person?.name || "this partner"}'s access now? They lose access to every location immediately.`)) return;
      const r = await call("admin_revoke_partner", { p_assignment: selected, p_reason: f.reason.value.trim() || null }, msg);
      if (!r.error) await loadPartners();
    }
  });
}
