// Beyond Network directory. Data comes ONLY from directory_search()/directory_suggestions(), which check membership
// and visibility in the database, return public networking fields, page results (max 24) and rate-limit requests.
import { getClient, isConfigured } from "./supabase.js";
import { esc } from "./util.js";
import { checkedValues, guidelinesBox, hydratePhotos, isGuidelinesError, loadCategories, memberCard, tagPicker, wireGuidelines, wireReports } from "./vip-common.js";

const $ = id => document.getElementById(id);
const status = $("net-status");
const say = (kind, html) => { status.dataset.kind = kind; status.innerHTML = html; status.hidden = false; };
const PAGE = 12;
let page = 1;

if (!isConfigured()) say("error", "The Beyond Network isn't connected yet. The site is in preview mode.");
else {
  const c = await getClient();
  const { data: { session } } = await c.auth.getSession();
  if (!session) location.href = "login.html?next=network.html";
  else await main(c);
}

async function main(c){
  const cats = await loadCategories();
  const filters = $("filters");
  filters.querySelectorAll(".tags-slot").forEach(s => { s.innerHTML = tagPicker(s.dataset.name, cats[s.dataset.kind]); });

  async function load(){
    const list = $("members");
    list.setAttribute("aria-busy", "true");
    list.innerHTML = `<p class="muted">Loading members…</p>`;
    const { data, error } = await c.rpc("directory_search", { p_query: filters.q.value.trim() || null,
      p_seeking: checkedValues(filters, "f_seeking"), p_offering: checkedValues(filters, "f_offering"), p_page: page, p_page_size: PAGE });
    list.setAttribute("aria-busy", "false");
    if (error) {
      if (isGuidelinesError(error)) {   // existing members accept the community guidelines once, then browse
        $("net").hidden = true;
        status.dataset.kind = ""; status.innerHTML = guidelinesBox(); status.hidden = false;
        wireGuidelines(c, status, () => location.reload());
      } else if (error.code === "42501") {   // not an active member / profile hidden: explain, never show data
        $("net").hidden = true;
        say("error", `${esc(error.message)} <a href="dashboard.html">Go to your dashboard</a>.`);
      } else if (error.code === "54000") {
        list.innerHTML = `<p class="form-msg" data-kind="error">You've viewed a lot of profiles in a short time. Try again later.</p>`;
      } else list.innerHTML = `<p class="form-msg" data-kind="error">Couldn't load the network. Check your connection and try again.</p>`;
      return false;
    }
    status.hidden = true; $("net").hidden = false;
    const pages = Math.max(1, Math.ceil(data.total / data.page_size));
    $("net-summary").textContent = data.total ? `${data.total} member${data.total === 1 ? "" : "s"}${filters.q.value || checkedValues(filters, "f_seeking").length || checkedValues(filters, "f_offering").length ? " match your search" : ""}.` : "";
    list.innerHTML = data.members.length ? data.members.map(m => memberCard(m, cats)).join("")
      : `<div class="empty"><p><strong>No members match.</strong></p><p class="muted">Try a different name or headline, or fewer filters.</p></div>`;
    hydratePhotos(c, list);
    $("pageinfo").textContent = `Page ${data.page} of ${pages}`;
    $("prev").disabled = data.page <= 1; $("next").disabled = data.page >= pages;
    return true;
  }

  wireReports(c, document);
  filters.addEventListener("submit", e => { e.preventDefault(); page = 1; load(); });
  filters.addEventListener("reset", () => setTimeout(() => { page = 1; load(); }));
  $("prev").addEventListener("click", () => { page--; load().then(() => $("members").focus?.()); });
  $("next").addEventListener("click", () => { page++; load(); });

  if (await load()) {
    const { data: sug } = await c.rpc("directory_suggestions", { p_limit: 3 });
    if (sug?.length) {
      $("sug-section").hidden = false;
      $("suggestions").innerHTML = sug.map(m => memberCard(m, cats, `<p class="member__why">${[
        m.they_offer?.length ? `Can help with ${m.they_offer.map(k => esc(cats.label("offering", k))).join(", ")}` : "",
        m.they_want?.length ? `Looking for ${m.they_want.map(k => esc(cats.label("offering", k))).join(", ")}, which you offer` : ""].filter(Boolean).join(" · ")}</p>`)).join("");
      hydratePhotos(c, $("suggestions"));
    }
  }
}
