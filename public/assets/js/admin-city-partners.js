// Admin → Partners: City Partner applications (partner_inquiries where partnership_interest = 'city_partner') and the
// 2027 expansion roadmap (cities + platform_settings). Browser checks are convenience only: RLS and the admin_*
// functions re-check admin + MFA, validate every value and write the audit log.
// Approving an application never sends an email and never grants a role.
import { $, esc, guard, label, say, when } from "./admin-common.js";
import { STATUS_LABEL, QUARTERS } from "./roadmap.js";

const STATUSES = ["new", "under_review", "interview", "approved", "declined"];
const OPEN = ["new", "under_review", "interview"];
const AVAIL = { under_5: "Under 5 hours a week", "5_10": "5–10 hours a week", "10_20": "10–20 hours a week", "20_plus": "20+ hours a week" };
const statusLabel = s => s === "under_review" ? "Under review" : label(s);
const safeLinkedIn = u => /^https:\/\/([a-z]+\.)?linkedin\.com\/[^\s"'<>]*$/.test(u || "") ? u : "";

const c = await guard("admin", "admin/partners.html");
let cities = [], apps = [], current = null, editingCity = null;
const cityById = id => cities.find(x => x.id === id);
const cityName = a => cityById(a.preferred_city_id)?.name || (a.other_city ? `${a.other_city} (other city)` : "—");
const note = (el, kind, text) => { el.dataset.kind = kind; el.textContent = text; el.hidden = false; };

if (c) {
  $("cp-f-status").insertAdjacentHTML("beforeend", STATUSES.map(s => `<option value="${s}">${statusLabel(s)}</option>`).join(""));
  $("cp-d-status").innerHTML = STATUSES.map(s => `<option value="${s}">${statusLabel(s)}</option>`).join("");
  ["cp-q", "cp-f-city", "cp-f-status", "cp-f-from", "cp-f-to"].forEach(id => $(id).addEventListener("input", renderApps));
  await loadCities();
  await Promise.all([loadApps(), loadSettings()]);
}

// ---------- applications ----------
async function loadApps(){
  const { data, error } = await c.from("partner_inquiries")
    .select("id,created_at,name,email,linkedin_url,preferred_city_id,other_city,professional_role,experience,events_experience,community_experience,marketing_experience,motivation,weekly_availability,message,status,status_changed_at")
    .eq("partnership_interest", "city_partner").order("created_at", { ascending: false }).limit(2000);
  if (error) { note($("cp-status"), "error", `Couldn't load applications: ${error.message}`); return; }
  apps = data;
  const sel = $("cp-f-city"), keep = sel.value;
  sel.innerHTML = `<option value="">All cities</option>${cities.filter(x => x.show_on_roadmap || apps.some(a => a.preferred_city_id === x.id)).map(x =>
    `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}<option value="other">Other cities</option>`;
  sel.value = keep;
  renderCityCounts(); renderApps();
}

function renderCityCounts(){
  // Roadmap cities, plus any removed city that still has applications (they are never lost from view).
  const rows = cities.filter(x => x.show_on_roadmap || apps.some(a => a.preferred_city_id === x.id)).map(x => ({ id: x.id,
    name: x.show_on_roadmap ? x.name : `${x.name} (not on the roadmap)`, founding: x.public_status === "founding",
    list: apps.filter(a => a.preferred_city_id === x.id) }));
  rows.push({ id: "other", name: "Other cities", other: true, list: apps.filter(a => !a.preferred_city_id) });
  $("cp-cities").innerHTML = `<table class="data"><caption class="sr-only">Applications by city</caption>
    <thead><tr><th scope="col">City</th><th scope="col">Applications</th><th scope="col">Open</th><th scope="col">Approved</th><th scope="col">City Partner</th></tr></thead>
    <tbody>${rows.map(r => { const approved = r.list.filter(a => a.status === "approved").length;
      return `<tr><td>${r.list.length ? `<button class="link-btn" type="button" data-city-apps="${esc(r.id)}">${esc(r.name)}<span class="sr-only">: show applications</span></button>` : esc(r.name)}</td><td>${r.list.length}</td><td>${r.list.filter(a => OPEN.includes(a.status)).length}</td><td>${approved}</td>
      <td>${r.other ? "—" : r.founding ? "Headquarters" : approved ? "Selected" : `<span class="cp-flag">No partner selected</span>`}</td></tr>`; }).join("")}</tbody></table>`;
}

function filteredApps(){
  const q = $("cp-q").value.trim().toLowerCase(), city = $("cp-f-city").value, st = $("cp-f-status").value;
  const from = $("cp-f-from").value, to = $("cp-f-to").value;
  return apps.filter(a => (!q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q))
    && (!city || (city === "other" ? !a.preferred_city_id : a.preferred_city_id === city))
    && (!st || a.status === st)
    && (!from || a.created_at.slice(0, 10) >= from) && (!to || a.created_at.slice(0, 10) <= to));
}

function renderApps(){
  const list = filteredApps();
  $("cp-summary").textContent = `${list.length} of ${apps.length} applications shown.`;
  $("cp-table").innerHTML = list.length ? `<table class="data"><caption class="sr-only">City Partner applications</caption>
    <thead><tr><th scope="col">Received</th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">City</th><th scope="col">Role</th><th scope="col">Availability</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead>
    <tbody>${list.map(a => `<tr${current?.id === a.id ? ` class="is-current"` : ""}><td>${esc(when(a.created_at))}</td><td>${esc(a.name)}</td><td>${esc(a.email)}</td>
      <td>${esc(cityName(a))}</td><td>${esc(a.professional_role || "")}</td><td>${esc(AVAIL[a.weekly_availability] || "")}</td>
      <td>${esc(statusLabel(a.status))}</td>
      <td><button class="btn btn--ghost btn--small" type="button" data-open="${esc(a.id)}">Open<span class="sr-only"> ${esc(a.name)}</span></button></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">${apps.length ? "No applications match these filters." : "No City Partner applications yet."}</p>`;
}

// "View by location": a city in the counts table filters the list to it.
$("cp-cities").addEventListener("click", e => {
  const id = e.target.closest("[data-city-apps]")?.dataset.cityApps;
  if (!id) return;
  $("cp-f-city").value = id; $("cp-f-status").value = ""; $("cp-q").value = ""; $("cp-f-from").value = ""; $("cp-f-to").value = "";
  renderApps(); $("cp-f-city").focus();
});

$("cp-table").addEventListener("click", e => {
  const id = e.target.closest("[data-open]")?.dataset.open;
  if (id) openApp(apps.find(a => a.id === id));
});

async function openApp(a){
  current = a; renderApps();
  const d = $("cp-detail"); d.hidden = false; $("cp-d-msg").hidden = true;
  $("cp-d-name").textContent = `${a.name}: ${cityName(a)}`;
  const li = safeLinkedIn(a.linkedin_url);
  const fields = [["Received", when(a.created_at)], ["Email", a.email], ["LinkedIn", li ? `<a href="${esc(li)}" target="_blank" rel="noopener noreferrer">${esc(li)}</a>` : "", true],
    ["Preferred city", cityName(a)], ["Current role", a.professional_role], ["Weekly availability", AVAIL[a.weekly_availability]],
    ["Why they want to lead", a.motivation], ["Relevant experience", a.experience], ["Events experience", a.events_experience],
    ["Startup community / networking", a.community_experience], ["Marketing / social media", a.marketing_experience],
    ["Additional information", a.message], ["Status", `${statusLabel(a.status)}${a.status_changed_at ? ` (since ${when(a.status_changed_at)})` : ""}`]];
  $("cp-d-fields").innerHTML = fields.filter(([, v]) => v).map(([k, v, html]) => `<dt>${esc(k)}</dt><dd>${html ? v : esc(v)}</dd>`).join("");
  $("cp-d-mail").href = `mailto:${encodeURIComponent(a.email).replace(/%40/g, "@")}?subject=${encodeURIComponent("Your AI Pitch & Beyond City Partner application")}`;
  $("cp-d-status").value = a.status;
  d.focus();
  await loadNotes();
}

async function loadNotes(){
  const { data, error } = await c.from("partner_inquiry_notes").select("id,note,created_at").eq("inquiry_id", current.id).order("created_at");
  if (error) { note($("cp-d-msg"), "error", `Couldn't load notes: ${error.message}`); return; }
  $("cp-d-notes").innerHTML = data.length ? data.map(n => `<li><span class="muted">${esc(when(n.created_at))}</span> ${esc(n.note)}</li>`).join("")
    : `<li class="muted">No notes yet.</li>`;
}

$("cp-d-save").addEventListener("click", async () => {
  const to = $("cp-d-status").value;
  if (to === current.status) return note($("cp-d-msg"), "ok", "Status unchanged.");
  const btn = $("cp-d-save"); btn.disabled = true;
  const { error } = await c.rpc("admin_set_status", { p_entity: "partner_inquiries", p_id: current.id, p_status: to });
  btn.disabled = false;
  if (error) return note($("cp-d-msg"), "error", error.message);
  current.status = to; current.status_changed_at = new Date().toISOString();
  renderCityCounts(); renderApps();
  note($("cp-d-msg"), "ok", `Status set to ${statusLabel(to)}. No email was sent and no access was granted.`);
});

$("cp-note-form").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.currentTarget, text = f.note.value.trim();
  if (!text) { f.note.setCustomValidity("Write a note first."); f.reportValidity(); f.note.setCustomValidity(""); return; }
  const { error } = await c.rpc("admin_add_partner_note", { p_inquiry: current.id, p_note: text });
  if (error) return note($("cp-d-msg"), "error", error.message);
  f.reset(); note($("cp-d-msg"), "ok", "Note saved.");
  await loadNotes();
});

