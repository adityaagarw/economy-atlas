# Economy Atlas — Ontology & Data Schema (Phase 0 proposal)

Status: **PROPOSAL** — pending user approval (Phase 0 exit gate).
Companion docs: `data-audit.md` (source verification), `visual-language.md` (rendering options).

## 1. Design principles (from the mission)

1. No number renders without a provenance record. Enforced at the database level, not by convention.
2. Estimates are allowed but must be visually distinct (dashed edges, "est." badge) and never silently mixed with measured data.
3. Edges AGGREGATE when zoomed out and DECOMPOSE when zoomed in; never render more nodes than the LOD budget allows.
4. Be honest about gaps: a coverage view (measured / modelled / missing) is a first-class output of the warehouse, not an afterthought.

## 2. Canonical identifiers & crosswalks

| Dimension | Canonical system | Source systems that disagree | Crosswalk table to maintain |
|---|---|---|---|
| Country | ISO 3166-1 alpha-3 | Comtrade/BACI numeric reporter codes (M49-derived), EXIOBASE region codes (44 countries + 5 RoW), ILO country codes, GLEIF jurisdictions | `xwalk_country(source_system, source_code → iso3, is_aggregate)` — incl. proxy rules (e.g. BACI 490 "Asia n.e.s." ≈ TW) and RoW aggregates mapping to `iso3 = NULL, is_aggregate = true` |
| Industry | ISIC Rev.4 (section → division → group → class) | EXIOBASE 3 classification (~163 industries), OECD TiVA/ICIO (50 ISIC-based activities), BEA/NAICS, Eurostat/NACE Rev.2, ONS/SIC | `xwalk_industry(source_system, source_code → isic_code, confidence, many_to_many)` — built from UNSD concordances + source-published mappings |
| Occupation | ISCO-08 (major 1-digit → sub-major → minor → unit group 4-digit, 436 unit groups) | O*NET-SOC 2019 (~1,000), ESCO (3,039 occupations, built on ISCO-08 top levels), ILOSTAT aggregates | `xwalk_occupation(source_system, source_code → isco_code, confidence)` — ESCO↔ISCO is official; O*NET-SOC↔ISCO from ILO/community mappings, confidence-flagged |
| Product | HS 6-digit (+ section/chapter/heading rollups) | BACI (HS92/96/02/07/12/17/22 vintages), Comtrade, EXIOBASE ~200 products, TiVA activities | `xwalk_product(hs_code, vintage, ...)` + HS-revision concordances (World Bank WITS product concordance); EXIOBASE product→HS/ISIC mapping |
| Firm | LEI (ISO 17442) | GLEIF Level 1 + Level 2 | none — LEI is canonical |
| Money | USD current + USD 2021 ICP (PPP) | WDI PPP conversion factors | conversion formula stored per derived fact |

## 3. Graph model

### 3.1 Node types

| Type | Grain | Key attributes | Rendered at | Primary source |
|---|---|---|---|---|
| `region` | continent (6–7) + world | gdp, population | L0 | WDI aggregates |
| `country` | iso3 | gdp, population, sector mix (ISIC section shares), seeded canvas position | L1 | WDI + EXIOBASE sector VA |
| `industry` | (iso3, isic4) | value added, employment, exports | L2 / L3 | EXIOBASE (49 regions); BEA / Eurostat NATIO / ONS refine US/EU/UK at L3 |
| `occupation` | isco code (global, or per-country) | employment, wage | side layer, any LOD | ILOSTAT |
| `commodity` | hs6 (or chapter/heading rollup) | world trade value, top partners | L4 | BACI |
| `firm` | lei | name, status, jurisdiction, legal form | side layer | GLEIF (entity graph only — no sector, no revenue; see audit §5) |

### 3.2 Edge types

