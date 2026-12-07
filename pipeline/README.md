# Economy Atlas — data pipeline (Phase 1 tiles + Phase 2 labor layer)

Builds the zoomable world-economy tiles (`tiles/` at repo root) per
`docs/phase1/tile-contract.md` v1.0 (reference year **2023**, units **USD
nominal**) and the Phase 2 labor overlay per `docs/phase2/labor-contract.md`
v1.0 (`occ.json` + optional `wages.json`; reference year = latest ILOSTAT
year with data, not forced to 2023).

## One-command refresh

```
py pipeline/run.py
```

Idempotent: with a warm cache the run touches no network and produces byte-identical
output except `generated_at`. To force a full re-derivation, delete
`pipeline/warehouse/` and `pipeline/cache/*/derived/`.

Requirements: Python 3.10+ with `requests`, `duckdb`, `pandas`, `numpy`
(`pip install requests duckdb pandas numpy`).

## Gate & promote (`web/public/tiles/`)

Repo-root `tiles/` is the canonical staging location (contract: "Canonical
location: repo-root `tiles/`"). After writing the bundle, `run.py`:

1. runs `node scripts/verify-tiles.mjs tiles` — the independent contract
   validator (re-derives every invariant from the tile files alone: pid
   resolution, projection, budgets, sort orders, sector sums ≤2%, checks.json
   consistency). On failure it exits non-zero and promotes nothing.
2. on PASS runs `node web/scripts/sync-tiles.mjs` — the frontend's own sync
   tool, which replaces `web/public/tiles/` (the directory the Vite dev server
   serves; gitignored) with a copy of the staged bundle.

Both node scripts must exist; the pipeline fails loudly if either is missing
or errors. `web/public/tiles/` is never written directly by the pipeline —
only by the validator-gated sync.

## Layout

```
pipeline/
  run.py            orchestrator (one command)
  util.py           cache-aware HTTP, deterministic JSON output
  wdi.py            World Bank WDI adapter
  baci.py           CEPII BACI trade adapter
  exio.py           EXIOBASE MRIO adapter
  tiles.py          tile assembly + checks (contract v1.0)
  ilo.py            ILOSTAT adapter (Phase 2 labor flows, cache-aware)
  labor.py          labor tile assembly (occ.json / wages.json, contract v1.0)
  xwalk/
    continent.tsv       ISO3 -> 6-continent map (UN M49 conventions, committed)
    exiobase_isic.tsv   EXIOBASE-3 activity -> ISIC Rev.4 section crosswalk (committed)
  cache/            gitignored: raw downloads + derived parquet (retained, never deleted)
  warehouse/        gitignored: DuckDB at warehouse/atlas.duckdb
```

## Cache layout (`pipeline/cache/`, gitignored, retained for idempotent refresh)

```
cache/
  wdi/NY.GDP.MKTP.CD_2023.json (+ .meta.json per artifact)   WDI indicator snapshots
  wdi/countries.json                                         WDI country metadata
  baci/BACI_HS17_V202601.zip                                 full CEPII zip (~794 MB)
  baci/BACI_HS17_Y2023_V202601.csv                           extracted 2023 flows
  baci/country_codes_V202601.csv                             BACI code -> ISO3 map
  baci/derived/baci_pairs.parquet (+ baci_world.parquet)     keyed on zip sha256
  exio/IOT_2023_ixi.zip                                      EXIOBASE 2023 IOT (~302 MB)
  exio/derived/exio_x|exio_va|exio_sec_flow.parquet          keyed on zip sha256
  ecb/EXR_A_USD_EUR_2022_2024.csv                            ECB annual average rate
  ilo/EMP_TEMP_SEX_OCU_NB_A_2019_2026.csv   ILOSTAT flow CSVs (+ 4 more flows)
```

Each cached artifact has a `<name>.meta.json` sidecar with `url`, `retrieved_at`,
`size` (+ `zip_sha256` for derived tables). A warm cache reuses the original
`retrieved_at`, so repeat runs are deterministic.

## What each adapter does

**WDI (`wdi.py`)** — World Bank WDI v2 API, no key. Fetches 6 indicators for 2023
(`NY.GDP.MKTP.CD`, `SP.POP.TOTL`, `NV.AGR.TOTL.CD`, `NV.IND.TOTL.CD`,
`NV.IND.MANF.CD`, `NV.SRV.TOTL.CD`) plus country metadata. Real countries are
distinguished from aggregates (WLD, NAC, ...) by `region.id != "NA"` and a non-empty
latitude. The MVP set is the top 55 countries by 2023 GDP, asserted to cover >= 90%
of WDI world GDP (`WLD`). `NV.IND.MANF.CD` is a subset of `NV.IND.TOTL.CD` — it is
fetched for completeness but never summed with it.

**BACI (`baci.py`)** — CEPII BACI HS17 v202601 (released 2026-01-22). Downloads the
full zip once, extracts the 2023 CSV, aggregates `sum(v) * 1000` (values are in
thousands of current USD) over all HS6 products per (reporter, partner) to get
directed export values. BACI is CIF->FOB harmonized by CEPII and records strictly
positive flows. Numeric BACI country codes map to ISO3 via the zip's
`country_codes_V202601.csv`; special codes without ISO3 (e.g. 490 "Other Asia, nes",
a Taipei-China proxy) are excluded from MVP pairs but kept in the world total. The
world total (all flows) is the reconciliation target in `checks.json`.

**EXIOBASE (`exio.py`)** — EXIOBASE 3 v3.11.2 (Zenodo record 23039074), file
`IOT_2023_ixi.zip`: 49 regions x 163 activities, values in **millions of EUR**
(verified against US/Austria GDP). Derivation chain, executed per assignment:
`va = x - Z*1`; technical coefficients `A = Z*diag(1/x)`; edge value
`A[i,j,r]*x[j,r]` (algebraically equal to `Z[i,j,r]`, asserted per chunk);
aggregated to ISIC Rev.4 sections via the committed crosswalk. Activity-level Z is
not stored in the warehouse (too large); only derived aggregates are. EUR values are
converted to USD at the ECB 2023 annual average reference rate
(`EXR.A.USD.EUR.SP00.A` = 1.081268627451), documented in provenance. 2023 is not
flagged provisional in the Zenodo record; recent EXIOBASE years incorporate
now-casting (noted in provenance).

**ILOSTAT (`ilo.py` + `labor.py`, Phase 2)** — the ILOSTAT public API at
`rplumber.ilo.org` (ILOSTAT API 1.1.0, a proxy over the ILOSTAT SDMX database;
the `sdmx.ilo.org` NSI service collapses wildcard/keyless queries to the last
observation per series, so the proxy with explicit `startPeriod`/`endPeriod`
windowing is used). Five flows, cached as CSV: employment by ISCO-08 major
group (`EMP_TEMP_SEX_OCU_NB_A`), the occupation x industry cross-tab
(`EMP_TEMP_ECO_OCU_NB_A`), ILO modelled estimates (`EMP_2EMP_SEX_AGE_NB_A`,
checks headline comparison only), average monthly earnings by occupation and
currency (`EAR_EMTA_SEX_OCU_CUR_NB_A`), and sector employment for the
contract's imputation fallback (`EMP_TEMP_SEX_ECO_NB_A`). `labor.py`
assembles `occ.json` (+ `wages.json` when the earnings series has coverage):
reference year = latest year with published total employment (2025 on the
2026-12 access); countries are included or listed in `occ_missing_countries`,
never imputed; the X "not elsewhere classified" residual is folded into the
largest major group per contract; `labor_supply` edges are measured wherever
the cross-tab exists (each at its country's latest published year) and only
fall back to the contract's global-share-matrix imputation otherwise.

**Crosswalks (`xwalk/`)** — `continent.tsv` maps each MVP country to one of six
continents per UN M49 conventions (documented in the file header).
`exiobase_isic.tsv` maps the 163 EXIOBASE-3 activities to ISIC Rev.4 sections:
activity names come from PyMRIO's `exio3_ixi` classification (verified 163/163
against the 2023 IOT labels) and divisions map to Rev.4 sections per the UN ISIC
family correspondence, with three documented division-level approximations (i63,
i64, i74) in the file header. PyMRIO's own bundled ISIC column was inspected and
rejected (coarse multi-section buckets, apparent errors). Section VA sums are
checked against country GDP within +/-2% (`checks.json` `sector_sum_worst`).

**Coverage split** — 33 of the 55 MVP countries are EXIOBASE-covered
(`granularity: "exiobase"`: section nodes + `io_domestic` top-8 + `io_import` top-3
source sections per domestic section). The remaining 22 use
`granularity: "wdi_nv_fallback"` (`io_available: false`, `edges: []`, nodes from WDI
`NV.AGR`/`NV.IND`/`NV.SRV`). Fallback sector codes `AGR`/`IND`/`SRV` are WDI segment
codes, not ISIC sections; a `*` rest segment (GDP minus the three segments) is added
when positive.

## License attribution (for the app footer)

> Data: World Bank WDI (free, attribution required); CEPII BACI v202601
> (Etalab Open Licence 2.0); EXIOBASE 3 v3.11.2 (Zenodo record 23039074, customized
> CC-BY-SA-NC derivative, non-commercial); ECB euro reference exchange rates (attribution);
> ILOSTAT / International Labour Organization (CC BY 4.0, ILO Open Access policy
> IGDS 607; attribution required).
> Built with the Economy Atlas pipeline. Non-commercial use only (EXIOBASE license).

The full per-source license strings are in `tiles/manifest.json` (`sources[].license`)
and `tiles/provenance.json`.