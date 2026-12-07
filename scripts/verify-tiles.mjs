#!/usr/bin/env node
// Independent acceptance validator for the tile bundle (contract docs/phase1/tile-contract.md v1.0).
// Trusts NOTHING from the pipeline: re-derives every invariant from the tile files alone.
// Usage: node scripts/verify-tiles.mjs [tilesDir]   (default: ./tiles)
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "tiles";
const fails = [];
const notes = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
const load = (p) => JSON.parse(readFileSync(join(dir, p), "utf8"));

const REQUIRED = ["manifest.json", "provenance.json", "l0.json", "l1.json", "search-index.json", "checks.json"];
for (const f of REQUIRED) if (!existsSync(join(dir, f))) fails.push(`missing file: ${f}`);
if (fails.length) { report(); }

const manifest = load("manifest.json");
const prov = load("provenance.json");
const l0 = load("l0.json");
const l1 = load("l1.json");
const search = load("search-index.json");
const checks = load("checks.json");
const l2dir = join(dir, "l2");
const l2files = existsSync(l2dir) ? readdirSync(l2dir).filter((f) => f.endsWith(".json")) : [];

// ---------- manifest ----------
ok(manifest.year === 2023, `manifest.year = ${manifest.year}, expected 2023`);
ok(manifest.country_count >= 40 && manifest.country_count <= 60, `country_count ${manifest.country_count} outside 40–60`);
ok(manifest.gdp_coverage_pct >= 90, `gdp_coverage_pct ${manifest.gdp_coverage_pct} < 90`);
ok(Array.isArray(manifest.sources) && manifest.sources.length >= 3, "manifest.sources should list >=3 sources");
for (const s of manifest.sources ?? []) {
  ok(s.url && s.license && s.version && s.retrieved_at, `manifest source entry incomplete: ${JSON.stringify(s).slice(0, 80)}`);
}

// ---------- provenance registry ----------
const pidKeys = new Set(Object.keys(prov));
for (const [pid, rec] of Object.entries(prov)) {
  for (const f of ["source", "dataset", "version", "year", "url", "license", "retrieved_at"]) {
    ok(rec[f] != null && rec[f] !== "", `provenance ${pid}: missing field ${f}`);
  }
  ok(rec.is_estimate === undefined, `provenance ${pid}: is_estimate belongs on records, not the registry`);
}

// ---------- deep scan: pid resolution, projection, edges ----------
const HUES = new Set(["NAM", "SAM", "EUR", "AFR", "ASN", "OCE", "UNKNOWN"]);
function projOk(lat, lon, x, y, where) {
  const ex = ((lon + 180) / 360) * 1000, ey = ((90 - lat) / 180) * 500;
  ok(Math.abs(ex - x) < 0.5 && Math.abs(ey - y) < 0.5,
    `projection mismatch at ${where}: lat/lon -> (${ex.toFixed(1)},${ey.toFixed(1)}) but x/y = (${x},${y})`);
}
function scan(obj, where) {
  if (Array.isArray(obj)) { obj.forEach((v, i) => scan(v, `${where}[${i}]`)); return; }
  if (!obj || typeof obj !== "object") return;
  const isEdge = "source" in obj && "target" in obj && "value_usd" in obj;
  if (isEdge) {
    ok(typeof obj.pid === "string" && pidKeys.has(obj.pid), `edge without resolvable pid at ${where} (pid=${obj.pid})`);
    ok(typeof obj.is_estimate === "boolean", `edge missing is_estimate at ${where}`);
    ok(typeof obj.year === "number", `edge missing year at ${where}`);
    if (obj.is_estimate) ok(typeof obj.method === "string" && obj.method.length > 3, `estimated edge missing method at ${where}`);
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === "pid") ok(pidKeys.has(v), `unresolvable pid at ${where}: ${v}`);
    if (typeof v === "number" && /_usd$/.test(k)) ok("pid" in obj, `number ${k} without pid at ${where}`);
    if (v && typeof v === "object") scan(v, `${where}.${k}`);
  }
}
scan(l0, "l0"); scan(l1, "l1");
for (const f of l2files) scan(load(`l2/${f}`), `l2/${f}`);

