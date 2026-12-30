// Shared header + footer, injected on every page.
import { SITE } from "../../config/site.config.js";
import { getSession, getClient } from "./supabase.js";
import { getSettings, nextEvent } from "./data.js";
import { esc, isRealEmail } from "./util.js";
import { initReferral } from "./referral.js";
import { initIdleSignOut } from "./idle.js";

const ROOT = document.documentElement.dataset.root || "";   // "../" for /admin pages
// The wordmark links home, so there is no "Home" item; the About content lives on the homepage (#about).
// "Pitch your startup" is reached from the footer, event cards and the Events page, not the main menu.
// "2027 Vision" goes to the expansion roadmap section on the homepage (#roadmap).
const NAV = [
  ["Events","events.html"],["VIP Club","vip.html"],["Media","media.html"],["Partners","partners.html"],["2027 Vision","index.html#roadmap"]
];
const ICONS = {
  instagram:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2c3.2 0 3.6 0 4.8.1 3.3.1 4.8 1.7 4.9 4.9.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 3.2-1.7 4.8-4.9 4.9-1.3.1-1.6.1-4.8.1s-3.6 0-4.8-.1c-3.3-.1-4.8-1.7-4.9-4.9C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8C2.4 3.9 3.9 2.4 7.2 2.3 8.4 2.2 8.8 2.2 12 2.2zM12 0C8.7 0 8.3 0 7.1.1 2.7.3.3 2.7.1 7.1 0 8.3 0 8.7 0 12s0 3.7.1 4.9c.2 4.4 2.6 6.8 7 7 1.2.1 1.6.1 4.9.1s3.7 0 4.9-.1c4.4-.2 6.8-2.6 7-7 .1-1.2.1-1.6.1-4.9s0-3.7-.1-4.9c-.2-4.4-2.6-6.8-7-7C15.7 0 15.3 0 12 0zm0 5.8a6.2 6.2 0 100 12.4 6.2 6.2 0 000-12.4zM12 16a4 4 0 110-8 4 4 0 010 8zm6.4-11.8a1.4 1.4 0 100 2.9 1.4 1.4 0 000-2.9z"/></svg>',
  tiktok:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.6 6.7a4.8 4.8 0 01-3.8-4.3V2h-3.4v13.7a2.9 2.9 0 01-5.2 1.7 2.9 2.9 0 013.2-4.5V9.4a6.3 6.3 0 00-5.4 10.7 6.3 6.3 0 0010.8-4.4V8.7a8.2 8.2 0 004.8 1.5V6.8a4.8 4.8 0 01-1-.1z"/></svg>',
  youtube:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23.5 6.2a3 3 0 00-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 00.5 6.2 31 31 0 000 12a31 31 0 00.5 5.8 3 3 0 002.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 002.1-2.1A31 31 0 0024 12a31 31 0 00-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg>',
  linkedin:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.4 20.5h-3.6v-5.6c0-1.3 0-3-1.8-3s-2.1 1.4-2.1 2.9v5.7H9.4V9h3.4v1.6h.1a3.7 3.7 0 013.4-1.9c3.6 0 4.3 2.4 4.3 5.5v6.3zM5.3 7.4a2.1 2.1 0 110-4.1 2.1 2.1 0 010 4.1zM7.1 20.5H3.6V9h3.5v11.5zM22.2 0H1.8C.8 0 0 .8 0 1.7v20.6c0 .9.8 1.7 1.8 1.7h20.4c1 0 1.8-.8 1.8-1.7V1.7C24 .8 23.2 0 22.2 0z"/></svg>'
};
const LABEL = { instagram:"Instagram", tiktok:"TikTok", youtube:"YouTube", linkedin:"LinkedIn" };

// Cloudflare Pages serves "/events" for "events.html" (and "/" for index.html), so compare without ".html".
function current(href){
  const page = (location.pathname.split("/").pop() || "index").replace(/\.html$/, "");
  return page === href.replace(/\.html$/, "");
}

// The gold button: the waitlist until the next event's tickets are on sale (sales_state is computed by the database
// from registration status, capacity and the sales window), then registration for that event.
function waitlistHref(){
  return !ROOT && (current("index.html") || current("events.html")) ? "#waitlist" : `${ROOT}index.html#waitlist`;
}
async function navCta(){
  const ev = await nextEvent().catch(() => null);
  const a = document.getElementById("nav-cta");
  if (!a || ev?.sales_state !== "on_sale" || !ev.slug) return;
  a.textContent = "Get tickets";
  a.href = `${ROOT}event.html?e=${encodeURIComponent(ev.slug)}#tickets`;
}