// ---------- roadmap ----------
async function loadCities(){
  const { data, error } = await c.from("cities")
    .select("id,slug,name,state,is_active,roadmap_quarter,public_status,roadmap_position,launch_date,show_on_roadmap,latitude,longitude")
    .order("roadmap_position").order("name");
  if (error) { note($("cp-status"), "error", `Couldn't load cities: ${error.message}`); return; }
  cities = data;
  const rm = data.filter(x => x.roadmap_quarter);
  $("rm-table").innerHTML = rm.length ? `<table class="data"><caption class="sr-only">Roadmap cities</caption>
    <thead><tr><th scope="col">Order</th><th scope="col">City</th><th scope="col">Quarter</th><th scope="col">Public status</th><th scope="col">Launch date</th><th scope="col">On the roadmap</th><th scope="col">Operating city</th><th scope="col">Actions</th></tr></thead>
    <tbody>${rm.map((x, i) => `<tr><td>${esc(x.roadmap_position)}</td><td>${esc(x.name)}</td><td>Q${esc(x.roadmap_quarter)} · ${esc(QUARTERS[x.roadmap_quarter] || "")}</td>
      <td>${esc(STATUS_LABEL[x.public_status] || "")}</td><td>${esc(x.launch_date || "—")}</td><td>${x.show_on_roadmap ? "Shown" : "Hidden"}</td>
      <td>${x.is_active ? "Yes" : "No"}</td>
      <td class="rm-actions"><button class="btn btn--ghost btn--small" type="button" data-city="${esc(x.id)}">Edit<span class="sr-only"> ${esc(x.name)}</span></button>
        <button class="btn btn--ghost btn--small" type="button" data-move="-1" data-id="${esc(x.id)}"${i === 0 ? " disabled" : ""} aria-label="Move ${esc(x.name)} up">↑</button>
        <button class="btn btn--ghost btn--small" type="button" data-move="1" data-id="${esc(x.id)}"${i === rm.length - 1 ? " disabled" : ""} aria-label="Move ${esc(x.name)} down">↓</button>
        <button class="btn btn--ghost btn--small" type="button" data-toggle="${esc(x.id)}">${x.show_on_roadmap ? "Remove from roadmap" : "Show on roadmap"}<span class="sr-only"> ${esc(x.name)}</span></button></td></tr>`).join("")}</tbody></table>`
    : `<p class="admin-empty">No roadmap cities yet.</p>`;
}

