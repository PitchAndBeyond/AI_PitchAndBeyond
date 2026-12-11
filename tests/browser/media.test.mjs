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
  const { page, ctx, errors, calls } = await open("media.html", { tables: settings({}, { ...LATEST, videos: [LATEST], checked_at: NOWISO() }) }, { width, height: 900 });
  const main = await page.locator("main").innerText();
  ok(main.includes(INTRO), `media-${width}`, "intro text");
  ok(!/Coming soon on this page/.test(main) && await page.locator("main .card").count() === 0, `media-${width}`, "old cards still there");
  const heads = await page.locator("main h2").allInnerTexts();
  ok(heads[0] === "Latest Interviews" && heads[1] === "Follow Us", `media-${width}`, `section order: ${heads}`);
  const src = await page.getAttribute(".video-item--featured iframe", "src");
  ok(src === "https://www.youtube-nocookie.com/embed/iFRvtWEwZfY?rel=0&playsinline=1" && !/autoplay/.test(src), `media-${width}`, `embed src ${src}`);
  ok(await page.getAttribute(".video-item--featured iframe", "allow").then(a => !/autoplay/.test(a)), `media-${width}`, "autoplay permission granted");
  ok(await page.locator(".video-item--featured .video__title").innerText() === LATEST.title, `media-${width}`, "video title");
  const box = await page.locator(".video-item--featured .video").boundingBox();
  ok(box && Math.abs(box.width / box.height - 16 / 9) < 0.03 && box.width <= width, `media-${width}`, `16:9 box ${JSON.stringify(box)}`);
  ok(!calls().some(c => c[0] === "fn"), `media-${width}`, "fresh cache should not call the function");
  // Follow Us
  const links = page.locator(".follow a");
  ok(await links.count() === 4, `media-${width}`, "four links");
  const hrefs = await links.evaluateAll(as => as.map(a => [a.href, a.target, a.rel, !!a.querySelector("svg"), a.textContent.trim()]));
  ok(JSON.stringify(hrefs.map(h => h[0])) === JSON.stringify(["https://www.youtube.com/@ai.businessmindset", "https://www.instagram.com/ai_businessmindset/reels/",
    "https://www.tiktok.com/@ai.business.minds", "https://www.linkedin.com/company/ai-pitch-beyond/"]), `media-${width}`, `hrefs ${hrefs.map(h => h[0])}`);
  ok(hrefs.every(h => h[1] === "_blank" && /noopener/.test(h[2]) && /noreferrer/.test(h[2]) && h[3]), `media-${width}`, "new tab + rel + icons");
  ok(hrefs[3][4] === "LinkedIn (opens in a new tab)", `media-${width}`, `LinkedIn label: ${hrefs[3][4]}`);
  ok(await page.locator('.follow a[data-social="linkedin"] .follow__icon svg').count() === 1, `media-${width}`, "LinkedIn icon");
  const rects = await links.evaluateAll(as => as.map(a => { const r = a.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right)]; }));
  if (width > 480) ok(new Set(rects.map(r => r[1])).size === 1, `media-${width}`, `links not in one row: ${JSON.stringify(rects)}`);
  else ok(rects[0][1] === rects[1][1] && rects[2][1] === rects[3][1] && rects[2][1] > rects[0][1] && rects[0][0] === rects[2][0], `media-${width}`, `phone 2×2 grid: ${JSON.stringify(rects)}`);
  ok(rects.every(r => r[0] >= 0 && r[2] <= width), `media-${width}`, "links inside the screen");
  const big = await links.evaluateAll(as => as.every(a => a.getBoundingClientRect().height <= 76 && a.getBoundingClientRect().height >= 44));
  ok(big, `media-${width}`, "button size (44–76 px)");
  // Footer: LinkedIn icon beside the other channels, new tab, safe rel, labelled
  const foot = await page.locator(".site-footer .social a").evaluateAll(as => as.map(a => [a.href, a.target, a.rel, a.getAttribute("aria-label"), !!a.querySelector("svg")]));
  const li = foot.find(f => f[0] === "https://www.linkedin.com/company/ai-pitch-beyond/");
  ok(foot.length === 4 && li && li[1] === "_blank" && /noopener/.test(li[2]) && /noreferrer/.test(li[2]) && li[3] === "LinkedIn (opens in a new tab)" && li[4], `media-${width}`, `footer links ${JSON.stringify(foot)}`);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `media-${width}`, "horizontal scroll");
  ok(errors.length === 0, `media-${width}`, errors.join(" | "));
  await ctx.close();
}

