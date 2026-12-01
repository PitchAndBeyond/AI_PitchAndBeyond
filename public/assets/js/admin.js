// Minimal admin dashboard. The browser checks here are for convenience only: every read is filtered by
// RLS (admin + MFA-verified session) and every status change goes through admin_set_status(), which
// re-checks the caller, enforces the status allow-list and writes audit_logs.
import { getClient } from "./supabase.js";
import { esc, monthLabel } from "./util.js";

const $ = id => document.getElementById(id);
const statusEl = $("admin-status");
const say = (kind, text) => { statusEl.dataset.kind = kind; statusEl.textContent = text; statusEl.hidden = false; };
const toLogin = () => { location.href = "../login.html?next=admin/index.html"; };

const when = v => v ? new Date(v).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" }) : "";
const eventName = r => r.events ? `${monthLabel(r.events.planned_month)} — ${r.events.theme}` : "Any event";
const list = v => Array.isArray(v) ? v.join(", ") : (v ?? "");
const yesNo = v => v === true ? "Yes" : v === false ? "No" : "";
const link = v => v ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer nofollow">${esc(v)}</a>` : "";

// Columns: [key, label, value fn]. "show" columns appear in the table; "more" appear in the row details.
// Every column (show + more) is exported to CSV.
const TABS = [
  { key: "event_waitlist", label: "Waitlist",
    select: "id,created_at,name,email,category,interests,marketing_consent,status,events(theme,planned_month)",
    statuses: ["waiting", "notified", "converted", "removed"],
    show: [["created_at", "Joined", r => when(r.created_at)], ["name", "Name"], ["email", "Email"], ["event", "Event", eventName], ["category", "Attending as"]],
    more: [["interests", "Interests"], ["marketing_consent", "Marketing consent", r => yesNo(r.marketing_consent)]] },
  { key: "startup_applications", label: "Startup applications",
    select: "id,created_at,founder_name,email,startup_name,website_url,linkedin_url,industry,stage,company_location,short_description,problem,ai_application,demo_available,looking_for,pitch_deck_url,media_consent,status,events(theme,planned_month)",
    statuses: ["submitted", "under_review", "waitlisted", "approved", "rejected", "withdrawn"],
    readOnlyStatuses: ["payment_pending", "confirmed"],
    show: [["created_at", "Received", r => when(r.created_at)], ["startup_name", "Startup"], ["founder_name", "Founder"], ["email", "Email"], ["stage", "Stage"], ["event", "Preferred event", eventName]],
    more: [["short_description", "Short description"], ["problem", "Problem"], ["ai_application", "AI application"], ["industry", "Industry"],
      ["company_location", "Location"], ["demo_available", "Demo available"], ["looking_for", "Looking for", r => list(r.looking_for)],
      ["website_url", "Website", null, link], ["linkedin_url", "LinkedIn", null, link], ["pitch_deck_url", "Pitch deck", null, link],
      ["media_consent", "Media consent", r => yesNo(r.media_consent)]] },
  { key: "investor_interests", label: "Investor interest",
    select: "id,created_at,name,email,organization,linkedin_url,category,investment_interests,preferred_stages,complimentary_admission,status,events(theme,planned_month)",
    statuses: ["submitted", "needs_info", "approved", "rejected"],
    show: [["created_at", "Received", r => when(r.created_at)], ["name", "Name"], ["organization", "Organization"], ["email", "Email"], ["category", "Category"], ["event", "Preferred event", eventName]],
    more: [["investment_interests", "Investment interests"], ["preferred_stages", "Preferred stages", r => list(r.preferred_stages)],
      ["linkedin_url", "LinkedIn", null, link], ["complimentary_admission", "Complimentary admission", r => yesNo(r.complimentary_admission)]] },
  { key: "partner_inquiries", label: "Partner inquiries",
    select: "id,created_at,name,company,email,partnership_interest,city,contributions,proposed_contribution,message,status",
    statuses: ["new", "in_conversation", "confirmed", "declined"],
    show: [["created_at", "Received", r => when(r.created_at)], ["company", "Company"], ["name", "Name"], ["email", "Email"], ["partnership_interest", "Interest"]],
    more: [["city", "City"], ["contributions", "Contributions", r => list(r.contributions)], ["proposed_contribution", "Proposed contribution"], ["message", "Message"]] },
  { key: "contact_messages", label: "Contact messages",
    select: "id,created_at,name,email,topic,message,status",
    statuses: ["new", "replied", "closed"],
    show: [["created_at", "Received", r => when(r.created_at)], ["name", "Name"], ["email", "Email"], ["topic", "Topic"]],
    more: [["message", "Message"]] },
  { key: "vip_interest", label: "VIP list",
    select: "id,created_at,name,email,professional_title,linkedin_url,interests,marketing_consent,status",
    statuses: ["new", "invited", "removed"],
    show: [["created_at", "Joined", r => when(r.created_at)], ["name", "Name"], ["email", "Email"], ["professional_title", "Title"]],
    more: [["interests", "Looking for"], ["linkedin_url", "LinkedIn", null, link], ["marketing_consent", "Marketing consent", r => yesNo(r.marketing_consent)]] },
];
const label = s => s.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
const val = (r, [k, , fn]) => String(fn ? fn(r) : (r[k] ?? ""));

const c = await getClient();
let current = TABS[0];
const rows = {};