async function loadSettings(){
  const f = $("rm-settings");
  const [{ data: s }, { data: email }] = await Promise.all([
    c.from("public_settings").select("value").eq("key", "roadmap").maybeSingle(), c.rpc("admin_partner_notify_email")]);
  f.visible.checked = s?.value?.visible !== false;
  f.target.value = s?.value?.target || "";
  f.notify.value = email || "";
}

$("rm-settings").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.currentTarget, msg = f.querySelector(".form-msg");
  if (!f.checkValidity()) { f.reportValidity(); return; }
  const a = await c.rpc("admin_set_roadmap_settings", { p_visible: f.visible.checked, p_target: f.target.value.trim() });
  if (a.error) return note(msg, "error", a.error.message);
  const b = await c.rpc("admin_set_partner_notify_email", { p_email: f.notify.value.trim() });
  if (b.error) return note(msg, "error", b.error.message);
  note(msg, "ok", "Roadmap settings saved.");
});

const cf = $("rm-city-form");
const syncConfirm = () => {
  const needs = cf.status.value === "active" && editingCity?.public_status !== "active";
  $("rc-confirm-wrap").hidden = !needs; if (!needs) cf.confirm_active.checked = false;
};
cf.status.addEventListener("change", syncConfirm);

function editCity(x){
  editingCity = x || null;
  cf.id.value = x?.id || ""; cf.name.value = x?.name || ""; cf.state.value = x?.state || "";
  cf.quarter.value = String(x?.roadmap_quarter || 1); cf.status.value = x?.public_status || "planned";
  cf.lat.value = x?.latitude ?? ""; cf.lon.value = x?.longitude ?? ""; cf.launch_date.value = x?.launch_date || "";
  cf.position.value = x?.roadmap_position ?? 100; cf.show.checked = x ? x.show_on_roadmap : true;
  $("rc-title").textContent = x ? `Edit ${x.name}` : "Add a roadmap city";
  $("rc-cancel").hidden = !x; cf.querySelector(".form-msg").hidden = true;
  syncConfirm();
  if (x) cf.name.focus();
}
// Saves one roadmap city with changes, keeping every other field as stored (never confirms Active by itself).
const saveCity = (x, patch) => c.rpc("admin_save_roadmap_city", { p_id: x.id, p_name: x.name, p_state: x.state || "",
  p_latitude: Number(x.latitude), p_longitude: Number(x.longitude), p_quarter: x.roadmap_quarter, p_status: x.public_status,
  p_position: x.roadmap_position, p_launch_date: x.launch_date, p_show: x.show_on_roadmap, p_confirm_active: false, ...patch });
