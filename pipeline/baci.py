"""BACI (CEPII) trade adapter (Phase 1).

Source: BACI v202601, HS17 revision, https://www.cepii.fr/DATA_DOWNLOAD/baci/data/
  BACI_HS17_V202601.zip (~794 MB, no registration). Etalab Open Licence 2.0.
Vintage: released 2026-01-22; data years 1995-2024 (docs/phase0/data-audit.md).

Format facts (verified live against the cached zip, 2026-12-07):
  - BACI_HS17_Y<year>_V202601.csv, header: t,i,j,k,v,q
      t = year, i = reporter (MIG2/UN numeric code), j = partner, k = HS6 product,
      v = value in THOUSANDS of current USD, q = quantity (tonnes).
  - BACI is CIF->FOB harmonized by CEPII; each row is one reported trade flow.
    Export i->j is read directly from rows (reporter=i, partner=j); we sum over all
    products (k) and keep positive flows only (BACI records positive flows; the
    harmonization already aligns exports/imports per dyad-product).
  - country_codes_V202601.csv maps numeric country_code -> country_iso3 (238 codes,
    includes aggregate-ish entries like 490 "Asia n.e.s.").

Pipeline transformations (each with its own provenance record):
  1. pair-export-sum:  SUM(v)*1000 over all products per (reporter, partner) -> USD.
     Used for L1 directed country-pair edges (both endpoints in the MVP set) and,
     grouped by continent, for L0 inter-continental edges.
  2. world total: SUM(v)*1000 over ALL rows (every reporter x partner x product) -
     the total value of trade flows recorded in BACI 2023. Used as the reconciliation
     target in checks.json (the MVP graph total is necessarily lower: it counts only
     exports between MVP countries).
"""
from __future__ import annotations

import zipfile
from pathlib import Path

import duckdb

from util import CACHE_DIR, http_download, read_cache_meta, sha256_file, cache_path

ZIP_URL = "https://www.cepii.fr/DATA_DOWNLOAD/baci/data/BACI_HS17_V202601.zip"
ZIP_REL = "baci/BACI_HS17_V202601.zip"
ZIP_SIZE = 794_583_540  # bytes, verified against the live download 2026-12-07
YEAR_CSV = "BACI_HS17_Y2023_V202601.csv"
CC_CSV = "country_codes_V202601.csv"
VINTAGE = "v202601 (released 2026-01-22)"


def ensure_zip() -> str:
    """Download (cached) the full BACI zip; verify size. Returns retrieved_at."""
    return http_download(ZIP_URL, ZIP_REL, expect_size=ZIP_SIZE)


def _derived_rel(name: str) -> str:
    return f"baci/derived/{name}.parquet"


def _derived_valid(zip_sha: str) -> bool:
    for name in ("baci_pairs", "baci_world"):
        meta = read_cache_meta(f"baci/derived/{name}.parquet")
        if meta is None or meta.get("zip_sha256") != zip_sha:
            return False
    return True


def extract_members() -> tuple[Path, Path]:
    """Extract the 2023 CSV + country codes from the zip into the cache (idempotent)."""
    out_csv = cache_path(f"baci/{YEAR_CSV}")
    out_cc = cache_path(f"baci/{CC_CSV}")
    if out_csv.exists() and out_cc.exists():
        return out_csv, out_cc
    z = zipfile.ZipFile(cache_path(ZIP_REL))
    for member, out in ((YEAR_CSV, out_csv), (CC_CSV, out_cc)):
        if out.exists():
            continue
        with z.open(member) as src, open(out, "wb") as dst:
            import shutil
            shutil.copyfileobj(src, dst, 1 << 20)
    return out_csv, out_cc


def country_code_map() -> dict[int, str]:
    """numeric country_code -> ISO3 (empty string for unmapped special codes)."""
    p = cache_path(f"baci/{CC_CSV}")
    import csv
    m: dict[int, str] = {}
    with open(p, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            iso3 = (row.get("country_iso3") or "").strip()
            m[int(row["country_code"])] = iso3
    return m


def derive(warehouse, force: bool = False) -> tuple[str, str]:
    """Populate baci_pairs + baci_world_total. Returns (pairs_retrieved_at, zip_sha)."""
    retrieved_at = ensure_zip()
    zip_sha = sha256_file(cache_path(ZIP_REL))
    if not force and _derived_valid(zip_sha):
        # warm: load cached derived parquet straight into the warehouse
        con = warehouse
        con.execute("CREATE OR REPLACE TABLE baci_pairs AS "
                    "SELECT * FROM read_parquet(?)",
                    [cache_path(_derived_rel("baci_pairs")).as_posix()])
        con.execute("CREATE OR REPLACE TABLE baci_world_total AS "
                    "SELECT * FROM read_parquet(?)",
                    [cache_path(_derived_rel("baci_world")).as_posix()])
        return retrieved_at, zip_sha

    csv_path, _ = extract_members()
    cc = country_code_map()
    con = warehouse
    # reporter/partner codes -> ISO3 via LEFT JOIN semantics: keep unmapped codes
    # (iso3 NULL) so the world total stays complete; tile queries filter on MVP ISO3.
    con.execute("CREATE OR REPLACE TABLE baci_cc (code INTEGER PRIMARY KEY, iso3 VARCHAR)")
    con.executemany("INSERT INTO baci_cc VALUES (?,?)",
                    [(k, v or None) for k, v in cc.items() if v])

    # 1) pair aggregation (DuckDB reads the 383 MB CSV directly, parallel)
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE pairs_raw AS
        SELECT i AS reporter_code, j AS partner_code, SUM(v) * 1000.0 AS value_usd
        FROM read_csv('{csv_path.as_posix()}', header=true,
                      columns={{'t':'INTEGER','i':'INTEGER','j':'INTEGER',
                               'k':'VARCHAR','v':'DOUBLE','q':'DOUBLE'}},
                      ignore_errors=false)
        GROUP BY 1, 2
    """)
    con.execute("""
        CREATE OR REPLACE TABLE baci_pairs AS
        SELECT p.reporter_code,
               p.partner_code,
               ri.iso3 AS reporter_iso3,
               pi.iso3 AS partner_iso3,
               p.value_usd
        FROM pairs_raw p
        LEFT JOIN baci_cc ri ON ri.code = p.reporter_code
        LEFT JOIN baci_cc pi ON pi.code = p.partner_code
    """)
    # 2) world total over ALL rows (complete, including unmapped special codes)
    con.execute(f"""
        CREATE OR REPLACE TABLE baci_world_total AS
        SELECT 2023 AS year, SUM(v) * 1000.0 AS value_usd,
               COUNT(*) AS n_rows
        FROM read_csv('{csv_path.as_posix()}', header=true,
                      columns={{'t':'INTEGER','i':'INTEGER','j':'INTEGER',
                               'k':'VARCHAR','v':'DOUBLE','q':'DOUBLE'}})
    """)
    # derived parquet cache (validity keyed on zip sha256)
    for name in ("baci_pairs", "baci_world"):
        tbl = "baci_pairs" if name == "baci_pairs" else "baci_world_total"
        out = cache_path(_derived_rel(name))
        out.parent.mkdir(parents=True, exist_ok=True)
        con.execute(f"COPY {tbl} TO '{out.as_posix()}' (FORMAT PARQUET)")
        from util import _write_meta
        _write_meta(out, f"derived-from:{ZIP_REL}", retrieved_at,
                    {"zip_sha256": zip_sha, "kind": "derived"})
    return retrieved_at, zip_sha