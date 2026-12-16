// Affiliate portal. Everything comes from the signed-in affiliate's own rows through my_affiliate / affiliate_portal_*:
// the database decides who is an affiliate and never returns buyer details. This page only displays it.
import { getClient, isConfigured } from "./supabase.js";
import { listEvents } from "./data.js";
import { esc } from "./util.js";
import { SITE } from "../../config/site.config.js";

const $ = id => document.getElementById(id);
const status = $("aff-status");
const say = (el, kind, text) => { el.dataset.kind = kind; el.textContent = text; el.hidden = false; };
const usd = cents => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents ?? 0) / 100);
const day = iso => iso ? new Date(String(iso).length === 10 ? iso + "T12:00:00Z" : iso)
  .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "";
const STATUS = { pending: "Pending", available: "Available", paid: "Paid", reversed: "Reversed",
  active: "Active", suspended: "Suspended", deactivated: "Deactivated" };
const tag = s => `<span class="aff-tag" data-status="${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const PAGE = 50;
const base = (SITE.siteUrl || "https://aipitchandbeyond.com").replace(/\/$/, "");

export function linkUrl(l){
  const ref = `ref=${encodeURIComponent(l.code)}`;
  if (l.kind === "event" && l.event_slug) return `${base}/event.html?e=${encodeURIComponent(l.event_slug)}&${ref}`;
  if (l.kind === "city" && l.city_slug) return `${base}/events.html?city=${encodeURIComponent(l.city_slug)}&${ref}`;
  return `${base}/?${ref}`;
}

let c, me, period = { from: null, to: null }, txRows = [], txTotal = 0;


async function main(){
  const { data, error } = await c.rpc("my_affiliate");
  if (error) { say(status, "error", `Couldn't load your affiliate account: ${error.message}`); return; }
  if (!data) {
    say(status, "info", "This account isn't part of the affiliate program. Affiliates are invited by the AI Pitch & Beyond team.");
    return;
  }
  me = data;
  status.hidden = true;
  $("aff").hidden = false;
  renderBanner();
  renderLinks();
  wireLinkForm();
  wirePeriod();
  wireNotify();
  $("tx-more").addEventListener("click", () => loadTransactions(true));
  $("tx-csv").addEventListener("click", downloadCsv);
  await Promise.all([loadStats(), loadTransactions(false), loadPayouts()]);
}

function renderBanner(){
  const rates = `${usd(me.ga_rate_cents)} per paid General Admission ticket and ${usd(me.presenter_rate_cents)} per paid presenter ticket`;
  $("aff-rules").textContent = `Your rate: ${rates}. Commissions are pending until the event has taken place and ${me.hold_days} days have passed, then available for payout. Refunded, cancelled or charged-back tickets are reversed.`;
  if (me.status === "active") { $("aff-banner").innerHTML = ""; return; }
  $("aff-banner").innerHTML = `<div class="notice"><p><strong>Your affiliate account is ${esc((STATUS[me.status] || me.status).toLowerCase())}.</strong>
    Your links don't earn new commissions${me.status === "suspended" ? " while the account is suspended" : ""}. Earnings already
    confirmed stay visible here. Questions? Reply to the email we sent you.</p></div>`;
}

function renderLinks(){
  const links = me.links || [];
  $("aff-links").innerHTML = links.length ? links.map(l => {
    const target = l.kind === "event" ? l.event_label || "Event" : l.kind === "city" ? `${l.city || "City"} events` : "Website";
    const url = linkUrl(l);
    return `<li><div>${tag(l.is_active ? "active" : "deactivated")}<strong>${esc(target)}</strong>${l.campaign ? ` · campaign <code>${esc(l.campaign)}</code>` : ""}
        <span class="muted"> · ${esc(String(l.clicks))} visit${l.clicks === 1 ? "" : "s"}</span></div>
      <div class="aff-url"><code>${esc(url)}</code>
        <button class="btn btn--ghost btn--small" type="button" data-copy="${esc(url)}">Copy link</button>
        ${me.status === "active" ? `<button class="linklike" type="button" data-toggle="${esc(l.code)}" data-on="${l.is_active ? "0" : "1"}">${l.is_active ? "Turn off link" : "Turn on link"}</button>` : ""}</div></li>`;
  }).join("") : `<li class="muted">No links yet.</li>`;
}

