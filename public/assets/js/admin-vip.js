// VIP administration. Every action is a database function that re-checks admin + MFA and writes audit_logs.
import { $, downloadCsv, esc, guard, label, say, usd, when } from "./admin-common.js";
import { linkedinEnabled } from "./vip-common.js";

const c = await guard("admin", "admin/vip.html");
const ACCESS = { complimentary: "Complimentary", active: "Paid", canceling: "Paid (cancelling)", past_due: "Payment problem",
  expired: "Expired", suspended: "Suspended", unverified: "Email not verified", none: "None" };
let members = [];

async function loadMembers(){
  const { data, error } = await c.rpc("admin_vip_members", { p_query: $("m-q").value.trim() || null, p_access: $("m-access").value || null });
  if (error) { say("error", error.message); return; }
  members = data;
  $("m-summary").textContent = `${data.length} member${data.length === 1 ? "" : "s"}.`;
  $("m-table").innerHTML = data.length ? `<table class="data"><caption class="sr-only">VIP members</caption>
    <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Membership</th><th scope="col">Listed</th><th scope="col">Joined</th><th scope="col">Actions</th><th scope="col">Profile</th></tr></thead>
    <tbody>${data.map(m => `<tr><td>${esc(m.full_name || "—")}</td><td>${esc(m.email)}</td><td>${esc(ACCESS[m.access] || m.access)}${m.suspended_reason ? `<br><span class="muted">${esc(m.suspended_reason)}</span>` : ""}</td>
      <td>${m.listed ? "Yes" : m.hidden_by_admin ? "Hidden by admin" : m.directory_consent ? "No" : "Consent off"}</td><td>${esc(when(m.joined_at))}</td>
      <td><button class="btn btn--ghost btn--small" data-suspend="${esc(m.user_id)}" data-on="${m.access === "suspended" ? "0" : "1"}">${m.access === "suspended" ? "Restore access" : "Suspend"}<span class="sr-only"> ${esc(m.full_name || m.email)}</span></button>
          <button class="btn btn--ghost btn--small" data-hide="${esc(m.user_id)}" data-on="${m.hidden_by_admin ? "0" : "1"}">${m.hidden_by_admin ? "Show profile" : "Hide profile"}<span class="sr-only"> ${esc(m.full_name || m.email)}</span></button></td>
      <td><details><summary>View</summary><dl>${m.headline ? `<dt>Headline</dt><dd>${esc(m.headline)}</dd>` : ""}<dt>LinkedIn${m.linkedin_connected ? " (account connected)" : ""}</dt><dd>${m.linkedin_url ? `<a href="${esc(m.linkedin_url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(m.linkedin_url)}</a>` : ""}</dd>
        <dt>Looking for</dt><dd>${esc((m.seeking || []).join(", "))}</dd><dt>Can help with</dt><dd>${esc((m.offering || []).join(", "))}</dd>
        ${m.note ? `<dt>Note</dt><dd>${esc(m.note)}</dd>` : ""}<dt>Subscription</dt><dd>${esc(m.subscription_status || "none")}${m.current_period_end ? ` · until ${esc(when(m.current_period_end))}` : ""}</dd></dl></details></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No members match.</p>`;
}

async function loadCats(){
  const { data, error } = await c.from("network_categories").select("kind,key,label,position,is_active,matches").order("position");
  if (error) { say("error", error.message); return; }
  for (const kind of ["seeking", "offering"]) {
    $(`c-${kind}`).innerHTML = `<table class="data"><thead><tr><th scope="col">Label</th><th scope="col">Key</th><th scope="col">Order</th><th scope="col">Active</th>${kind === "seeking" ? '<th scope="col">Matches</th>' : ""}<th scope="col"><span class="sr-only">Edit</span></th></tr></thead>
      <tbody>${data.filter(d => d.kind === kind).map(d => `<tr><td>${esc(d.label)}</td><td><code>${esc(d.key)}</code></td><td>${d.position}</td><td>${d.is_active ? "Yes" : "No"}</td>
      ${kind === "seeking" ? `<td>${esc((d.matches || []).join(", "))}</td>` : ""}
      <td><button class="btn btn--ghost btn--small" data-edit='${esc(JSON.stringify(d))}'>Edit<span class="sr-only"> ${esc(d.label)}</span></button></td></tr>`).join("")}</tbody></table>`;
  }
}

async function loadStats(){
  const { data, error } = await c.rpc("admin_vip_stats");
  if (error) { say("error", error.message); return null; }
  const b = data.by_access || {};
  $("s-counts").innerHTML = [["Complimentary", b.complimentary], ["Paid", (b.active || 0) + (b.canceling || 0)], ["Payment problem", b.past_due],
    ["Expired", b.expired], ["Suspended", b.suspended], ["Listed in directory", data.listed]]
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v || 0}</dd></div>`).join("");
  $("s-growth").innerHTML = data.growth.length ? `<table class="data"><thead><tr><th scope="col">Month</th><th scope="col">New members</th></tr></thead>
    <tbody>${data.growth.map(g => `<tr><td>${esc(g.month)}</td><td>${g.joined}</td></tr>`).join("")}</tbody></table>` : `<p class="admin-empty">No members yet.</p>`;
  $("s-revenue").innerHTML = [["Collected", usd(data.revenue.collected_cents)], ["Paid invoices", data.revenue.paid_invoices], ["Failed payments", data.revenue.failed_invoices]]
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
  const liOn = await linkedinEnabled();
  $("s-linkedin").dataset.kind = liOn ? "ok" : "error";
  $("s-linkedin").textContent = liOn
    ? "LinkedIn sign-in is ON (Supabase linkedin_oidc provider enabled). Members can Continue with LinkedIn and connect their accounts."
    : "LinkedIn sign-in is OFF: Supabase → Authentication → Sign In / Providers → LinkedIn (OIDC) is not enabled, so the LinkedIn buttons are shown disabled. Follow SETUP.md §8 (LinkedIn Developer app + Client ID/Secret + Allow manual linking).";
  const { data: h } = await c.rpc("admin_vip_profile_health");
  if (h) $("s-health").innerHTML = [["Profiles", h.profiles, ""], ["With headline", h.with_headline, ""], ["LinkedIn connected", h.linkedin_connected, ""],
    ["LinkedIn photo", h.linkedin_photo, "From the LinkedIn account"], ["Uploaded photo", h.uploaded_photo, ""], ["Card shows a photo", h.shown_with_photo, "Others show initials"],
    ["Accepted guidelines", h.guidelines_accepted, ""]]
    .map(([k, v, s]) => `<div><dt>${esc(k)}</dt><dd>${esc(v ?? 0)}<small>${esc(s)}</small></dd></div>`).join("");
  return data;
}

