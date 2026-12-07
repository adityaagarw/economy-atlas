"""ILOSTAT adapter (Phase 2 labor layer).

Source: the ILOSTAT public API at rplumber.ilo.org (ILOSTAT API 1.1.0), which
proxies the ILOSTAT SDMX database (same dataflows as the sdmx.ilo.org NSI
service, but with correct startPeriod/endPeriod windowing on bulk queries -
the NSI service collapses wildcard/keyless queries to the latest observation
per series because the flows carry a LASTNOBSERVATIONS=1 default annotation;
verified live 2026-12-07).

Flows fetched (annual, FREQ=A; tabular CSV via the proxy's format=csv):
  EMP_TEMP_SEX_OCU_NB_A      DF_EMP_TEMP_SEX_OCU_NB_A
                             Employment by sex and occupation (ISCO-08 major
                             groups), ILO-harmonized national sources.
  EMP_TEMP_ECO_OCU_NB_A      DF_EMP_TEMP_ECO_OCU_NB_A
                             Employment by economic activity (ISIC Rev.4
                             sections + ILO sector aggregates) and occupation
                             (ISCO-08 major groups) - the occupation x industry
                             cross-tab.
  EMP_2EMP_SEX_AGE_NB_A      DF_EMP_2EMP_SEX_AGE_NB_A
                             ILO modelled estimates (Nov-2026 vintage) - used
                             only for the checks.json headline comparison.
  EAR_EMTA_SEX_OCU_CUR_NB_A  DF_EAR_EMTA_SEX_OCU_CUR_NB_A
                             Average monthly earnings of employees by sex,
                             occupation and currency (LCU / USD / USD PPP).
  EMP_TEMP_SEX_ECO_NB_A      DF_EMP_TEMP_SEX_ECO_NB_A
                             Employment by sex and economic activity - section
                             level employment for the contract's documented
                             global-share-matrix imputation (only consumed when
                             a country lacks the cross-tab above).

All values are ILOSTAT "thousands" (UNIT_MULT=3) for the employment flows;
earnings values are in the stated currency, monthly. Rows without an
OBS_VALUE are dropped (series slots exist for cells the country never
published).

License: ILO Open Access policy (IGDS 607, effective 2023-05-03); ILO
statistical data published from that date are CC BY 4.0
(https://www.ilo.org/rights-and-permissions). Attribution to ILOSTAT required.
"""
from __future__ import annotations

import csv
import io

from util import http_download

BASE = "https://rplumber.ilo.org/sdmx/v2/data/dataflow/ILO"

# rplumber id -> (cache key, startPeriod, endPeriod)
FLOWS = {
    "ocu": ("EMP_TEMP_SEX_OCU_NB_A", 2019, 2026),
    "crosstab": ("EMP_TEMP_ECO_OCU_NB_A", 2021, 2026),
    "modelled": ("EMP_2EMP_SEX_AGE_NB_A", 2023, 2026),
    "earnings": ("EAR_EMTA_SEX_OCU_CUR_NB_A", 2018, 2026),
    "eco": ("EMP_TEMP_SEX_ECO_NB_A", 2025, 2026),
}

# Columns kept per flow (everything else is labels/redundant metadata).
KEEP = {
    "ocu": ["REF_AREA", "SEX", "OCU", "TIME_PERIOD", "OBS_VALUE", "OCU_LABEL"],
    "crosstab": ["REF_AREA", "ECO", "OCU", "TIME_PERIOD", "OBS_VALUE"],
    "modelled": ["REF_AREA", "SEX", "AGE", "TIME_PERIOD", "OBS_VALUE"],
    "earnings": ["REF_AREA", "SEX", "OCU", "CUR", "TIME_PERIOD", "OBS_VALUE"],
    "eco": ["REF_AREA", "SEX", "ECO", "TIME_PERIOD", "OBS_VALUE"],
}


def _fetch(key: str) -> tuple[list[dict], str]:
    flow_id, start, end = FLOWS[key]
    rel = f"ilo/{flow_id}_{start}_{end}.csv"
    url = (f"{BASE}/{flow_id}/1.0?startPeriod={start}&endPeriod={end}"
           "&format=csv")
    retrieved_at = http_download(url, rel, timeout=900)
    from util import cache_path
    with open(cache_path(rel), encoding="utf-8-sig", newline="") as f:
        text = f.read()
    keep = KEEP[key]
    rows: list[dict] = []
    for raw in csv.DictReader(io.StringIO(text)):
        val = (raw.get("OBS_VALUE") or "").strip()
        if not val:
            continue
        row = {c: (raw.get(c) or "").strip() for c in keep}
        row["OBS_VALUE"] = float(val)
        rows.append(row)
    return rows, retrieved_at


def fetch() -> dict:
    """Fetch (cached) all ILOSTAT flows. Returns {flow_key: rows} +
    {"retrieved": {flow_key: retrieved_at}}."""
    out: dict = {}
    retrieved: dict = {}
    for key in FLOWS:
        rows, at = _fetch(key)
        out[key] = rows
        retrieved[key] = at
        print(f"[ilo] {key}: {len(rows):,} rows "
              f"({FLOWS[key][0]}, retrieved {at})", flush=True)
    out["retrieved"] = retrieved
    return out