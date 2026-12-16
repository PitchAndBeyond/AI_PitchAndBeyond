// Door check-in (phone-first). Works for MFA admins, city managers and unexpired door staff of the chosen
// event; the database decides (staffs_event) on every call. Door staff only ever receive name + ticket type.
import QrScanner from "../vendor/qr-scanner-1.4.2/qr-scanner.min.js";
import { $, esc, guard } from "./admin-common.js";
import { markActive } from "./idle.js";

const c = await guard("staff", `admin/check-in.html${location.search}`);
let events = [], eventId = null, scanner = null, busy = false, lastToken = "", lastAt = 0;
const fmtTime = (v, tz) => new Date(v).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz || "America/New_York" });
const tzOf = () => events.find(e => e.id === eventId)?.timezone;

// ---------- connection banner ----------
function setOnline(on){ $("offline").hidden = on; }
addEventListener("offline", () => setOnline(false));
addEventListener("online", () => setOnline(true));
async function call(fn, args){
  if (!navigator.onLine) { setOnline(false); throw new Error("offline"); }
  try {
    const r = await c.rpc(fn, args);
    if (r.error && /fetch|network|Failed to fetch|Load failed/i.test(r.error.message || "")) { setOnline(false); throw new Error("offline"); }
    setOnline(true);
    return r;
  } catch (e) { if (e.message !== "offline") setOnline(false); throw e; }
}

// ---------- result panel: green / yellow / red ----------
const REASONS = {
  not_found: ["Not a valid ticket", "This code isn't one of our tickets. Don't admit; check by name instead."],
  refunded: ["Refunded ticket", "This ticket was refunded and isn't valid. Don't admit."],
  cancelled: ["Cancelled ticket", "This ticket was cancelled and isn't valid. Don't admit."],
  wrong_event: ["Different event", ""],
};
function show(r){
  const el = $("result");
  el.hidden = false;
  if (r.result === "ok") {
    el.className = "result result--ok";
    el.innerHTML = `<p class="result__head">✓ Checked in</p><p class="result__name">${esc(r.attendee_name)}</p><p>${esc(r.ticket_kind)}</p>`;
    navigator.vibrate?.(80);
  } else if (r.result === "already") {
    el.className = "result result--warn";
    el.innerHTML = `<p class="result__head">! Already checked in</p><p class="result__name">${esc(r.attendee_name)}</p>
      <p>${esc(r.ticket_kind)} · checked in at ${esc(fmtTime(r.checked_in_at, tzOf()))}</p>`;
    navigator.vibrate?.([60, 60, 60]);
  } else {
    const [head, text] = REASONS[r.reason] || REASONS.not_found;
    el.className = "result result--bad";
    el.innerHTML = `<p class="result__head">✕ ${esc(head)}</p>
      ${r.attendee_name ? `<p class="result__name">${esc(r.attendee_name)}</p>` : ""}
      <p>${r.reason === "wrong_event" ? `This ticket is for ${esc(r.other_event)}. Don't admit to this event.` : esc(text)}</p>`;
    navigator.vibrate?.([200, 80, 200]);
  }
}

async function checkIn(args){
  if (busy) return;
  markActive();   // a scan with no touch on the screen still counts as using the site
  busy = true;
  try {
    const { data, error } = await call("check_in_ticket", { p_event: eventId, ...args });
    if (error) { $("result").hidden = false; $("result").className = "result result--bad"; $("result").textContent = error.message; return; }
    show(data);
    refreshCount();
  } catch { /* offline banner is showing */ }
  finally { busy = false; }
}

// ---------- counter ----------
async function refreshCount(){
  try {
    const { data } = await call("staff_counts", { p_event: eventId });
    if (data) $("count").textContent = `${data.checked_in} of ${data.sold} checked in`;
  } catch {}
}

