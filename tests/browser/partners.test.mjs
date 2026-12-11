// Browser checks for partners & sponsors: public page messaging, confirmed-partner list (no placeholders),
// homepage wording, and admin add/edit/remove with logo upload (stand-in Supabase client, production CSP).
// Database rules (confirmed-only visibility, admin + MFA, Storage policies) are tested in tests/db/93_partners.test.sql.
// Run: node tests/browser/partners.test.mjs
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
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  try {
    let body = await readFile(join(PUBLIC, path));
    if (path === "config/site.config.js") body = String(body).replace(/url: "[^"]*",/, 'url: "https://fake.supabase.co",').replace(/publishableKey: "[^"]*"/, 'publishableKey: "fake-key"');
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream", "Content-Security-Policy": CSP }); res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(0);
const BASE = `http://localhost:${server.address().port}/`;

// Stand-in client. window.__fake = { rpc: {name: value | ["__seq", …]}, fn: {...}, tables: {...}, session, rpcError: {name: {message, code}} }
const FAKE = `
const S = window.__fake; S.calls = { push: c => window.__record(JSON.parse(JSON.stringify(c))) };
const next = (m, k) => { const v = m[k]; return Array.isArray(v) && v[0] === "__seq" ? (v.length > 2 ? v.splice(1, 1)[0] : v[1]) : v; };
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, neq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: (S.tables[t] || [])[0] ?? null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: S.tables[t] || [], error: null }).then(ok, bad); } }; return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => { S.calls.push(["signOut"]); return {}; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    signUp: async (a) => { S.calls.push(["signUp", a]); return { data: { user: { id: "u1" }, session: null }, error: null }; },
    updateUser: async (a) => { S.calls.push(["updateUser", a]); return { data: {}, error: null }; },
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1",
      currentAuthenticationMethods: S.amr ?? [{ method: (S.aal || "aal1") === "aal2" ? "totp" : "password", timestamp: 1 }] } }) } },
  rpc: async (name, args) => { S.calls.push(["rpc", name, args]);
    const e = (S.rpcError || {})[name]; if (e) return { data: null, error: e };
    return { data: next(S.rpc, name) ?? null, error: null }; },
  from: t => query(t),
  storage: { from: b => ({ upload: async (path, file, o) => { S.calls.push(["upload", b, path, o]); return { data: { path }, error: null }; },
    remove: async (paths) => { S.calls.push(["remove", b, paths]); return { data: [], error: null }; } }) },
  functions: { invoke: async (name, { body }) => { S.calls.push(["fn", name, body]);
    const e = (S.fnError || {})[name]; if (e) return { error: { message: "x", context: { json: async () => ({ error: e }) } } };
    return { data: next(S.fn, name) ?? { ok: true } }; } },
}; } };`;

const failures = []; let checks = 0;
const ok = (cond, name, msg) => { checks++; if (!cond) failures.push(`${name}: ${msg}`); };
const browser = await chromium.launch();
async function open(path, state, viewport = { width: 1280, height: 900 }){
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const recorded = [];
  await ctx.exposeBinding("__record", (_s, c) => { recorded.push(c); });
  await ctx.route("**/assets/vendor/supabase-js-2.120.0/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.route("https://fake.supabase.co/storage/v1/object/public/**", r => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await ctx.route("https://checkout.stripe.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Stripe</title>" }));
  await ctx.route("https://billing.stripe.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Portal</title>" }));
  await ctx.addInitScript(s => { window.__fake = s; }, { rpc: {}, fn: {}, tables: { public_events: [], public_settings: [], network_categories: [] }, session: null, ...state });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(200);
  return { page, ctx, errors, calls: () => recorded, rpc: n => recorded.filter(c => c[0] === "rpc" && c[1] === n) };
}
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const SESSION = { user: { id: "a1", email: "admin@example.org", user_metadata: {} } };
const LOGO = "https://fake.supabase.co/storage/v1/object/public/partner-logos/";
const P = (o) => ({ name: "Acme Robotics", category: "event_sponsor", website_url: "https://acme.example/", logo_path: "acme-robotics-x1.png",
  description: "Supports founders", position: 10, is_confirmed: true, ...o });

