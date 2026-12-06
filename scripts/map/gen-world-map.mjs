// Development-only: regenerates public/assets/js/world-map-data.js (not deployed, not needed to run the site).
// Setup in a scratch folder: npm i d3-geo@3 topojson-client@3 topojson-simplify@3 world-atlas@2.0.2 us-atlas@3.0.1
// Copy this file into that folder, then run: node gen-world-map.mjs <repo>/public/assets/js/world-map-data.js
// Sources (both free, no API): world-atlas 2.0.2 countries-50m (ISC; Natural Earth, public domain) and
// us-atlas 3.0.1 states-10m (ISC; U.S. Census Bureau cartographic boundaries, public domain).
// Projection: Natural Earth (d3 geoNaturalEarth1) centred on the North Atlantic, so the contiguous United States and
// Europe keep their real shapes, sizes and distances relative to each other.
import fs from "node:fs";
import path from "node:path";
import { geoNaturalEarth1, geoPath, geoArea, geoCentroid } from "d3-geo";
import * as topo from "topojson-client";
import { presimplify, simplify, quantile } from "topojson-simplify";

const here = process.cwd();
const read = f => JSON.parse(fs.readFileSync(path.join(here, "node_modules", f)));
const out = process.argv[2];
if (!out) throw new Error("usage: node gen-world-map.mjs <output.js>");

// Countries an admin can choose for a roadmap market. MUST match roadmap_country_info() in
// supabase/migrations/20261201000033_international_roadmap.sql and COUNTRIES in supabase/functions/_shared/options.ts
// (tests/functions/functions.test.ts checks all three). [code, Natural Earth name, display name]
// Not listed: Russia (mostly outside this map) and microstates too small to draw at this scale.
const LIST = [
  ["US", "United States of America", "United States"],
  ["AL", "Albania", "Albania"], ["AT", "Austria", "Austria"], ["BA", "Bosnia and Herz.", "Bosnia and Herzegovina"],
  ["BE", "Belgium", "Belgium"], ["BG", "Bulgaria", "Bulgaria"], ["BY", "Belarus", "Belarus"], ["CH", "Switzerland", "Switzerland"],
  ["CY", "Cyprus", "Cyprus"], ["CZ", "Czechia", "Czechia"], ["DE", "Germany", "Germany"], ["DK", "Denmark", "Denmark"],
  ["EE", "Estonia", "Estonia"], ["ES", "Spain", "Spain"], ["FI", "Finland", "Finland"], ["FR", "France", "France"],
  ["GB", "United Kingdom", "United Kingdom"], ["GR", "Greece", "Greece"], ["HR", "Croatia", "Croatia"], ["HU", "Hungary", "Hungary"],
  ["IE", "Ireland", "Ireland"], ["IS", "Iceland", "Iceland"], ["IT", "Italy", "Italy"], ["LT", "Lithuania", "Lithuania"],
  ["LU", "Luxembourg", "Luxembourg"], ["LV", "Latvia", "Latvia"], ["MD", "Moldova", "Moldova"], ["ME", "Montenegro", "Montenegro"],
  ["MK", "Macedonia", "North Macedonia"], ["MT", "Malta", "Malta"], ["NL", "Netherlands", "Netherlands"], ["NO", "Norway", "Norway"],
  ["PL", "Poland", "Poland"], ["PT", "Portugal", "Portugal"], ["RO", "Romania", "Romania"], ["RS", "Serbia", "Serbia"],
  ["SE", "Sweden", "Sweden"], ["SI", "Slovenia", "Slovenia"], ["SK", "Slovakia", "Slovakia"], ["UA", "Ukraine", "Ukraine"],
  ["XK", "Kosovo", "Kosovo"],
];

const W = 960;
const ROTATE = 45;                                   // central meridian 45°W
const box = (w, s, e, n) => ({ type: "Polygon", coordinates: [[[w, s], [w, n], [e, n], [e, s], [w, s]]] });
const GLOBAL = box(-125.5, 23.5, 42, 69);
const proj = geoNaturalEarth1().rotate([ROTATE, 0]).fitWidth(W - 24, GLOBAL);
const [[gx0, gy0], [gx1, gy1]] = geoPath(proj).bounds(GLOBAL);
proj.translate([proj.translate()[0] + 12 - gx0, proj.translate()[1] + 12 - gy0]);
const H = Math.ceil(gy1 - gy0 + 24);
proj.clipExtent([[0, 0], [W, H]]);
const p = geoPath(proj).digits(1);

// World: simplified, every country in view drawn as land; the listed ones also as their own shapes.
const world = read("world-atlas/countries-50m.json");
const wpre = presimplify(world);
const wsimp = simplify(wpre, quantile(wpre, 0.12));
const geoms = wsimp.objects.countries.geometries.filter(g => g.properties.name !== "Antarctica");
const land = p(topo.merge(wsimp, geoms));
const borders = p(topo.mesh(wsimp, wsimp.objects.countries, (a, b) => a !== b));

