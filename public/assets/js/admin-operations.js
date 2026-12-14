// Admin → Operations: email delivery, scheduled jobs, Stripe webhooks/payments, free-plan usage and alert settings.
// Everything comes from admin_ops_health() / admin_email_outbox() (admin + MFA, checked in the database). No secrets,
// keys or email contents are ever sent to the browser: the delivery log has recipients, types and errors only.
import { $, esc, guard, label, say, usd, when } from "./admin-common.js";

const c = await guard("admin", "admin/operations.html");
const PAGE = 50;
let health = null, page = 0, total = 0, rows = [];

const JOBS = {
  "send-emails": "Sends queued emails (every minute)",
  "release-reservations": "Releases unpaid ticket holds",
  "presenter-payments": "Presenter payment reminders and deadlines",
  "event-reminders": "Event reminder emails",
  "vip-membership": "VIP reminders and expiries",
  "ops-health-check": "Hourly operations check and alert email",
  "complete-events": "Marks past events as completed (daily)",
  "retention": "Removes old operational data (daily)",
};
const MB = b => b == null ? null : Math.round(b / 1048576);
const n = v => Number(v ?? 0);
const fmt = v => new Intl.NumberFormat("en-US").format(n(v));
const stat = (k, v, s = "") => `<div><dt>${esc(k)}</dt><dd>${esc(v)}<small>${esc(s)}</small></dd></div>`;

// A labelled bar against a limit: warning from 80%, over the limit from 100%.
function meter(name, used, limit, unit = "", note = ""){
  if (used == null) return `<div class="ops-meter"><p><strong>${esc(name)}</strong> <span class="muted">Not measurable from the database${note ? `: ${esc(note)}` : "."}</span></p></div>`;
  const pct = limit > 0 ? Math.round(used / limit * 100) : 0;
  const level = pct >= 100 ? "over" : pct >= 80 ? "near" : "ok";
  const word = level === "over" ? "Limit reached" : level === "near" ? "Getting close" : "";
  return `<div class="ops-meter" data-level="${level}">
    <p><strong>${esc(name)}</strong> ${esc(fmt(used))}${esc(unit)} of ${esc(fmt(limit))}${esc(unit)} (${pct}%)${word ? ` <span class="ops-flag">${esc(word)}</span>` : ""}</p>
    <progress max="100" value="${Math.min(pct, 100)}" aria-label="${esc(name)}: ${pct}% of the limit"></progress>
    ${note ? `<p class="muted">${esc(note)}</p>` : ""}</div>`;
}

function renderIssues(h){
  const issues = h.issues || [];
  $("ops-checked").textContent = `Checked ${when(h.checked_at)}`;
  $("ops-issues").innerHTML = issues.length
    ? `<div class="notice notice--warning"><p><strong>${issues.length} ${issues.length === 1 ? "thing needs" : "things need"} attention</strong></p>
        <ul class="ops-issues">${issues.map(i => `<li data-level="${esc(i.level)}"><span class="ops-flag">${i.level === "error" ? "Action needed" : "Warning"}</span> ${esc(i.text)}</li>`).join("")}</ul></div>`
    : `<p class="form-msg" data-kind="ok">No problems found.</p>`;
}

function renderEmail(h){
  const e = h.email || {}, w = e.worker;
  $("ops-email").innerHTML = [
    stat("Sent today", fmt(e.sent_today), `of ${fmt(e.limit_daily)} a day`),
    stat("Sent this month", fmt(e.sent_month), `of ${fmt(e.limit_monthly)} a month`),
    stat("Waiting to send", fmt(e.pending), n(e.overdue) ? `${fmt(e.overdue)} overdue` : "none overdue"),
    stat("Failed", fmt(e.failed), `${fmt(e.failed_7d)} in the last 7 days`),
  ].join("");
  $("ops-email-meters").innerHTML = meter("Emails today", n(e.sent_today), n(e.limit_daily)) + meter("Emails this month", n(e.sent_month), n(e.limit_monthly));
  $("ops-worker").textContent = !w ? "The email job hasn't run yet (or isn't scheduled)."
    : w.ok === false ? `Email job last ran ${when(w.at)} and reported: ${w.error || "a problem"}.`
    : `Email job last ran ${when(w.at)}: ${fmt(w.sent)} sent, ${fmt(w.deferred)} waiting for the limit, ${fmt(w.retry)} to retry, ${fmt(w.failed)} failed.${w.quota_until ? ` Sending resumes ${when(w.quota_until)}.` : ""}`;
}

