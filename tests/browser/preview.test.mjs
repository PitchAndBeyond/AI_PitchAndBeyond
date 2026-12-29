// Browser checks for the static site in PREVIEW MODE (no Supabase configured).
// Run: node tests/browser/preview.test.mjs        (needs Playwright + Chromium; see README "Testing")
// Serves public/ locally, applies the production CSP from public/_headers, then for every page checks:
// no JS errors / CSP violations, one <h1>, title + description + canonical, no horizontal scroll at phone
// width, every internal link resolves, forms validate and show the "not connected yet" message.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".xml": "application/xml", ".txt": "text/plain" };

const headersFile = await readFile(join(PUBLIC, "_headers"), "utf8");
const CSP = headersFile.match(/Content-Security-Policy: (.+)/)[1];

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
  const file = join(PUBLIC, path.endsWith("/") ? path + "index.html" : path);
  try {
    let body = await readFile(file);
    // Preview mode = no database: blank the Supabase settings whatever the committed config says.
    if (file.endsWith("config/site.config.js")) body = String(body)
      .replace(/url: "https:\/\/[^"]*",/, 'url: "",').replace(/publishableKey: "[^"]*"/, 'publishableKey: ""');
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Content-Security-Policy": CSP });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/html", "Content-Security-Policy": CSP });
    res.end(await readFile(join(PUBLIC, "404.html")));
  }
}).listen(0);
const BASE = `http://localhost:${server.address().port}/`;

const pages = (await readdir(PUBLIC)).filter(f => f.endsWith(".html"))
  .concat((await readdir(join(PUBLIC, "admin"))).filter(f => f.endsWith(".html")).map(f => `admin/${f}`));
