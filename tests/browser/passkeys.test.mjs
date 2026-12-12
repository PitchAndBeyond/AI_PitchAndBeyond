// Browser checks for optional passkeys (dashboard settings + "Sign in with a passkey") with a stand-in Supabase client
// and the production CSP. Real Supabase passkey behaviour can only be checked once passkeys are on in Supabase.
// Admin MFA rules themselves are tested in tests/db/30_admin_mfa.test.sql. Run: node tests/browser/passkeys.test.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const CSP = (await readFile(join(PUBLIC, "_headers"), "utf8")).match(/Content-Security-Policy: (.+)/)[1];
// /on/… serves the site with SITE.passkeys = true, /off/… with false; anything else serves the committed config.
const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  const on = path.startsWith("on/"), off = path.startsWith("off/");
  if (on) path = path.slice(3) || "index.html"; if (off) path = path.slice(4) || "index.html";
  try {
    let body = await readFile(join(PUBLIC, path));
    if (path === "config/site.config.js") {
      body = String(body).replace(/url: "[^"]*",/, 'url: "https://fake.supabase.co",').replace(/publishableKey: "[^"]*"/, 'publishableKey: "fake-key"');
      if (on) body = body.replace("passkeys: false,", "passkeys: true,");
      if (off) body = body.replace("passkeys: true,", "passkeys: false,");
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream", "Content-Security-Policy": CSP }); res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(0);
const BASE = `http://localhost:${server.address().port}/`;

// Stand-in client with a passkey store. window.__fake = { session, passkeys: [...], roles: [...], factors, aal, amr,
// pkListError, registerError, updateError, deleteError, signInError, rpc: {...} }
const FAKE = `
const S = window.__fake; const rec = c => window.__record(JSON.parse(JSON.stringify(c)));
const err = e => e ? Object.assign(new Error(e.message || e.code), e) : null;
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, neq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: [], error: null }).then(ok, bad); } }; return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => ({}),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    updateUser: async () => ({ data: {}, error: null }),
    signInWithPassword: async () => ({ data: {}, error: { message: "Invalid login credentials" } }),
    getUserIdentities: async () => ({ data: { identities: [{ provider: "email", id: "e1" }] }, error: null }),
    registerPasskey: async () => { rec(["registerPasskey"]);
      if (S.registerError) return { data: null, error: err(S.registerError) };
      const p = { id: "pk-" + (S.passkeys.length + 1), friendly_name: "iPhone", created_at: "2026-12-11T10:00:00Z" };
      S.passkeys.push(p); return { data: p, error: null }; },
    signInWithPasskey: async (a) => { rec(["signInWithPasskey", a ?? null]);
      if (S.signInError) return { data: { session: null, user: null }, error: err(S.signInError) };
      S.session = { user: { id: "u1", email: "ann@example.org", user_metadata: {} } }; S.aal = S.passkeyAal || "aal1";
      S.amr = [{ method: "passkey", timestamp: 1 }]; return { data: { session: S.session, user: S.session.user }, error: null }; },
    passkey: {
      list: async () => { rec(["passkey.list"]); return S.pkListError ? { data: null, error: err(S.pkListError) } : { data: S.passkeys.slice(), error: null }; },
      update: async (p) => { rec(["passkey.update", p]); if (S.updateError) return { data: null, error: err(S.updateError) };
        const x = S.passkeys.find(k => k.id === p.passkeyId); x.friendly_name = p.friendlyName; return { data: x, error: null }; },
      delete: async (p) => { rec(["passkey.delete", p]); if (S.deleteError) return { data: null, error: err(S.deleteError) };
        S.passkeys = S.passkeys.filter(k => k.id !== p.passkeyId); return { data: null, error: null }; } },
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1",
        currentAuthenticationMethods: S.amr ?? [{ method: (S.aal || "aal1") === "aal2" ? "totp" : "password", timestamp: 1 }] } }),
      listFactors: async () => ({ data: { totp: S.factors || [], all: S.factors || [] }, error: null }),
      unenroll: async () => ({}),
      challengeAndVerify: async ({ code }) => { rec(["verify", code]);
        if (code !== "123456") return { error: { message: "Invalid TOTP code" } };
        S.aal = "aal2"; S.amr = [...(S.amr || []), { method: "totp", timestamp: 2 }]; return { data: {} }; } } },
  rpc: async (name, args) => { rec(["rpc", name, args]);
    if (name === "has_role") return { data: (S.roles || []).includes(args.r), error: null };
    return { data: (S.rpc || {})[name] ?? null, error: null }; },
  from: t => query(t),
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
  functions: { invoke: async () => ({ data: { ok: true } }) },
}; } };`;

const failures = []; let checks = 0;
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };
const browser = await chromium.launch();
async function open(path, state = {}, { viewport = { width: 1280, height: 900 }, noWebAuthn = false, dialog = "accept" } = {}){
  const ctx = await browser.newContext({ viewport });
  const recorded = [];
  await ctx.exposeBinding("__record", (_s, c) => { recorded.push(c); });
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.route("**/auth/v1/settings", r => r.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ external: { email: true, linkedin_oidc: false } }) }));
  if (noWebAuthn) await ctx.addInitScript(() => { delete window.PublicKeyCredential; });
  await ctx.addInitScript(s => { window.__fake = s; }, { passkeys: [], roles: [], session: null,
    rpc: { my_vip: { access: "complimentary", complimentary_until: "2027-06-01T04:00:00+00:00", price_cents: 499, listed: false,
      profile: null, prefill: {} }, my_vip_extras: {}, my_tickets: [] }, ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("dialog", d => dialog === "accept" ? d.accept() : d.dismiss());
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(250);
  return { page, ctx, errors, calls: () => recorded, did: n => recorded.filter(c => c[0] === n) };
}
const SESSION = { user: { id: "u1", email: "ann@example.org", user_metadata: {} } };
const PK = [{ id: "pk-1", friendly_name: "iPhone", created_at: "2026-12-01T10:00:00Z", last_used_at: "2026-12-10T10:00:00Z" }];

// ---------- switched off (SITE.passkeys = false): nothing visible, no passkey calls ----------
{
  const d = await open("off/dashboard.html", { session: SESSION, passkeys: PK });
  ok(await d.page.locator("#pk-box").isHidden(), "off", "dashboard Passkeys section shown while SITE.passkeys is false");
  ok(d.did("passkey.list").length === 0, "off", "passkey API called while off");
  ok(d.errors.length === 0, "off", d.errors.join(" | "));
  await d.ctx.close();
  const l = await open("off/login.html");
  ok(await l.page.locator("#pk-login").isHidden(), "off", "passkey sign-in button shown while off");
  ok(await l.page.locator("#li-email").isVisible(), "off", "email sign-in still there");
  await l.ctx.close();
}

// ---------- dashboard: on, but turned off in Supabase → hidden quietly ----------
{
  const d = await open("on/dashboard.html", { session: SESSION, pkListError: { code: "passkey_disabled", message: "Passkeys are disabled" } });
  ok(d.did("passkey.list").length === 1 && await d.page.locator("#pk-box").isHidden(), "server-off", "section should hide when Supabase says passkey_disabled");
  ok(d.errors.length === 0, "server-off", d.errors.join(" | "));
  await d.ctx.close();
}

// ---------- dashboard: device without WebAuthn → explanation, no add button ----------
{
  const d = await open("on/dashboard.html", { session: SESSION, passkeys: PK }, { noWebAuthn: true });
  ok(await d.page.locator("#pk-box").isVisible() && await d.page.locator("#pk-add").isHidden(), "unsupported", "add button shown on a device that can't create passkeys");
  ok(/can't create passkeys/.test(await d.page.locator("#pk-msg").textContent()), "unsupported", "explanation missing");
  ok(/iPhone/.test(await d.page.locator("#pk-list").innerText()), "unsupported", "existing passkeys should still be listed (and removable)");
  await d.ctx.close();
}

// ---------- dashboard: add, rename, remove ----------
{
  const d = await open("on/dashboard.html", { session: SESSION });
  const box = d.page.locator("#pk-box");
  ok(await box.isVisible(), "dashboard", "Passkeys section hidden");
  ok(/Face ID, Touch ID, your fingerprint, Windows Hello/.test(await box.innerText()), "dashboard", "explanation text");
  ok(/authenticator code/.test(await box.innerText()), "dashboard", "admin note (passkeys don't replace the authenticator code)");
  ok(/No passkeys yet/.test(await d.page.locator("#pk-list").innerText()) && (await d.page.locator("#pk-add").textContent()) === "Add a passkey", "dashboard", "empty state");
  // the rest of the account settings are untouched
  ok(await d.page.locator("#pw-form").isVisible() && await d.page.locator("#dash-signout").isVisible(), "dashboard", "password / sign-out missing");

  await d.page.click("#pk-add"); await d.page.waitForTimeout(150);
  ok(d.did("registerPasskey").length === 1, "add", "registerPasskey not called");
  ok(/Passkey added/.test(await d.page.locator("#pk-msg").textContent()), "add", "success message");
  ok(/iPhone/.test(await d.page.locator("#pk-list").innerText()) && /Not used yet/.test(await d.page.locator("#pk-list").innerText()), "add", "new passkey listed");
  ok((await d.page.locator("#pk-add").textContent()) === "Add another passkey", "add", "button label after first passkey");

  await d.page.click('#pk-list button[data-act="rename"]');
  ok(await d.page.locator(".pk-rename input").isVisible(), "rename", "rename field");
  await d.page.fill(".pk-rename input", "  Work laptop  "); await d.page.click(".pk-rename button[type=submit]"); await d.page.waitForTimeout(150);
  const upd = d.did("passkey.update");
  ok(upd.length === 1 && upd[0][1].passkeyId === "pk-1" && upd[0][1].friendlyName === "Work laptop", "rename", `update call ${JSON.stringify(upd)}`);
  ok(/Work laptop/.test(await d.page.locator("#pk-list").innerText()), "rename", "new name shown");
  // rename cancel restores the list without a call
  await d.page.click('#pk-list button[data-act="rename"]'); await d.page.click('.pk-rename [data-act="cancel"]'); await d.page.waitForTimeout(150);
  ok(d.did("passkey.update").length === 1 && /Work laptop/.test(await d.page.locator("#pk-list").innerText()), "rename", "cancel changed something");

  await d.page.click('#pk-list button[data-act="remove"]'); await d.page.waitForTimeout(150);
  const del = d.did("passkey.delete");
  ok(del.length === 1 && del[0][1].passkeyId === "pk-1", "remove", `delete call ${JSON.stringify(del)}`);
  ok(/No passkeys yet/.test(await d.page.locator("#pk-list").innerText()) && /Passkey removed/.test(await d.page.locator("#pk-msg").textContent()), "remove", "removed state");
  ok(d.errors.length === 0, "dashboard", d.errors.join(" | "));
  await d.ctx.close();
}

// ---------- dashboard: remove needs confirmation; errors are explained; names are escaped ----------
{
  const d = await open("on/dashboard.html", { session: SESSION, passkeys: [{ id: "pk-x", friendly_name: '<img src=x onerror="window.__xss=1">', created_at: "2026-12-01T10:00:00Z" }] },
    { dialog: "dismiss" });
  ok(await d.page.locator("#pk-list img").count() === 0 && !(await d.page.evaluate(() => window.__xss)), "escape", "passkey name rendered as HTML");
  ok(/<img src=x/.test(await d.page.locator("#pk-list").innerText()), "escape", "name text missing");
  await d.page.click('#pk-list button[data-act="remove"]'); await d.page.waitForTimeout(100);
  ok(d.did("passkey.delete").length === 0, "remove", "deleted without confirmation");
  await d.ctx.close();
}
for (const [error, re, label] of [
  [{ code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", name: "NotAllowedError", message: "The operation either timed out or was not allowed." }, /No passkey was added/, "cancelled"],
  [{ code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED", name: "InvalidStateError", message: "previously registered" }, /already has a passkey/, "duplicate"],
  [{ code: "insufficient_aal", message: "AAL2 session is required" }, /authenticator code/, "aal2 needed"],
  [{ code: "unexpected_failure", message: "boom" }, /couldn't add the passkey/, "generic"]]) {
  const d = await open("on/dashboard.html", { session: SESSION, registerError: error });
  await d.page.click("#pk-add"); await d.page.waitForTimeout(150);
  const m = await d.page.locator("#pk-msg").textContent();
  ok(re.test(m) && (await d.page.locator("#pk-msg").getAttribute("data-kind")) === "error", "add-error", `${label}: ${m}`);
  ok(!(await d.page.locator("#pk-add").isDisabled()), "add-error", `${label}: button stays disabled`);
  await d.ctx.close();
}

// ---------- dashboard on a phone: no horizontal scroll ----------
{
  const d = await open("on/dashboard.html", { session: SESSION, passkeys: [...PK, { id: "pk-2", friendly_name: "Windows Hello on the office desktop", created_at: "2026-12-02T10:00:00Z" }] },
    { viewport: { width: 360, height: 780 } });
  const over = await d.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(over <= 0, "mobile", `page scrolls sideways by ${over}px`);
  ok(await d.page.locator("#pk-add").isVisible(), "mobile", "add button");
  await d.page.locator("#pk-box").screenshot({ path: process.env.PK_SHOT || "/dev/null" }).catch(() => {});
  await d.ctx.close();
}

// ---------- sign-in page ----------
{ // ordinary member: passkey → dashboard, no MFA step
  const l = await open("on/login.html");
  ok(await l.page.locator("#pk-login-btn").isVisible(), "login", "passkey button hidden while on");
  ok(await l.page.locator("#li-login-btn").isVisible() && await l.page.locator("#li-email").isVisible(), "login", "LinkedIn / email sign-in missing");
  const nav = l.page.waitForURL(/dashboard\.html/, { timeout: 4000 }).then(() => true, () => false);
  await l.page.click("#pk-login-btn");
  ok(await nav, "login", `member should land on the dashboard, got ${l.page.url()}`);
  ok(l.did("signInWithPasskey").length === 1 && l.did("verify").length === 0, "login", "member asked for a code");
  await l.ctx.close();
}
{ // admin: a passkey session is NOT admin MFA → code prompt, then admin. Same even if Supabase called it aal2.
  for (const passkeyAal of ["aal1", "aal2"]) {
    const l = await open("on/login.html", { roles: ["admin"], factors: [{ id: "f1", status: "verified" }], passkeyAal });
    await l.page.click("#pk-login-btn");
    await l.page.locator("#verify-form").waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
    ok(await l.page.locator("#verify-form").isVisible() && !/admin\//.test(l.page.url()), "login-admin", `${passkeyAal} passkey session skipped the code: ${l.page.url()}`);
    const wentToAdmin = l.page.waitForRequest(r => /\/admin\/index\.html$/.test(r.url()) && r.isNavigationRequest(), { timeout: 5000 }).then(() => true, () => false);
    await l.page.fill("#vf-code", "123456"); await l.page.click("#verify-form button[type=submit]");
    ok(await wentToAdmin, "login-admin", `${passkeyAal}: should go to admin after the code`);
    await l.ctx.close();
  }
}
{ // door staff and city managers too
  const l = await open("on/login.html", { roles: ["event_staff"], factors: [{ id: "f1", status: "verified" }], passkeyAal: "aal2" });
  await l.page.click("#pk-login-btn");
  await l.page.locator("#verify-form").waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
  ok(await l.page.locator("#verify-form").isVisible(), "login-staff", "door staff passkey session skipped the code");
  await l.ctx.close();
}
{ // with passkeys on, email/password messages still go to the email form's own line, not the passkey status
  const l = await open("on/login.html");
  await l.page.fill("#li-email", "ann@example.org"); await l.page.fill("#li-pass", "wrong");
  await l.page.click("#signin-form button[type=submit]"); await l.page.waitForTimeout(150);
  ok(await l.page.locator("#pk-login-status").isHidden(), "login-email", "password error shown in the passkey status");
  ok(/don't match/.test(await l.page.locator("#signin-form > .form-msg").textContent()), "login-email", "password error missing from the form");
  await l.ctx.close();
}
{ // cancelled / failed passkey sign-in: message, stays on the page, other methods still there
  const l = await open("on/login.html", { signInError: { code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", name: "NotAllowedError", message: "cancelled" } });
  await l.page.click("#pk-login-btn"); await l.page.waitForTimeout(150);
  ok(/cancelled or timed out/.test(await l.page.locator("#pk-login-status").textContent()) && /login\.html/.test(l.page.url()), "login-error", "cancel message");
  ok(!(await l.page.locator("#pk-login-btn").isDisabled()) && await l.page.locator("#li-email").isVisible(), "login-error", "can't try again / use email");
  await l.ctx.close();
}
{ // switched off in Supabase while the site flag is on
  const l = await open("on/login.html", { signInError: { code: "passkey_disabled", message: "Passkeys are disabled" } });
  await l.page.click("#pk-login-btn"); await l.page.waitForTimeout(150);
  ok(/aren't available on this site yet/.test(await l.page.locator("#pk-login-status").textContent()), "login-error", "disabled message");
  await l.ctx.close();
}
{ // a device without passkeys: no button
  const l = await open("on/login.html", {}, { noWebAuthn: true });
  ok(await l.page.locator("#pk-login").isHidden() && await l.page.locator("#li-email").isVisible(), "login-unsupported", "button shown without WebAuthn");
  await l.ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} passkey browser checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} PASSKEY BROWSER CHECKS PASSED (stand-in Supabase client)`);