async function guard(){
  if (!c) { say("error", "The admin dashboard needs the database connection. The site is in preview mode."); return false; }
  const { data: s } = await c.auth.getSession();
  if (!s.session) { toLogin(); return false; }
  const { data: aal } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") { toLogin(); return false; }
  const { data: ok } = await c.rpc("is_admin");
  if (ok !== true) { say("error", "This account doesn't have admin access. Ask a super administrator to grant it."); return false; }
  return true;
}

async function load(tab){
  const { data, error } = await c.from(tab.key).select(tab.select).order("created_at", { ascending: false }).limit(5000);
  if (error) { say("error", `Couldn't load ${tab.label.toLowerCase()}: ${error.message}`); return []; }
  rows[tab.key] = data;
  document.querySelector(`[data-tab="${tab.key}"] .count`).textContent = data.length;
  return data;
}

function filtered(tab){
  const q = $("q").value.trim().toLowerCase();
  const st = $("status-filter").value;
  return (rows[tab.key] || []).filter(r => (!st || r.status === st) &&
    (!q || [...tab.show, ...tab.more].some(col => val(r, col).toLowerCase().includes(q))));
}

function render(){
  const tab = current, list = filtered(tab);
  const total = (rows[tab.key] || []).length;
  $("summary").textContent = `${list.length} of ${total} ${tab.label.toLowerCase()} shown.`;
  if (!list.length) { $("table").innerHTML = `<p class="admin-empty">Nothing here yet.</p>`; return; }
  const all = [...tab.statuses, ...(tab.readOnlyStatuses || [])];
  $("table").innerHTML = `<table class="data"><caption class="sr-only">${esc(tab.label)}</caption>
    <thead><tr>${tab.show.map(([, l]) => `<th scope="col">${esc(l)}</th>`).join("")}<th scope="col">Status</th><th scope="col">Details</th></tr></thead>
    <tbody>${list.map(r => `<tr>
      ${tab.show.map(col => `<td>${esc(val(r, col))}</td>`).join("")}
      <td>${(tab.readOnlyStatuses || []).includes(r.status) ? esc(label(r.status)) :
        `<label class="sr-only" for="st-${esc(r.id)}">Status for ${esc(val(r, tab.show[1]))}</label>
        <select id="st-${esc(r.id)}" data-id="${esc(r.id)}">${all.filter(s => tab.statuses.includes(s) || s === r.status)
          .map(s => `<option value="${s}"${s === r.status ? " selected" : ""}>${esc(label(s))}</option>`).join("")}</select>`}</td>
      <td><details><summary>View</summary><dl>${tab.more.map(([k, l, fn, html]) => {
        const v = val(r, [k, l, fn]); return v ? `<dt>${esc(l)}</dt><dd>${html ? html(r[k]) : esc(v)}</dd>` : ""; }).join("")}</dl></details></td>
    </tr>`).join("")}</tbody></table>`;
}

async function selectTab(tab){
  current = tab;
  document.querySelectorAll("#tabs button").forEach(b => {
    const on = b.dataset.tab === tab.key;
    b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1;
  });
  $("panel").setAttribute("aria-labelledby", `tab-${tab.key}`);
  $("status-filter").innerHTML = `<option value="">All statuses</option>` +
    [...tab.statuses, ...(tab.readOnlyStatuses || [])].map(s => `<option value="${s}">${esc(label(s))}</option>`).join("");
  $("table").innerHTML = `<p class="admin-empty">Loading…</p>`;
  if (!rows[tab.key]) await load(tab);
  render();
}

// CSV with spreadsheet-formula protection (cells starting with = + - @ are prefixed with ').
function csvCell(v){
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
function exportCsv(){
  const tab = current, cols = [...tab.show, ...tab.more, ["status", "Status"]];
  const lines = [cols.map(([, l]) => csvCell(l)).join(","),
    ...filtered(tab).map(r => cols.map(col => csvCell(val(r, col))).join(","))];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob),
    download: `${tab.key}-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

if (await guard()) {
  statusEl.hidden = true;
  $("admin-app").hidden = false;
  $("tabs").innerHTML = TABS.map(t => `<button role="tab" id="tab-${t.key}" data-tab="${t.key}" aria-controls="panel" aria-selected="false" tabindex="-1">${esc(t.label)}<span class="count"></span></button>`).join("");
  const buttons = [...document.querySelectorAll("#tabs button")];
  buttons.forEach((b, i) => {
    b.addEventListener("click", () => selectTab(TABS[i]));
    b.addEventListener("keydown", e => {   // arrow-key navigation between tabs
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      const n = buttons[(i + d + buttons.length) % buttons.length]; n.focus(); n.click();
    });
  });
  $("q").addEventListener("input", render);
  $("status-filter").addEventListener("change", render);
  $("export").addEventListener("click", exportCsv);
  $("table").addEventListener("change", async e => {
    const sel = e.target.closest("select[data-id]"); if (!sel) return;
    const row = rows[current.key].find(r => r.id === sel.dataset.id);
    const before = row.status;
    sel.disabled = true;
    const { error } = await c.rpc("admin_set_status", { p_entity: current.key, p_id: row.id, p_status: sel.value });
    sel.disabled = false;
    if (error) { sel.value = before; say("error", `Status not changed: ${error.message}`); return; }
    row.status = sel.value;
    say("ok", `Status changed to "${label(sel.value)}". The change is recorded in the audit log.`);
  });
  await selectTab(TABS[0]);
  TABS.slice(1).forEach(load);   // fill the counts on the other tabs
}