// Contiguous United States internal state borders (finer source, same projection).
const us = read("us-atlas/states-10m.json");
const drop = new Set(["02", "15", "60", "66", "69", "72", "78"]);
us.objects.states.geometries = us.objects.states.geometries.filter(g => !drop.has(g.id));
const upre = presimplify(us);
const usimp = simplify(upre, quantile(upre, 0.1));
const states = p(topo.mesh(usimp, usimp.objects.states, (a, b) => a !== b));

// Largest polygon's centroid = label/marker anchor (ignores overseas territories and small islands).
function anchor(f) {
  const polys = f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates];
  const big = polys.map(c => ({ type: "Polygon", coordinates: c })).sort((a, b) => geoArea(b) - geoArea(a))[0];
  return proj(geoCentroid(big)).map(v => Math.round(v * 10) / 10);
}
const ANCHOR_FIX = { US: [-98.5, 39.5], NO: [9.5, 61.5], HR: [16.2, 45.6], GB: [-1.8, 52.8], FR: [2.4, 46.8] };
const countries = {};
for (const [code, ne, name] of LIST) {
  const g = geoms.find(x => x.properties.name === ne);
  if (!g) throw new Error(`missing ${ne}`);
  const f = topo.feature(wsimp, g);
  const d = code === "US" ? "" : p(f);              // the US is drawn by its states; no separate highlight shape
  countries[code] = { name, region: code === "US" ? "united_states" : "europe", d,
    at: ANCHOR_FIX[code] ? proj(ANCHOR_FIX[code]).map(v => Math.round(v * 10) / 10) : anchor(f) };
}

// Views for the geographic filter (view boxes in map units).
// Bounds of each view; the page pads them to the map's proportions (see roadmap.js viewBoxFor()).
const view = b => { const [[x0, y0], [x1, y1]] = geoPath(proj).bounds(b); return [x0, y0, x1 - x0, y1 - y0].map(v => Math.round(v)); };
const VIEWS = { global: [0, 0, W, H], united_states: view(box(-126, 23, -57, 50)), europe: view(box(-15, 34.5, 33, 60.5)) };

// Self-check: the browser-side projection below must match d3 exactly.
const k = proj.scale(), [tx, ty] = proj.translate();
const js = (lon, lat) => {
  const l = ((lon + ROTATE + 540) % 360 - 180) * Math.PI / 180, f = lat * Math.PI / 180, f2 = f * f, f4 = f2 * f2;
  return [tx + k * l * (0.8707 - 0.131979 * f2 + f4 * (-0.013791 + f4 * (0.003971 * f2 - 0.001529 * f4))),
          ty - k * f * (1.007226 + f2 * (0.015085 + f4 * (-0.044475 + 0.028874 * f2 - 0.005916 * f4)))];
};
for (const ll of [[-71.06, 42.36], [-122.33, 47.6], [13.4, 52.52], [21.43, 42]]) {
  const a = proj(ll), b = js(...ll);
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01) throw new Error(`projection mismatch at ${ll}`);
}

const src = `// Map of the contiguous United States and Europe for the homepage roadmap. GENERATED by scripts/map/gen-world-map.mjs:
// do not edit by hand. Static data only: no map library, no API, no tiles.
// Sources: world-atlas 2.0.2 countries-50m (ISC; Natural Earth, public domain) and us-atlas 3.0.1 states-10m (ISC;
// U.S. Census Bureau, public domain), simplified. Projection: Natural Earth, central meridian ${ROTATE}°W.
export const W = ${W}, H = ${H};
export const VIEWS = ${JSON.stringify(VIEWS)};
export const LAND = ${JSON.stringify(land)};
export const BORDERS = ${JSON.stringify(borders)};
export const STATES = ${JSON.stringify(states)};
// code → { name, region, d: highlight shape (map units), at: marker anchor (map units) }
export const COUNTRIES = ${JSON.stringify(countries)};
const K = ${k}, TX = ${tx}, TY = ${ty};
// Longitude/latitude (degrees) → map units (same as d3 geoNaturalEarth1().rotate([${ROTATE}, 0])).
export function project(lon, lat){
  const l = ((lon + ${ROTATE} + 540) % 360 - 180) * Math.PI / 180, f = lat * Math.PI / 180, f2 = f * f, f4 = f2 * f2;
  return [TX + K * l * (0.8707 - 0.131979 * f2 + f4 * (-0.013791 + f4 * (0.003971 * f2 - 0.001529 * f4))),
          TY - K * f * (1.007226 + f2 * (0.015085 + f4 * (-0.044475 + 0.028874 * f2 - 0.005916 * f4)))];
}
`;
fs.writeFileSync(out, src);
console.log("bytes", src.length, "H", H, "views", JSON.stringify(VIEWS),
  "land", land.length, "borders", borders.length, "states", states.length);