const failures = [];
const fail = (page, msg) => failures.push(`${page}: ${msg}`);
let checks = 0;
const ok = (cond, page, msg) => { checks++; if (!cond) fail(page, msg); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
// The YouTube player is a third-party page: replace it with a stand-in so these checks never depend on YouTube.
await ctx.route("https://www.youtube-nocookie.com/**", r => r.fulfill({ status: 200, contentType: "text/html", body: "<title>YouTube player stand-in</title>" }));
const linkTargets = new Set();

for (const p of pages) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
  page.on("console", m => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  page.on("requestfailed", r => errors.push(`requestfailed: ${r.url()}`));
  const resp = await page.goto(BASE + p, { waitUntil: "networkidle" });
  await page.waitForTimeout(150);
  // about.html is only a fallback redirect to the homepage's #about section (Cloudflare answers it with a 301).
  if (p === "about.html") {
    const raw = await readFile(join(PUBLIC, p), "utf8");
    ok(/<meta name="robots" content="noindex">/.test(raw) && /http-equiv="refresh" content="0; url=index\.html#about"/.test(raw), p, "redirect page markup");
    ok(new URL(page.url()).pathname.endsWith("/index.html") && new URL(page.url()).hash === "#about", p, `did not land on index.html#about (${page.url()})`);
    ok(errors.length === 0, p, errors.join(" | "));
    await page.close(); continue;
  }
  ok(resp.status() === 200, p, `HTTP ${resp.status()}`);
  ok(errors.length === 0, p, errors.join(" | "));
  // Planned standard prices ($49 general admission, $99 presenter) are never shown publicly (presentation only).
  if (!p.startsWith("admin")) {
    const txt = await page.locator("body").innerText();
    ok(!/\$\s?49\b|\$\s?99\b|planned standard/i.test(txt), p, "shows a planned standard price ($49/$99)");
  }

  const info = await page.evaluate(() => ({
    h1: document.querySelectorAll("h1").length,
    title: document.title,
    desc: document.querySelector('meta[name="description"]')?.content || "",
    canonical: document.querySelector('link[rel="canonical"]')?.href || "",
    og: document.querySelector('meta[property="og:title"]')?.content || "",
    robots: document.querySelector('meta[name="robots"]')?.content || "",
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    header: !!document.querySelector(".site-header"), footer: !!document.querySelector(".site-footer"),
    links: [...document.querySelectorAll("a[href]")].map(a => a.getAttribute("href")),
    styleAttrs: document.querySelectorAll("[style]").length,
    eyebrowCaps: [...document.querySelectorAll("p,span,small")].filter(e => getComputedStyle(e).textTransform === "uppercase").length,
    notice: document.querySelector(".notice")?.textContent || "",
  }));
  ok(info.h1 === 1, p, `expected 1 <h1>, found ${info.h1}`);
  ok(info.title.length > 5, p, "missing <title>");
  ok(info.header && info.footer, p, "header/footer not injected");
  ok(info.overflow <= 0, p, `horizontal scroll at 375px (${info.overflow}px)`);
  ok(info.eyebrowCaps === 0, p, "uppercase text found");
  ok(info.styleAttrs === 0, p, "inline style attribute (blocked by CSP)");
  const NOINDEX = ["login.html", "404.html", "ticket.html", "presenter-pay.html", "checkout-success.html", "checkout-cancel.html", "dashboard.html", "network.html", "affiliate.html", "partner.html"];
  if (p.startsWith("admin/") || NOINDEX.includes(p)) ok(/noindex/.test(info.robots), p, "should be noindex");
  else {
    ok(info.desc.length > 30, p, "missing meta description");
    ok(info.canonical.startsWith("https://"), p, "missing canonical");
    ok(info.og.length > 0, p, "missing og:title");
    ok(!/noindex/.test(info.robots), p, "public page is noindex");
  }
  if (["privacy", "terms", "refunds", "membership-terms", "community-guidelines", "presenter-terms", "accessibility"].some(n => p === `${n}.html`)) {
    // completed legal documents: no template notice, no unfilled [placeholders], one shared date
    const text = await page.locator("main").innerText();
    ok(!info.notice && !/\[[^\]]*\]/.test(text), p, "legal page still has a template notice or [placeholder]");
    // pages naming the operating company were revised for the new name and address (December 29, 2026); the others are unchanged
    const updated = ["privacy.html", "terms.html", "membership-terms.html", "presenter-terms.html", "accessibility.html"].includes(p) ? "December 29, 2026" : "December 15, 2026";
    ok(text.includes(`Effective December 15, 2026 · Last updated ${updated}`), p, "legal page date");
    ok(!/Legal business name|requires legal review/i.test(text), p, "template wording left");
  }
  if (["login.html", "vip.html", "dashboard.html"].includes(p)) {   // LinkedIn API Terms 5.2: notice before LinkedIn sign-in
    const li = await page.locator(".li-consent").first().textContent().catch(() => "");
    ok(/LinkedIn shares your name, email address and profile photo/.test(li) && /disconnect LinkedIn or delete your account/.test(li)
       && await page.locator('.li-consent a[href="privacy.html"]').count() === 1, p, "LinkedIn consent notice with Privacy Policy link");
  }
  if (p === "privacy.html") {   // the completed policy: no template notice, no unfilled [placeholders]
    const text = await page.locator("main").innerText();
    ok(!info.notice && !/\[[^\]]*\]/.test(text), p, "privacy policy still has a template notice or [placeholder]");
    ok(/until you disconnect LinkedIn or delete your account/.test(text) && /never refresh it in the background/.test(text), p, "LinkedIn retention and refresh");
    ok(/EraOrbit LLC, 2800 E Enterprise Ave, Ste 333, Appleton, WI 54913/.test(text) && !/ACI Ventures|Lake Shore/.test(text) && /Effective December 15, 2026/.test(text), p, "privacy policy business details");
    // passkeys: what Supabase stores, no biometrics, deleted with the account, not admin MFA
    ok(/Passkeys \(optional\)/.test(text) && /fingerprint, face or PIN never leaves your device/.test(text)
       && /public key and ID/.test(text) && /your login \(including any passkeys\)/.test(text)
       && /doesn't replace the authenticator app/.test(text), p, "passkey statements");
    ok(/Your explicit consent, given by sending the request/.test(text) && /Pitch applications: 24 months after our decision/.test(text)
       && /Ticket, payment and invoice records: 7 years/.test(text), p, "health data basis and retention periods");
  }
  if (p === "affiliate-terms.html") {   // affiliate program: disclosure, 15-day consented cookie, rates, reversals, payouts
    const text = await page.locator("main").innerText();
    ok(/run by EraOrbit LLC/.test(text) && /Effective December 16, 2026 · Last updated December 29, 2026/.test(text) && /earn a commission/.test(text)
       && /Endorsement Guides/.test(text) && /\$5 per General Admission ticket and \$10 per presenter ticket/.test(text)
       && /only if they allow it/i.test(text) && /first referral wins/i.test(text) && /30 days have passed/.test(text)
       && /no commission on complimentary tickets/i.test(text) && /never receive the names, contact or payment details/.test(text), p, "affiliate terms essentials");
  }
  if (p === "privacy.html") {
    const text = await page.locator("main").innerText();
    ok(await page.locator("h2#cookies").count() === 1 && /aipb_ref/.test(text) && /If you choose "No thanks", no cookie is set/.test(text)
       && /keyed hash of your IP address/.test(text) && /never see a buyer's name, email address/.test(text), p, "affiliate privacy statements");
  }
  if (p === "terms.html") {
    const text = await page.locator("main").innerText();
    ok(/EraOrbit LLC, 2800 E Enterprise Ave, Ste 333, Appleton, WI 54913/.test(text) && !/ACI Ventures|Lake Shore/.test(text) && /18 or older/.test(text) && /can't be transferred, resold/.test(text)
       && /Suffolk County, Massachusetts/.test(text) && /greater of the amount you paid us in the 12 months/.test(text), p, "terms essentials");
  }
  if (p === "membership-terms.html") {
    const text = await page.locator("main").innerText();
    ok(/continues for 7 days after the end of your paid month/.test(text) && /cancels your subscription straight away/.test(text)
       && /we cancel your subscription/.test(text) && /One VIP-priced ticket per member per event/.test(text), p, "VIP terms match the platform");
  }
  for (const h of info.links) {
    if (/^(https?:|mailto:|#)/.test(h)) continue;
    linkTargets.add(new URL(h, BASE + p).pathname);
  }
  await page.close();
}

// Every internal link resolves to a real file (not the 404 fallback).
for (const path of linkTargets) {
  const file = join(PUBLIC, decodeURIComponent(path).replace(/^\/+/, ""));
  try { await readFile(file); checks++; } catch { fail("links", `broken internal link ${path}`); }
}

// Forms: required-field validation blocks submit; a valid submit in preview mode shows "not connected".
const FORMS = {
  "pitch.html": async pg => {
    await pg.fill("#sa-name", "Ada"); await pg.fill("#sa-email", "ada@example.org"); await pg.fill("#sa-startup", "Acme");
    await pg.fill("#sa-ind", "Health"); await pg.selectOption("#sa-stage", "mvp"); await pg.fill("#sa-loc", "Boston");
    await pg.fill("#sa-desc", "Short"); await pg.fill("#sa-prob", "Problem"); await pg.fill("#sa-ai", "AI");
    await pg.selectOption("#sa-demo", "yes"); await pg.check('input[name=looking_for][value=feedback]');
    await pg.check('input[name=presenter_terms]');
  },
  "investors.html": async pg => {
    await pg.fill("#iv-name", "Ivy"); await pg.fill("#iv-email", "ivy@example.org");
    await pg.check('input[name="investor_confirmed"]');
  },
  "vip.html": async pg => {
    await pg.fill("#vj-name", "Vic Member"); await pg.fill("#vj-email", "vic@example.org"); await pg.fill("#vj-pass", "a-long-password");
    // LinkedIn must be a personal profile URL (linkedin.com/in/…): a company page is refused in the browser too
    await pg.fill("#vj-li", "https://www.linkedin.com/company/acme");
    await pg.check('#vj-seeking input[value="investors"]', { force: true }); await pg.check('#vj-offering input[value="mentorship"]', { force: true });
    await pg.check('#join-form input[name="consent"]'); await pg.check('#join-form input[name="guidelines"]');
    await pg.click("#join-form button[type=submit]");
    if (!(await pg.evaluate(() => document.getElementById("vj-li").validity.customError))) throw new Error("company LinkedIn URL accepted");
    await pg.fill("#vj-li", "linkedin.com/in/vic-member");
  },
  "partners.html": async pg => {
    await pg.fill("#pt-name", "Pat"); await pg.fill("#pt-company", "Co"); await pg.fill("#pt-email", "pat@example.org");
    await pg.selectOption("#pt-int", "event_sponsor");
  },
  "contact.html": async pg => {
    await pg.fill("#ct-name", "Cal"); await pg.fill("#ct-email", "cal@example.org"); await pg.fill("#ct-msg", "Hello");
  },
  "index.html": async pg => { await pg.fill("#wl-name", "Wes"); await pg.fill("#wl-email", "wes@example.org"); },
  "event.html?e=2027-02-ai-agents-the-digital-workforce": async pg => { await pg.fill("#wl-name", "Wes"); await pg.fill("#wl-email", "wes@example.org"); },
};
for (const [p, fill] of Object.entries(FORMS)) {
  const pg = await ctx.newPage();
  await pg.goto(BASE + p, { waitUntil: "networkidle" });
  const form = pg.locator("main form").first();
  const msg = form.locator(".form-msg");
  await form.locator("button[type=submit]").click();
  ok(await msg.isHidden(), p, "empty form was submitted (validation didn't block it)");
  await fill(pg);
  await form.locator("button[type=submit]").click();
  await msg.waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  ok(/isn't connected yet/.test(await msg.textContent()), p, `expected "not connected" message, got: ${await msg.textContent()}`);
  await pg.close();
}

// Pitch form: "looking for" needs at least one box.
{
  const pg = await ctx.newPage();
  await pg.goto(BASE + "pitch.html", { waitUntil: "networkidle" });
  const options = await pg.locator("#sa-event option").allTextContents();
  ok(options[0] === "Any upcoming Pitch Night" && options.length > 1 && options.every(o => !/Beyond Connections/.test(o)), "pitch.html", "event select should list Pitch Nights only");
  await pg.close();
}

// Event detail: month + city only (no times, agenda or venue), What to Expect, unknown slug handled, waitlist preselects the event.
{
  const pg = await ctx.newPage();
  await pg.goto(BASE + "event.html?e=2027-01-ai-beyond-the-hype", { waitUntil: "networkidle" });
  ok(await pg.locator(".agenda").count() === 0, "event.html", "agenda shown publicly");
  const main = await pg.locator("main").innerText();
  ok(/January 2027 · Boston/.test(main) && main.includes("Exact date, time and venue to be announced."), "event.html", "month/city + to be announced");
  ok(!/\d:\d\d|\d ?(AM|PM)\b|hour|minute/i.test(main), "event.html", "times or durations shown");
  ok(/What to Expect/.test(main) && /Live startup presentations/.test(main) && /Interactive Q&A with founders/.test(main), "event.html", "What to Expect for a Pitch Night");
  ok(!/compet|judg|prize/i.test(main), "event.html", "competition wording");
  ok((await pg.locator("h1").textContent()).includes("AI Beyond the Hype"), "event.html", "theme not in h1");
  ok(/AI Beyond the Hype/.test(await pg.title()), "event.html", "title not set from event");
  ok(await pg.locator("#wl-event").inputValue() === "2027-01-ai-beyond-the-hype", "event.html", "waitlist didn't preselect event");
  ok(await pg.locator(".facts").count() === 0, "event.html", "date/time/venue facts shown for an unconfirmed event");
  ok(await pg.locator('script[type="application/ld+json"]').count() === 0, "event.html", "Event JSON-LD must not appear for unconfirmed events");
  await pg.goto(BASE + "event.html?e=2027-04-find-your-next-collaborator", { waitUntil: "networkidle" });
  const bc = await pg.locator("main").innerText();
  ok(/Connection circles/.test(bc) && /Targeted professional introductions/.test(bc) && /Opportunity spotlights/.test(bc)
    && !/Live startup presentations/.test(bc), "event.html", "Beyond Connections What to Expect");
  ok((await pg.locator("h1").textContent()).includes("Find Your Next Co-Founder"), "event.html", "old link shows the new Beyond Connections theme");
  ok(await pg.locator('.ticket a[href="pitch.html"]').count() === 0, "event.html", "Beyond Connections card offers Apply to pitch");
  ok(/For founders looking for a co-founder/.test(bc), "event.html", "Beyond Connections theme description");
  ok(!/\d:\d\d|\d ?(AM|PM)\b|hour|minute|guarantee/i.test(bc), "event.html", "BC page shows times, durations or guarantees");
  // VIP price beside the standard price; signed out → sign in, returning to this event
  const stub = await pg.locator(".ticket__stub").innerText();
  ok(/\$29/.test(stub) && /Standard price/.test(stub) && /\$19/.test(stub) && /VIP member price/.test(stub), "event.html", "BC standard + VIP price: " + stub);
  ok(await pg.locator('.ticket__stub a[href="login.html?next=event.html%3Fe%3D2027-04-find-your-next-collaborator"]').count() === 1, "event.html", "sign-in link keeps the event");
  await pg.goto(BASE + "event.html?e=2027-04-reinventing-education-with-ai", { waitUntil: "networkidle" });
  const rp = await pg.locator(".ticket__stub").innerText();
  ok(/Ticket prices to be announced/.test(rp) && !/\$/.test(rp), "event.html", "Pitch Night after the Founding Season: price not announced yet: " + rp);
  await pg.goto(BASE + "event.html?e=2027-01-ai-beyond-the-hype", { waitUntil: "networkidle" });
  const fs = await pg.locator(".ticket__stub").innerText();
  ok(/\$29/.test(fs) && /Founding Season price/.test(fs) && !/VIP/.test(fs), "event.html", "Founding Season has no VIP price: " + fs);
  ok(!/\$49|planned standard/i.test(fs), "event.html", "Founding Season card shows no planned standard price: " + fs);
  await pg.goto(BASE + "event.html?e=nope", { waitUntil: "networkidle" });
  ok((await pg.locator("h1").textContent()) === "Event not found", "event.html", "unknown slug not handled");
  await pg.close();
}

// Homepage ecosystem cycle, Beyond Connections format block, VIP benefits.
{
  const pg = await ctx.newPage();
  await pg.goto(BASE + "index.html", { waitUntil: "networkidle" });
  ok(await pg.locator("#eco-h").textContent() === "More Than an Event. An Ecosystem.", "index.html", "ecosystem heading");
  ok(/Discover\. Connect\. Collaborate\. Grow\./.test(await pg.locator(".eco").innerText()), "index.html", "ecosystem tagline");
  const labels = await pg.locator(".eco__node text").allTextContents();
  ok(labels.join(" ") === "Pitch Nights VIP Network Beyond Connections Collaboration", "index.html", "clockwise order: " + labels.join(" "));
  ok((await pg.locator(".eco__center").allTextContents()).join(" ") === "COMMUNITY GROWTH", "index.html", "center label");
  ok(await pg.locator(".eco__arc[marker-end]").count() === 4, "index.html", "four directional arrows");
  ok(await pg.locator(".eco__steps li").count() === 4, "index.html", "text list of the four stages");
  ok(await pg.locator(".eco__diagram").evaluate(el => getComputedStyle(el.querySelector(".eco__arc")).stroke) === "rgb(212, 175, 55)", "index.html", "arrows gold");
  for (const w of [320, 375, 768, 1280]) {
    await pg.setViewportSize({ width: w, height: 900 });
    const m = await pg.evaluate(() => { const r = document.querySelector(".eco__diagram").getBoundingClientRect();
      return { over: document.documentElement.scrollWidth - innerWidth, left: r.left, right: r.right, w: r.width,
        font: document.querySelector(".eco__node text").getBoundingClientRect().height }; });
    ok(m.over <= 0 && m.left >= 0 && m.right <= w, "index.html", `ecosystem overflows at ${w}px`);
    ok(m.w >= 260, "index.html", `ecosystem too small at ${w}px (${m.w})`);
    ok(m.font >= 10, "index.html", `ecosystem labels unreadable at ${w}px (${m.font}px)`);
  }
  await pg.setViewportSize({ width: 1280, height: 900 });
  const vipBand = await pg.locator(".vip").innerText();
  ok(/Exclusive event pricing/.test(vipBand) && /One event discount can cover your monthly membership\./.test(vipBand), "index.html", "VIP band benefits");
  await pg.goto(BASE + "vip.html", { waitUntil: "networkidle" });
  const vb = await pg.locator(".benefits").innerText();
  for (const b of ["Private professional network", "Personalized connection suggestions", "Exclusive event pricing", "Cross-city networking", "Meaningful collaboration opportunities"])
    ok(vb.includes(b), "vip.html", "benefit missing: " + b);
  ok(/One event discount can cover your monthly membership\./.test(await pg.locator("main").innerText()), "vip.html", "highlight");
  ok(!/VIP networking events/.test(await pg.locator("main").innerText()), "vip.html", "unlisted benefit still advertised");
  await pg.goto(BASE + "events.html", { waitUntil: "networkidle" });
  const bcBlock = await pg.locator("#beyond-connections").innerText();
  ok(/Meet with purpose\. Connect with value\./.test(bcBlock) && /Find people who need what you offer — and offer what you need\./.test(bcBlock)
    && /Connection circles/.test(bcBlock) && /Open networking/.test(bcBlock), "events.html", "Beyond Connections format block");
  ok(!/\d:\d\d|\d ?(AM|PM)\b|hour|minute/i.test(bcBlock), "events.html", "BC block shows times or durations");
  // Upcoming Events: the three Founding Season events in Boston only, no type filters, later events hidden.
  const sec = pg.locator("#calendar-section");
  ok(await sec.locator("h2").innerText() === "Upcoming Events", "events.html", "calendar heading");
  ok(await sec.locator(".chip, .filters").count() === 0, "events.html", "event-type filters still shown");
  const themes = await pg.locator("#calendar strong").allTextContents();
  ok(themes.join("|") === "AI Beyond the Hype|AI Agents: The Digital Workforce|The One-Person Startup", "events.html", "Founding Season events: " + themes.join("|"));
  ok(JSON.stringify(await pg.$$eval("#calendar .cal-month h4", l => l.map(x => x.textContent))) === '["January 2027","February 2027","March 2027"]', "events.html", "months");
  ok(await pg.locator(".cal-loc").count() === 1 && (await pg.locator(".cal-loc__name").innerText()).replace(/\s+/g, " ").trim() === "Boston, MA, United States Founding Season", "events.html", "location group: " + await pg.locator(".cal-loc__name").innerText());
  ok(await pg.locator(".cal-loc__icon").evaluate(i => getComputedStyle(i).fill) === "rgb(212, 175, 55)", "events.html", "gold location icon");
  ok(await sec.locator(".cal-more").innerText() === "More locations and events will be announced soon.", "events.html", "more locations message");
  ok(await pg.locator('#wl-event option').count() > 3, "events.html", "waitlist options changed");
  await pg.close();
}

// Calendar links to event pages; admin and login explain preview mode.
{
  const pg = await ctx.newPage();
  await pg.goto(BASE + "events.html", { waitUntil: "networkidle" });
  ok(await pg.locator('.cal-item a[href^="event.html?e="]').count() === 3, "events.html", "calendar items should link to event pages");
  await pg.click('.cal-item a[href="event.html?e=2027-02-ai-agents-the-digital-workforce"]');
  await pg.waitForLoadState("networkidle");
  ok(/AI Agents: The Digital Workforce/.test(await pg.locator("main").innerText()), "events.html", "calendar link opens the event page");
  await pg.goto(BASE + "event.html?e=2027-04-find-your-next-collaborator", { waitUntil: "networkidle" });
  ok(/Find Your Next Co-Founder/.test(await pg.locator("main").innerText()), "event.html", "hidden events keep their own page");
  await pg.goto(BASE + "admin/index.html", { waitUntil: "networkidle" });
  ok(/preview mode/.test(await pg.locator("#admin-status").textContent()), "admin", "admin should explain preview mode");
  ok(await pg.locator("#admin-app").isHidden(), "admin", "admin UI visible without auth");
  await pg.goto(BASE + "login.html", { waitUntil: "networkidle" });
  ok(/isn't connected yet/.test(await pg.locator("#login-status").textContent()), "login", "login should explain preview mode");
  for (const id of ["signin-form","enroll-form","verify-form","forgot-form","recovery-form"])
    ok(!(await pg.locator("#" + id).isVisible()), "login", `#${id} should be hidden in preview mode`);
  await pg.close();
}

// Contact email: hidden until configured (preview has none) — no placeholder address anywhere, links go to the form.
for (const p of ["index.html", "contact.html", "privacy.html", "refunds.html"]) {
  const pg = await ctx.newPage();
  await pg.goto(BASE + p, { waitUntil: "networkidle" });
  const text = await pg.locator("body").innerText();
  ok(!/example\.com|@example/.test(text), p, "placeholder email visible");
  ok(await pg.locator('a[href^="mailto:"]').count() === 0, p, "mailto link shown without a configured address");
  ok(/Contact form/.test(await pg.locator(".site-footer").innerText()), p, "footer should link to the contact form");
  // the company is based in Appleton, Wisconsin; events still take place in Boston
  ok(/Appleton, Wisconsin/.test(await pg.locator(".site-footer").innerText()) && !/Boston, Massachusetts/.test(await pg.locator(".site-footer").innerText()), p, "footer location");
  if (p === "contact.html") ok(/Location\s*Appleton, Wisconsin/.test(await pg.locator("main").innerText()), p, "contact page location");
  if (p === "privacy.html") ok(/based in Appleton, Wisconsin, United States\. Our first events take place in Boston in 2027/.test(text), p, "privacy location");
  if (p === "index.html") ok(/We launch in Boston, Massachusetts, in January 2027/.test(text), p, "launch city unchanged");
  if (p === "contact.html") ok(await pg.locator("[data-contact-email-row]").isHidden(), p, "Email row should be hidden");
  if (p === "privacy.html") ok(await pg.locator("[data-contact-email]").first().getAttribute("href") === "contact.html", p, "privacy contact link");
  await pg.close();
}
// Expected attendance reads "40+", never a bare "40".
for (const p of ["index.html", "events.html", "event.html?e=2027-01-ai-beyond-the-hype"]) {
  const pg = await ctx.newPage();
  await pg.goto(BASE + p, { waitUntil: "networkidle" });
  const t = await pg.locator(".ticket").first().innerText();
  ok(/40\+ expected attendees/.test(t) && !/40 expected/.test(t), p, `attendance wording: ${t.match(/\d+\+? expected attendees/)?.[0]}`);
  await pg.close();
}

// Keyboard: first Tab reaches the skip link, and focus is visible.
{
  const pg = await ctx.newPage();
  await pg.goto(BASE + "pitch.html", { waitUntil: "networkidle" });
  await pg.keyboard.press("Tab");
  const f = await pg.evaluate(() => ({ cls: document.activeElement.className, outline: getComputedStyle(document.activeElement).outlineStyle }));
  ok(f.cls === "skip" && f.outline !== "none", "pitch.html", `skip link not first/visible on focus (${JSON.stringify(f)})`);
  await pg.close();
}

await browser.close(); server.close();
if (failures.length) { console.error(`FAILED ${failures.length} of ${checks} checks:\n- ` + failures.join("\n- ")); process.exit(1); }
console.log(`ALL ${checks} BROWSER CHECKS PASSED (${pages.length} pages, ${linkTargets.size} internal link targets)`);
