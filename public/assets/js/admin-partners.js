// Confirmed partners and sponsors: add, edit, remove; logos in the "partner-logos" Storage bucket.
// The database re-checks admin + MFA (admin_save_partner / admin_delete_partner, audited) and validates every field;
// Storage policies allow logo uploads and removal for admins only.
import { $, esc, guard, say } from "./admin-common.js";
import { LOGO_BUCKET, PARTNER_CATEGORIES, logoUrl } from "./partners.js";

const c = await guard("admin", "admin/partners.html");
const CAT = Object.fromEntries(PARTNER_CATEGORIES.map(([k, l]) => [k, l.replace(/s$/, "")]));
const TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const f = $("partner-form"), msg = f.querySelector(".form-msg");
const note = (kind, text) => { msg.dataset.kind = kind; msg.textContent = text; msg.hidden = false; };
let partners = [], editing = null;

if (c) {
  $("admin-status").hidden = true; $("app").hidden = false;
  f.category.innerHTML = PARTNER_CATEGORIES.map(([k]) => `<option value="${esc(k)}">${esc(CAT[k])}</option>`).join("");
  await load();
}

async function load(){
  const { data, error } = await c.from("partners").select("id,name,category,website_url,logo_path,description,position,is_confirmed")
    .order("position").order("name");
  if (error) { say("error", error.message); return; }
  partners = data;
  $("p-table").innerHTML = data.length ? `<table class="data"><caption class="sr-only">Partners and sponsors</caption>
    <thead><tr><th scope="col">Logo</th><th scope="col">Name</th><th scope="col">Category</th><th scope="col">Website</th><th scope="col">On the website</th><th scope="col">Order</th><th scope="col">Actions</th></tr></thead>
    <tbody>${data.map(p => `<tr><td>${p.logo_path ? `<img class="partner-thumb" src="${esc(logoUrl(p.logo_path))}" alt="">` : "—"}</td>
      <td>${esc(p.name)}</td><td>${esc(CAT[p.category] || p.category)}</td>
      <td>${p.website_url ? `<a href="${esc(p.website_url)}" target="_blank" rel="noopener noreferrer">${esc(p.website_url)}</a>` : "—"}</td>
      <td>${p.is_confirmed ? "Yes (confirmed)" : "No (hidden)"}</td><td>${esc(p.position)}</td>
      <td><button class="btn btn--ghost btn--small" type="button" data-edit="${esc(p.id)}">Edit<span class="sr-only"> ${esc(p.name)}</span></button>
          <button class="btn btn--ghost btn--small" type="button" data-delete="${esc(p.id)}">Remove<span class="sr-only"> ${esc(p.name)}</span></button></td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">No partners yet. Add one below once a partnership is confirmed.</p>`;
}

function startEdit(p){
  editing = p;
  f.id.value = p?.id || ""; f.name.value = p?.name || ""; f.category.value = p?.category || PARTNER_CATEGORIES[0][0];
  f.website_url.value = p?.website_url || ""; f.description.value = p?.description || ""; f.position.value = p?.position ?? 100;
  f.confirmed.checked = !!p?.is_confirmed; f.logo.value = ""; f.remove_logo.checked = false;
  $("pf-current-logo").hidden = !p?.logo_path;
  if (p?.logo_path) $("pf-logo-img").src = logoUrl(p.logo_path);
  $("pf-title").textContent = p ? `Edit ${p.name}` : "Add a partner";
  $("pf-cancel").hidden = !p; msg.hidden = true;
  if (p) f.name.focus();
}

const slug = s => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "partner";
const removeLogo = path => path ? c.storage.from(LOGO_BUCKET).remove([path]) : null;

f.addEventListener("submit", async e => {
  e.preventDefault();
  const url = f.website_url.value.trim();
  f.website_url.setCustomValidity(!url || /^https:\/\/[^\s"'<>]+\.[^\s"'<>]+$/.test(url) ? "" : "Enter a link that starts with https://");
  const file = f.logo.files[0];
  f.logo.setCustomValidity(!file ? "" : !TYPES[file.type] ? "Choose a PNG, JPG or WebP image." : file.size > 1048576 ? "Choose an image up to 1 MB." : "");
  if (!f.checkValidity()) { f.reportValidity(); return; }
  const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
  try {
    const old = editing?.logo_path || null;
    let logo = f.remove_logo.checked ? null : old;
    if (file) {
      const path = `${slug(f.name.value)}-${Date.now().toString(36)}.${TYPES[file.type]}`;
      const { error } = await c.storage.from(LOGO_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw new Error(`Logo upload failed: ${error.message}`);
      logo = path;
    }
    const { error } = await c.rpc("admin_save_partner", { p_id: f.id.value || null, p_name: f.name.value, p_category: f.category.value,
      p_website_url: url || null, p_logo_path: logo, p_description: f.description.value || null,
      p_position: Number(f.position.value || 100), p_confirmed: f.confirmed.checked });
    if (error) { if (file) await removeLogo(logo); throw error; }
    if (old && old !== logo) await removeLogo(old);   // replaced or removed: delete the old file
    const saved = f.name.value;
    startEdit(null); await load();
    note("ok", `Saved ${saved}.`);
  } catch (err) { note("error", err.message); }
  finally { btn.disabled = false; }
});
$("pf-cancel").addEventListener("click", () => startEdit(null));

$("p-table").addEventListener("click", async e => {
  const b = e.target.closest("button[data-edit],button[data-delete]"); if (!b) return;
  const p = partners.find(x => x.id === (b.dataset.edit || b.dataset.delete)); if (!p) return;
  if (b.dataset.edit) return startEdit(p);
  if (!confirm(`Remove ${p.name}? It disappears from the website immediately.`)) return;
  const { error } = await c.rpc("admin_delete_partner", { p_id: p.id });
  if (error) return say("error", error.message);
  await removeLogo(p.logo_path);
  if (editing?.id === p.id) startEdit(null);
  await load();
  note("ok", `Removed ${p.name}.`);
});
