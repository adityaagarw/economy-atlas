"""Economy Atlas data pipeline (phase 1 tiles + phase 2 labor layer) - one-command runner.

Usage:  py pipeline/run.py

Idempotent: with a warm cache (pipeline/cache/) and warehouse
(pipeline/warehouse/atlas.duckdb), re-running changes nothing in tiles/
except `generated_at`. Network artifacts are cached with retrieval dates;
derived tables are cached as parquet keyed on source-file sha256.

Outputs (repo-root tiles/):
  manifest.json  provenance.json  l0.json  l1.json  l2/<ISO3>.json (55)
  search-index.json  checks.json  occ.json  wages.json (optional, phase 2)

After writing, the bundle is gated by `node scripts/verify-tiles.mjs tiles`
(the independent contract validator) and, only on PASS, promoted to
`web/public/tiles/` via `node web/scripts/sync-tiles.mjs` (the directory the
Vite dev server serves). A failed verify leaves the bundle staged in tiles/
only and exits non-zero.
"""
from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import duckdb

import baci
import exio
import ilo
import labor
import tiles
import wdi
from util import (TILES_DIR, WAREHOUSE_DIR, dump_json, utcnow_iso)


def log(msg: str) -> None:
    print(f"[run] {msg}", flush=True)


def main() -> int:
    t0 = time.time()
    generated_at = utcnow_iso()

    WAREHOUSE_DIR.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(WAREHOUSE_DIR / "atlas.duckdb"))

    # 1. WDI ------------------------------------------------------------
    log("WDI: countries + 6 indicators x 2023 ...")
    countries_list, values, retrieved = wdi.load(con)
    countries = {c["iso3"]: c for c in countries_list}
    mvp, coverage_pct = wdi.pick_mvp(values, countries_list)
    wld_gdp = values["NY.GDP.MKTP.CD"]["WLD"]
    log(f"    MVP: {len(mvp)} countries, GDP coverage {coverage_pct:.2f}% of WLD")

    # 2. Continent mapping ------------------------------------------------
    cont_rows = []
    for line in (Path(__file__).parent / "xwalk" / "continent.tsv").read_text(
            encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#") or line.startswith("iso3\t"):
            continue
        iso3, cont = line.split("\t")
        cont_rows.append((iso3, cont))
    continent = dict(cont_rows)
    assert len(cont_rows) == len(set(cont_rows and [r[0] for r in cont_rows])), \
        "duplicate iso3 in continent.tsv"
    missing = [i for i in mvp if i not in continent]
    assert not missing, f"continent.tsv missing MVP countries: {missing}"
    extra = [i for i in continent if i not in set(mvp)]
    assert not extra, f"continent.tsv has non-MVP countries: {extra}"
    log(f"    continents: {len(continent)} mappings OK")

    # 3. BACI ---------------------------------------------------------------
    log("BACI: HS17 v202601 2023 pair aggregation ...")
    baci_at, _zip_sha = baci.derive(con)
    n_pairs = con.execute("SELECT COUNT(*) FROM baci_pairs").fetchone()[0]
    baci_world = con.execute("SELECT value_usd FROM baci_world_total").fetchone()[0]
    log(f"    {n_pairs:,} reporter x partner pairs; world total "
        f"${baci_world / 1e12:.2f}T")

    # 4. EXIOBASE -------------------------------------------------------------
    log("EXIOBASE: v3.11.2 IOT_2023 parsing (A = Z*diag(1/x), section flows) ...")
    exio_at, _exio_sha, ecb_rate, ecb_at = exio.derive(con)
    exio_regions = [r[0] for r in con.execute(
        "SELECT DISTINCT region FROM exio_va ORDER BY region").fetchall()]
    log(f"    {len(exio_regions)} regions; ECB 2023 rate {ecb_rate!r} USD/EUR")

    # 5. Tiles -----------------------------------------------------------------
    log("tiles: assembling ...")
    ctx = {
        "mvp": mvp,
        "mvp_set": set(mvp),
        "countries": countries,
        "continent": continent,
        "values": values,
        "retrieved": retrieved,
        "countries_at": con.execute("SELECT value FROM wdi_meta WHERE key="
                                    "'countries_retrieved_at'").fetchone()[0],
        "ecb_rate": ecb_rate,
        "baci_at": baci_at,
        "exio_at": exio_at,
        "ecb_at": ecb_at,
        "wld_gdp": wld_gdp,
        "gdp_coverage_pct": coverage_pct,
        "exio_regions": exio_regions,
        "generated_at": generated_at,
    }
    out = tiles.build(con, ctx)

    # 5b. Phase 2 labor layer (ILOSTAT) -------------------------------------
    log("ILOSTAT: fetching occupation/earnings flows ...")
    ilo_data = ilo.fetch()
    lab = labor.build(ctx, ilo_data, out["l2"])
    out["occ"] = lab["occ"]
    out["wages"] = lab["wages"]
    out["prov"].update(lab["prov"])
    out["checks"].update(lab["checks"])
    out["checks"]["notes"].extend(lab["notes"])
    out["manifest"]["sources"].extend(lab["sources"])
    log(f"    occ: year {lab['occ']['year']}, "
        f"{len(lab['occ']['countries'])}/{len(mvp)} countries, "
        f"{len(lab['occ']['labor_supply'])} labor_supply edges; "
        f"wages.json: {'included' if lab['wages'] else 'omitted'}")

    # 6. Provenance coverage assert ---------------------------------------------
    referenced = set()

    def walk(obj):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k == "pid":
                    referenced.add(v)
                else:
                    walk(v)
        elif isinstance(obj, list):
            for v in obj:
                walk(v)

    walk(out["l0"]); walk(out["l1"]); walk(out["l2"]); walk(out["checks"])
    walk(out["occ"])
    if out["wages"] is not None:
        walk(out["wages"])
    unresolved = sorted(p for p in referenced if p not in out["prov"])
    assert not unresolved, f"unresolved pids: {unresolved}"
    coverage = 100.0 if referenced else 0.0
    assert coverage == 100.0
    out["checks"]["provenance_coverage_pct"] = coverage
    log(f"    provenance: {len(referenced)} distinct pids, all resolve")

    # 7. Budget asserts ------------------------------------------------------------
    b = out["checks"]["budgets"]
    assert b["l0_nodes"] <= 10 and b["l0_edges"] <= 60, b
    assert b["l1_nodes"] <= 60 and b["l1_edges"] <= 4000, b
    assert b["l2_max_nodes"] <= 25 and b["l2_max_edges"] <= 300, b
    assert out["checks"]["gdp_coverage_pct"] >= 90.0
    log(f"    budgets OK: {b}")

    # 8. Write ----------------------------------------------------------------------
    dump_json(TILES_DIR / "manifest.json", out["manifest"])
    dump_json(TILES_DIR / "provenance.json", out["prov"])
    dump_json(TILES_DIR / "l0.json", out["l0"])
    dump_json(TILES_DIR / "l1.json", out["l1"])
    dump_json(TILES_DIR / "search-index.json", out["search"])
    dump_json(TILES_DIR / "checks.json", out["checks"])
    dump_json(TILES_DIR / "occ.json", out["occ"])
    if out["wages"] is not None:
        dump_json(TILES_DIR / "wages.json", out["wages"])
    for iso3, tile in out["l2"].items():
        dump_json(TILES_DIR / "l2" / f"{iso3}.json", tile)
    log(f"    wrote {len(out['l2'])} l2 files + 7 top-level tiles"
        + (" + wages.json" if out["wages"] is not None else ""))

    # 8b. Contract gate + promote ---------------------------------------------
    # The dev server serves web/public/tiles; promote only when the independent
    # validator passes against the staged bundle (never leave it half-written).
    repo_root = TILES_DIR.parent
    v = subprocess.run(["node", "scripts/verify-tiles.mjs", "tiles"],
                       cwd=str(repo_root), capture_output=True, text=True)
    sys.stdout.write(v.stdout)
    if v.returncode != 0:
        sys.stderr.write(v.stderr)
        log("VERIFY FAILED - tiles NOT promoted to web/public/tiles")
        con.close()
        return 1
    s = subprocess.run(["node", "web/scripts/sync-tiles.mjs"],
                       cwd=str(repo_root), capture_output=True, text=True)
    sys.stdout.write(s.stdout)
    if s.returncode != 0:
        sys.stderr.write(s.stderr)
        log("PROMOTE FAILED")
        con.close()
        return 1

    # 9. Summary -----------------------------------------------------------------------
    c = out["checks"]
    log(f"DONE in {time.time() - t0:.1f}s")
    log(f"  country_count          : {c['country_count']}")
    log(f"  gdp_coverage_pct       : {c['gdp_coverage_pct']}")
    log(f"  world GDP delta vs WLD : {c['world_gdp_delta_pct']}%")
    log(f"  worst sector-sum delta : {c['sector_sum_worst']['iso3']} "
        f"{c['sector_sum_worst']['delta_pct']}%")
    log(f"  export reconcile delta : {c['export_reconcile_delta_pct']}% "
        f"(graph ${c['export_total_graph_usd'] / 1e12:.2f}T vs BACI "
        f"${c['export_total_baci_usd'] / 1e12:.2f}T)")
    log(f"  EXIOBASE-covered       : {c['exiobase_covered_countries']} "
        f"of {c['country_count']}")
    log(f"  occ coverage           : {c['occ_coverage_countries']} of "
        f"{c['country_count']} countries ({len(c['occ_missing_countries'])} "
        "missing, never imputed)")
    log(f"  employment delta vs ILO modelled : {c['employment_delta_pct']}%")
    con.close()
    return 0



if __name__ == "__main__":
    sys.exit(main())