// ---------- partners.html: new messaging, no venue seeking, nothing shown without confirmed partners ----------
{
  const { page, ctx, errors } = await open("partners.html", { tables: { partners: [] } }, { width: 390, height: 844 });
  const main = await page.locator("main").innerText();
  ok(main.includes("We're looking for sponsors and strategic partners who share our vision of supporting AI innovation, empowering founders, and building a thriving entrepreneurial community."), "partners", "new lede");
  ok(!/venue partner|founding venue|venue space|host our .* events in your space/i.test(main), "partners", "venue seeking still mentioned");
  // (Boston legitimately appears as a choice in the City Partner form's city list, so option text is ignored.)
  const prose = await page.evaluate(() => { const m = document.querySelector("main").cloneNode(true); m.querySelectorAll("select").forEach(x => x.remove()); return m.textContent; });
  ok(!/Boston/.test(prose), "partners", "partnership messaging tied to Boston");
  ok(!/Boston|venue/i.test(await page.getAttribute('meta[name="description"]', "content")), "partners", "meta description");
  ok(await page.locator('#pt-int option[value="founding_venue"]').count() === 0 && await page.locator('input[name="contributions"][value="venue"]').count() === 0, "partners", "venue options in the form");
  ok(await page.inputValue("#pt-city") === "", "partners", "city prefilled with Boston");
  ok(await page.locator("#our-partners").isHidden() && await page.locator(".partner, .partner__logo").count() === 0, "partners", "empty list or placeholder shown");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "partners", "horizontal scroll on a phone");
  ok(errors.length === 0, "partners", errors.join(" | "));
  await ctx.close();
}
{ // confirmed partners (RLS returns confirmed rows only), grouped by category, escaped, safe logos and links only
  const rows = [P(), P({ name: "<b>Bold</b> Labs", category: "strategic_partner", website_url: "javascript:alert(1)", logo_path: null, description: null, position: 20 }),
    P({ name: "Odd Logo Co", category: "strategic_partner", logo_path: "../secret.svg", website_url: null, position: 30 })];
  const { page, ctx, errors } = await open("partners.html", { tables: { partners: rows } });
  ok(await page.locator("#our-partners").isVisible(), "partners-list", "section hidden");
  const heads = await page.locator("#partner-groups h3").allInnerTexts();
  ok(JSON.stringify(heads) === '["Event sponsors","Strategic partners"]', "partners-list", `groups: ${heads}`);
  ok(await page.locator(".partner__logo").count() === 1 && await page.getAttribute(".partner__logo", "src") === LOGO + "acme-robotics-x1.png"
     && await page.getAttribute(".partner__logo", "alt") === "Acme Robotics logo", "partners-list", "logo");
  const link = page.locator(".partner__link");
  ok(await link.count() === 1 && await link.getAttribute("href") === "https://acme.example/" && await link.getAttribute("target") === "_blank"
     && /noopener/.test(await link.getAttribute("rel")), "partners-list", "website link (unsafe link dropped)");
  ok((await page.locator("#partner-groups").innerText()).includes("<b>Bold</b> Labs"), "partners-list", "name escaped");
  ok(errors.length === 0, "partners-list", errors.join(" | "));
  await ctx.close();
}
{ // homepage
  const { page, ctx } = await open("index.html", {});
  const main = await page.locator("main").innerText();
  ok(main.includes("We're looking for sponsors and strategic partners who share our vision of supporting AI innovation, empowering founders, and building a thriving entrepreneurial community."), "home", "new partner text");
  ok(!/founding venue|venue partner/i.test(main), "home", "venue partner still mentioned");
  await ctx.close();
}