if (c) {
  $("admin-status").hidden = true; $("app").hidden = false;
  const tabs = ["members", "cats", "offer", "stats", "reports"];
  tabs.forEach((t, i) => $(`t-${t}`).addEventListener("click", () => tabs.forEach(o => {
    const on = o === t; $(`t-${o}`).setAttribute("aria-selected", on); $(`t-${o}`).tabIndex = on ? 0 : -1; $(`p-${o}`).hidden = !on;
  })));
  let qTimer;
  $("m-q").addEventListener("input", () => { clearTimeout(qTimer); qTimer = setTimeout(loadMembers, 300); });
  $("m-access").addEventListener("change", loadMembers);
  $("m-csv").addEventListener("click", () => downloadCsv(`vip-members-${new Date().toISOString().slice(0, 10)}.csv`,
    ["Name", "Headline", "Email", "LinkedIn", "LinkedIn connected", "Membership", "Listed in directory", "Joined", "Looking for", "Can help with", "Subscription"],
    members.map(m => [m.full_name, m.headline || "", m.email, m.linkedin_url, m.linkedin_connected ? "Yes" : "No", ACCESS[m.access] || m.access, m.listed ? "Yes" : "No", when(m.joined_at),
      (m.seeking || []).join("; "), (m.offering || []).join("; "), m.subscription_status || ""])));
  $("m-table").addEventListener("click", async e => {
    const b = e.target.closest("button[data-suspend],button[data-hide]"); if (!b) return;
    const on = b.dataset.on === "1"; let reason = null;
    if (b.dataset.suspend && on) { reason = prompt("Reason for suspending (shown to the member):", ""); if (reason === null) return; }
    b.disabled = true;
    const { error } = b.dataset.suspend
      ? await c.rpc("admin_vip_set_suspended", { p_user: b.dataset.suspend, p_suspended: on, p_reason: reason })
      : await c.rpc("admin_vip_moderate_profile", { p_user: b.dataset.hide, p_hidden: on, p_note: null });
    if (error) { say("error", error.message); b.disabled = false; return; }
    say("ok", "Saved. The change is recorded in the audit log.");
    loadMembers();
  });
  $("c-seeking").parentElement.parentElement.addEventListener("click", e => {
    const b = e.target.closest("button[data-edit]"); if (!b) return;
    const d = JSON.parse(b.dataset.edit); const f = $("cat-form");
    f.kind.value = d.kind; f.key.value = d.key; f.label.value = d.label; f.position.value = d.position; f.active.checked = d.is_active;
    f.match_keys.value = (d.matches || []).join(", "); f.label.focus();
  });
  $("cat-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target; const m = f.querySelector(".form-msg");
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const matches = f.kind.value === "seeking" ? f.match_keys.value.split(",").map(x => x.trim()).filter(Boolean) : null;
    const { error } = await c.rpc("admin_upsert_network_category", { p_kind: f.kind.value, p_key: f.key.value.trim(), p_label: f.label.value,
      p_position: Number(f.position.value || 100), p_active: f.active.checked, p_matches: matches });
    m.dataset.kind = error ? "error" : "ok"; m.textContent = error ? error.message : "Tag saved."; m.hidden = false;
    if (!error) loadCats();
  });
  $("offer-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target; const m = f.querySelector(".form-msg");
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const { error } = await c.rpc("admin_update_vip_offer", { p_complimentary_until: f.until.value, p_monthly_price_cents: Math.round(Number(f.price.value) * 100) });
    m.dataset.kind = error ? "error" : "ok"; m.textContent = error ? error.message : "Offer saved. The website shows the new date and price."; m.hidden = false;
  });
  const stats = await loadStats();
  if (stats?.offer) { $("offer-form").until.value = stats.offer.complimentary_until; $("offer-form").price.value = (stats.offer.monthly_price_cents / 100).toFixed(2); }
  await Promise.all([loadMembers(), loadCats()]);
}