function renderCron(h){
  const cr = h.cron || {};
  if (!cr.available) {
    $("ops-cron").innerHTML = `<p class="admin-empty">${esc(cr.error || "Scheduled jobs are not enabled yet (pg_cron). Until they are, emails are not sent and holds are not released automatically.")}</p>`;
    $("ops-http").textContent = "";
    return;
  }
  $("ops-cron").innerHTML = `<table class="data"><caption class="sr-only">Scheduled jobs</caption>
    <thead><tr><th scope="col">Job</th><th scope="col">Schedule</th><th scope="col">Last run</th><th scope="col">Runs (24 h)</th><th scope="col">Failures (24 h)</th></tr></thead>
    <tbody>${(cr.jobs || []).map(j => `<tr data-job="${esc(j.name)}"><th scope="row">${esc(j.name)}<small class="muted ops-sub">${esc(JOBS[j.name] || "")}</small></th>
      <td>${j.scheduled ? `<code>${esc(j.schedule || "")}</code>${j.active === false ? " (paused)" : ""}` : `<span class="ops-flag">Not scheduled</span>`}</td>
      <td>${j.last_start ? `${esc(when(j.last_start))} — ${esc(label(j.last_status || "unknown"))}${j.last_status === "failed" && j.last_message ? `<small class="muted ops-sub">${esc(j.last_message)}</small>` : ""}` : "—"}</td>
      <td>${esc(fmt(j.runs_24h))}</td><td>${n(j.failures_24h) ? `<span class="ops-flag">${esc(fmt(j.failures_24h))}</span>` : "0"}</td></tr>`).join("")}</tbody></table>`;
  const http = cr.http;
  $("ops-http").textContent = http && http.last_at
    ? `Last call to the email function: ${when(http.last_at)}, ${http.last_status ? `HTTP ${http.last_status}` : `no response${http.last_error ? ` (${http.last_error})` : ""}`}. Unsuccessful calls in 24 hours: ${fmt(http.non_2xx_24h)}.`
    : "";
}

function renderPayments(h){
  const p = h.payments || {}, wh = h.webhooks || {};
  $("ops-payments").innerHTML = [
    stat("Paid (7 days)", fmt(p.paid_7d), `${fmt(p.failed_7d)} failed · ${fmt(p.expired_7d)} expired`),
    stat("Awaiting payment", fmt(p.processing), "bank payments in progress"),
    stat("Refunds owed", fmt(p.refunds_owed), n(p.refunds_owed_cents) ? `${usd(p.refunds_owed_cents)} for cancelled events` : "none"),
    stat("Open disputes", fmt(p.disputes_open), "respond in the Stripe dashboard"),
    stat("Stripe events (7 days)", fmt(wh.received_7d), wh.last_received ? `last ${when(wh.last_received)}` : "none received yet"),
    stat("Failed Stripe events", fmt(wh.failing), `${fmt(wh.waiting)} waiting more than 10 minutes`),
    stat("VIP payments failed", fmt(p.vip_failed_30d), "last 30 days"),
    stat("Live-mode records", fmt(n(p.livemode) + n(wh.livemode)), "should stay 0 in test mode"),
  ].join("");
  const f = wh.recent_failures || [];
  $("ops-webhooks").innerHTML = f.length ? `<h3>Stripe events that failed to process</h3>
    <p class="muted">Stripe retries these automatically for up to three days. If one keeps failing, the error below says why.</p>
    <div class="table-wrap"><table class="data"><caption class="sr-only">Failed Stripe events</caption>
    <thead><tr><th scope="col">Event</th><th scope="col">Received</th><th scope="col">Tries</th><th scope="col">Error</th></tr></thead>
    <tbody>${f.map(x => `<tr><td><code>${esc(x.type)}</code><small class="muted ops-sub">${esc(x.id)}</small></td><td>${esc(when(x.received_at))}</td><td>${esc(fmt(x.attempts))}</td><td>${esc(x.error || "")}</td></tr>`).join("")}</tbody></table></div>` : "";
}

function renderUsage(h){
  const u = h.usage || {}, l = h.settings?.limits || {};
  $("ops-usage").innerHTML =
    meter("Database", MB(u.db_bytes), n(u.db_limit_mb), " MB") +
    meter("File storage (member photos)", MB(u.storage_bytes), n(u.storage_limit_mb), " MB") +
    meter("Accounts", u.auth_users, n(u.auth_limit), "", "All accounts compared with the monthly active user limit, so this overstates real use.") +
    meter("Edge Function calls this month", null, n(l.edge_calls_monthly), "", "check Supabase → Project usage");
}

function fillSettings(h){
  const f = $("ops-settings"), a = h.settings?.alerts || {}, l = h.settings?.limits || {};
  f.alert_email.value = a.email || ""; f.alerts_enabled.checked = a.enabled !== false;
  for (const k of ["email_daily", "email_monthly", "db_mb", "storage_mb", "auth_users", "edge_calls_monthly"]) f[k].value = l[k] ?? "";
}

async function loadHealth(){
  const { data, error } = await c.rpc("admin_ops_health");
  if (error) { say("error", error.message); return; }
  health = data;
  renderIssues(data); renderEmail(data); renderCron(data); renderPayments(data); renderUsage(data); fillSettings(data);
  const team = await c.rpc("admin_team_notify_email");
  if (!team.error) $("ops-settings").team_email.value = team.data || "";
}

