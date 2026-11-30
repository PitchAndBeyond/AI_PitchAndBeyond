import { callFunction } from "./supabase.js";
import { listEvents } from "./data.js";
import { esc, monthLabel } from "./util.js";

export async function mountWaitlist(form, preselectSlug){
  const sel = form.querySelector("[name=event_slug]");
  const events = (await listEvents()).filter(e => !["completed","cancelled"].includes(e.status));
  sel.innerHTML = events.map(e => `<option value="${esc(e.slug)}"${e.slug===preselectSlug?" selected":""}>${esc(monthLabel(e.planned_month))} — ${esc(e.theme)}</option>`).join("");
  const msg = form.querySelector(".form-msg");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit]");
    const fd = new FormData(form);
    msg.hidden = true;
    if (!form.checkValidity()) { form.reportValidity(); return; }
    btn.disabled = true; btn.textContent = "Joining…";
    try {
      await callFunction("join-waitlist", {
        name: fd.get("name"), email: fd.get("email"), event_slug: fd.get("event_slug"),
        category: fd.get("category"), interests: fd.get("interests") || "",
        marketing_consent: fd.get("marketing_consent") === "on",
        website: fd.get("website") || "",  // honeypot
        turnstile_token: fd.get("cf-turnstile-response") || ""
      });
      msg.dataset.kind = "ok";
      msg.textContent = "You're on the waitlist. We'll email you when tickets go on sale. Joining the waitlist doesn't reserve a ticket.";
      form.reset();
    } catch (err) {
      msg.dataset.kind = "error"; msg.textContent = err.message;
    } finally {
      msg.hidden = false; btn.disabled = false; btn.textContent = "Join the waitlist";
    }
  });
}
