// Personal dashboard. Everything shown comes from the signed-in member's own data (my_vip, my_tickets) or public data.
// Access to the directory is decided by the database; this page only explains the status.
import { callFunction, getClient, isConfigured } from "./supabase.js";
import { listEvents } from "./data.js";
import { esc, monthLabel } from "./util.js";
import { SITE } from "../../config/site.config.js";
import { renderPasskeys } from "./passkeys.js";
import { avatar, guidelinesBox, hydratePhotos, initials, suggestionWhy, wireGuidelines, wireReports } from "./vip-common.js";
import { continueWithLinkedIn } from "./vip-common.js";
import { checkedValues, connectLinkedIn, linkedinEnabled, linkedinErrorText, linkedinReturnError, loadCategories, memberCard, priceLabel, tagPicker, validLinkedIn } from "./vip-common.js";

const $ = id => document.getElementById(id);
const status = $("dash-status");
const say = (el, kind, text) => { el.dataset.kind = kind; el.textContent = text; el.hidden = false; };
const day = iso => iso ? new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "";
// The complimentary end is midnight Boston time at the START of the configured date: show that date.
const promoDay = iso => day(new Date(new Date(iso).getTime() + 60_000).toISOString());
const params = new URLSearchParams(location.search);

if (!isConfigured()) { say(status, "error", "Accounts aren't connected yet. The site is in preview mode."); }
else {
  const c = await getClient();
  const { data: { session } } = await c.auth.getSession();
  if (!session) location.href = `login.html?next=dashboard.html`;
  else await main(c, session);
}

async function main(c, session){
  const cats = await loadCategories();
  let { data: me, error } = await c.rpc("my_vip");
  if (error) { say(status, "error", `Couldn't load your account: ${error.message}`); return; }

  // Finish a registration started on vip.html (answers were stored on the account until the email was verified).
  const pending = session.user.user_metadata?.vip;
  if (pending && !me?.profile) {
    const { error: jErr } = await c.rpc("vip_join", { p_full_name: pending.full_name, p_linkedin: pending.linkedin_url,
      p_seeking: pending.seeking, p_offering: pending.offering, p_note: pending.note || null, p_consent: !!pending.consent,
      p_headline: pending.headline || null });
    if (!jErr) {
      if (pending.guidelines) await c.rpc("vip_accept_guidelines");   // agreed on the registration form
      await c.auth.updateUser({ data: { vip: null } }); ({ data: me } = await c.rpc("my_vip")); params.set("welcome", "1");
    }
    else say(status, "error", `We couldn't finish your VIP registration: ${jErr.message}. Complete your networking profile below.`);
  }
  if (status.dataset.kind !== "error") status.hidden = true;
  $("dash").hidden = false;
  $("acct-email").textContent = `Signed in as ${session.user.email}`;
  renderMembership(c, me);
  const { data: extras } = await c.rpc("my_vip_extras");
  renderNotices(c, me, extras || {});
  if (me.profile || me.access !== "none") renderPrefs(c, me, cats);
  if (me.profile) { renderPhoto(c, me, extras || {}, cats); renderMyCard(c, me, cats, extras?.photo_path || null); }
  if (me.profile) renderMatching(c, extras || {});
  if (me.listed && extras?.guidelines_accepted) renderSuggestions(c, cats);
  renderEvents(me);
  renderTickets(c);
  wireAccount(c);
  renderLinkedIn(c, me);
  renderPasskeys(c, $("pk-box")).catch(e => console.warn("passkeys", e));
  if (params.get("vip") === "subscribed") waitForSubscription(c);
}

