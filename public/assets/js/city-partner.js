// City Partner application form (partners.html#city-partner). The form itself is submitted by forms.js; this only
// keeps the city list in step with the roadmap (Admin → Partners → Roadmap) and shows "Your city" for "Other city".
// The server re-checks the city against the roadmap: the browser only sends a slug.
import { loadRoadmap } from "./roadmap.js";
import { esc } from "./util.js";

const form = document.getElementById("city-partner-form");
if (form) {
  const select = form.querySelector("#cp-city"), wrap = form.querySelector("#cp-other-wrap"), other = form.querySelector("#cp-other");
  const sync = () => { const on = select.value === "other"; wrap.hidden = !on; other.disabled = !on; };
  select.addEventListener("change", sync);
  form.addEventListener("reset", () => setTimeout(sync));
  // ?city=<slug> (from the homepage roadmap) preselects that city; anything not on the roadmap is ignored.
  const wanted = new URLSearchParams(location.search).get("city");
  const { cities } = await loadRoadmap();
  if (cities.length) {
    const keep = select.value;
    select.innerHTML = `<option value="">Choose a city</option>${cities.map(c =>
      `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("")}<option value="other">Other city</option>`;
    if ([...select.options].some(o => o.value === keep)) select.value = keep;
  }
  if (wanted && wanted !== "other" && !select.value && [...select.options].some(o => o.value === wanted)) select.value = wanted;
  sync();
}
