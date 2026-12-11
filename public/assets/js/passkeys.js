// Optional passkeys (Face ID, Touch ID, Android fingerprint/face, Windows Hello, a security key) through Supabase Auth's
// native passkey support (supabase-js 2.105+). A passkey is just another way into the SAME account: email, password and
// LinkedIn keep working, roles and the VIP membership don't change.
// A passkey NEVER counts as the authenticator code that admins, city managers and door staff need: the database checks
// for the TOTP code itself (has_mfa(), migration 35) and login.js still asks for it after a passkey sign-in.
// Hidden until the owner turns passkeys on in Supabase AND sets SITE.passkeys = true.
import { SITE } from "../../config/site.config.js";
import { esc } from "./util.js";

export const passkeysOn = () => SITE.passkeys === true;
// The device must be able to create and use passkeys: a secure page (https) and a browser with WebAuthn.
export const passkeySupported = () =>
  globalThis.isSecureContext === true && typeof globalThis.PublicKeyCredential === "function" &&
  typeof navigator.credentials?.create === "function" && typeof navigator.credentials?.get === "function";

// Plain-language messages for what can go wrong. Nothing here reveals whether an account exists.
export function passkeyErrorText(err, action = "use"){
  const code = err?.code || err?.error_code || "";
  const name = err?.name || err?.cause?.name || "";
  if (code === "passkey_disabled") return "Passkeys aren't available on this site yet. Sign in with your email or LinkedIn.";
  if (code === "ERROR_CEREMONY_ABORTED" || name === "AbortError") return "The passkey request was cancelled.";
  if (code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" || name === "NotAllowedError")
    return action === "add" ? "No passkey was added. The request was cancelled or timed out." : "Passkey sign-in was cancelled or timed out.";
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" || name === "InvalidStateError")
    return "This device already has a passkey for your account.";
  if (code === "webauthn_challenge_expired") return "That took too long. Try again.";
  if (code === "insufficient_aal" || /aal2|assurance level/i.test(err?.message || ""))
    return "Your account uses an authenticator app. Sign out, sign in again with your authenticator code, then manage passkeys.";
  if (code === "ERROR_INVALID_DOMAIN" || code === "ERROR_INVALID_RP_ID")
    return "Passkeys only work on aipitchandbeyond.com. Open the site there and try again.";
  return action === "add" ? "We couldn't add the passkey. Try again." : action === "sign-in"
    ? "We couldn't sign you in with a passkey. Use your email or LinkedIn instead." : "Something went wrong. Try again.";
}

const day = iso => iso ? new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";
const NAME_MAX = 60;

// Dashboard → Account settings → Passkeys. `box` holds the section markup from dashboard.html.
export async function renderPasskeys(c, box){
  if (!passkeysOn() || !c?.auth?.passkey) return;
  const $ = s => box.querySelector(s);
  const list = $("#pk-list"), add = $("#pk-add"), msg = $("#pk-msg");
  const say = (kind, text) => { msg.dataset.kind = kind; msg.textContent = text; msg.hidden = false; };
  box.hidden = false;
  if (!passkeySupported()) {
    add.hidden = true;
    say("info", "This browser or device can't create passkeys. Try Safari on iPhone or Mac, Chrome on Android, or Edge/Chrome on Windows.");
  }

  async function load(){
    const { data, error } = await c.auth.passkey.list();
    if (error) {
      if (error.code === "passkey_disabled") { box.hidden = true; return; }   // switched off on the server: hide quietly
      list.innerHTML = ""; say("error", passkeyErrorText(error)); return;
    }
    const items = data || [];
    list.innerHTML = items.length ? items.map(p => `<li class="pk-item" data-id="${esc(p.id)}">
        <span class="pk-item__name">${esc(p.friendly_name || "Passkey")}</span>
        <span class="muted pk-item__meta">Added ${esc(day(p.created_at))} · ${p.last_used_at ? `Last used ${esc(day(p.last_used_at))}` : "Not used yet"}</span>
        <span class="pk-item__actions"><button class="linklike" type="button" data-act="rename">Rename</button>
          <button class="linklike pk-item__remove" type="button" data-act="remove">Remove</button></span>
      </li>`).join("") : `<li class="muted">No passkeys yet.</li>`;
    add.textContent = items.length ? "Add another passkey" : "Add a passkey";
  }

  add.addEventListener("click", async () => {
    msg.hidden = true; add.disabled = true;
    try {
      const { error } = await c.auth.registerPasskey();
      if (error) { say("error", passkeyErrorText(error, "add")); return; }
      say("ok", "Passkey added. Next time, choose “Sign in with a passkey” on the sign-in page.");
      await load();
    } catch (err) { say("error", passkeyErrorText(err, "add")); }
    finally { add.disabled = false; }
  });

  list.addEventListener("click", async e => {
    const btn = e.target.closest('button[data-act="rename"], button[data-act="remove"]'); if (!btn) return;   // Cancel is the form's own
    const li = btn.closest("li[data-id]"), id = li.dataset.id, name = li.querySelector(".pk-item__name").textContent;
    msg.hidden = true;
    if (btn.dataset.act === "rename") {
      li.innerHTML = `<form class="pk-rename"><label class="sr-only" for="pk-name-${esc(id)}">Passkey name</label>
        <input id="pk-name-${esc(id)}" name="name" maxlength="${NAME_MAX}" required value="${esc(name)}">
        <button class="btn btn--ghost btn--small" type="submit">Save name</button>
        <button class="linklike" type="button" data-act="cancel">Cancel</button></form>`;
      const form = li.querySelector("form"); form.name.focus(); form.name.select();
      form.addEventListener("submit", async ev => {
        ev.preventDefault();
        const friendlyName = form.name.value.trim().slice(0, NAME_MAX);
        if (!friendlyName) { form.name.reportValidity(); return; }
        const { error } = await c.auth.passkey.update({ passkeyId: id, friendlyName });
        if (error) say("error", passkeyErrorText(error)); else say("ok", "Passkey renamed.");
        await load();
      });
      form.querySelector("[data-act=cancel]").addEventListener("click", load);
      return;
    }
    if (btn.dataset.act === "remove") {
      if (!confirm(`Remove the passkey “${name}”? You can still sign in with your email or LinkedIn.`)) return;
      btn.disabled = true;
      const { error } = await c.auth.passkey.delete({ passkeyId: id });
      if (error) { btn.disabled = false; say("error", passkeyErrorText(error)); return; }
      say("ok", "Passkey removed. Also delete it from your device's password manager if you no longer need it.");
      await load();
    }
  });

  await load();
}