function renderMembership(c, me){
  const box = $("membership");
  const price = priceLabel(me.price_cents ?? SITE.vip.monthlyPriceCents);
  const until = promoDay(me.complimentary_until);
  const manage = `<button class="btn btn--ghost" type="button" data-act="portal">Manage subscription</button>`;
  const subscribe = (label) => `<button class="btn btn--primary" type="button" data-act="subscribe">${esc(label)}</button>`;
  const browse = `<a class="btn btn--primary" href="network.html">Browse the Beyond Network</a>`;
  const welcome = params.get("welcome") ? `<p class="form-msg" data-kind="ok">Welcome to the Beyond Network.</p>` : "";
  const subscribed = me.subscription_status && ["active","trialing"].includes(me.subscription_status);
  const views = {
    none: ["Not a VIP member yet", `Join the Beyond Network: free until ${until}, then ${price}/month. No credit card required.`,
           `<a class="btn btn--primary" href="vip.html#join">Join the VIP Club</a>`],
    unverified: ["Confirm your email", "Open the confirmation link we emailed you to activate your membership.", ""],
    complimentary: ["VIP member · complimentary", `Your VIP membership is complimentary until ${until}.` +
      (subscribed ? ` Your subscription starts then (${price}/month).` : ` After that it's ${price}/month if you choose to continue. You won't be charged unless you subscribe.`),
      browse + (subscribed || me.has_customer ? manage : subscribe(`Subscribe now, first charge ${until}`))],
    active: ["VIP member · active", `${price}/month${me.current_period_end ? ` · renews ${day(me.current_period_end)}` : ""}. Cancel anytime.`, browse + manage],
    canceling: ["VIP member · cancelled", `Your subscription is cancelled. You keep access until ${day(me.current_period_end)}.`, browse + manage],
    past_due: ["Payment problem", "Your last membership payment didn't go through. Update your card to keep access.", browse + manage],
    expired: ["Membership expired", `Your complimentary period has ended. Subscribe for ${price}/month to access the Beyond Network again. Your profile is saved.`,
              subscribe(`Subscribe for ${price}/month`) + (me.has_customer ? manage : "")],
    suspended: ["Membership suspended", "Your access to the Beyond Network is suspended. Contact us if you think this is a mistake.", me.has_customer ? manage : ""],
  };
  const [title, text, actions] = views[me.access] || views.none;
  const listedNote = me.profile && !me.listed && ["complimentary","active","canceling","past_due"].includes(me.access)
    ? `<p class="muted">Your profile isn't visible in the directory${me.profile.hidden_by_admin ? " (hidden by a moderator)" : ""}. ${me.profile.directory_consent ? "" : "Turn on directory visibility below to appear and browse."}</p>` : "";
  box.innerHTML = `${welcome}<article class="ticket membership-card"><div class="ticket__main">
      <p class="ticket__type">VIP Club</p><h2 class="ticket__theme">${esc(title)}</h2>
      <p class="lede">${esc(text)}</p>${listedNote}
      <div class="actions">${actions}</div><p class="form-msg" id="mem-msg" role="status" aria-live="polite" hidden></p>
    </div><div class="ticket__stub"><div class="price">${esc(price)}</div><div class="price-note">per month after ${esc(until)}</div>
      <p class="price-note m0">One membership, every city.</p></div></article>`;
  box.onclick = async e => {   // (re)assigned on every render: one handler
    const b = e.target.closest("button[data-act]"); if (!b) return;
    b.disabled = true;
    try {
      const r = await callFunction(b.dataset.act === "subscribe" ? "vip-checkout" : "vip-portal", {});
      const ok = b.dataset.act === "subscribe" ? /^https:\/\/checkout\.stripe\.com\//.test(r.url) : /^https:\/\/billing\.stripe\.com\//.test(r.url);
      if (!ok) throw new Error("Couldn't open the payment page. Try again.");
      location.assign(r.url);
    } catch (err) { say($("mem-msg"), "error", err.message); b.disabled = false; }
  };
}

