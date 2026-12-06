"""World Bank WDI adapter (Phase 1).

Indicators (all 2023, current US$ / persons):
  NY.GDP.MKTP.CD   GDP at constant purchaser prices, current US$
  SP.POP.TOTL      Total population
  NV.AGR.TOTL.CD   Agriculture, forestry and fishing, value added (% of GDP is NOT used;
                   this is current US$ value added)
  NV.IND.TOTL.CD   Industry, value added (incl. construction)
  NV.IND.MANF.CD   Manufacturing, value added (SUBSET of NV.IND.TOTL.CD - fetched for
                   completeness only, never summed with NV.IND to avoid double counting)
  NV.SRV.TOTL.CD   Services, value added

API notes (verified live 2026-12-07, docs/phase0/data-audit.md):
  - v2 API, no key. Single-indicator single-year requests return `data` as a LIST of
    observation OBJECTS with .value/.countryiso3code (not arrays); the code below also
    tolerates the list-of-lists shape.
  - Aggregates (WLD, NAC, ...) carry region.id == "NA" and empty latitude; countries
    have a real region and lat/lon. The country filter below uses that discriminator.
  - The API is intermittently slow -> util.http_json caches + retries.
"""
from __future__ import annotations

import duckdb

from util import CACHE_DIR, WAREHOUSE_DIR, http_json

API = "https://api.worldbank.org/v2"

INDICATORS = [
    "NY.GDP.MKTP.CD",
    "SP.POP.TOTL",
    "NV.AGR.TOTL.CD",
    "NV.IND.TOTL.CD",
    "NV.IND.MANF.CD",
    "NV.SRV.TOTL.CD",
]

YEAR = 2023

# WDI aggregates carry region.id == "NA"; real countries have a region code (NAC, ECS, ...)
# and non-empty latitude/longitude.
AGGREGATE_REGION = "NA"


def _cache_rel(indicator: str) -> str:
    return f"wdi/{indicator}_{YEAR}.json"


def fetch_indicator(indicator: str) -> tuple[dict[str, float | None], str]:
    """Return ({iso3: value or None}, retrieved_at) for one indicator x YEAR."""
    rel = _cache_rel(indicator)
    data, retrieved_at = http_json(
        f"{API}/country/all/indicator/{indicator}",
        rel,
        params={"date": YEAR, "format": "json", "per_page": 400},
    )
    # data = [pagination, observations]
    assert isinstance(data, list) and len(data) == 2, f"unexpected WDI payload for {indicator}"
    page, obs = data[0], data[1]
    assert page is not None, f"missing pagination block for {indicator}"
    # per_page=400 covers ~270 entities; paginate defensively if needed
    pages = int(page.get("pages", 1))
    if pages > 1:
        items = list(obs) if isinstance(obs, list) else []
        for p in range(2, pages + 1):
            data2, _ = http_json(
                f"{API}/country/all/indicator/{indicator}",
                f"wdi/{indicator}_{YEAR}_p{p}.json",
                params={"date": YEAR, "format": "json", "per_page": 400, "page": p},
            )
            o2 = data2[1]
            if isinstance(o2, list):
                items.extend(o2)
        obs = items
    values: dict[str, float | None] = {}
    for o in obs or []:
        if isinstance(o, dict):  # v2 single-year shape: observation objects
            iso3 = o.get("countryiso3code")
            val = o.get("value")
        else:  # tolerate list-of-lists shape
            # [country, countryiso3code, date, value, unit, indicator, ...]
            iso3, val = o[1], o[3]
        if iso3:
            values[iso3] = float(val) if val is not None else None
    return values, retrieved_at


def fetch_countries() -> tuple[list[dict], str]:
    """Country metadata (ISO3, name, iso2, lat, lon) for real countries (not aggregates)."""
    data, retrieved_at = http_json(
        f"{API}/country", "wdi/countries.json",
        params={"format": "json", "per_page": 400},
    )
    out: list[dict] = []
    for c in data[1] or []:
        region = (c.get("region") or {}).get("id")
        lat, lon = c.get("latitude"), c.get("longitude")
        if region == AGGREGATE_REGION or not lat:
            continue  # aggregate (WLD, NAC, ...) or no centroid
        out.append({
            "iso3": c["id"],
            "name": c.get("name") or c["id"],
            "iso2": c.get("iso2Code") or "",
            "lat": float(lat),
            "lon": float(lon),
            "region": region,
        })
    out.sort(key=lambda c: c["iso3"])
    return out, retrieved_at


def load(warehouse) -> tuple[list[dict], dict[str, dict[str, float | None]], dict[str, str]]:
    """Populate wdi_countries + wdi_obs tables. Returns (countries, values_by_indicator,
    retrieved_at_by_indicator)."""
    countries, countries_at = fetch_countries()
    con = warehouse
    con.execute("CREATE OR REPLACE TABLE wdi_countries "
                "(iso3 VARCHAR PRIMARY KEY, name VARCHAR, iso2 VARCHAR, "
                "lat DOUBLE, lon DOUBLE, region VARCHAR)")
    con.executemany(
        "INSERT INTO wdi_countries VALUES (?,?,?,?,?,?)",
        [(c["iso3"], c["name"], c["iso2"], c["lat"], c["lon"], c["region"])
         for c in countries],
    )
    con.execute("CREATE OR REPLACE TABLE wdi_obs "
                "(indicator VARCHAR, iso3 VARCHAR, year INTEGER, value DOUBLE)")
    values: dict[str, dict[str, float | None]] = {}
    retrieved: dict[str, str] = {}
    for ind in INDICATORS:
        vals, at = fetch_indicator(ind)
        retrieved[ind] = at
        values[ind] = vals
        rows = [(ind, iso3, YEAR, v) for iso3, v in vals.items() if v is not None]
        con.executemany("INSERT INTO wdi_obs VALUES (?,?,?,?)", rows)
    # metadata table: countries + WLD retrieval dates for manifest
    con.execute("CREATE OR REPLACE TABLE wdi_meta (key VARCHAR, value VARCHAR)")
    con.executemany("INSERT INTO wdi_meta VALUES (?,?)",
                    [("countries_retrieved_at", countries_at)]
                    + list(retrieved.items()))
    return countries, values, retrieved


def pick_mvp(values: dict[str, float | None], countries: list[dict],
             top_n: int = 55, min_coverage_pct: float = 90.0) -> tuple[list[str], float]:
    """Top-N real countries by GDP; asserts coverage >= min_coverage_pct of WLD."""
    gdp = values["NY.GDP.MKTP.CD"]
    wld = gdp.get("WLD")
    assert wld and wld > 0, "WLD world GDP missing - cannot compute coverage"
    iso3s = {c["iso3"] for c in countries}
    ranked = sorted(
        ((iso3, v) for iso3, v in gdp.items()
         if iso3 in iso3s and v is not None),
        key=lambda kv: (-kv[1], kv[0]),  # deterministic tie-break
    )
    mvp = [iso3 for iso3, _ in ranked[:top_n]]
    assert len(mvp) == top_n, f"only {len(mvp)} countries with GDP"
    covered = sum(gdp[i] for i in mvp)
    pct = covered / wld * 100.0
    assert pct >= min_coverage_pct, f"GDP coverage {pct:.2f}% < {min_coverage_pct}%"
    return mvp, pct