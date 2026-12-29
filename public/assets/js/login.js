// Sign-in with Supabase Auth (email + password, or "Continue with LinkedIn" when that provider is on), then MFA (TOTP)
// for admins and managing partners. LinkedIn sign-in only proves who the person is (aal1): they still need their authenticator code.
// The database requires the authenticator code in this session (aal2 + "totp", migration 35) for every privileged
// permission (admins, city managers, door staff, managing partners), so this page only
// makes that step convenient; skipping it in the browser gains nothing.
import { getClient, totpVerified } from "./supabase.js";
import { continueWithLinkedIn, linkedinButtonState, linkedinErrorText, linkedinReturnError } from "./vip-common.js";
import { passkeyErrorText, passkeysOn, passkeySupported } from "./passkeys.js";

// Read before the Supabase client starts: it consumes the reset-link tokens from the URL hash.
// Invitation links (door staff, new admins) land here too: they also need to choose a password first.
const IS_RECOVERY = /type=(recovery|invite)/.test(location.hash);
const $ = id => document.getElementById(id);
const FORMS = ["signin-form", "enroll-form", "verify-form", "forgot-form", "recovery-form"];
const status = $("login-status");

// Only same-site relative .html paths are allowed as a redirect target.
// LinkedIn returns to the fixed login.html address, so "next" waits in sessionStorage during that round trip.
const NEXT_RE = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.html(\?e=[a-z0-9-]{1,120})?$/;
let storedNext = "";
try { storedNext = sessionStorage.getItem("aipb_next") || ""; sessionStorage.removeItem("aipb_next"); } catch {}
const nextParam = new URLSearchParams(location.search).get("next") || storedNext;
const SAFE_NEXT = NEXT_RE.test(nextParam) ? nextParam : "";
let NEXT = SAFE_NEXT || "admin/index.html";

function show(id){
  FORMS.forEach(f => { $(f).hidden = f !== id; });
  status.hidden = true;
  $(id)?.querySelector("input")?.focus();
}
function say(form, kind, text){
  const m = $(form).querySelector(".form-msg:not(#li-login-status):not(#pk-login-status)");   // the form's own message, not the LinkedIn / passkey status
  m.dataset.kind = kind; m.textContent = text; m.hidden = false;
}
function pageStatus(kind, text){ status.dataset.kind = kind; status.textContent = text; status.hidden = false; }
async function busy(form, fn){
  const btn = $(form).querySelector("button[type=submit]"), label = btn.textContent;
  btn.disabled = true; btn.textContent = "Working…";
  try { await fn(); } finally { btn.disabled = false; btn.textContent = label; }
}

