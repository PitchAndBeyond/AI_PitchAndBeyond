// Browser checks for the Media page: intro text, "Latest Interview" (privacy-enhanced 16:9 embed, no autoplay,
// freshness/fallback logic), compact "Follow Us" links, and Admin → Media. Stand-in Supabase client, production CSP,
// YouTube player replaced by a local stand-in page. Run: node tests/browser/media.test.mjs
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
function query(t){ const q = { select(){return q}, order(){return q}, eq(){return q}, limit(){return q},
  maybeSingle(){ return Promise.resolve({ data: (S.tables[t] || [])[0] ?? null, error: null }); },
  then(ok, bad){ return Promise.resolve({ data: S.tables[t] || [], error: null }).then(ok, bad); } }; return q; }
window.supabase = { createClient(){ return {
  auth: { getSession: async () => ({ data: { session: S.session } }), signOut: async () => { S.calls.push(["signOut"]); return {}; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
    signUp: async (a) => { S.calls.push(["signUp", a]); return { data: { user: { id: "u1" }, session: null }, error: null }; },
    updateUser: async (a) => { S.calls.push(["updateUser", a]); return { data: {}, error: null }; },
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: S.aal || "aal1" } }) } },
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
  await ctx.route("**/assets/vendor/supabase-js-2.45.4/supabase.js", r => r.fulfill({ status: 200, contentType: "text/javascript", body: FAKE }));
  await ctx.route("https://www.youtube-nocookie.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>YouTube player stand-in</title>" }));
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
const SESSION = { user: { id: "a1", email: "admin@example.org", user_metadata: {} } };
const NOWISO = () => new Date().toISOString();
const OLD = "2026-01-01T00:00:00Z";
const settings = (cfg = {}, cache = {}) => ({ public_settings: [
  { key: "media_video", value: { mode: "auto", channel_id: "UCLmwQ_JmL9Q-n2Da4Z10_6w", fallback_video_id: null, fallback_title: null, ...cfg } },
  { key: "media_latest_video", value: cache }] });
const LATEST = { video_id: "iFRvtWEwZfY", title: "Can AI Grade Better Than Teachers? | The Future of Education w/ Jack Tran" };
const INTRO = "Explore founder interviews, AI insights and event highlights. Stay connected with our community through our social media channels.";

// ---------- Layout at several widths, fresh cache (no function call) ----------
for (const width of [320, 390, 768, 1280]) {
  const { page, ctx, errors, calls } = await open("media.html", { tables: settings({}, { ...LATEST, checked_at: NOWISO() }) }, { width, height: 900 });
  const main = await page.locator("main").innerText();
  ok(main.includes(INTRO), `media-${width}`, "intro text");
  ok(!/Coming soon on this page/.test(main) && await page.locator("main .card").count() === 0, `media-${width}`, "old cards still there");
  const heads = await page.locator("main h2").allInnerTexts();
  ok(heads[0] === "Latest Interview" && heads[1] === "Follow Us", `media-${width}`, `section order: ${heads}`);
  const src = await page.getAttribute(".video iframe", "src");
  ok(src === "https://www.youtube-nocookie.com/embed/iFRvtWEwZfY?rel=0&playsinline=1" && !/autoplay/.test(src), `media-${width}`, `embed src ${src}`);
  ok(await page.getAttribute(".video iframe", "allow").then(a => !/autoplay/.test(a)), `media-${width}`, "autoplay permission granted");
  ok(await page.locator(".video__title").innerText() === LATEST.title, `media-${width}`, "video title");
  const box = await page.locator(".video").boundingBox();
  ok(box && Math.abs(box.width / box.height - 16 / 9) < 0.03 && box.width <= width, `media-${width}`, `16:9 box ${JSON.stringify(box)}`);
  ok(!calls().some(c => c[0] === "fn"), `media-${width}`, "fresh cache should not call the function");
  // Follow Us
  const links = page.locator(".follow a");
  ok(await links.count() === 3, `media-${width}`, "three links");
  const hrefs = await links.evaluateAll(as => as.map(a => [a.href, a.target, a.rel, !!a.querySelector("svg"), a.textContent.trim()]));
  ok(JSON.stringify(hrefs.map(h => h[0])) === JSON.stringify(["https://www.youtube.com/@ai.businessmindset", "https://www.instagram.com/ai_businessmindset/reels/", "https://www.tiktok.com/@ai.business.minds"]), `media-${width}`, `hrefs ${hrefs.map(h => h[0])}`);
  ok(hrefs.every(h => h[1] === "_blank" && /noopener/.test(h[2]) && h[3]), `media-${width}`, "new tab + rel + icons");
  const tops = await links.evaluateAll(as => as.map(a => Math.round(a.getBoundingClientRect().top)));
  ok(new Set(tops).size === 1, `media-${width}`, `links not in one row: ${tops}`);
  const big = await links.evaluateAll(as => as.every(a => a.getBoundingClientRect().height <= 76));
  ok(big, `media-${width}`, "oversized buttons");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `media-${width}`, "horizontal scroll");
  ok(errors.length === 0, `media-${width}`, errors.join(" | "));
  await ctx.close();
}