$("aff-links")?.addEventListener("click", async e => {
  const copy = e.target.closest("button[data-copy]");
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copy); copy.textContent = "Copied"; }
    catch { copy.textContent = "Select and copy the link"; }
    setTimeout(() => { copy.textContent = "Copy link"; }, 2000);
    return;
  }
  const t = e.target.closest("button[data-toggle]");
  if (!t) return;
  t.disabled = true;
  const { error } = await c.rpc("affiliate_set_link_active", { p_code: t.dataset.toggle, p_active: t.dataset.on === "1" });
  if (error) { t.disabled = false; say($("link-form").querySelector(".form-msg"), "error", error.message); $("link-form").hidden = false; return; }
  await reloadMe();
});

async function reloadMe(){ const { data } = await c.rpc("my_affiliate"); if (data) { me = data; renderLinks(); } }

async function wireLinkForm(){
  const f = $("link-form");
  if (me.status !== "active") return;
  f.hidden = false;
  const events = (await listEvents()).filter(e => !["completed", "cancelled"].includes(e.status));
  f.event.innerHTML = events.map(e => `<option value="${esc(e.slug)}">${esc(e.event_type ? `${e.event_type}: ${e.theme}` : e.theme)}</option>`).join("");
  const cities = [...new Map(events.filter(e => e.city_slug).map(e => [e.city_slug, e.city_short || String(e.city_name || e.city_slug).split(",")[0]])).entries()];
  f.city.innerHTML = cities.map(([slug, name]) => `<option value="${esc(slug)}">${esc(name)}</option>`).join("");
  const sync = () => { $("lk-event-f").hidden = f.kind.value !== "event"; $("lk-city-f").hidden = f.kind.value !== "city"; };
  f.kind.addEventListener("change", sync); sync();
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const msg = f.querySelector(".form-msg");
    const camp = f.campaign.value.trim().toLowerCase();
    if (camp && !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(camp)) { say(msg, "error", "Campaign names use lowercase letters, numbers, - and _ (up to 40)."); return; }
    if (f.kind.value === "event" && !f.event.value) { say(msg, "error", "There's no upcoming event to link to yet."); return; }
    if (f.kind.value === "city" && !f.city.value) { say(msg, "error", "There's no city with upcoming events yet."); return; }
    const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
    const { error } = await c.rpc("affiliate_create_link", { p_kind: f.kind.value,
      p_event_slug: f.kind.value === "event" ? f.event.value : null, p_city_slug: f.kind.value === "city" ? f.city.value : null,
      p_campaign: camp || null });
    btn.disabled = false;
    if (error) { say(msg, "error", error.message); return; }
    say(msg, "ok", "Link ready. Copy it from the list below.");
    f.campaign.value = "";
    await reloadMe();
  });
}

function wirePeriod(){
  const f = $("aff-period");
  f.addEventListener("submit", e => {
    e.preventDefault();
    if (f.from.value && f.to.value && f.from.value > f.to.value) { f.to.setCustomValidity("The end date is before the start date"); f.reportValidity(); return; }
    f.to.setCustomValidity("");
    period = { from: f.from.value || null, to: f.to.value || null };
    loadStats(); loadTransactions(false);
  });
  $("af-all").addEventListener("click", () => { f.reset(); period = { from: null, to: null }; loadStats(); loadTransactions(false); });
}

const small = rows => rows.length ? `<table class="data"><thead><tr><th scope="col">Name</th><th scope="col">Tickets</th><th scope="col">Earned</th></tr></thead><tbody>${
  rows.map(r => `<tr><td>${esc(r.label)}</td><td>${esc(String(r.tickets))}</td><td>${esc(usd(r.earned_cents))}</td></tr>`).join("")}</tbody></table>`
  : `<p class="muted">Nothing in this period.</p>`;