// ---------- camera ----------
// The QR code holds only the ticket token. Accept a full ticket link too, in case someone shows the page URL.
export function tokenFrom(text){
  const s = String(text || "").trim();
  const m = s.match(/[?&]t=([A-Za-z0-9_-]{32,64})/);
  return m ? m[1] : s;
}
async function toggleScanner(){
  const btn = $("scan-toggle");
  if (scanner) { scanner.stop(); scanner.destroy(); scanner = null; btn.textContent = "Start scanning"; $("video").hidden = true; return; }
  if (!(await QrScanner.hasCamera())) { $("scan-help").textContent = "No camera found. Use the search below."; return; }
  scanner = new QrScanner($("video"), res => {
    const token = tokenFrom(res.data);
    if (token === lastToken && Date.now() - lastAt < 4000) return;   // same code still in view
    lastToken = token; lastAt = Date.now();
    checkIn({ p_token: token });
  }, { preferredCamera: "environment", maxScansPerSecond: 5, returnDetailedScanResult: true });
  $("video").hidden = false;
  try { await scanner.start(); btn.textContent = "Stop scanning"; }
  catch { $("scan-help").textContent = "Camera permission was refused. Allow camera access in your browser settings, or use the search below."; scanner = null; $("video").hidden = true; }
}

// ---------- manual search (names only; email can be typed but is never shown) ----------
let searchTimer;
async function search(){
  const q = $("search").value.trim();
  if (q.length < 2) { $("matches").innerHTML = ""; return; }
  try {
    const { data, error } = await call("staff_search", { p_event: eventId, p_query: q });
    if (error) { $("matches").innerHTML = `<li>${esc(error.message)}</li>`; return; }
    $("matches").innerHTML = data.length ? data.map(t => `<li>
      <div><strong>${esc(t.attendee_name)}</strong><span class="muted">${esc(t.ticket_kind)}${t.status !== "valid" ? ` · ${esc(t.status)}` : ""}${t.checked_in_at ? ` · in at ${esc(fmtTime(t.checked_in_at, tzOf()))}` : ""}</span></div>
      <button type="button" class="btn btn--ghost btn--small" data-ticket="${esc(t.ticket_id)}">Check in<span class="sr-only"> ${esc(t.attendee_name)}</span></button></li>`).join("")
      : `<li class="muted">No matching tickets for this event.</li>`;
  } catch {}
}

function pickDefault(){
  const wanted = new URLSearchParams(location.search).get("e");
  const byslug = events.find(e => e.slug === wanted);
  if (byslug) return byslug.id;
  const today = d => d && new Date(d).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const now = today(new Date());
  return (events.find(e => today(e.starts_at) === now) || events.find(e => e.starts_at && new Date(e.starts_at) > Date.now() - 6 * 3600e3) || events[0])?.id;
}

if (c) {
  const [{ data: evs, error }, { data: isAdmin }] = await Promise.all([c.rpc("my_checkin_events"), c.rpc("is_admin")]);
  $("admin-nav").hidden = isAdmin !== true;
  events = evs || [];
  if (error || !events.length) {
    $("admin-status").textContent = "You don't have check-in access to any upcoming event. If you're door staff, your access may have expired; ask an organizer.";
  } else {
    $("admin-status").hidden = true; $("app").hidden = false;
    eventId = pickDefault();
    $("event").innerHTML = events.map(e => `<option value="${esc(e.id)}"${e.id === eventId ? " selected" : ""}>${esc(e.label)}${e.starts_at ? ` — ${esc(new Date(e.starts_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: e.timezone }))}` : ""}</option>`).join("");
    $("event").addEventListener("change", e => { eventId = e.target.value; $("result").hidden = true; $("matches").innerHTML = ""; refreshCount(); });
    $("scan-toggle").addEventListener("click", toggleScanner);
    $("search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 250); });
    $("matches").addEventListener("click", async e => {
      const b = e.target.closest("button[data-ticket]"); if (!b) return;
      await checkIn({ p_ticket: b.dataset.ticket }); search();
    });
    setOnline(navigator.onLine);
    refreshCount(); setInterval(refreshCount, 20000);
  }
}