const c = await getClient();
if (!c) {
  FORMS.forEach(f => { $(f).hidden = true; });
  pageStatus("error", "Sign-in isn't connected yet. The site is in preview mode until the database is set up.");
} else {
  let factorId = null;
  if (new URLSearchParams(location.search).get("expired") === "1")
    pageStatus("info", "You were signed out after 30 minutes without activity. Sign in again to continue.");

  async function afterSignIn(){
    const roles = await Promise.all(["admin", "super_admin", "city_manager", "event_staff"].map(r => c.rpc("has_role", { r })));
    const [a, s, mgr, staff] = roles.map(r => r.data === true);
    // Managing partners (active assignment, decided by the database) need the authenticator code too (migration 39).
    const { data: pa } = await c.rpc("my_partner_access");
    const partner = Boolean(pa?.role);
    if (!(a || s) && (mgr || staff)) NEXT = SAFE_NEXT.startsWith("admin/check-in.html") ? SAFE_NEXT : "admin/check-in.html";
    else if (!(a || s) && partner) NEXT = SAFE_NEXT && !SAFE_NEXT.startsWith("admin/") ? SAFE_NEXT : "partner.html";
    if (!(a || s || mgr || staff || partner)) {
      // Members and ordinary accounts: back to where they came from (e.g. vip.html), or their dashboard. No MFA step.
      location.href = SAFE_NEXT && !SAFE_NEXT.startsWith("admin/") ? SAFE_NEXT : "dashboard.html";
      return;
    }
    const { data: aal } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
    if (totpVerified(aal)) { location.href = NEXT; return; }   // a passkey session still needs the code

    const { data: factors, error } = await c.auth.mfa.listFactors();
    if (error) { pageStatus("error", error.message); return; }
    const verified = (factors?.totp || []).filter(f => f.status === "verified");
    if (verified.length) { factorId = verified[0].id; show("verify-form"); return; }

    // First admin sign-in: remove any half-finished enrollment, then enroll a new authenticator.
    for (const f of (factors?.all || []).filter(f => f.status === "unverified")) await c.auth.mfa.unenroll({ factorId: f.id });
    const { data: en, error: enErr } = await c.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app" });
    if (enErr) { pageStatus("error", `Couldn't start two-step setup: ${enErr.message}`); return; }
    factorId = en.id;
    $("enroll-qr").src = en.totp.qr_code;
    $("enroll-secret").textContent = en.totp.secret;
    show("enroll-form");
  }

  async function verifyCode(form){
    const code = $(form).elements.code.value.trim();
    if (!/^\d{6}$/.test(code)) { say(form, "error", "Enter the 6-digit code from your authenticator app."); return; }
    const { error } = await c.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) { say(form, "error", "That code didn't work. Check the time on your phone and try the newest code."); return; }
    location.href = NEXT;
  }

  const liErr = linkedinReturnError();
  if (liErr) say("signin-form", "error", liErr);
  { // LinkedIn first. Always visible; disabled with the reason while the provider is switched off.
    const btn = $("li-login-btn");
    await linkedinButtonState(btn, $("li-login-status"), " Sign in with your email and password below.");
    btn.addEventListener("click", async e => {
      btn.disabled = true;
      try { if (SAFE_NEXT) sessionStorage.setItem("aipb_next", SAFE_NEXT); } catch {}
      try { await continueWithLinkedIn(c, "login.html"); }
      catch (err) { btn.disabled = false; say("signin-form", "error", linkedinErrorText(err)); }
    });
  }

  if (passkeysOn() && passkeySupported() && c.auth.signInWithPasskey) {
    // Passkey = another way into the same account. Privileged roles still get the authenticator-code step in
    // afterSignIn(): a passkey never counts as admin MFA (totpVerified / has_mfa()).
    const box = $("pk-login"), btn = $("pk-login-btn"), msg = $("pk-login-status");
    box.hidden = false;
    btn.addEventListener("click", async () => {
      msg.hidden = true; btn.disabled = true;
      try {
        const { data, error } = await c.auth.signInWithPasskey();
        if (error || !data?.session) { msg.dataset.kind = "error"; msg.textContent = passkeyErrorText(error, "sign-in"); msg.hidden = false; return; }
        await afterSignIn();
      } catch (err) { msg.dataset.kind = "error"; msg.textContent = passkeyErrorText(err, "sign-in"); msg.hidden = false; }
      finally { btn.disabled = false; }
    });
  }

  c.auth.onAuthStateChange(event => { if (event === "PASSWORD_RECOVERY") show("recovery-form"); });

  $("signin-form").addEventListener("submit", e => { e.preventDefault();
    const f = e.target; if (!f.checkValidity()) { f.reportValidity(); return; }
    busy("signin-form", async () => {
      const { error } = await c.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      if (error) { say("signin-form", "error", "That email and password don't match an account, or the email isn't verified yet."); return; }
      f.password.value = "";
      await afterSignIn();
    });
  });
  $("enroll-form").addEventListener("submit", e => { e.preventDefault(); busy("enroll-form", () => verifyCode("enroll-form")); });
  $("verify-form").addEventListener("submit", e => { e.preventDefault(); busy("verify-form", () => verifyCode("verify-form")); });

  $("show-forgot").addEventListener("click", () => show("forgot-form"));
  $("back-signin").addEventListener("click", () => show("signin-form"));
  $("forgot-form").addEventListener("submit", e => { e.preventDefault();
    const f = e.target; if (!f.checkValidity()) { f.reportValidity(); return; }
    busy("forgot-form", async () => {
      // Fixed address so it matches Supabase's Redirect URLs list exactly (Cloudflare may show /login without .html).
      await c.auth.resetPasswordForEmail(f.email.value.trim(), { redirectTo: `${location.origin}/login.html` });
      // Same message either way, so this form can't be used to discover accounts.
      say("forgot-form", "ok", "If an account exists for that email, we've sent a link to reset the password.");
    });
  });
  $("recovery-form").addEventListener("submit", e => { e.preventDefault();
    const f = e.target; if (!f.checkValidity()) { f.reportValidity(); return; }
    busy("recovery-form", async () => {
      const { error } = await c.auth.updateUser({ password: f.password.value });
      if (error) { say("recovery-form", "error", error.message); return; }
      f.password.value = "";
      await afterSignIn();
    });
  });

  // Already signed in (or returning from a password-reset link)?
  const { data } = await c.auth.getSession();
  if (IS_RECOVERY && data.session) show("recovery-form");
  else if (data.session) await afterSignIn();
}