const rmMsg = text => note($("rm-city-form").querySelector(".form-msg"), text.startsWith("Couldn't") ? "error" : "ok", text);

$("rm-table").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.city) return editCity(cities.find(x => x.id === t.dataset.city));
  const rm = cities.filter(x => x.roadmap_quarter);
  if (t.dataset.toggle) {
    const x = rm.find(y => y.id === t.dataset.toggle);
    if (x.show_on_roadmap && !confirm(`Remove ${x.name} from the public roadmap? You can show it again later; applications are kept.`)) return;
    t.disabled = true;
    const { error } = await saveCity(x, { p_show: !x.show_on_roadmap });
    if (error) { t.disabled = false; return rmMsg(`Couldn't update ${x.name}: ${error.message}`); }
    await loadCities(); await loadApps();
    return rmMsg(`${x.name} ${x.show_on_roadmap ? "removed from" : "added back to"} the roadmap.`);
  }
  if (t.dataset.move) {
    // Renumber the whole list 10, 20, 30… in the new order; only changed positions are saved.
    const i = rm.findIndex(y => y.id === t.dataset.id), j = i + Number(t.dataset.move);
    if (j < 0 || j >= rm.length) return;
    const order = rm.slice(); [order[i], order[j]] = [order[j], order[i]];
    t.disabled = true;
    for (const [k, x] of order.entries()) {
      if (x.roadmap_position === (k + 1) * 10) continue;
      const { error } = await saveCity(x, { p_position: (k + 1) * 10 });
      if (error) { await loadCities(); return rmMsg(`Couldn't reorder: ${error.message}`); }
    }
    await loadCities();
    $("rm-table").querySelector(`[data-move="${t.dataset.move}"][data-id="${t.dataset.id}"]:not([disabled])`)?.focus();
    rmMsg("Order saved.");
  }
});
$("rc-cancel").addEventListener("click", () => editCity(null));

cf.addEventListener("submit", async e => {
  e.preventDefault();
  const msg = cf.querySelector(".form-msg");
  cf.confirm_active.setCustomValidity(!$("rc-confirm-wrap").hidden && !cf.confirm_active.checked
    ? "Confirm the city is operating before showing it as Active." : "");
  if (!cf.checkValidity()) { cf.reportValidity(); return; }
  const { error } = await c.rpc("admin_save_roadmap_city", {
    p_id: cf.id.value || null, p_name: cf.name.value.trim(), p_state: cf.state.value.trim(),
    p_latitude: Number(cf.lat.value), p_longitude: Number(cf.lon.value), p_quarter: Number(cf.quarter.value),
    p_status: cf.status.value, p_position: Number(cf.position.value || 100), p_launch_date: cf.launch_date.value || null,
    p_show: cf.show.checked, p_confirm_active: cf.confirm_active.checked });
  if (error) return note(msg, "error", error.message);
  const saved = cf.name.value.trim();
  await loadCities(); await loadApps();
  editCity(null);
  note(msg, "ok", `${saved} saved. The homepage roadmap and the City Partner form now use it. No events or ticket sales were changed.`);
});