// ---------- admin/partners.html ----------
{
  const rows = [P(), P({ id: "p2", name: "Pending Hall", category: "venue_partner", logo_path: null, website_url: null, is_confirmed: false, position: 50 })];
  rows[0].id = "p1";
  const { page, ctx, calls, rpc, errors } = await open("admin/partners.html", { session: SESSION, aal: "aal2",
    rpc: { is_admin: true, admin_save_partner: "p3", admin_delete_partner: null }, tables: { partners: rows } });
  const table = await page.locator("#p-table").innerText();
  ok(/Acme Robotics/.test(table) && /Pending Hall/.test(table) && /No \(hidden\)/.test(table) && /Yes \(confirmed\)/.test(table), "admin", "list incl. unconfirmed");
  ok(await page.locator('#pf-cat option').count() === 6, "admin", "categories");
  // add: invalid website is refused before anything is sent
  await page.fill("#pf-name", "New Sponsor"); await page.fill("#pf-url", "http://insecure.example");
  await page.click("#partner-form button[type=submit]"); await page.waitForTimeout(100);
  ok(rpc("admin_save_partner").length === 0, "admin", "http:// website accepted");
  await page.fill("#pf-url", "https://new.example");
  await page.setInputFiles("#pf-logo", { name: "logo.png", mimeType: "image/png", buffer: PNG });
  await page.selectOption("#pf-cat", "community_partner"); await page.check('#partner-form [name="confirmed"]');
  await page.click("#partner-form button[type=submit]"); await page.waitForTimeout(200);
  const up = calls().find(c => c[0] === "upload");
  ok(up?.[1] === "partner-logos" && /^new-sponsor-[a-z0-9]+\.png$/.test(up?.[2]) && up?.[3]?.contentType === "image/png" && up?.[3]?.upsert === false, "admin", `upload: ${JSON.stringify(up)}`);
  const s1 = rpc("admin_save_partner")[0]?.[2];
  ok(s1?.p_id === null && s1?.p_name === "New Sponsor" && s1?.p_category === "community_partner" && s1?.p_website_url === "https://new.example"
     && s1?.p_logo_path === up?.[2] && s1?.p_confirmed === true, "admin", `save: ${JSON.stringify(s1)}`);
  ok(/Saved New Sponsor/.test(await page.locator("#partner-form .form-msg").innerText()), "admin", "saved message");
  // wrong file type
  await page.fill("#pf-name", "Svg Co");
  await page.setInputFiles("#pf-logo", { name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") });
  await page.click("#partner-form button[type=submit]"); await page.waitForTimeout(100);
  ok(rpc("admin_save_partner").length === 1 && calls().filter(c => c[0] === "upload").length === 1, "admin", "SVG logo accepted");
  await page.setInputFiles("#pf-logo", []);
  // edit: unconfirm + remove logo → old file deleted
  await page.click('button[data-edit="p1"]');
  ok(await page.inputValue("#pf-name") === "Acme Robotics" && await page.isChecked('#partner-form [name="confirmed"]') && await page.locator("#pf-current-logo").isVisible(), "admin", "edit form filled");
  await page.uncheck('#partner-form [name="confirmed"]'); await page.check('#partner-form [name="remove_logo"]');
  await page.click("#partner-form button[type=submit]"); await page.waitForTimeout(200);
  const s2 = rpc("admin_save_partner")[1]?.[2];
  ok(s2?.p_id === "p1" && s2?.p_logo_path === null && s2?.p_confirmed === false, "admin", `edit save: ${JSON.stringify(s2)}`);
  ok(calls().some(c => c[0] === "remove" && c[2]?.[0] === "acme-robotics-x1.png"), "admin", "old logo removed");
  // remove a partner
  page.once("dialog", d => d.accept());
  await page.click('button[data-delete="p1"]'); await page.waitForTimeout(200);
  ok(rpc("admin_delete_partner")[0]?.[2]?.p_id === "p1", "admin", "delete");
  ok(errors.length === 0, "admin", errors.join(" | "));
  await ctx.close();
}
{ // not an admin / no MFA
  const { page, ctx } = await open("admin/partners.html", { session: SESSION, aal: "aal2", rpc: { is_admin: false }, tables: { partners: [] } });
  ok(await page.locator("#app").isHidden() && /doesn't have admin access/.test(await page.locator("#admin-status").innerText()), "admin-denied", "non-admin");
  await ctx.close();
  const m = await open("admin/partners.html", { session: SESSION, aal: "aal1", rpc: { is_admin: true } });
  ok(!/admin\/partners\.html/.test(m.page.url()) && !m.calls().some(c => c[0] === "rpc" && c[1] === "admin_save_partner"), "admin-denied", `admin without MFA stayed: ${m.page.url()}`);
  await m.ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} PARTNER BROWSER CHECKS PASSED (stand-in Supabase client)`);
