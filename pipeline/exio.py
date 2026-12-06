"""EXIOBASE adapter (Phase 1).

Source: EXIOBASE 3 v3.11.2, Zenodo record 23039074 (released September 2026).
File: IOT_2023_ixi.zip (302,106,302 bytes; md5 ca93e38bac927e27a7513a637fffdd64
per the Zenodo record) - industry-by-industry IO tables, 49 regions x 163 activities.

Format facts (verified live against the cached zip, 2026-12-07):
  - x.txt: long format `region<TAB>sector<TAB>indout`; 7987 rows (49 regions x 163
    activities); indout = total output in MILLIONS OF EUR (M.EUR) - verified:
    US total output 4.35e7 M.EUR, US value added 2.59e7 M.EUR; x1.0813 (ECB 2023
    avg) = 2.80e13 USD vs WDI US GDP 2.78e13 USD (+0.55%). Austria VA 488.6 bn
    EUR vs ~485 bn EUR GDP (+0.7%); the USD hypothesis was 7% off. unit.txt in the
    zip confirms M.EUR.
  - Z.txt: wide format, 3 header lines then 7987 data rows:
      line 0: region labels (col 0 = "region", col 1 empty, then 7987 region names)
      line 1: sector labels (col 0 = "sector", col 1 empty, then 7987 sector names)
      line 2: artifact header row (skipped)
      data rows: region, sector, then 7987 float values.
    ORIENTATION (verified): ROWS = suppliers, COLUMNS = users. The value-added
    identity x_i = sum_j Z[i,j] + va_i holds with va = x - rowsum(Z) >= 0 for all
    7987 activities (0 negative rows; AT/US totals match GDP as above).
  - Sparsity ~61% nonzero. Activity-level Z is NOT stored in the warehouse (too
    large); only derived aggregates are stored. The 692 MB source stays in
    pipeline/cache (retained for idempotent refresh).

Derivation chain (per assignment + contract):
  1. va = x - Z . 1                      (IO identity; activity level, M.EUR)
  2. A = Z . diag(1/x)                   (technical coefficients; activity level)
  3. edge value = A[i,j,r] . x[j,r]      (== Z[i,j,r] algebraically; computed via
     the A path and asserted equal to Z per chunk, so the documented derivation is
     the one actually executed)
  4. section-level flows: sum step-3 values over activity pairs whose ISIC Rev.4
     sections match (crosswalk: pipeline/xwalk/exiobase_isic.tsv).
  5. EUR -> USD at the ECB 2023 annual average reference rate (EXR.A.USD.EUR.SP00.A,
     1.081268627451), applied at tile build time; the warehouse keeps source units
     (M.EUR) for auditability.

Currency note: EXIOBASE v3 SUTs are denominated in EUR (millions); the contract
requires USD nominal, hence the documented ECB conversion (provenance record
`ecb:EXR.A.USD.EUR.SP00.A:2023`).
"""
from __future__ import annotations

import hashlib
import io
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from util import (CACHE_DIR, XWALK_DIR, _write_meta, cache_path, http_download,
                  read_cache_meta, sha256_file, today_utc)

ZENODO_RECORD = 23039074
VERSION = "3.11.2"
ZIP_NAME = "IOT_2023_ixi.zip"
ZIP_REL = f"exio/{ZIP_NAME}"
ZIP_SIZE = 302_106_302
ZIP_MD5 = "ca93e38bac927e27a7513a637fffdd64"  # Zenodo record checksum
ZIP_URL = f"https://zenodo.org/api/records/{ZENODO_RECORD}/files/{ZIP_NAME}/content"

ECB_URL = ("https://data-api.ecb.europa.eu/service/data/"
           "EXR/A.USD.EUR.SP00.A?format=csvdata&startPeriod=2022&endPeriod=2024")
ECB_REL = "ecb/EXR_A_USD_EUR_2022_2024.csv"

CHUNK_ROWS = 400
N_REGIONS_EXPECTED = 49
N_SECTORS_EXPECTED = 163