// ---------- l0 ----------
const l0ids = new Set(l0.nodes.map((n) => n.id));
ok(l0.nodes.length <= 10, `l0 nodes ${l0.nodes.length} > 10`);
ok(l0.edges.length <= 60, `l0 edges ${l0.edges.length} > 60`);
for (const n of l0.nodes) {
  ok(/^continent:(NAM|SAM|EUR|AFR|ASN|OCE)$/.test(n.id), `bad l0 id ${n.id}`);
  ok(HUES.has(n.hue_key), `bad hue_key ${n.hue_key} on ${n.id}`);
  projOk(n.lat, n.lon, n.x, n.y, n.id);
  ok(n.gdp_usd > 0 && n.pop > 0, `${n.id}: non-positive gdp/pop`);
}
for (const e of l0.edges) ok(l0ids.has(e.source) && l0ids.has(e.target), `l0 edge dangling: ${e.source}->${e.target}`);

// ---------- l1 ----------
const l1ids = new Set(l1.nodes.map((n) => n.id));
ok(l1.nodes.length <= 60, `l1 nodes ${l1.nodes.length} > 60`);
ok(l1.edges.length <= 4000, `l1 edges ${l1.edges.length} > 4000`);
ok(l1.nodes.length === manifest.country_count, `l1 node count ${l1.nodes.length} != manifest.country_count ${manifest.country_count}`);
let worstSector = { iso3: "", delta: 0 };
for (let i = 1; i < l1.nodes.length; i++)
  ok(l1.nodes[i - 1].gdp_usd >= l1.nodes[i].gdp_usd, "l1 nodes not sorted by gdp desc");
for (let i = 1; i < l1.edges.length; i++)
  ok(l1.edges[i - 1].value_usd >= l1.edges[i].value_usd, "l1 edges not sorted by value desc");
for (const n of l1.nodes) {
  ok(/^country:[A-Z]{3}$/.test(n.id), `bad l1 id ${n.id}`);
  ok(HUES.has(n.hue_key) && n.hue_key === n.region, `${n.id}: hue/region mismatch`);
  projOk(n.lat, n.lon, n.x, n.y, n.id);
  const sum = n.sectors.reduce((a, s) => a + s.va_usd, 0);
  const delta = Math.abs(sum - n.gdp_usd) / n.gdp_usd * 100;
  if (delta > worstSector.delta) worstSector = { iso3: n.iso3, delta };
  ok(n.sectors.length >= 3 && n.sectors.length <= 7, `${n.id}: ${n.sectors.length} segments outside 3–7`);
  const shareSum = n.sectors.reduce((a, s) => a + s.share, 0);
  ok(Math.abs(shareSum - 1) < 0.02, `${n.id}: sector shares sum ${shareSum.toFixed(3)} != 1`);
}
ok(worstSector.delta <= 2, `sector sums: worst ${worstSector.iso3} off by ${worstSector.delta.toFixed(2)}% (> 2%)`);
for (const e of l1.edges) ok(l1ids.has(e.source) && l1ids.has(e.target), `l1 edge dangling: ${e.source}->${e.target}`);
const exportTotal = l1.edges.reduce((a, e) => a + e.value_usd, 0);

// ---------- l2 ----------
ok(l2files.length === manifest.country_count, `l2 files ${l2files.length} != country_count ${manifest.country_count}`);
let maxL2n = 0, maxL2e = 0, exioCount = 0;
for (const f of l2files) {
  const t = load(`l2/${f}`);
  maxL2n = Math.max(maxL2n, t.nodes.length); maxL2e = Math.max(maxL2e, t.edges.length);
  ok(t.iso3 === f.replace(".json", ""), `l2 filename ${f} != iso3 ${t.iso3}`);
  ok(["exiobase", "wdi_nv_fallback"].includes(t.granularity), `${f}: bad granularity ${t.granularity}`);
  if (t.granularity === "exiobase") exioCount++;
  if (!t.io_available) ok(t.edges.length === 0, `${f}: io_available=false but ${t.edges.length} edges`);
  for (const n of t.nodes) ok(n.id === `industry:${t.iso3}:${n.isic_section}`, `${f}: bad node id ${n.id}`);
  for (const e of t.edges) {
    ok(["io_domestic", "io_import"].includes(e.kind), `${f}: bad edge kind ${e.kind}`);
    if (e.kind === "io_domestic") ok(e.source.startsWith(`industry:${t.iso3}:`) && e.target.startsWith(`industry:${t.iso3}:`), `${f}: domestic edge crosses countries: ${e.source}->${e.target}`);
    else ok(e.target.startsWith(`industry:${t.iso3}:`), `${f}: import edge target not domestic: ${e.source}->${e.target}`);
  }
}
ok(maxL2n <= 25, `l2 max nodes ${maxL2n} > 25`);
ok(maxL2e <= 300, `l2 max edges ${maxL2e} > 300`);

