// REAL production check in a browser: real Cloudflare origin + real Supabase project. Read-only.
// Each page is requested from the live Cloudflare site (so its real headers, including the CSP, apply), and the
// body is replaced with this branch's version of the file — i.e. "what the site will be after this PR is merged".
// Use --live to test the deployed files as they are instead.
// Run: node tests/browser/production.test.mjs [--live]
// The only request that reaches a database-writing function is a bot-trap waitlist submission, which the function
// answers before touching the database. No logins, no emails, no payments.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const cfg = await readFile(join(PUBLIC, "config/site.config.js"), "utf8");
const SITE = cfg.match(/siteUrl: "([^"]+)"/)[1].replace(/\/$/, "");
const SUPA = cfg.match(/url: "(https:\/\/[^"]+\.supabase\.co)"/)[1];
const LIVE = process.argv.includes("--live");
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", xml: "application/xml", txt: "text/plain" };

const failures = []; let checks = 0; const notes = [];
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };

const browser = await chromium.launch({ proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
const ctx = await browser.newContext({ ignoreHTTPSErrors: !!process.env.HTTPS_PROXY });
if (!LIVE) await ctx.route(`${SITE}/**`, async route => {
  const url = new URL(route.request().url());
  let path = url.pathname.replace(/^\/+/, "");
  if (!path || path.endsWith("/")) path += "index.html";
  if (!/\.[a-z0-9]+$/.test(path)) path += ".html";   // Cloudflare pretty URLs: /events → events.html
  let body;
  try { body = await readFile(join(PUBLIC, path)); } catch { return route.continue(); }
  const live = await route.fetch({ maxRedirects: 5 }).catch(() => null);
  const headers = { ...(live?.headers() || {}) };
  delete headers["content-length"]; delete headers["content-encoding"]; delete headers["etag"];
  headers["content-type"] = TYPES[path.split(".").pop()] || "application/octet-stream";
  await route.fulfill({ status: 200, headers, body });
});

async function open(path){
  const page = await ctx.newPage();
  const errors = [], api = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("response", r => { if (r.url().startsWith(SUPA)) api.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  await page.goto(`${SITE}/${path}`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForTimeout(500);
  return { page, errors, api };
}

// Home: event + price + attendance come from the database
{
  const { page, errors, api } = await open("");
  ok(api.some(a => /^200 GET \/rest\/v1\/public_events/.test(a)), "home", `no successful public_events request: ${api.join(" | ")}`);
  const t = await page.locator(".ticket").first().innerText();
  ok(/AI Beyond the Hype/.test(t) && /\$29/.test(t) && /40\+ expected attendees/.test(t), "home", `ticket card: ${t.slice(0, 160)}`);
  ok(/Join the waitlist/.test(t) && !/Get your ticket/.test(t), "home", "waitlist mode expected");
  ok(await page.locator('.site-footer a[href*="instagram.com/ai_businessmindset"]').count() === 1, "home", "social links from settings");
  ok(errors.length === 0, "home", errors.join(" | "));
  await page.close();
}
// Events: the three Founding Season events from the database, grouped under Boston
{
  const { page, errors, api } = await open("events.html");
  ok(api.some(a => /^200 GET \/rest\/v1\/public_events/.test(a)), "events", "no public_events request");
  ok(await page.locator(".cal-item").count() === 3, "events", `calendar items: ${await page.locator(".cal-item").count()}`);
  ok(/Boston, MA, United States/.test(await page.locator(".cal-loc__name").first().innerText()), "events", "location label");
  ok(errors.length === 0, "events", errors.join(" | "));
  await page.close();
}
// Event detail: month + city only, "What to Expect" from the database, no times or agenda
{
  const { page, errors, api } = await open("event.html?e=2027-01-ai-beyond-the-hype");
  const main = await page.locator("main").innerText();
  ok(!api.some(a => /event_agenda_items/.test(a)) && await page.locator(".agenda").count() === 0, "event", "agenda requested or shown");
  ok(/January 2027 · Boston/.test(main) && main.includes("Exact date, time and venue to be announced."), "event", "month/city + to be announced");
  ok(!/\d:\d\d|\d ?(AM|PM)\b|hour/i.test(main) && /What to Expect/.test(main), "event", "times shown or What to Expect missing");
  ok(errors.length === 0, "event", errors.join(" | "));
  await page.close();
}
// Sign-in page is connected (not preview), admin + check-in send you to sign-in
{
  const { page, errors } = await open("login.html");
  // The REAL vendored supabase-js (not a stand-in) under the real CSP: version, passkey API present, signed-out state.
  // The passkey call asks the real auth server for sign-in options; with passkeys off it answers passkey_disabled
  // (nothing is created). Once the owner turns passkeys on it returns options instead: both are fine here.
  const before = errors.length;
  const lib = await page.evaluate(async () => {
    const { getClient } = await import("./assets/js/supabase.js");
    const c = await getClient();
    const src = [...document.scripts].map(s => s.src).find(u => /supabase-js-/.test(u)) || "";
    const { data: aal } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
    let passkey;
    try { const r = await c.auth.passkey.startAuthentication(); passkey = r.error ? (r.error.code || r.error.message) : "options"; }
    catch (e) { passkey = "threw " + e.message; }
    return { src, fns: ["signInWithPasskey", "registerPasskey"].map(f => typeof c.auth[f]),
      api: ["list", "update", "delete"].map(f => typeof c.auth.passkey?.[f]), level: aal?.currentLevel ?? null,
      methods: Array.isArray(aal?.currentAuthenticationMethods), passkey };
  });
  ok(/\/supabase-js-2\.120\.0\/supabase\.js$/.test(lib.src), "supabase-js", `vendored 2.120.0 should load, got ${lib.src}`);
  ok(lib.fns.every(t => t === "function") && lib.api.every(t => t === "function"), "supabase-js", `passkey API missing: ${JSON.stringify(lib)}`);
  ok(lib.level === null && lib.methods, "supabase-js", `signed-out assurance level: ${JSON.stringify(lib)}`);
  ok(["passkey_disabled", "options"].includes(lib.passkey), "supabase-js", `passkey endpoint: ${lib.passkey}`);
  notes.push(`Passkeys on the auth server: ${lib.passkey === "options" ? "ON" : lib.passkey}`);
  // the disabled passkey endpoint answers 404, which the browser logs once: that one expected entry is not a page error
  if (lib.passkey === "passkey_disabled") {
    const i = errors.findIndex((e, n) => n >= before && /status of 404/.test(e)); if (i >= 0) errors.splice(i, 1);
  }
  ok(await page.locator("#signin-form").isVisible() && await page.locator("#login-status").isHidden(), "login", "sign-in form should be shown (connected)");
  ok(errors.length === 0, "login", errors.join(" | "));
  await page.close();
  for (const p of ["admin/index.html", "admin/check-in.html", "admin/events.html"]) {
    const x = await open(p);
    ok(/\/login/.test(x.page.url()), p, `should redirect to sign-in, got ${x.page.url()}`);
    await x.page.close();
  }
}
// Forms reach the Edge Functions from the real origin (bot-trap request: nothing is stored)
{
  const { page, errors } = await open("contact.html");
  await page.evaluate(() => { document.querySelector('form[data-fn="submit-contact"] [name=website]').value = "bot-trap"; });
  await page.fill("#ct-name", "Production check"); await page.fill("#ct-email", "check@example.org"); await page.fill("#ct-msg", "Bot-trap request: not stored.");
  await page.click('form[data-fn="submit-contact"] button[type=submit]');
  await page.locator('form[data-fn="submit-contact"] .form-msg').waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
  const msg = await page.locator('form[data-fn="submit-contact"] .form-msg').textContent();
  const passed = /message has been sent/.test(msg || "");
  if (!passed) notes.push("Forms: the browser could not reach the Edge Function from this origin. Expected until ALLOWED_ORIGINS is set: " + errors.filter(e => /CORS|Access-Control/.test(e)).join(" | ").slice(0, 300));
  ok(passed, "forms", `contact form from ${SITE} → submit-contact failed: "${msg}" (set the ALLOWED_ORIGINS secret)`);
  await page.close();
}

await browser.close();
console.log(`Mode: ${LIVE ? "LIVE deployed files" : "this branch's files on the live origin (real Cloudflare headers + real Supabase)"}`);
for (const n of notes) console.log("NOTE " + n);
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} production browser checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} PRODUCTION BROWSER CHECKS PASSED`);