// ---------- Member reports (confidential; admin decisions only, no automatic suspension) ----------
const REASON = { spam: "Spam or unsolicited sales", harassment: "Harassment or inappropriate behavior", fake: "Fake profile or scam", other: "Other" };
const ACTIONS = [["warn", "Warn"], ["suspend", "Suspend membership"], ["reinstate", "Reinstate"], ["resolve", "Resolve"], ["dismiss", "Dismiss"]];
async function loadReports(){
  const { data, error } = await c.rpc("admin_member_reports", { p_status: $("r-status").value || null });
  if (error) { $("r-table").innerHTML = `<p class="admin-empty">${esc(error.message)}</p>`; return; }
  const open = (data || []).filter(r => r.status === "open").length;
  $("r-count").hidden = !open; $("r-count").textContent = open;
  const list = data || [];
  $("r-table").innerHTML = list.length ? `<table class="data"><caption class="sr-only">Member reports</caption>
    <thead><tr><th scope="col">Received</th><th scope="col">Reported member</th><th scope="col">Reason</th><th scope="col">Reporter</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
    <tbody>${list.map(r => `<tr><td>${esc(when(r.created_at))}</td>
      <td>${esc(r.reported_name || "(deleted account)")}<br><span class="muted">${esc(r.reported_email || "")} · ${esc(ACCESS[r.reported_access] || r.reported_access)}${r.reported_open_reports > 1 ? ` · ${r.reported_open_reports} open reports` : ""}</span>
        ${r.reported_linkedin ? `<br><a href="${esc(r.reported_linkedin)}" target="_blank" rel="noopener noreferrer nofollow">LinkedIn profile</a>` : ""}</td>
      <td>${esc(REASON[r.reason] || r.reason)}${r.details ? `<details><summary>Details</summary><p>${esc(r.details)}</p></details>` : ""}</td>
      <td>${esc(r.reporter_name || "(deleted account)")}<br><span class="muted">${esc(r.reporter_email || "")}</span></td>
      <td>${esc(label(r.status))}${r.admin_note ? `<br><span class="muted">${esc(r.admin_note)}</span>` : ""}</td>
      <td class="report-actions">${ACTIONS.map(([a, l]) => `<button class="btn btn--ghost btn--small" type="button" data-act="${a}" data-id="${esc(r.id)}">${esc(l)}<span class="sr-only"> (report about ${esc(r.reported_name || "deleted account")})</span></button>`).join("")}</td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No reports${$("r-status").value ? " with this status" : ""}.</p>`;
}
if (c) {
  $("r-status").addEventListener("change", loadReports);
  $("r-table").addEventListener("click", async e => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const act = b.dataset.act;
    const ask = { warn: "Warning shown to the member (dashboard and email):", suspend: "Reason for the suspension (shown to the member):",
                  reinstate: "Note (optional):", resolve: "Note (optional):", dismiss: "Note (optional):" }[act];
    const note = prompt(ask);
    if (note === null) return;
    b.disabled = true;
    const { error } = await c.rpc("admin_handle_report", { p_report: b.dataset.id, p_action: act, p_note: note.trim() || null });
    const m = $("r-msg"); m.hidden = false; m.dataset.kind = error ? "error" : "ok";
    m.textContent = error ? error.message : "Done. The action was logged.";
    b.disabled = false;
    if (!error) { await loadReports(); if (["suspend", "reinstate"].includes(act)) loadMembers(); }
  });
  loadReports();
}
