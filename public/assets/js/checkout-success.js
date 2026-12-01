// After Stripe Checkout. This page NEVER confirms anything: it only asks the database whether the
// verified webhook has issued the ticket yet, every 2 seconds for up to 2 minutes.
import { getClient, isConfigured } from "./supabase.js";
import { esc } from "./util.js";

const session = new URLSearchParams(location.search).get("session_id") || "";
const title = document.getElementById("cs-title"), text = document.getElementById("cs-text"), actions = document.getElementById("cs-actions");
const done = (h, p) => { title.textContent = h; text.innerHTML = p; actions.hidden = false; };

if (!isConfigured()) done("Checkout isn't connected", "The site is in preview mode until the database is set up.");
else if (!/^cs_[A-Za-z0-9_]{10,}$/.test(session)) done("We couldn't find your checkout", "If you paid, your ticket will arrive by email shortly. You can also resend it.");
else {
  const c = await getClient();
  const started = Date.now();
  async function poll(){
    const { data } = await c.rpc("checkout_status", { p_session: session });
    const s = data?.status;
    if (s === "confirmed") return done("You're going!", `Your ticket is on its way to <strong>${esc(data.email || "your email")}</strong>. It usually arrives within a couple of minutes. Check your spam folder if you don't see it.`);
    if (s === "refunded") return done("We couldn't confirm your ticket", "The event sold out while you were paying, so your payment has been refunded in full. We've emailed you the details.");
    if (s === "failed") return done("Your payment didn't go through", "You haven't been charged. You can try again from the event page.");
    if (s === "processing") text.textContent = "Your payment is processing. Some payment methods take a few days; we'll email your ticket as soon as it clears.";
    if (Date.now() - started > 120_000) return done("Still confirming", `Your payment is being processed. Your ticket will be emailed to ${esc(data?.email || "you")} as soon as it's confirmed. You can close this page.`);
    setTimeout(poll, 2000);
  }
  poll();
}