// ---------- Stale cache → ask the Edge Function; failures fall back gracefully ----------
{
  const { page, ctx, calls } = await open("media.html", { tables: settings({}, { ...LATEST, video_id: "sa6hGksnxlU", checked_at: OLD }),
    fn: { "latest-video": { ok: true, video_id: "AbCdEfGhIjK", title: "Brand <new> interview", source: "auto" } } });
  ok(calls().some(c => c[0] === "fn" && c[1] === "latest-video"), "media-stale", "function not called");
  ok(/embed\/AbCdEfGhIjK/.test(await page.getAttribute(".video iframe", "src")) && await page.locator(".video__title").innerText() === "Brand <new> interview", "media-stale", "new video + escaped title");
  await ctx.close();
}
{
  const { page, ctx } = await open("media.html", { tables: settings({}, { ...LATEST, checked_at: OLD }), fnError: { "latest-video": "down" } });
  ok(/embed\/iFRvtWEwZfY/.test(await page.getAttribute(".video iframe", "src")), "media-fn-down", "last known video");
  await ctx.close();
}
{
  const { page, ctx } = await open("media.html", { tables: settings({ fallback_video_id: "sa6hGksnxlU", fallback_title: "Agency before agents" }, {}), fnError: { "latest-video": "down" } });
  ok(/embed\/sa6hGksnxlU/.test(await page.getAttribute(".video iframe", "src")) && /Agency before agents/.test(await page.locator(".video__title").innerText()), "media-fallback", "admin fallback");
  await ctx.close();
}
{
  const { page, ctx, errors } = await open("media.html", { tables: settings(), fnError: { "latest-video": "down" } });
  // nothing in the database and the function unreachable: the built-in default video (site.config.js) is shown
  ok(/embed\/iFRvtWEwZfY/.test(await page.getAttribute(".video iframe", "src") || ""), "media-none", "default video");
  ok(!/can't be shown here/.test(await page.locator("#latest-video").innerText()), "media-none", "error message shown");
  ok(errors.filter(e => !/Failed to load resource/.test(e)).length === 0, "media-none", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx, calls } = await open("media.html", { tables: settings({ mode: "manual", fallback_video_id: "sa6hGksnxlU", fallback_title: "Pinned" }, { ...LATEST, checked_at: NOWISO() }) });
  ok(/embed\/sa6hGksnxlU/.test(await page.getAttribute(".video iframe", "src")) && !calls().some(c => c[0] === "fn"), "media-manual", "manual video without a function call");
  await ctx.close();
}

{ // the production bug: the function call is blocked (CORS) and nothing is cached → still a video, never the error
  const { page, ctx } = await open("media.html", { tables: settings({ fallback_video_id: "iFRvtWEwZfY", fallback_title: "Can AI Grade Better Than Teachers?" }, {}),
    fnError: { "latest-video": "Failed to send a request to the Edge Function" } }, { width: 390, height: 844 });
  ok(/embed\/iFRvtWEwZfY/.test(await page.getAttribute(".video iframe", "src") || "") && /Can AI Grade Better/.test(await page.locator(".video__title").innerText()), "media-cors", "default video while the function is blocked");
  await ctx.close();
}

// ---------- Admin → Media ----------
{
  const { page, ctx, rpc, errors } = await open("admin/media.html", { session: SESSION, aal: "aal2", rpc: { is_admin: true, admin_update_media_video: {} },
    tables: { platform_settings: settings({ fallback_video_id: "sa6hGksnxlU", fallback_title: "Agency" }, { ...LATEST, checked_at: NOWISO() }).public_settings } });
  ok(await page.isChecked('input[name="mode"][value="auto"]') && await page.inputValue("#md-url") === "https://www.youtube.com/watch?v=sa6hGksnxlU", "admin-media", "prefilled");
  ok((await page.locator("#media-state").innerText()).includes("Can AI Grade Better Than Teachers?"), "admin-media", "current video shown");
  await page.check('input[name="mode"][value="manual"]'); await page.fill("#md-url", "https://youtu.be/iFRvtWEwZfY"); await page.fill("#md-title", "Pinned");
  await page.click("#media-form button[type=submit]"); await page.waitForTimeout(150);
  ok(JSON.stringify(rpc("admin_update_media_video")[0]?.[2]) === JSON.stringify({ p_mode: "manual", p_fallback_url: "https://youtu.be/iFRvtWEwZfY", p_fallback_title: "Pinned", p_channel_id: "UCLmwQ_JmL9Q-n2Da4Z10_6w" }), "admin-media", `save ${JSON.stringify(rpc("admin_update_media_video")[0]?.[2])}`);
  await page.locator("details summary").click(); await page.fill("#md-channel", "not-a-channel");
  await page.click("#media-form button[type=submit]"); await page.waitForTimeout(100);
  ok(rpc("admin_update_media_video").length === 1, "admin-media", "invalid channel ID sent");
  ok(await page.locator('.admin-nav a[href="media.html"]').count() === 1, "admin-media", "nav link");
  ok(errors.length === 0, "admin-media", errors.join(" | "));
  await ctx.close();
  const d = await open("admin/media.html", { session: SESSION, aal: "aal2", rpc: { is_admin: false } });
  ok(await d.page.locator("#app").isHidden(), "admin-media", "non-admin sees the form");
  await d.ctx.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} MEDIA BROWSER CHECKS PASSED (stand-in Supabase client, YouTube player stand-in)`);