function renderPrefs(c, me, cats){
  const f = $("prefs-form"); $("prefs-section").hidden = false;
  const p = me.profile || { full_name: me.prefill?.full_name || "", linkedin_url: me.prefill?.linkedin_url || "", seeking: [], offering: [],
    note: "", directory_consent: false, email_reminders: true, show_photo: true };
  f.full_name.value = p.full_name || ""; f.headline.value = p.headline || "";
  // Photo preference only matters once LinkedIn is connected (the photo comes from LinkedIn, never from an upload).
  $("pf-photo-row").hidden = !me.linkedin?.connected; f.show_photo.checked = p.show_photo !== false; f.linkedin_url.value = p.linkedin_url || ""; f.note.value = p.note || "";
  f.consent.checked = !!p.directory_consent; f.email_reminders.checked = p.email_reminders !== false;
  f.querySelectorAll(".tags-slot").forEach(s => { s.innerHTML = tagPicker(s.dataset.kind, cats[s.dataset.kind], p[s.dataset.kind] || []); });
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const m = f.querySelector(".form-msg");
    for (const fs of f.querySelectorAll("fieldset[data-min]"))
      fs.querySelector("input").setCustomValidity(fs.querySelectorAll("input:checked").length ? "" : "Choose at least one option.");
    f.linkedin_url.setCustomValidity(validLinkedIn(f.linkedin_url.value) ? "" : "Enter your personal LinkedIn profile link (linkedin.com/in/…)");
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const args = { p_full_name: f.full_name.value, p_linkedin: f.linkedin_url.value, p_seeking: checkedValues(f, "seeking"),
      p_offering: checkedValues(f, "offering"), p_note: f.note.value || null, p_headline: f.headline.value.trim() };
    const { data, error } = me.profile
      ? await c.rpc("vip_update_profile", { ...args, p_consent: f.consent.checked, p_email_reminders: f.email_reminders.checked,
          p_show_photo: me.linkedin?.connected ? f.show_photo.checked : null })
      : await c.rpc("vip_join", { ...args, p_headline: args.p_headline || null, p_consent: f.consent.checked });
    if (error) return say(m, "error", error.message);
    say(m, "ok", data?.listed === false && f.consent.checked === false ? "Saved. Your profile is now hidden from the directory." : "Saved.");
    if (!me.profile) location.reload();
  });
}

// LinkedIn connection for this account. Connecting adds LinkedIn to THIS account (Supabase manual identity linking),
// so existing members never end up with a second account. Disconnecting needs another way to sign in (email).
async function renderLinkedIn(c, me){
  const box = $("li-box"), state = $("li-state"), msg = $("li-msg"), btnC = $("li-connect"), btnS = $("li-sync"), btnD = $("li-disconnect");
  const returnErr = linkedinReturnError();
  const enabled = await linkedinEnabled();
  const { data } = await c.auth.getUserIdentities();
  const ids = data?.identities || [];
  const li = ids.find(i => i.provider === "linkedin_oidc");
  box.hidden = false;
  if (returnErr) say(msg, "error", returnErr);
  if (li) {
    state.textContent = me.linkedin?.photo_url
      ? "Connected. Your LinkedIn photo appears on your member card (you can turn this off in your networking profile). Use Sync after changing your photo on LinkedIn."
      : "Connected, but LinkedIn didn't share a profile photo. If you've just added one on LinkedIn, use Sync; otherwise upload a photo in your networking profile.";
    btnS.hidden = !enabled;
    btnD.hidden = ids.length < 2;
    if (ids.length < 2) state.textContent += " LinkedIn is the only way to sign in to this account, so it can't be disconnected here.";
  } else if (enabled) {
    state.textContent = "Connect your LinkedIn account to show your LinkedIn photo on your member card and sign in with LinkedIn. Your membership and networking preferences stay the same.";
    btnC.hidden = false;
  } else {
    state.textContent = "Connect LinkedIn Account isn't switched on yet: the site's LinkedIn sign-in (Supabase's LinkedIn (OIDC) provider) still has to be enabled by the site administrator. Your membership works without it.";
    btnC.hidden = false; btnC.disabled = true;
  }
  btnC.addEventListener("click", async () => {
    btnC.disabled = true;
    try { await connectLinkedIn(c); } catch (err) { btnC.disabled = false; say(msg, "error", linkedinErrorText(err)); }
  });
  // Signing in with LinkedIn again makes Supabase refresh the stored LinkedIn data (name, photo) for this same account.
  btnS.addEventListener("click", async () => {
    btnS.disabled = true;
    try { await continueWithLinkedIn(c, "dashboard.html"); } catch (err) { btnS.disabled = false; say(msg, "error", linkedinErrorText(err)); }
  });
  btnD.addEventListener("click", async () => {
    btnD.disabled = true;
    const { error } = await c.auth.unlinkIdentity(li);
    if (error) { btnD.disabled = false; return say(msg, "error", "Couldn't disconnect LinkedIn. Try again in a minute."); }
    // Supabase may have copied LinkedIn's OpenID claims into the account's user metadata at sign-in. Clear them so no
    // LinkedIn data stays after disconnecting (LinkedIn API Terms 4.4). Our own keys (vip, first_name, last_name) stay.
    await c.auth.updateUser({ data: Object.fromEntries(LINKEDIN_CLAIMS.map(k => [k, null])) }).catch(() => {});
    location.reload();
  });
}