// ---------- Stale cache → ask the Edge Function; failures fall back gracefully ----------
{
  const { page, ctx, calls } = await open("media.html", { tables: settings({}, { ...LATEST, video_id: "sa6hGksnxlU", checked_at: OLD }),
    fn: { "latest-video": { ok: true, video_id: "AbCdEfGhIjK", title: "Brand <new> interview", source: "auto" } } });
  ok(calls().some(c => c[0] === "fn" && c[1] === "latest-video"), "media-stale", "function not called");
  ok(/embed\/AbCdEfGhIjK/.test(await page.getAttribute(".video-item--featured iframe", "src")) && await page.locator(".video-item--featured .video__title").innerText() === "Brand <new> interview", "media-stale", "new video + escaped title");
  await ctx.close();
}
{
  const { page, ctx } = await open("media.html", { tables: settings({}, { ...LATEST, checked_at: OLD }), fnError: { "latest-video": "down" } });
  ok(/embed\/iFRvtWEwZfY/.test(await page.getAttribute(".video-item--featured iframe", "src")), "media-fn-down", "last known video");
  await ctx.close();
}
{
  const { page, ctx } = await open("media.html", { tables: settings({ fallback_video_id: "sa6hGksnxlU", fallback_title: "Agency before agents" }, {}), fnError: { "latest-video": "down" } });
  ok(/embed\/sa6hGksnxlU/.test(await page.getAttribute(".video-item--featured iframe", "src")) && /Agency before agents/.test(await page.locator(".video-item--featured .video__title").innerText()), "media-fallback", "admin fallback");
  await ctx.close();
}
{
  const { page, ctx, errors } = await open("media.html", { tables: settings(), fnError: { "latest-video": "down" } });
  // nothing in the database and the function unreachable: the built-in default video (site.config.js) is shown
  ok(/embed\/iFRvtWEwZfY/.test(await page.getAttribute(".video-item--featured iframe", "src") || ""), "media-none", "default video");
  ok(!/can't be shown here/.test(await page.locator("#latest-video").innerText()), "media-none", "error message shown");
  ok(errors.filter(e => !/Failed to load resource/.test(e)).length === 0, "media-none", errors.join(" | "));
  await ctx.close();
}
{
  const { page, ctx, calls } = await open("media.html", { tables: settings({ mode: "manual", fallback_video_id: "sa6hGksnxlU", fallback_title: "Pinned" }, { ...LATEST, checked_at: NOWISO() }) });
  ok(/embed\/sa6hGksnxlU/.test(await page.getAttribute(".video-item--featured iframe", "src")) && !calls().some(c => c[0] === "fn"), "media-manual", "manual video without a function call");
  await ctx.close();
}

{ // the production bug: the function call is blocked (CORS) and nothing is cached → still a video, never the error
  const { page, ctx } = await open("media.html", { tables: settings({ fallback_video_id: "iFRvtWEwZfY", fallback_title: "Can AI Grade Better Than Teachers?" }, {}),
    fnError: { "latest-video": "Failed to send a request to the Edge Function" } }, { width: 390, height: 844 });
  ok(/embed\/iFRvtWEwZfY/.test(await page.getAttribute(".video-item--featured iframe", "src") || "") && /Can AI Grade Better/.test(await page.locator(".video-item--featured .video__title").innerText()), "media-cors", "default video while the function is blocked");
  await ctx.close();
}

// ---------- Three latest interviews: layout, order, lazy loading, no placeholders ----------
const THREE = [
  { video_id: "iFRvtWEwZfY", title: "Can AI Grade Better Than Teachers?", published_at: "2026-11-30T16:45:23Z" },
  { video_id: "sa6hGksnxlU", title: "AGENCY BEFORE AGENTS", published_at: "2026-11-16T17:00:32Z" },
  { video_id: "N2japLcXHxo", title: "Building, Investing & Winning in the AI Era", published_at: "2026-11-03T16:45:20Z" }];
for (const width of [320, 375, 768, 1280]) {
  const { page, ctx, errors } = await open("media.html", { tables: settings({}, { ...THREE[0], videos: THREE, checked_at: NOWISO() }) }, { width, height: 900 });
  const items = page.locator("#latest-video .video-item");
  ok(await items.count() === 3, `three-${width}`, "three videos");
  const ids = await page.locator("#latest-video iframe").evaluateAll(fs => fs.map(f => f.src.match(/embed\/([^?]+)/)[1]));
  ok(JSON.stringify(ids) === JSON.stringify(["iFRvtWEwZfY", "sa6hGksnxlU", "N2japLcXHxo"]), `three-${width}`, `order ${ids}`);
  const titles = await page.locator("#latest-video .video__title").allInnerTexts();
  ok(JSON.stringify(titles) === JSON.stringify(THREE.map(v => v.title)), `three-${width}`, `titles ${titles}`);
  const attrs = await page.locator("#latest-video iframe").evaluateAll(fs => fs.map(f => [f.loading, f.src.startsWith("https://www.youtube-nocookie.com/embed/"), /autoplay/.test(f.src + f.allow), f.title]));
  ok(attrs.every(([lazy, nocookie, auto, t]) => lazy === "lazy" && nocookie && !auto && t), `three-${width}`, `iframe attrs ${JSON.stringify(attrs)}`);
  const boxes = await page.locator("#latest-video .video").evaluateAll(vs => vs.map(v => { const r = v.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }));
  ok(boxes.every(([, , w, h]) => Math.abs(w / h - 16 / 9) < 0.04), `three-${width}`, `16:9 ${JSON.stringify(boxes)}`);
  const [f, a, b] = boxes;
  if (width >= 768) ok(a[1] === b[1] && a[0] < b[0] && a[1] > f[1] + f[3] && f[2] > a[2] * 1.8, `three-${width}`, `desktop layout ${JSON.stringify(boxes)}`);
  else ok(f[0] === a[0] && a[0] === b[0] && f[1] < a[1] && a[1] < b[1] && a[2] === f[2], `three-${width}`, `stacked on mobile ${JSON.stringify(boxes)}`);
  const btn = page.locator('a[data-social-videos]');
  ok(/^View All Interviews on YouTube/.test(await btn.innerText()), `three-${width}`, "button text");
  ok(await btn.getAttribute("href") === "https://www.youtube.com/@ai.businessmindset/videos" && await btn.getAttribute("target") === "_blank", `three-${width}`, "button link");
  const order = await page.evaluate(() => { const v = document.getElementById("latest-video"), b = document.querySelector("[data-social-videos]"), f = document.querySelector(".follow");
    return !!(v.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(b.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING); });
  ok(order, `three-${width}`, "videos → button → Follow Us");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `three-${width}`, "horizontal scroll");
  ok(errors.length === 0, `three-${width}`, errors.join(" | "));
  await ctx.close();
}
{ // fewer than three → only those, no empty placeholders
  const { page, ctx } = await open("media.html", { tables: settings({}, { ...THREE[0], videos: THREE.slice(0, 2), checked_at: NOWISO() }) });
  ok(await page.locator("#latest-video .video-item").count() === 2 && await page.locator("#latest-video .video-grid .video-item").count() === 1, "two-videos", "two shown");
  await ctx.close();
  const one = await open("media.html", { tables: settings({}, { ...THREE[0], videos: [THREE[0]], checked_at: NOWISO() }) });
  ok(await one.page.locator("#latest-video .video-item").count() === 1 && await one.page.locator("#latest-video .video-grid").count() === 0, "one-video", "single video, no empty grid");
  await one.ctx.close();
}
{ // automatic update: stale list → the function's newer list replaces it (new video first)
  const NEWER = [{ video_id: "NeWvIdEo123", title: "Brand new interview" }, THREE[0], THREE[1]];
  const { page, ctx } = await open("media.html", { tables: settings({}, { ...THREE[0], videos: THREE, checked_at: OLD }),
    fn: { "latest-video": { ok: true, ...NEWER[0], source: "auto", videos: NEWER } } });
  const ids = await page.locator("#latest-video iframe").evaluateAll(fs => fs.map(f => f.src.match(/embed\/([^?]+)/)[1]));
  ok(JSON.stringify(ids) === JSON.stringify(["NeWvIdEo123", "iFRvtWEwZfY", "sa6hGksnxlU"]), "auto-update", `ids ${ids}`);
  await ctx.close();
}

{ // production state before this fix: a fresh SINGLE-video cache (no "videos") must not stop the page from loading three
  const { page, ctx, calls } = await open("media.html", { tables: settings({ fallback_video_id: "iFRvtWEwZfY", fallback_title: "Can AI Grade" }, { ...LATEST, checked_at: NOWISO() }),
    fn: { "latest-video": { ok: true, ...THREE[0], source: "auto", videos: THREE } } }, { width: 1280, height: 900 });
  ok(calls().some(c => c[0] === "fn" && c[1] === "latest-video"), "single-cache", "outdated single-video cache didn't trigger a refresh");
  const ids = await page.locator("#latest-video iframe").evaluateAll(fs => fs.map(f => f.src.match(/embed\/([^?]+)/)[1]));
  ok(JSON.stringify(ids) === JSON.stringify(["iFRvtWEwZfY", "sa6hGksnxlU", "N2japLcXHxo"]), "single-cache", `rendered ${ids}`);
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