def ensure_zip() -> str:
    retrieved_at = http_download(ZIP_URL, ZIP_REL, expect_size=ZIP_SIZE,
                                 timeout=1800)
    h = hashlib.md5()
    with open(cache_path(ZIP_REL), "rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    assert h.hexdigest() == ZIP_MD5, f"md5 mismatch: {h.hexdigest()} != {ZIP_MD5}"
    return retrieved_at


def fetch_ecb() -> tuple[float, str]:
    """ECB annual-average EUR->USD reference rate for 2023. (rate, retrieved_at)."""
    import csv
    import requests
    p = cache_path(ECB_REL)
    if p.exists():
        meta = read_cache_meta(ECB_REL)
        rate = _read_ecb_rate()
        return rate, meta["retrieved_at"]
    r = requests.get(ECB_URL, timeout=120, headers={"User-Agent": "EconomyAtlas/0.1"})
    r.raise_for_status()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(r.text, encoding="utf-8")
    _write_meta(p, ECB_URL, today_utc())
    return _read_ecb_rate(), today_utc()


def _read_ecb_rate() -> float:
    import csv
    with open(cache_path(ECB_REL), encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            if row["TIME_PERIOD"] == "2023":
                return float(row["OBS_VALUE"])
    raise RuntimeError("ECB 2023 rate not found in cache")


def load_crosswalk_rows() -> list[list[str]]:
    """Rows of the committed crosswalk: [exio_code, exio_name, rev3_div, rev4_section]."""
    rows = []
    text = (XWALK_DIR / "exiobase_isic.tsv").read_text(encoding="utf-8")
    for line in text.splitlines():
        if not line.strip() or line.startswith("#") or line.startswith("exio_code"):
            continue
        rows.append(line.split("\t"))
    assert len(rows) == N_SECTORS_EXPECTED, f"crosswalk has {len(rows)} activities"
    return rows


def load_crosswalk() -> dict[str, str]:
    """exio activity NAME -> ISIC Rev.4 section letter."""
    cw = {r[1]: r[3] for r in load_crosswalk_rows()}
    assert len(cw) == N_SECTORS_EXPECTED
    return cw


def _derived_valid(zip_sha: str) -> bool:
    for name in ("exio_x", "exio_va", "exio_sec_flow"):
        meta = read_cache_meta(f"exio/derived/{name}.parquet")
        if meta is None or meta.get("zip_sha256") != zip_sha:
            return False
    return True


def derive(warehouse, force: bool = False) -> tuple[str, str, float, str]:
    """Populate exio_* tables. Returns (retrieved_at, zip_sha256, ecb_rate, ecb_at)."""
    retrieved_at = ensure_zip()
    ecb_rate, ecb_at = fetch_ecb()
    zip_sha = sha256_file(cache_path(ZIP_REL))
    con = warehouse
    cw = load_crosswalk()
    cw_rows = load_crosswalk_rows()

    if not force and _derived_valid(zip_sha):
        for tbl in ("exio_x", "exio_va", "exio_sec_flow"):
            con.execute(f"CREATE OR REPLACE TABLE {tbl} AS SELECT * FROM read_parquet(?)",
                        [str(cache_path(f"exio/derived/{tbl}.parquet"))])
    else:
        z = zipfile.ZipFile(cache_path(ZIP_REL))
        # --- x.txt (total output, long) ---
        with z.open("x.txt") as f:
            x_df = pd.read_csv(io.TextIOWrapper(f, encoding="utf-8"), sep="\t")
        assert list(x_df.columns) == ["region", "sector", "indout"], x_df.columns
        assert len(x_df) == N_REGIONS_EXPECTED * N_SECTORS_EXPECTED
        x_map = {(r.region, r.sector): float(r.indout) for r in x_df.itertuples()}

        # --- Z.txt header lines ---
        with z.open("Z.txt") as f:
            raw = io.TextIOWrapper(f, encoding="utf-8")
            line0 = raw.readline().rstrip("\r\n").split("\t")
            line1 = raw.readline().rstrip("\r\n").split("\t")
        col_regions, col_sectors = line0[2:], line1[2:]
        n_col = len(col_regions)
        assert n_col == N_REGIONS_EXPECTED * N_SECTORS_EXPECTED, n_col

        regions_order: list[str] = []
        for rg in col_regions:
            if rg not in regions_order:
                regions_order.append(rg)
        assert len(regions_order) == N_REGIONS_EXPECTED
        reg_idx = {r: i for i, r in enumerate(regions_order)}

        # column (region, sector) -> total output, aligned to column index
        x_by_col = np.array([x_map[(col_regions[j], col_sectors[j])]
                             for j in range(n_col)], dtype=np.float64)
        n_zero_out = int((x_by_col == 0).sum())
        assert np.all(x_by_col >= 0), "negative total output"

        sec_of = {name: ord(cw[name]) - ord("A") for name in cw}
        col_sec = np.array([sec_of[s] for s in col_sectors], dtype=np.int64)
        col_reg = np.array([reg_idx[r] for r in col_regions], dtype=np.int64)
        col_group = col_reg * 26 + col_sec          # A..Z -> 0..25
        n_groups = N_REGIONS_EXPECTED * 26
        flow_acc = np.zeros(n_groups * n_groups, dtype=np.float64)
        row_sums = np.zeros(N_REGIONS_EXPECTED * N_SECTORS_EXPECTED, dtype=np.float64)
        row_order: list[tuple[str, str]] = []

        # --- Z.txt data rows, chunked ---
        with z.open("Z.txt") as f:
            reader = pd.read_csv(
                io.TextIOWrapper(f, encoding="utf-8"), sep="\t",
                header=None, skiprows=3, names=list(range(n_col + 2)),
                chunksize=CHUNK_ROWS,
                dtype={0: "string", 1: "string",
                       **{c: "float64" for c in range(2, n_col + 2)}})
            pos = 0
            for chunk in reader:
                labels = chunk.iloc[:, :2]
                vals = chunk.iloc[:, 2:].to_numpy(dtype=np.float64)
                assert np.isfinite(vals).all(), "non-finite value in Z"
                rg_arr = np.array([reg_idx[r] for r in labels.iloc[:, 0]],
                                  dtype=np.int64)
                sec_arr = np.array([sec_of[s] for s in labels.iloc[:, 1]],
                                   dtype=np.int64)
                for rg, sec in zip(labels.iloc[:, 0], labels.iloc[:, 1]):
                    row_order.append((rg, sec))
                row_sums[pos:pos + len(chunk)] = vals.sum(axis=1)
                pos += len(chunk)
                row_group = rg_arr * 26 + sec_arr
                # step 2: technical coefficients A = Z . diag(1/x). Activities with
                # zero total output (region lacks the activity; EXIOBASE stores x=0
                # and a zero column) get x_safe=1: their column of A is then Z, and
                # E = A*x = 0 there, so E == Z still holds (asserted below).
                x_safe = np.where(x_by_col > 0, x_by_col, 1.0)
                A = vals / x_safe[None, :]
                # step 3: edge values E = A . diag(x)  (== Z; asserted per chunk)
                E = A * x_by_col[None, :]
                assert np.allclose(E, vals, rtol=1e-12, atol=0), "E != Z"
                # step 4: aggregate to (src_region, src_section, dst_region, dst_section)
                keys = (row_group[:, None] * n_groups + col_group[None, :]).ravel()
                flow_acc += np.bincount(keys, weights=E.ravel(),
                                        minlength=n_groups * n_groups)
                del vals, A, E, keys
        assert pos == N_REGIONS_EXPECTED * N_SECTORS_EXPECTED, pos
        assert len(row_order) == pos

        # --- va = x - rowsum(Z), in row order ---
        va_rows = []
        for i, (rg, sec) in enumerate(row_order):
            va = x_map[(rg, sec)] - row_sums[i]
            if -1e-6 < va < 0.0:
                # float noise: x == rowsum(Z) to within rounding (zero-markup
                # activities, e.g. pure distribution); clamp, never a real negative
                va = 0.0
            assert va >= -1e-6, f"negative value added: {rg} {sec} va={va}"
            va_rows.append((rg, sec, va))

        # --- non-zero section flows -> DataFrame ---
        nz = np.nonzero(flow_acc)[0]
        src_group = nz // n_groups
        dst_group = nz % n_groups
        flow_df = pd.DataFrame({
            "src_region": [regions_order[g // 26] for g in src_group],
            "src_section": [chr(65 + g % 26) for g in src_group],
            "dst_region": [regions_order[g // 26] for g in dst_group],
            "dst_section": [chr(65 + g % 26) for g in dst_group],
            "value_eur_m": flow_acc[nz],
        })

        # --- warehouse tables ---
        con.execute("CREATE OR REPLACE TABLE exio_x AS SELECT * FROM x_df")
        con.execute("CREATE OR REPLACE TABLE exio_va "
                    "(region VARCHAR, sector VARCHAR, va_eur_m DOUBLE)")
        con.executemany("INSERT INTO exio_va VALUES (?,?,?)", va_rows)
        con.execute("CREATE OR REPLACE TABLE exio_sec_flow AS SELECT * FROM flow_df")

        # --- derived parquet cache (validity keyed on zip sha256) ---
        for tbl in ("exio_x", "exio_va", "exio_sec_flow"):
            out = cache_path(f"exio/derived/{tbl}.parquet")
            out.parent.mkdir(parents=True, exist_ok=True)
            con.execute(f"COPY {tbl} TO '{out.as_posix()}' (FORMAT PARQUET)")
            _write_meta(out, f"derived-from:{ZIP_REL}", retrieved_at,
                        {"zip_sha256": zip_sha, "kind": "derived"})
    n_zero_out = int(con.execute(
        "SELECT COUNT(*) FROM exio_x WHERE indout = 0").fetchone()[0])

    # activities table (always from the committed crosswalk)
    con.execute("CREATE OR REPLACE TABLE exio_activities "
                "(exio_code VARCHAR, exio_name VARCHAR, isic_rev3_div VARCHAR, "
                "isic_rev4_section VARCHAR)")
    con.executemany("INSERT INTO exio_activities VALUES (?,?,?,?)", cw_rows)
    con.execute("CREATE OR REPLACE TABLE exio_meta (key VARCHAR, value VARCHAR)")
    con.executemany("INSERT INTO exio_meta VALUES (?,?)", [
        ("version", VERSION),
        ("zip_md5", ZIP_MD5),
        ("zip_sha256", zip_sha),
        ("ecb_rate_2023", repr(ecb_rate)),
        ("ecb_retrieved_at", ecb_at),
        ("units", "M.EUR (millions of euros); contract USD applied at tile build"),
        ("zero_output_activities", str(n_zero_out)),
    ])
    return retrieved_at, zip_sha, ecb_rate, ecb_at