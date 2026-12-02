// VIP Club landing + registration (under a minute).
// New visitors: Supabase Auth sign-up (email verification) with the networking answers stored on the account; the
// membership is created when they first open their dashboard after verifying (vip_join, validated in the database).
// Signed-in users: no email/password; name and LinkedIn are prefilled from their account; vip_join right away.
// "Continue with LinkedIn" (when switched on in Supabase): LinkedIn signs the visitor in (Supabase links it to an existing
// account with the same verified email instead of creating a second one), then they finish the same short form.
import { getClient, isConfigured } from "./supabase.js";
import { addTurnstile } from "./forms.js";
import { checkedValues, continueWithLinkedIn, fillOfferText, linkedinButtonState, linkedinErrorText, linkedinReturnError, loadCategories, tagPicker, validLinkedIn } from "./vip-common.js";

const form = document.getElementById("join-form");
const status = document.getElementById("join-status");
const msg = form.querySelector(".form-msg");
const say = (el, kind, text) => { el.dataset.kind = kind; el.textContent = text; el.hidden = false; };

fillOfferText();
const cats = await loadCategories();
form.querySelectorAll(".tags-slot").forEach(slot => { slot.innerHTML = tagPicker(slot.dataset.kind, cats[slot.dataset.kind]); });

let c = null, session = null;
if (isConfigured()) {
  c = await getClient();
  session = (await c.auth.getSession()).data.session;
}
const returnErr = linkedinReturnError();
if (returnErr) say(status, "error", returnErr);
// LinkedIn first (primary). Always visible to visitors; disabled with the reason while the provider is switched off.
if (!session) {
  const btn = document.getElementById("li-join-btn");
  await linkedinButtonState(btn, document.getElementById("li-join-status"), " You can join with email below.");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try { await continueWithLinkedIn(c, "vip.html"); }
    catch (err) { btn.disabled = false; say(status, "error", linkedinErrorText(err)); }
  });
} else document.getElementById("li-join").hidden = true;
if (!session) addTurnstile(form);   // existing bot protection, only when a Turnstile site key is configured
if (session) {
  const viaLinkedIn = (session.user.identities || []).some(i => i.provider === "linkedin_oidc") || session.user.app_metadata?.provider === "linkedin_oidc";
  form.querySelectorAll("[data-new-account]").forEach(el => { el.hidden = true; el.querySelector("input").required = false; });
  const { data: me } = await c.rpc("my_vip");
  if (me?.profile) {
    form.hidden = true;
    status.dataset.kind = "ok";
    status.innerHTML = `You're already a member. <a href="dashboard.html">Go to your dashboard</a>.`;
    status.hidden = false;
  } else {
    if (me?.prefill?.full_name) form.full_name.value = me.prefill.full_name;
    if (me?.prefill?.linkedin_url) form.linkedin_url.value = me.prefill.linkedin_url;
    if (!returnErr) say(status, "ok", viaLinkedIn
      ? `Signed in with LinkedIn as ${session.user.email}. Add your LinkedIn profile link and what you're looking for to finish.`
      : "You're signed in, so you only need to add your networking preferences.");
    if (viaLinkedIn) document.getElementById("join").scrollIntoView();
  }
}

function validate(){
  for (const fs of form.querySelectorAll("fieldset[data-min]")) {
    const first = fs.querySelector("input");
    first.setCustomValidity(fs.querySelectorAll("input:checked").length ? "" : "Choose at least one option.");
  }
  form.linkedin_url.setCustomValidity(validLinkedIn(form.linkedin_url.value) ? "" :
    "Enter your personal LinkedIn profile link, like https://www.linkedin.com/in/your-name");
  return form.checkValidity();
}
form.addEventListener("change", () => { if (form.dataset.tried) validate(); });

form.addEventListener("submit", async e => {
  e.preventDefault();
  form.dataset.tried = "1";
  msg.hidden = true;
  if (!validate()) { form.reportValidity(); return; }
  if (!c) { say(msg, "error", "Registration isn't connected yet, so nothing was sent. The site is in preview mode."); return; }
  const btn = form.querySelector("button[type=submit]"); const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Joining…";
  const answers = { full_name: form.full_name.value.trim(), linkedin_url: form.linkedin_url.value.trim(),
    seeking: checkedValues(form, "seeking"), offering: checkedValues(form, "offering"), note: form.note.value.trim(),
    headline: form.headline.value.trim(), consent: true, guidelines: true };
  try {
    if (session) {
      const { error } = await c.rpc("vip_join", { p_full_name: answers.full_name, p_linkedin: answers.linkedin_url,
        p_seeking: answers.seeking, p_offering: answers.offering, p_note: answers.note || null, p_consent: true,
        p_headline: answers.headline || null });
      if (error) throw error;
      await c.rpc("vip_accept_guidelines");   // the required checkbox above
      location.href = "dashboard.html?welcome=1";
      return;
    }
    const captchaToken = form.querySelector('[name="cf-turnstile-response"]')?.value || undefined;   // when Turnstile is configured
    const { data, error } = await c.auth.signUp({ email: form.email.value.trim(), password: form.password.value,
      options: { emailRedirectTo: `${location.origin}/dashboard.html`, data: { first_name: answers.full_name.split(" ")[0], vip: answers }, captchaToken } });
    if (error) throw error;
    if (data.session) { location.href = "dashboard.html?welcome=1"; return; }   // projects without email confirmation
    // An existing confirmed email gets the same neutral answer (Supabase doesn't reveal whether it exists).
    form.hidden = true;
    say(status, "ok", `Almost there: we've sent a confirmation link to ${form.email.value.trim()}. Open it to activate your membership. ` +
      "Already have an account with this email? Sign in instead and you'll be asked only for your networking preferences.");
  } catch (err) {
    const m = String(err.message || err);
    say(msg, "error", /password/i.test(m) ? "Choose a stronger password (at least 10 characters)." :
      /rate|too many/i.test(m) ? "Too many attempts. Wait a minute and try again." :
      m.replace(/^.*?: /, "") || "Joining didn't work. Try again in a minute.");
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
});