// ---------- search index ----------
for (const s of search) {
  ok(["country", "continent"].includes(s.type), `search: bad type ${s.type}`);
  ok(l1ids.has(s.id) || l0ids.has(s.id), `search entry not in tiles: ${s.id}`);
  ok(s.label && Array.isArray(s.aliases), `search entry missing label/aliases: ${s.id}`);
  projOk(s.lat, s.lon, s.x, s.y, `search:${s.id}`);
}

// ---------- checks.json vs reality ----------
ok(checks.provenance_coverage_pct === 100, `checks provenance_coverage_pct ${checks.provenance_coverage_pct} != 100`);
ok(checks.gdp_coverage_pct >= 90, `checks gdp_coverage_pct ${checks.gdp_coverage_pct} < 90`);
ok(checks.country_count === l1.nodes.length, "checks country_count mismatch");
ok(checks.budgets.l1_nodes === l1.nodes.length && checks.budgets.l1_edges === l1.edges.length, "checks l1 budgets mismatch actual");
ok(checks.budgets.l0_nodes === l0.nodes.length && checks.budgets.l0_edges === l0.edges.length, "checks l0 budgets mismatch actual");
ok(checks.budgets.l2_max_nodes === maxL2n && checks.budgets.l2_max_edges === maxL2e, "checks l2 budgets mismatch actual");
ok(checks.exiobase_covered_countries === exioCount, `checks exiobase_covered ${checks.exiobase_covered_countries} != actual ${exioCount}`);
const edgeDelta = Math.abs(exportTotal - checks.export_total_graph_usd) / Math.max(exportTotal, 1) * 100;
ok(edgeDelta < 0.01, `checks export_total_graph ${checks.export_total_graph_usd} != recomputed ${exportTotal}`);
notes.push(`worst sector-sum country: ${worstSector.iso3} (${worstSector.delta.toFixed(2)}%)`);
notes.push(`l1 export total (recomputed): $${(exportTotal / 1e12).toFixed(2)} trn`);
notes.push(`EXIOBASE-covered: ${exioCount}/${l2files.length}; fallback: ${l2files.length - exioCount}`);