// ---------- delivery log ----------
const kind = t => label(t).replace(/\bVip\b/g, "VIP");
const STATUS = { pending: "Waiting", sending: "Sending", sent: "Sent", failed: "Failed", cancelled: "Cancelled" };
async function loadOutbox(){
  const { data, error } = await c.rpc("admin_email_outbox", { p_status: $("ob-status").value || null,
    p_search: $("ob-q").value.trim() || null, p_limit: PAGE, p_offset: page * PAGE });
  if (error) { $("ob-table").innerHTML = `<p class="admin-empty">${esc(error.message)}</p>`; return; }
  total = n(data?.total); rows = data?.rows || [];
  const from = total ? page * PAGE + 1 : 0, to = page * PAGE + rows.length;
  $("ob-summary").textContent = total ? `Showing ${from}–${to} of ${fmt(total)} emails.` : "";
  $("ob-table").innerHTML = rows.length ? `<table class="data"><caption class="sr-only">Email delivery log</caption>
    <thead><tr><th scope="col"><input type="checkbox" id="ob-all" aria-label="Select all emails on this page"></th><th scope="col">Recipient</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Tries</th><th scope="col">When</th><th scope="col">Last error</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><input type="checkbox" data-id="${esc(r.id)}" aria-label="Select the ${esc(kind(r.template))} email to ${esc(r.to_email)}"></td>
      <td>${esc(r.to_email)}</td><td>${esc(kind(r.template))}</td>
      <td>${esc(STATUS[r.status] || r.status)}${r.scrubbed ? `<small class="muted ops-sub">Contents removed (retention)</small>` : ""}</td>
      <td>${esc(`${r.attempts}/${r.max_attempts}`)}</td>
      <td>${esc(r.status === "sent" ? `Sent ${when(r.sent_at)}` : r.status === "pending" ? `Next try ${when(r.next_attempt_at)}` : `Queued ${when(r.created_at)}`)}</td>
      <td class="ops-error">${esc(r.last_error || "")}</td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No emails match.</p>`;
  $("ob-prev").disabled = page === 0; $("ob-next").disabled = to >= total;
  updateButtons();
}
const selected = () => [...$("ob-table").querySelectorAll("input[data-id]:checked")].map(i => i.dataset.id);
function updateButtons(){ const k = selected().length; $("ob-retry").disabled = !k; $("ob-cancel").disabled = !k; }

async function act(action){
  const ids = selected(); if (!ids.length) return;
  const m = $("ob-msg"); m.hidden = false;
  if (action === "cancel" && !confirm(`Cancel ${ids.length} selected email${ids.length === 1 ? "" : "s"}? They won't be sent.`)) { m.hidden = true; return; }
  const { data, error } = await c.rpc("admin_email_action", { p_action: action, p_ids: ids });
  m.dataset.kind = error ? "error" : "ok";
  m.textContent = error ? error.message : action === "retry"
    ? `${data} email${data === 1 ? "" : "s"} queued to send again.${data < ids.length ? " Sent emails and emails whose contents were removed can't be retried." : ""}`
    : `${data} email${data === 1 ? "" : "s"} cancelled.${data < ids.length ? " Emails already sent can't be cancelled." : ""}`;
  await Promise.all([loadOutbox(), loadHealth()]);
}

if (c) {
  $("admin-status").hidden = true; $("app").hidden = false;
  await Promise.all([loadHealth(), loadOutbox()]);
  $("ops-refresh").addEventListener("click", async e => { e.target.disabled = true; await Promise.all([loadHealth(), loadOutbox()]); e.target.disabled = false; });
  $("ob-status").addEventListener("change", () => { page = 0; loadOutbox(); });
  let t; $("ob-q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { page = 0; loadOutbox(); }, 300); });
  $("ob-prev").addEventListener("click", () => { page = Math.max(0, page - 1); loadOutbox(); });
  $("ob-next").addEventListener("click", () => { page++; loadOutbox(); });
  $("ob-table").addEventListener("change", e => {
    if (e.target.id === "ob-all") $("ob-table").querySelectorAll("input[data-id]").forEach(i => { i.checked = e.target.checked; });
    updateButtons();
  });
  $("ob-retry").addEventListener("click", () => act("retry"));
  $("ob-cancel").addEventListener("click", () => act("cancel"));

  const f = $("ops-settings"), msg = f.querySelector(".form-msg");
  f.addEventListener("submit", async e => {
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
    const limits = Object.fromEntries(["email_daily", "email_monthly", "db_mb", "storage_mb", "auth_users", "edge_calls_monthly"].map(k => [k, Number(f[k].value)]));
    let { error } = await c.rpc("admin_set_ops_settings", { p_alert_email: f.alert_email.value.trim(), p_alerts_enabled: f.alerts_enabled.checked, p_limits: limits });
    if (!error) ({ error } = await c.rpc("admin_set_team_notify_email", { p_email: f.team_email.value.trim() }));
    btn.disabled = false; msg.hidden = false; msg.dataset.kind = error ? "error" : "ok";
    msg.textContent = error ? error.message : "Saved. The next hourly check uses these settings.";
    if (!error) await loadHealth();
  });
}