| Type | Endpoints | Attributes | LOD behavior | Source |
|---|---|---|---|---|
| `trade_flow` | (year, reporter, partner, hs@granularity) | value_usd_k, quantity_t, flow (X/M), fob, is_estimate | L0–L1: aggregate to country↔country totals, top-K per viewport by volume; L4: decompose to HS chapter/heading | BACI v202601 |
| `io_dependency` | (year, region_o, region_d, ind_o, ind_d) | kind = coefficient \| value, value, is_estimate (EXIOBASE's own estimation flags) | appear at L2+; aggregated to sector level when zoomed out | EXIOBASE v3.11.x; ICIO as cross-check |
| `labor_supply` | (year, country, isco, isic) | employment persons or share, is_modelled | side layer; ISCO major+ only unless focused | ILOSTAT |
| `wage_link` | (country, isco, year) | wage, unit, source | side layer | ILOSTAT; O*NET/BLS OES for US |
| `ownership` | (child_lei, parent_lei) | rel_type, valid_from/to, completeness | side layer; partial coverage flagged | GLEIF Level 2 |
| `finance_flow` | — | — | Phase 4 | BIS / COFER / UNCTAD / WDI remittances |

### 3.3 Provenance & estimates (enforced, not conventional)

- Every fact row carries `provenance_id NOT NULL REFERENCES provenance(id)` and `is_estimate BOOLEAN`.
- Display views join provenance; the UI badge text is generated from the provenance record (source, vintage, year, license).
- `coverage(entity_type, entity_id, dimension, year, status ∈ {measured, modelled, missing})` is derived per refresh and powers the coverage view + acceptance checks.
- A CI test asserts zero orphan facts and zero displayed values without provenance (mission principle #1).

## 4. Warehouse (DuckDB)

Single-file DuckDB warehouse; one adapter module per source; idempotent refresh; versioned datasets (every refresh writes new `provenance` rows; facts pin the exact vintage; old vintages retained for reproducibility and "what changed" diffs).

```sql
CREATE TABLE provenance (
  id            INTEGER PRIMARY KEY,
  source        TEXT NOT NULL,          -- 'WDI','BACI','EXIOBASE','ILOSTAT','GLEIF','OECD_TIVA','BEA',...
  dataset       TEXT NOT NULL,          -- indicator / dataset id
  version       TEXT NOT NULL,          -- vintage: '202601','3.11.2','2026-10', golden-copy date...
  year_min      INTEGER, year_max INTEGER,
  retrieval_url TEXT NOT NULL,
  retrieved_at  DATE NOT NULL,
  license       TEXT NOT NULL,
  derivation    TEXT,                   -- formula, if the value is computed
  notes         TEXT
);

CREATE TABLE country     (iso3 PRIMARY KEY, name TEXT, continent TEXT, lon REAL, lat REAL, is_aggregate BOOLEAN);
CREATE TABLE industry    (isic_code PRIMARY KEY, level TEXT, name TEXT, parent TEXT);
CREATE TABLE occupation  (isco_code PRIMARY KEY, level TEXT, name TEXT, parent TEXT);
CREATE TABLE commodity   (hs_code PRIMARY KEY, vintage TEXT, name TEXT, level TEXT);
CREATE TABLE firm        (lei PRIMARY KEY, name TEXT, iso3 TEXT, status TEXT, legal_form TEXT, registered_from DATE);

CREATE TABLE fact_gdp          (iso3 TEXT, year INT, value_usd DOUBLE, ppp_factor DOUBLE, value_usd_ppp DOUBLE, provenance_id INT NOT NULL, PRIMARY KEY (iso3, year));
CREATE TABLE fact_sector_va    (iso3 TEXT, year INT, isic_section TEXT, value_usd DOUBLE, provenance_id INT NOT NULL);
CREATE TABLE fact_trade        (year INT, reporter TEXT, partner TEXT, hs6 TEXT, value_usd_k DOUBLE, qty_t DOUBLE, provenance_id INT NOT NULL,
                                PRIMARY KEY (year, reporter, partner, hs6));
CREATE TABLE fact_io           (year INT, region_o TEXT, region_d TEXT, ind_o TEXT, ind_d TEXT, kind TEXT, value DOUBLE, provenance_id INT NOT NULL);
CREATE TABLE fact_employment   (year INT, iso3 TEXT, isco_code TEXT, isic_code TEXT, employment DOUBLE, is_modelled BOOLEAN, provenance_id INT NOT NULL);
CREATE TABLE fact_wage         (iso3 TEXT, isco_code TEXT, year INT, value DOUBLE, unit TEXT, provenance_id INT NOT NULL);
CREATE TABLE edge_ownership    (child_lei TEXT, parent_lei TEXT, rel_type TEXT, valid_from DATE, valid_to DATE, provenance_id INT NOT NULL);
CREATE TABLE coverage          (entity_type TEXT, entity_id TEXT, dimension TEXT, year INT, status TEXT, note TEXT);
```

## 5. LOD & tiles

- Tile grid over the seeded geo canvas; a tile = `(lod, tile_x, tile_y, year, layer_set)`.
- Tiles are precomputed JSON, served as static files (CDN-cacheable); dynamic endpoints only for search / inspector / chain trace.
- Initial node/edge budgets per viewport (tunable in Phase 1 benchmarks): L0 ≤ 12 nodes / ≤ 200 edges; L1 ≤ 260 nodes / ≤ 3k edges; L2 ≤ 8k; L3 ≤ 20k; L4 ≤ 50k elements with culling.
- Aggregation rules: trade edges collapse to (reporter, partner) totals below L2 with top-K selection per viewport; IO decomposes sector → ISIC division → product-linked; occupations render at ISCO major or above unless the node is focused.
- Layout is deterministic: country anchors are fixed geo centroids (Natural Earth); industry/occupation clusters use a seeded force layout (seed = hash of node id) so positions are stable across reloads (mission §7).

## 6. API

| Endpoint | Purpose |
|---|---|
| `GET /api/tile?lod=&tx=&ty=&year=&layers=` | precomputed tile JSON (static) |
| `GET /api/search?q=&types=` | autocomplete across country / industry / occupation / product / firm |
| `GET /api/node/{type}/{id}?year=` | inspector payload: value, top flows, provenance records, coverage years, est flags |
| `GET /api/trace?node_type=&node_id=&year=` | chain trace: upstream/downstream paths with cumulative value added (Phase 3) |
| `GET /api/coverage` | coverage matrix (measured / modelled / missing) |
| `GET /api/method` | auto-generated "Method & Sources" data, built from the provenance table |

Chain Trace algorithm sketch (Phase 3): from a commodity/industry/firm node, walk `io_dependency` + `trade_flow` edges backward (inputs) and forward (markets) up to a depth budget; cumulative value added along a path = sum of VA contributions (Leontief-inverse style for depth > 1); every returned edge carries its provenance record, so a trace with an unprovenanced edge fails the test rather than rendering.

## 7. Acceptance hooks (mission §9)

| Check | Implementation |
|---|---|
| World GDP within 2% of published total | `SUM(fact_gdp)` for selected year vs WDI `WLD` / IMF WEO world aggregate (stored as provenance rows) |
| Sector sums match national GDP (2%) | per country: `SUM(fact_sector_va)` vs `fact_gdp`; violations become coverage flags, not silent fixes |
| Trade totals reconcile with Comtrade/BACI | world exports from BACI vs published totals; FOB/CIF tolerance documented (BACI is already CIF→FOB harmonized) |
| Employment within 5% of ILO estimates | `SUM(fact_employment)` vs ILO aggregates; deviations flagged |
| 100% provenance | NOT NULL FK + CI test: zero orphan facts, zero mystery numbers |
| Performance (<3s cold, ≥50fps @ 50k, L0→L3 < 500ms) | tile-size budgets + Playwright/CDP benchmark harness in CI |
| Chain Trace ≥ 90% of top-100 products | test set = top-100 products by trade value; pass = valid path, every edge provenanced |

## 8. Stack decisions (brief defaults; deviations justified)

- **Backend: FastAPI (Python).** The pandas/polars + DuckDB pipeline is Python-native; tile serving is static, the API is thin (search/inspector/trace).
- **Frontend: React + Vite + TypeScript; sigma.js v2** for the graph (mature WebGL rendering, label/collision ecosystem) with a custom edge shader for ribbons and estimated-data styling; Zustand + TanStack Query; D3 for inspector charts. Cosmograph considered (better at extreme node counts) but sigma.js v2 chosen for the label/collision and ecosystem maturity; revisit if the 100k-element budget strains.
- **Layout:** hybrid per brief §7 — geo-anchored countries + seeded force layout within clusters.
- **Storage:** DuckDB warehouse → precomputed JSON tiles → static hosting + thin API.

## 9. Open items for approval

1. **Visual language**: Option A (geo-anchored hybrid, recommended) / B (abstract clusters) / C (radial orbit) — see `visual-language.md`.
2. **EXIOBASE license posture**: v3.9+ is a CC-BY-SA-NC derivative (non-commercial; commercial licenses "in development"). Non-commercial project → use v3.11.2 with attribution + share-alike on derived data. Commercial ambitions → pin v3.8.2 (CC BY-SA 4.0) or wait for the commercial license. **Decision needed.**
3. **Eora2 exclusion**: license blocks web/app use (paid storefront; academic = peer-reviewed papers only, ≤200 raw points, no redistribution). Excluded from MVP; optional paid cross-check later. Confirm.
4. **WIOD**: discontinued (final 2016 release, 2000–2014) — historical reference only. Confirm.
5. **MVP reference year: 2023** (latest year where GDP + trade + IO + labor all overlap; EXIOBASE files exist through 2024 but latest years need provisionality verification). Year slider 1995–2024 with per-layer availability encoded in the coverage view.
6. **MVP country set**: 40–60 countries covering ≥ 90% of world GDP (brief §10), selected by GDP rank with regional balance; list generated in Phase 1 from `fact_gdp`.