function header(){
  // A homepage section link stays on the page when we're already on the homepage (no reload).
  const navHref = h => !ROOT && h.startsWith("index.html#") && current("index.html") ? h.slice(10) : `${ROOT}${h}`;
  const links = NAV.map(([t,h]) => `<li><a href="${navHref(h)}"${current(h)?' aria-current="page"':""}>${t}</a></li>`).join("");
  return `<a class="skip" href="#main">Skip to content</a>
  <header class="site-header"><div class="wrap">
    <a class="wordmark" href="${ROOT}index.html" aria-label="${esc(SITE.brand)} home">AI Pitch <span class="amp">&amp;</span> Beyond</a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav"><span class="nav-toggle__icon" aria-hidden="true"></span><span class="nav-toggle__label">Menu</span></button>
    <nav id="site-nav" class="site-nav" aria-label="Main">
      <ul class="nav-list">${links}
        <li id="nav-account"><a href="${ROOT}login.html">Sign in</a></li>
        <li><a class="btn btn--primary nav-cta" id="nav-cta" href="${waitlistHref()}">Join the waitlist</a></li>
      </ul>
    </nav></div></header>`;
}

function footer(settings){
  const social = Object.entries(settings.social).filter(([,url]) => /^https:\/\//.test(url || ""))
    .map(([k,url]) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${LABEL[k]} (opens in a new tab)">${ICONS[k]||""}</a>`).join("");
  const year = new Date().getFullYear();
  return `<footer class="site-footer"><div class="wrap">
    <div class="footer-grid">
      <div><p class="wordmark footer-mark">AI Pitch <span class="amp">&amp;</span> Beyond</p>
        <p class="muted">${esc(SITE.tagline)}</p>
        <div class="social">${social}</div></div>
      <nav aria-label="Footer"><h2>Explore</h2><ul>
        <li><a href="${ROOT}events.html">Upcoming events</a></li><li><a href="${ROOT}pitch.html">Pitch your startup</a></li>
        <li><a href="${ROOT}vip.html">VIP Club</a></li><li><a href="${ROOT}media.html">Media</a></li>
        <li><a href="${ROOT}investors.html">Investors</a></li><li><a href="${ROOT}partners.html">Partners</a></li>
        <li><a href="${ROOT}index.html#about">About</a></li><li><a href="${ROOT}contact.html">Contact</a></li></ul></nav>
      <div><h2>Contact</h2><ul>${isRealEmail(settings.contactEmail)
        ? `<li><a href="mailto:${esc(settings.contactEmail)}">${esc(settings.contactEmail)}</a></li>`
        : `<li><a href="${ROOT}contact.html">Contact form</a></li>`}<li class="muted">Appleton, Wisconsin</li></ul></div>
    </div>
    <div class="legal">
      <a href="${ROOT}privacy.html">Privacy Policy</a><a href="${ROOT}terms.html">Terms of Service</a>
      <a href="${ROOT}refunds.html">Refund Policy</a><a href="${ROOT}membership-terms.html">VIP Membership Terms</a>
      <a href="${ROOT}community-guidelines.html">Community Guidelines</a><a href="${ROOT}presenter-terms.html">Presenter Terms</a>
      <a href="${ROOT}accessibility.html">Accessibility</a><a href="${ROOT}affiliate-terms.html">Affiliate Program Terms</a>
      <span class="copyright">© ${year} ${esc(SITE.brand)}. All rights reserved.</span>
    </div>
    <p class="footer-owner">AI Pitch &amp; Beyond is owned and operated by EraOrbit LLC.</p></div></footer>`;
}

// Signed-in people get "My account" (dashboard) and "Sign out", plus "Admin" when the database confirms an
// MFA-verified admin session (or "Check-in" for door staff). VIP members with access see "Beyond Network" in place of
// the "VIP Club" sales page, so the menu stays the same length.
async function accountMenu(){
  const session = await getSession().catch(()=>null);
  if (!session) return;
  const li = document.getElementById("nav-account");
  getClient().then(c => c.rpc("my_vip")).then(({ data }) => {
    if (!["complimentary","active","canceling","past_due"].includes(data?.access)) return;
    const vip = document.querySelector(`#site-nav a[href="${ROOT}vip.html"]`);
    if (!vip) return;
    vip.textContent = "Beyond Network"; vip.href = `${ROOT}network.html`;
    if (current("network.html")) vip.setAttribute("aria-current", "page"); else vip.removeAttribute("aria-current");
  }).catch(() => {});
  li.innerHTML = `<button type="button" class="linklike" id="sign-out">Sign out</button>`;
  li.insertAdjacentHTML("beforebegin", `<li><a href="${ROOT}dashboard.html"${current("dashboard.html") ? ' aria-current="page"' : ""}>My account</a></li>`);
  const c = await getClient();
  document.getElementById("sign-out").addEventListener("click", async () => {
    await c.auth.signOut(); location.href = `${ROOT}index.html`;
  });
  const { data } = await c.rpc("is_admin");   // server-side check (requires MFA); RLS still enforces access
  // Affiliates only (the database decides): a link to their portal. Never shown to anyone else.
  const { data: aff } = await c.rpc("has_role", { r: "affiliate" });
  if (aff === true) li.insertAdjacentHTML("beforebegin", `<li><a href="${ROOT}affiliate.html"${current("affiliate.html") ? ' aria-current="page"' : ""}>Affiliate portal</a></li>`);
  // Managing partners only (active assignment, decided by the database): a link to their dashboard.
  const { data: pa } = await c.rpc("my_partner_access");
  if (pa?.role) li.insertAdjacentHTML("beforebegin", `<li><a href="${ROOT}partner.html"${current("partner.html") ? ' aria-current="page"' : ""}>Partner dashboard</a></li>`);
  if (data === true) li.insertAdjacentHTML("beforebegin", `<li><a href="${ROOT}admin/index.html">Admin</a></li>`);
  else {
    const { data: staff } = await c.rpc("has_role", { r: "event_staff" });
    if (staff === true) li.insertAdjacentHTML("beforebegin", `<li><a href="${ROOT}admin/check-in.html">Check-in</a></li>`);
  }
}

// Elements with data-contact-email show the configured address, or link to the contact form while none is set.
// Elements with data-contact-email-row (e.g. an "Email" line) stay hidden until a real address exists.
function fillContactEmail(email){
  const real = isRealEmail(email);
  document.querySelectorAll("[data-contact-email]").forEach(el => {
    el.textContent = real ? email : "our contact form";
    if (el.tagName === "A") el.href = real ? `mailto:${email}` : `${ROOT}contact.html`;
  });
  document.querySelectorAll("[data-contact-email-row]").forEach(el => { el.hidden = !real; });
}

// Mobile menu: opens/closes with the button; closes on a link, a click outside, Escape, or leaving it with Tab.
// Wired up immediately (not after the settings request), so the button works as soon as the page is visible.
function wireMenu(){
  const header = document.querySelector(".site-header"), btn = header.querySelector(".nav-toggle"),
        nav = document.getElementById("site-nav"), label = btn.querySelector(".nav-toggle__label");
  const desktop = matchMedia("(min-width: 961px)");
  const setHeaderHeight = () => document.documentElement.style.setProperty("--header-h", `${header.getBoundingClientRect().height}px`);
  const isOpen = () => nav.classList.contains("open");
  function setOpen(open, { focus = false } = {}){
    if (open) setHeaderHeight();
    nav.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", String(open)); label.textContent = open ? "Close" : "Menu";
    btn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    document.body.classList.toggle("nav-open", open);
    if (open && focus) nav.querySelector("a, button")?.focus();
    if (!open && focus) btn.focus();
  }
  btn.setAttribute("aria-label", "Open menu");
  btn.addEventListener("click", () => setOpen(!isOpen(), { focus: !isOpen() && btn.matches(":focus-visible") }));
  nav.addEventListener("click", e => { if (isOpen() && (e.target.closest("a") || e.target === nav)) setOpen(false); });
  document.addEventListener("click", e => { if (isOpen() && !header.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen()) setOpen(false, { focus: true }); });
  header.addEventListener("focusout", e => { if (isOpen() && e.relatedTarget && !header.contains(e.relatedTarget)) setOpen(false); });
  desktop.addEventListener("change", () => { if (desktop.matches && isOpen()) setOpen(false); });
  addEventListener("resize", () => { if (isOpen()) setHeaderHeight(); });
}

export async function mountLayout(){
  document.body.insertAdjacentHTML("afterbegin", header());
  wireMenu();
  navCta();
  const settings = await getSettings().catch(() => ({ social:SITE.social, contactEmail:"" }));
  document.body.insertAdjacentHTML("beforeend", footer(settings));
  fillContactEmail(settings.contactEmail);
  // Social buttons in page content (e.g. media.html) follow the same admin-editable settings as the footer.
  document.querySelectorAll("a[data-social]").forEach(a => {
    const url = settings.social[a.dataset.social];
    if (/^https:\/\//.test(url || "")) a.href = url; else (a.closest(".card") || a.closest("li"))?.setAttribute("hidden", "");
  });
  // Platform icons in page content (e.g. media.html "Follow Us"), from the same icon set as the footer.
  document.querySelectorAll("[data-social-icon]").forEach(el => { el.innerHTML = ICONS[el.dataset.socialIcon] || ""; });
  accountMenu();
  initReferral(ROOT);
  initIdleSignOut(ROOT).catch(() => {});
}
mountLayout();
