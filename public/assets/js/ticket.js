// ticket.html?t=TOKEN — the attendee's ticket. The QR code contains ONLY the token (no personal data) and is
// drawn in the browser with a pinned, self-hosted library. Without a token, the page shows "Resend my ticket".
import { getClient, isConfigured } from "./supabase.js";
import { mountForm } from "./forms.js";
import { esc } from "./util.js";

const token = new URLSearchParams(location.search).get("t") || "";
const box = document.getElementById("ticket");
mountForm(document.querySelector("#resend form"));

function loadQrLib(){
  if (globalThis.qrcode) return Promise.resolve(globalThis.qrcode);
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "assets/vendor/qrcode-generator-1.4.4/qrcode.js";
    s.onload = () => ok(globalThis.qrcode); s.onerror = fail;
    document.head.append(s);
  });
}
async function qrSvg(text){
  const qrcode = await loadQrLib();
  const q = qrcode(0, "M"); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 4, scalable: true });   // our own SVG markup, token only
}
const notFound = (msg) => {
  box.innerHTML = `<h1>Ticket not found</h1><p class="lede">${esc(msg)}</p>`;
  document.getElementById("resend").scrollIntoView?.();
};

if (!token) {
  box.innerHTML = `<h1>Your ticket</h1><p class="lede">Your ticket link is in your confirmation email. Lost it? Use the form below and we'll send it again.</p>`;
} else if (!isConfigured()) {
  box.innerHTML = `<h1>Your ticket</h1><p class="lede">Tickets aren't available yet. The site is in preview mode until the database is set up.</p>`;
} else {
  const c = await getClient();
  const { data: t, error } = await c.rpc("get_ticket", { p_token: token });
  if (error || !t) {
    notFound("This ticket link isn't valid. Check that you opened the whole link from your email, or resend your ticket below.");
  } else {
    const valid = t.status === "valid" && t.event_status !== "cancelled";
    const problem = t.event_status === "cancelled" ? "This event has been cancelled. This ticket is no longer valid."
      : t.status === "refunded" ? "This ticket was refunded and is no longer valid."
      : t.status === "cancelled" ? "This ticket has been cancelled and is no longer valid." : "";
    document.title = `Ticket: ${t.event_label} — AI Pitch & Beyond`;
    box.innerHTML = `<article class="ticket ticket--pass" aria-labelledby="tk-title">
      <div class="ticket__main">
        <p class="ticket__type">${esc(t.ticket_kind)} ${t.checked_in ? `<span class="status">Checked in</span>` : ""}</p>
        <h1 id="tk-title" class="ticket__theme">${esc(t.theme)}</h1>
        <dl class="facts">
          <div><dt>Attendee</dt><dd>${esc(t.attendee_name)}</dd></div>
          <div><dt>Event</dt><dd>${esc(t.event_type)}</dd></div>
          <div><dt>When</dt><dd>${esc(t.event_when)}</dd></div>
          <div><dt>Venue</dt><dd>${esc(t.venue)}${t.venue_address ? `<br><span class="muted">${esc(t.venue_address)}</span>` : ""}</dd></div>
        </dl>
        ${problem ? `<p class="form-msg" data-kind="error">${esc(problem)}</p>` :
          `<p class="muted m0">Show this QR code at the door. Turn up your screen brightness. This link is your ticket, so don't share it.</p>`}
        <div class="actions"><a class="btn btn--ghost" href="event.html?e=${encodeURIComponent(t.slug)}">Event details</a></div>
      </div>
      <div class="ticket__stub">${valid ? `<div class="qr" id="qr" role="img" aria-label="Entry QR code for ${esc(t.attendee_name)}"></div>` : `<p class="muted">No entry code.</p>`}</div>
    </article>`;
    if (valid) document.getElementById("qr").innerHTML = await qrSvg(token);
  }
}
