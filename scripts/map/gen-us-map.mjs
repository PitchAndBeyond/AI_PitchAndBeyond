// Development-only: regenerates public/assets/js/us-map-data.js paths (not deployed, not needed to run the site).
// Setup in a scratch folder: npm i d3-geo@3 topojson-client@3 topojson-simplify@3 us-atlas@3.0.1
// Run: node gen-us-map.mjs 0.12 map.json   → copy "nation" and "states" into us-map-data.js.
import fs from "node:fs";
import { geoAlbers, geoPath } from "d3-geo";
import * as topo from "topojson-client";
import { presimplify, simplify, quantile } from "topojson-simplify";
const us = JSON.parse(fs.readFileSync(new URL("./node_modules/us-atlas/states-10m.json", import.meta.url)));
const drop = new Set(["02", "15", "60", "66", "69", "72", "78"]);   // AK, HI, territories (not on this map)
us.objects.states.geometries = us.objects.states.geometries.filter(g => !drop.has(g.id));
const pre = presimplify(us);
const simp = simplify(pre, quantile(pre, Number(process.argv[2] || 0.12)));
const W = 960, H = 600;
const nation = topo.merge(simp, simp.objects.states.geometries);
const proj = geoAlbers().fitExtent([[12, 12], [W - 12, H - 12]], nation);
const path = geoPath(proj).digits(1);
const inner = topo.mesh(simp, simp.objects.states, (a, b) => a !== b);
const out = { viewBox: `0 0 ${W} ${H}`, scale: +proj.scale().toFixed(4), translate: proj.translate().map(v => +v.toFixed(4)),
  nation: path(nation), states: path(inner) };
const cities = { boston: [-71.0589, 42.3601], "new-york": [-74.006, 40.7128], "washington-dc": [-77.0369, 38.9072], chicago: [-87.6298, 41.8781],
  miami: [-80.1918, 25.7617], austin: [-97.7431, 30.2672], dallas: [-96.797, 32.7767], seattle: [-122.3321, 47.6062],
  "los-angeles": [-118.2437, 34.0522], "san-francisco": [-122.4194, 37.7749] };
out.check = Object.fromEntries(Object.entries(cities).map(([k, ll]) => [k, proj(ll).map(v => +v.toFixed(2))]));
fs.writeFileSync(process.argv[3], JSON.stringify(out));
console.log("bytes nation", out.nation.length, "states", out.states.length, "scale", out.scale, out.translate);
