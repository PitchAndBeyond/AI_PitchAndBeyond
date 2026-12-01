// presenter-pay.html?p=TOKEN — approved presenters pay here. A fresh Stripe Checkout session is created on each
// click (sessions expire within 24h; deadlines are days). Price and deadline come from the database.
import { getClient, isConfigured } from "./supabase.js";
import { mountForm } from "./forms.js";
import { esc, money } from "./util.js";

const token = new URLSearchParams(location.search).get("p") || "";
const box = document.getElementById("pp");
const when = iso => new Date(iso).toLocaleString("en-US", { dateStyle: "full", timeStyle: "short", timeZone: "America/New_York" });

if (!isConfigured()) box.innerHTML = `<p class="lede">Payments aren't connected yet. The site is in preview mode.</p>`;
else if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) box.innerHTML = `<p class="lede">This payment link isn't complete. Open the whole link from your approval email.</p>`;
else {
  const c = await getClient();
  const { data: p } = await c.rpc("get_presenter_payment", { p_token: token });
  if (!p) box.innerHTML = `<p class="lede">This payment link isn't valid. Open the whole link from your approval email.</p>`;
  else if (p.status === "paid") box.innerHTML = `<p class="lede">The presenter fee for ${esc(p.startup_name)} has been paid. Your presenter ticket was emailed to you.</p>
      <div class="actions"><a class="btn btn--ghost" href="ticket.html#resend">Resend my ticket</a></div>`;
  else if (p.status !== "payable") box.innerHTML = `<p class="lede">The payment deadline for this slot has passed. Reply to your approval email and we'll tell you whether a slot is still available.</p>`;
  else {
    box.innerHTML = `<p class="lede">${esc(p.startup_name)} is approved to present at <strong>${esc(p.event_label)}</strong>.</p>
      <ul class="ruled">
        <li><strong>When</strong><span>${esc(p.event_when)}</span></li>
        <li><strong>Where</strong><span>${esc(p.venue)}</span></li>
        <li><strong>Presenter fee</strong><span>${esc(money(p.price_cents))}</span></li>
        <li><strong>Pay by</strong><span>${esc(when(p.deadline))} (Boston time). Your slot is held until then.</span></li>
      </ul>
      <form class="form" data-fn="presenter-checkout" data-success="Taking you to secure checkout…" novalidate>
        <input type="hidden" name="token" value="${esc(token)}">
        <div class="hp" aria-hidden="true"><label>Leave blank<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <button class="btn btn--primary" type="submit">Pay the presenter fee</button>
        <p class="form-msg" role="status" aria-live="polite" hidden></p>
      </form>
      <p class="muted">Payment is handled by Stripe. By paying you agree to the <a href="presenter-terms.html">presenter terms</a> and <a href="refunds.html">refund policy</a>.</p>`;
    mountForm(box.querySelector("form"));
  }
}