// OpenID Connect claims LinkedIn provides (Supabase identity data); none of them is used by this site.
const LINKEDIN_CLAIMS = ["iss", "sub", "name", "full_name", "given_name", "family_name", "picture", "avatar_url", "email",
  "email_verified", "phone_verified", "locale", "provider_id", "custom_claims"];

// "How members see you": the member's own card, exactly as the directory renders it.
async function renderMyCard(c, me, cats, photoPath){
  const p = me.profile; if (!p) return;
  $("my-card").hidden = false;
  const linkedinPhoto = p.show_photo !== false ? me.linkedin?.photo_url : null;
  $("my-card-preview").innerHTML = memberCard({ full_name: p.full_name, headline: p.headline, linkedin_url: p.linkedin_url,
    seeking: p.seeking, offering: p.offering, photo_url: photoPath ? null : linkedinPhoto, photo_path: photoPath, is_me: true }, cats);
  await hydratePhotos(c, $("my-card-preview"));
  const hint = $("my-card-hint"), tips = [];
  if (!p.headline) tips.push("Add your professional headline below: copy it from the top of your LinkedIn profile.");
  if (!photoPath && !linkedinPhoto) tips.push(me.linkedin?.connected ? "Upload a photo below, or use Sync LinkedIn profile." : "Upload a photo below, or connect your LinkedIn account in Account settings.");
  hint.textContent = tips.join(" "); hint.hidden = !tips.length;
}

// Moderation warning (from an administrator) and the one-time community guidelines agreement.
function renderNotices(c, me, x){
  const box = $("member-notices");
  const warn = x.warning_note ? `<div class="notice notice--warning" role="note"><p><strong>A note from the Beyond Network team</strong></p>
      <p>${esc(x.warning_note)}</p><p class="muted">Please follow the <a href="community-guidelines.html">community guidelines</a>. Further violations may result in suspension.</p></div>` : "";
  const gl = me.profile && !x.guidelines_accepted ? guidelinesBox() : "";
  box.innerHTML = warn + gl;
  if (gl) wireGuidelines(c, box, () => location.reload());
}

// Optional uploaded photo (for members without LinkedIn). Private storage; members see it instead of initials.
const PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
function renderPhoto(c, me, x, cats){
  const prev = $("pf-photo-preview"), input = $("pf-photo"), rm = $("pf-photo-remove"), msg = $("pf-photo-msg");
  const note = (k, t) => { msg.dataset.kind = k; msg.textContent = t; msg.hidden = false; };
  let current = x.photo_path || null;
  const show = async () => {
    const fresh = document.createElement("span");
    fresh.className = "avatar"; fresh.id = "pf-photo-preview"; fresh.setAttribute("aria-hidden", "true");
    fresh.textContent = initials(me.profile.full_name);
    if (current) fresh.dataset.photoPath = current;
    $("pf-photo-preview").replaceWith(fresh);
    rm.hidden = !current;
    // No upload: show the LinkedIn photo (if connected and allowed), else initials
    const li = me.profile.show_photo !== false ? me.linkedin?.photo_url : null;
    if (!current && li) { const tmp = document.createElement("div"); tmp.innerHTML = avatar(me.profile.full_name, li);
      const img = tmp.firstElementChild; img.id = "pf-photo-preview"; $("pf-photo-preview").replaceWith(img); }
    await hydratePhotos(c, $("pf-photo-field"));
    renderMyCard(c, me, cats, current);
  };
  show();
  input.addEventListener("change", async () => {
    const f = input.files[0]; input.value = "";
    if (!f) return;
    if (!PHOTO_TYPES[f.type]) return note("error", "Choose a JPG, PNG or WebP image.");
    if (f.size > 1048576) return note("error", "Choose an image up to 1 MB.");
    if (!x.public_id) return note("error", "Save your networking profile first.");
    note("ok", "Uploading…");
    const path = `${x.public_id}/photo-${Date.now().toString(36)}.${PHOTO_TYPES[f.type]}`;
    const up = await c.storage.from("member-photos").upload(path, f, { contentType: f.type, upsert: false });
    if (up.error) return note("error", `Upload failed: ${up.error.message}`);
    const { data, error } = await c.rpc("vip_set_photo", { p_path: path });
    if (error) { await c.storage.from("member-photos").remove([path]); return note("error", error.message); }
    if (data?.previous) await c.storage.from("member-photos").remove([data.previous]);
    current = path; await show(); note("ok", "Photo saved. Members see it instead of your initials.");
  });
  rm.addEventListener("click", async () => {
    const { data, error } = await c.rpc("vip_set_photo", { p_path: null });
    if (error) return note("error", error.message);
    if (data?.previous) await c.storage.from("member-photos").remove([data.previous]);
    current = null; await show(); note("ok", me.linkedin?.connected ? "Photo removed. Your LinkedIn photo (if allowed) or initials are shown." : "Photo removed. Your initials are shown.");
  });
}

