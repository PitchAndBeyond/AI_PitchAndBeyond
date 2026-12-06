// City Partner application form (partners.html#city-partner). The form itself is submitted by forms.js; this keeps the
// country and city choices in step with the roadmap (Admin → Partners → Roadmap):
//   * country: every country a market can be in (same list as the database and the Edge Function);
//   * city: the roadmap's cities in that country plus "Another city"; a country with no roadmap city asks for a typed
//     city, which is optional where the country is a country-level target (e.g. Germany: city to be confirmed).
// ?city=<market slug> (from the homepage roadmap) or ?country=<code> preselects. The server re-checks everything:
// the browser only sends a country code, a market slug and a typed city.
import { loadRoadmap, COUNTRY_LIST, drawable } from "./roadmap.js";
import { esc } from "./util.js";

const form = document.getElementById("city-partner-form");
if (form) {
  const $ = id => form.querySelector(`#${id}`);
  const country = $("cp-country"), cityWrap = $("cp-city-wrap"), city = $("cp-city"), note = $("cp-city-note");
  const otherWrap = $("cp-other-wrap"), other = $("cp-other");
  const params = new URLSearchParams(location.search);
  const { markets: all } = await loadRoadmap();
  const markets = all.filter(drawable);
  const onRoadmap = new Set(markets.map(m => m.country));

  const keep = country.value;
  const opt = c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`;
  country.innerHTML = `<option value="">Choose a country</option>
    <optgroup label="On the 2027 roadmap">${COUNTRY_LIST.filter(c => onRoadmap.has(c.code)).map(opt).join("")}</optgroup>
    <optgroup label="Other countries">${COUNTRY_LIST.filter(c => !onRoadmap.has(c.code)).map(opt).join("")}</optgroup>`;
  country.value = keep;

  const sync = () => {
    const cc = country.value, cities = markets.filter(m => m.country === cc && m.level === "city");
    const target = markets.find(m => m.country === cc && m.level === "country");
    const chosen = city.value;
    city.innerHTML = `<option value="">Choose a city</option>${cities.map(m => `<option value="${esc(m.slug)}">${esc(m.name)}</option>`).join("")}
      <option value="other">Another city</option>`;
    if ([...city.options].some(o => o.value === chosen)) city.value = chosen;
    const useSelect = cities.length > 0;
    cityWrap.hidden = !useSelect; city.disabled = !useSelect;
    const typed = !!cc && (!useSelect || city.value === "other");
    otherWrap.hidden = !typed; other.disabled = !typed;
    // A country-level target needs no city yet; anywhere else the typed city is required.
    const optional = typed && !!target && !useSelect;
    other.required = !optional;
    $("cp-other-label").textContent = optional ? "Preferred city" : useSelect ? "Your city" : "City you'd like to lead";
    $("cp-other-req").hidden = optional; $("cp-other-opt").hidden = !optional;
    note.hidden = !target || useSelect;
    if (target) note.textContent = `${target.name} is on our 2027 roadmap as a country target. The city is confirmed together with our team, so tell us your preferred city if you have one.`;
  };
  country.addEventListener("change", () => { city.value = ""; sync(); });
  city.addEventListener("change", sync);
  form.addEventListener("reset", () => setTimeout(sync));

  // Preselection from the homepage roadmap; anything not on the roadmap / not a listed country is ignored.
  const wanted = markets.find(m => m.slug === params.get("city"));
  const code = (params.get("country") || "").toUpperCase();
  if (!country.value && wanted) country.value = wanted.country;
  else if (!country.value && COUNTRY_LIST.some(c => c.code === code)) country.value = code;
  sync();
  if (wanted?.level === "city" && !city.value) { city.value = wanted.slug; sync(); }
}