// ---------- occ.json (phase 2 labor contract, docs/phase2/labor-contract.md v1.0) ----------
const occPath = join(dir, "occ.json");
if (existsSync(occPath)) {
  const occ = load("occ.json");
  const l2ids = new Set();
  for (const f of l2files) for (const n of load(`l2/${f}`).nodes) l2ids.add(n.id);
  ok(typeof occ.year === "number", "occ.year missing");
  const occIds = new Set((occ.occupations ?? []).map((o) => o.id));
  ok(occIds.size >= 9, `occ occupations ${occIds.size} < 9`);
  for (const o of occ.occupations ?? []) {
    ok(o.id === `occ:${o.code}`, `occ id/code mismatch: ${o.id} vs ${o.code}`);
    ok(typeof o.label === "string" && o.label.length > 0, `occ ${o.id} missing label`);
    ok(pidKeys.has(o.pid), `occ ${o.id} pid unresolved: ${o.pid}`);
  }
  const gdpOrder = l1.nodes.map((n) => n.iso3);
  const orderIdx = new Map(gdpOrder.map((iso3, i) => [iso3, i]));
  let prevG = -1;
  for (const c of occ.countries ?? []) {
    ok(l1ids.has(`country:${c.iso3}`), `occ country not in MVP/l1: ${c.iso3}`);
    ok(["ilo", "derived"].includes(c.coverage), `occ ${c.iso3}: bad coverage ${c.coverage}`);
    ok(typeof c.total_persons === "number" && c.total_persons > 0, `occ ${c.iso3}: bad total_persons ${c.total_persons}`);
    ok(pidKeys.has(c.pid), `occ ${c.iso3}: pid unresolved ${c.pid}`);
    const oi = orderIdx.get(c.iso3);
    ok(oi !== undefined && oi > prevG, `occ countries not in GDP order at ${c.iso3}`);
    if (oi !== undefined) prevG = oi;
    let sum = 0;
    for (const o of c.by_occ ?? []) {
      ok(occIds.has(o.occ_id), `occ ${c.iso3}: unknown occ_id ${o.occ_id}`);
      ok(pidKeys.has(o.pid), `occ ${c.iso3}: by_occ pid unresolved ${o.pid}`);
      ok(o.is_estimate === undefined || o.is_estimate === true, `occ ${c.iso3}: by_occ is_estimate must be true when present`);
      sum += o.persons;
    }
    ok(
      Math.abs(sum - c.total_persons) / Math.max(c.total_persons, 1) <= 0.01,
      `by_occ sum ${c.iso3} off total by >1% (${sum} vs ${c.total_persons})`
    );
  }
  for (const e of occ.labor_supply ?? []) {
    ok(occIds.has(e.source), `labor_supply unknown source ${e.source}`);
    ok(l2ids.has(e.target), `labor_supply target not in l2: ${e.target}`);
    ok(pidKeys.has(e.pid), `labor_supply pid unresolved ${e.pid}`);
    ok(typeof e.is_estimate === "boolean", `labor_supply is_estimate missing for ${e.source}->${e.target}`);
    ok(typeof e.persons === "number" && e.persons > 0, `labor_supply bad persons for ${e.source}->${e.target}`);
    ok(typeof e.year === "number", `labor_supply bad year for ${e.source}->${e.target}`);
  }
  // checks.json labor block vs recomputation
  const totalEmp = (occ.countries ?? []).reduce((a, c) => a + c.total_persons, 0);
  ok(checks.employment_total_persons === totalEmp,
    `checks.employment_total_persons ${checks.employment_total_persons} != recomputed ${totalEmp}`);
  ok(checks.occ_coverage_countries === (occ.countries ?? []).length,
    "checks.occ_coverage_countries != occ.countries.length");
  const occSet = new Set((occ.countries ?? []).map((c) => c.iso3));
  const missingExpected = gdpOrder.filter((i) => !occSet.has(i));
  ok(JSON.stringify(checks.occ_missing_countries ?? []) === JSON.stringify(missingExpected),
    "checks.occ_missing_countries != recomputed missing list");
  if (checks.ilo_published_total_persons != null && checks.employment_delta_pct != null) {
    const delta = (totalEmp - checks.ilo_published_total_persons)
      / checks.ilo_published_total_persons * 100;
    ok(Math.abs(delta - checks.employment_delta_pct) < 0.001,
      `checks.employment_delta_pct ${checks.employment_delta_pct} != recomputed ${delta.toFixed(4)}`);
    if (Math.abs(checks.employment_delta_pct) > 5)
      ok((checks.notes ?? []).some((n) => String(n).includes("FLAG")),
        "employment delta >5% target but no FLAG in checks notes");
    const flag = Math.abs(checks.employment_delta_pct) > 5
      ? " (FLAG: >5% target; definition/method difference between series)" : "";
    notes.push(`employment vs ILO modelled headline: ${checks.employment_delta_pct.toFixed(2)}% delta${flag}`);
  }
  const estEdges = (occ.labor_supply ?? []).filter((e) => e.is_estimate).length;
  notes.push(`occ coverage: ${occ.countries?.length ?? 0} countries (${occ.year}); labor_supply ${(occ.labor_supply ?? []).length} edges (${estEdges} imputed)`);
} else {
  notes.push("occ.json absent (labor layer not generated)");
}

// ---------- wages.json (optional phase 2 file) ----------
if (existsSync(join(dir, "wages.json"))) {
  const w = load("wages.json");
  const hasOcc = existsSync(occPath);
  const occIdsW = hasOcc ? new Set(load("occ.json").occupations.map((o) => o.id)) : null;
  ok(typeof w.year === "number", "wages.year missing");
  for (const c of w.countries ?? []) {
    ok(l1ids.has(`country:${c.iso3}`), `wages country not in l1: ${c.iso3}`);
    ok(typeof c.year === "number", `wages ${c.iso3}: bad year`);
    for (const e of [c.total, ...(c.by_occ ?? [])].filter(Boolean)) {
      ok(pidKeys.has(e.pid), `wages ${c.iso3}: pid unresolved ${e.pid}`);
      for (const k of ["monthly_lcu", "monthly_usd_ppp"])
        ok(e[k] === null || (typeof e[k] === "number" && e[k] >= 0), `wages ${c.iso3}: bad ${k}`);
      if (e.occ_id !== undefined)
        ok(occIdsW === null || occIdsW.has(e.occ_id), `wages ${c.iso3}: unknown occ_id ${e.occ_id}`);
    }
  }
  notes.push(`wages.json: ${(w.countries ?? []).length} countries with earnings data`);
}
report();

function report() {
  console.log(`\n=== tile verification: ${dir} ===`);
  for (const n of notes) console.log(`  note: ${n}`);
  if (fails.length === 0) {
    console.log(`PASS — all contract invariants hold (${pidKeys.size} provenance records)`);
    process.exit(0);
  }
  console.log(`FAIL — ${fails.length} violation(s):`);
  for (const f of fails.slice(0, 60)) console.log(`  ✗ ${f}`);
  if (fails.length > 60) console.log(`  … and ${fails.length - 60} more`);
  process.exit(1);
}