// Smart Connections consent: when on, members going to the same upcoming Beyond Connections event (who also opted in)
// are suggested first. Off by default; stored only through vip_set_event_matching().
function renderMatching(c, extras){
  $("match-section").hidden = false;
  const box = $("match-on"), msg = $("match-msg");
  box.checked = Boolean(extras.event_matching);
  box.addEventListener("change", async () => {
    box.disabled = true;
    const { error } = await c.rpc("vip_set_event_matching", { p_on: box.checked });
    box.disabled = false;
    if (error) { box.checked = !box.checked; say(msg, "error", `Couldn't save: ${error.message}`); return; }
    say(msg, "ok", box.checked ? "Saved. Members going to the same Beyond Connections event will be suggested first."
      : "Saved. Your event plans are no longer used for suggestions.");
  });
}

async function renderSuggestions(c, cats){
  const { data, error } = await c.rpc("directory_suggestions", { p_limit: 3 });
  if (error || !data?.length) return;
  $("sug-section").hidden = false;
  $("suggestions").innerHTML = data.map(m => memberCard(m, cats, suggestionWhy(m, cats))).join("");
  hydratePhotos(c, $("suggestions"));
  wireReports(c, $("suggestions"));
}

async function renderEvents(me){
  const now = new Date().toISOString().slice(0, 7);
  const list = (await listEvents()).filter(e => !["completed","cancelled"].includes(e.status) && e.planned_month.slice(0, 7) >= now).slice(0, 4);
  $("events").innerHTML = list.map(e => `<li><strong><a href="event.html?e=${encodeURIComponent(e.slug)}">${esc(e.theme)}</a>
    ${e.vip_exclusive ? '<span class="status">VIP members</span>' : ""}</strong><span>${esc(e.event_type)} · ${esc(monthLabel(e.planned_month))}${e.starts_at ? "" : " · date to be announced"}</span></li>`).join("")
    || `<li class="muted">New events are announced soon.</li>`;
}

async function renderTickets(c){
  const { data } = await c.rpc("my_tickets");
  $("tickets").innerHTML = (data || []).map(t => `<li><strong>${esc(t.event_label)}</strong><span>${esc(t.ticket_kind)} · ${t.status === "valid"
    ? `<a href="${esc(t.ticket_path.replace(/^\//, ""))}">View ticket</a>` : esc(t.status)}</span></li>`).join("")
    || `<li class="muted">No tickets yet. Tickets bought with this email appear here.</li>`;
}

function wireAccount(c){
  $("pw-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target; const m = f.querySelector(".form-msg");
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const { error } = await c.auth.updateUser({ password: f.password.value });
    f.password.value = "";
    say(m, error ? "error" : "ok", error ? error.message : "Password changed.");
  });
  $("dash-signout").addEventListener("click", async () => { await c.auth.signOut(); location.href = "index.html"; });
  $("del-form").addEventListener("submit", async e => {
    e.preventDefault(); const f = e.target; const m = f.querySelector(".form-msg");
    if (f.confirm.value.trim() !== "DELETE") return say(m, "error", "Type DELETE to confirm.");
    try { await callFunction("delete-account", { confirm: "DELETE" }); await c.auth.signOut(); location.href = "index.html?account=deleted"; }
    catch (err) { say(m, "error", err.message); }
  });
}

// After Stripe Checkout the webhook updates the membership within seconds; poll briefly.
async function waitForSubscription(c){
  const m = $("mem-msg");
  say(m, "ok", "Thanks! Confirming your subscription with Stripe…");
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const { data } = await c.rpc("my_vip");
    if (["active","trialing"].includes(data?.subscription_status)) { renderMembership(c, data); return; }
  }
  say($("mem-msg"), "ok", "Your payment is being confirmed. Refresh this page in a minute.");
}