async function loadStats(){
  const { data: s, error } = await c.rpc("affiliate_portal_stats", { p_from: period.from, p_to: period.to });
  if (error) { say(status, "error", `Couldn't load your earnings: ${error.message}`); return; }
  const adj = s.unsettled_adjustments_cents ? ` · includes ${usd(s.unsettled_adjustments_cents)} in adjustments` : "";
  $("aff-balances").innerHTML = [
    ["Total earned", usd(s.earned_cents), "Not counting reversed commissions"],
    ["Pending", usd(s.pending_cents), "Waiting for the event and hold period"],
    ["Available", usd(s.available_cents), `Ready for the next payout${adj}`],
    ["Paid out", usd(s.paid_cents), "Recorded payouts"],
  ].map(([k, v, n]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}<small>${esc(n)}</small></dd></div>`).join("");
  $("aff-period-label").textContent = period.from || period.to ? `(${period.from ? day(period.from) : "start"} to ${period.to ? day(period.to) : "today"})` : "(all time)";
  $("aff-stats").innerHTML = [
    ["Link visits", String(s.clicks)], ["Tickets sold", String(s.purchases)],
    ["General Admission", String(s.general_sold)], ["Presenter tickets", String(s.presenter_sold)],
    ["Conversion rate", s.conversion_rate == null ? "—" : `${s.conversion_rate}%`], ["Earned in period", usd(s.period_earned_cents)],
  ].map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
  $("by-event").innerHTML = small(s.by_event || []);
  $("by-city").innerHTML = small(s.by_city || []);
  $("by-campaign").innerHTML = small(s.by_campaign || []);
}

async function loadTransactions(more){
  const { data, error } = await c.rpc("affiliate_portal_transactions", { p_from: period.from, p_to: period.to,
    p_limit: PAGE, p_offset: more ? txRows.length : 0 });
  if (error) { $("aff-tx").innerHTML = `<p class="form-msg" data-kind="error">${esc(error.message)}</p>`; return; }
  txRows = more ? txRows.concat(data.rows) : data.rows; txTotal = data.total;
  $("aff-tx").innerHTML = txRows.length ? `<table class="data data--stack"><thead><tr><th scope="col">Date</th><th scope="col">Event</th>
    <th scope="col">City</th><th scope="col">Ticket</th><th scope="col">Qty</th><th scope="col">Commission</th><th scope="col">Status</th></tr></thead><tbody>${
    txRows.map(r => `<tr><td data-label="Date">${esc(day(r.purchased_at))}</td><td data-label="Event">${esc(r.event)}${r.campaign ? `<br><small class="muted">${esc(r.campaign)}</small>` : ""}</td>
      <td data-label="City">${esc(r.city)}</td><td data-label="Ticket">${esc(r.ticket_type)}</td><td data-label="Qty">${esc(String(r.quantity))}</td>
      <td data-label="Commission">${esc(usd(r.amount_cents))}</td><td data-label="Status">${tag(r.status)}</td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No referred purchases in this period yet.</p>`;
  $("tx-more").hidden = txRows.length >= txTotal;
}

async function downloadCsv(){
  const rows = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await c.rpc("affiliate_portal_transactions", { p_from: period.from, p_to: period.to, p_limit: 1000, p_offset: off });
    if (error) { say(status, "error", error.message); return; }
    rows.push(...data.rows);
    if (!data.rows.length || rows.length >= data.total) break;
  }
  const cell = v => { const s = String(v ?? ""); const t = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [["Date", "Event", "City", "Ticket type", "Quantity", "Commission (USD)", "Status", "Campaign"]]
    .concat(rows.map(r => [String(r.purchased_at).slice(0, 10), r.event, r.city, r.ticket_type, r.quantity, (r.amount_cents / 100).toFixed(2), STATUS[r.status] || r.status, r.campaign || ""]));
  const blob = new Blob([lines.map(l => l.map(cell).join(",")).join("\r\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "affiliate-transactions.csv" });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function loadPayouts(){
  const { data, error } = await c.rpc("affiliate_portal_payouts");
  if (error) { $("aff-payouts").innerHTML = `<p class="form-msg" data-kind="error">${esc(error.message)}</p>`; return; }
  $("aff-payouts").innerHTML = data.length ? `<table class="data data--stack"><thead><tr><th scope="col">Paid on</th><th scope="col">Amount</th><th scope="col">Reference</th></tr></thead><tbody>${
    data.map(p => `<tr><td data-label="Paid on">${esc(day(p.paid_on))}</td><td data-label="Amount">${esc(usd(p.amount_cents))}</td><td data-label="Reference">${esc(p.reference)}</td></tr>`).join("")
    }</tbody></table>` : `<p class="muted">No payouts yet. Payouts are made outside the website and recorded here by the AI Pitch &amp; Beyond team.</p>`;
}

function wireNotify(){
  const box = $("aff-notify");
  box.checked = !!me.notify_transactions;
  box.addEventListener("change", async () => {
    const { error } = await c.rpc("affiliate_set_notifications", { p_on: box.checked });
    if (error) { box.checked = !box.checked; say($("notify-msg"), "error", error.message); return; }
    say($("notify-msg"), "ok", box.checked ? "Commission emails are on." : "Commission emails are off.");
  });
}

// Start last, so every helper above is defined before main() runs.
if (!isConfigured()) say(status, "error", "Accounts aren't connected yet. The site is in preview mode.");
else {
  c = await getClient();
  const { data: { session } } = await c.auth.getSession();
  if (!session) location.href = "login.html?next=affiliate.html";
  else await main();
}
