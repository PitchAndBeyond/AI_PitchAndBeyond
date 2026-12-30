// Generic public-form handling. A form opts in with data attributes:
//   <form data-fn="submit-contact" data-success="Thanks…" novalidate> … <p class="form-msg" hidden></p></form>
//   <select name="event_slug" data-events="pitch|upcoming" data-any="Any upcoming Pitch Night">
//   checkbox groups: <input type="checkbox" name="looking_for" value="…" data-list>  → array
//   single checkboxes (no data-list) → true/false
// The server re-validates everything; nothing here is trusted.
import { callFunction, isConfigured } from "./supabase.js";
import { refToken } from "./referral.js";
import { listEvents } from "./data.js";
import { esc, monthLabel } from "./util.js";
import { SITE } from "../../config/site.config.js";

const NOT_CONNECTED = "This form isn't connected yet, so nothing was sent. The site is in preview mode until the database is set up.";

export async function fillEventSelect(sel, preselect){
  if (!sel) return;
  const kind = sel.dataset.events || "upcoming";
  const events = (await listEvents()).filter(e => !["completed","cancelled"].includes(e.status)
    && (kind !== "pitch" || e.event_type === "AI Pitch Night"));
  const any = sel.dataset.any ? `<option value="">${esc(sel.dataset.any)}</option>` : "";
  sel.innerHTML = any + events.map(e => `<option value="${esc(e.slug)}"${e.slug===preselect?" selected":""}>${esc(monthLabel(e.planned_month))} — ${esc(e.theme)}</option>`).join("");
}

let turnstileLoading = null;
export function addTurnstile(form){
  if (!SITE.turnstileSiteKey || form.querySelector(".cf-turnstile")) return;
  const box = document.createElement("div");
  box.className = "cf-turnstile"; box.dataset.sitekey = SITE.turnstileSiteKey; box.dataset.theme = "dark";
  form.querySelector("button[type=submit]").before(box);
  if (!turnstileLoading) {
    turnstileLoading = document.createElement("script");
    turnstileLoading.src = "https://challenges.cloudflare.com/turnstile/v0/api.js"; turnstileLoading.async = true;
    document.head.append(turnstileLoading);
  }
}

function collect(form){
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled || el.type === "submit") continue;
    if (el.type === "checkbox") {
      if (el.hasAttribute("data-list")) { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); }
      else out[el.name] = el.checked;
    } else if (el.type === "radio") { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value.trim();
  }
  out.turnstile_token = out["cf-turnstile-response"] || ""; delete out["cf-turnstile-response"];
  return out;
}

// Checkbox groups marked data-min="1" need at least one box ticked.
function groupsValid(form){
  for (const fs of form.querySelectorAll("fieldset[data-min]")) {
    const boxes = fs.querySelectorAll("input[type=checkbox]");
    const first = boxes[0];
    const ok = [...boxes].filter(b => b.checked).length >= Number(fs.dataset.min);
    first.setCustomValidity(ok ? "" : "Choose at least one option.");
    if (!ok) return false;
  }
  return true;
}

export async function mountForm(form, { preselect } = {}){
  if (!form) return;
  preselectTopic(form);
  await fillEventSelect(form.querySelector("select[data-events]"), preselect);
  addTurnstile(form);
  const msg = form.querySelector(".form-msg");
  const btn = form.querySelector("button[type=submit]");
  const label = btn.textContent;
  form.querySelectorAll("fieldset[data-min] input").forEach(i => i.addEventListener("change", () => groupsValid(form)));
  form.addEventListener("submit", async e => {
    e.preventDefault();
    msg.hidden = true;
    if (!groupsValid(form) || !form.checkValidity()) { form.reportValidity(); return; }
    if (!isConfigured()) { msg.dataset.kind = "error"; msg.textContent = NOT_CONNECTED; msg.hidden = false; return; }
    btn.disabled = true; btn.textContent = "Sending…";
    let leaving = false;
    try {
      const body = collect(form);
      // Checkout and the pitch application carry the visitor's referral cookie, if they allowed one (data-ref).
      if (form.hasAttribute("data-ref") && refToken()) body.ref_token = refToken();
      const result = await callFunction(form.dataset.fn, body);
      msg.dataset.kind = "ok";
      msg.textContent = form.dataset.success || "Thanks. We received your submission.";
      // Payment forms get a Stripe-hosted Checkout URL back. Only ever follow Stripe's own domain.
      if (typeof result?.url === "string") {
        if (!/^https:\/\/checkout\.stripe\.com\//.test(result.url)) throw new Error("Checkout couldn't start. Please try again.");
        leaving = true;
        location.assign(result.url);
        return;
      }
      form.reset();
      globalThis.turnstile?.reset?.();
    } catch (err) {
      msg.dataset.kind = "error"; msg.textContent = err.message;
    } finally {
      msg.hidden = false;
      if (!leaving) { btn.disabled = false; btn.textContent = label; }   // stay disabled while leaving for Stripe
    }
  });
}

// A link can preselect a form's topic (e.g. contact.html?topic=partnerships). Only an existing option is accepted.
function preselectTopic(form){
  const want = new URLSearchParams(location.search).get("topic");
  const sel = form.querySelector('select[name="topic"]');
  if (want && sel && [...sel.options].some(o => o.value === want)) sel.value = want;
}
export const mountAll = () => Promise.all([...document.querySelectorAll("form[data-fn]")].map(f => mountForm(f)));
