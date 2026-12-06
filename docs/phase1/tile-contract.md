# Phase 1 Tile Contract (v1) — the shared integration artifact

Status: **FROZEN for Phase 1.** Both the pipeline (`pipeline/`) and the frontend
(`web/`) build against this file. If either side finds an ambiguity, it REPORTS it
(in its final summary) rather than silently deviating. Changes require updating this
file and bumping the version below.

Contract version: **1.0** · Reference year: **2023** · Canonical location: repo-root `tiles/`.

## 0. Global conventions

- **Units:** USD nominal (current US$), unless a field says otherwise (`pop` = persons).
- **Projection:** equirectangular, world box **x ∈ [0, 1000], y ∈ [0, 500]**:
  `x = (lon + 180) / 360 * 1000`, `y = (90 - lat) / 180 * 500`. The pipeline emits both
  `lat/lon` and `x/y`; the frontend maps `x/y` into its camera space.
- **Provenance:** every record that carries a number has a `pid` string resolving to a
  record in `tiles/provenance.json`. No `pid` = the record must not exist (pipeline asserts).
- **Estimates:** `is_estimate: true` + `method` string (how the number was derived/imputed).
  Measured data has `is_estimate: false`. Never mix silently.
- **Determinism:** all JSON emitted with sorted keys, stable ordering (nodes sorted by
  `gdp_usd` desc within a file; edges sorted by `value_usd` desc). Diff-able refreshes.
- **Node sizing (frontend responsibility):** area ∝ value, radius = sqrt(value) scaled —
  square-root scale per `docs/phase0/visual-language.md`. Edge width ∝ sqrt(value).
- **Continent codes:** `NAM SAM EUR AFR ASN OCE` (UN-style 6-continent grouping;
  Antarctica excluded). Mapping table committed at `pipeline/xwalk/continent.tsv`
  (ISO3 → continent) with its source recorded in the manifest.

## 1. Files

```
tiles/manifest.json        run metadata + sources + coverage
tiles/provenance.json      pid → provenance record
tiles/l0.json              continents + inter-continental trade
tiles/l1.json              countries + sector composition + bilateral trade
tiles/l2/<ISO3>.json       one file per MVP country: industries + IO edges
tiles/search-index.json    autocomplete entries (continents + countries)
tiles/checks.json          acceptance-check numbers (brief §9)
```

## 2. `manifest.json`

```ts
{
  pipeline_version: string,          // semver, bump on breaking pipeline changes
  generated_at: string,              // ISO 8601 UTC
  year: 2023,
  projection: "equirectangular-1000x500",
  units: "USD nominal",
  country_count: number,             // MVP set size (40–60)
  gdp_coverage_pct: number,          // MVP GDP / world GDP, must be >= 90
  sources: [{
    source: string,                  // "World Bank" | "CEPII BACI" | "EXIOBASE" | ...
    dataset: string,                 // e.g. "WDI NY.GDP.MKTP.CD", "BACI HS17 v202601"
    version: string,                 // vintage/version string
    vintage_year: number,            // latest data year in the vintage
    url: string,                     // retrieval URL
    license: string,
    retrieved_at: string             // ISO date
  }],
  layout: { centroid_source: string } // URL/description of country-centroid dataset
}
```

## 3. `provenance.json`

```ts
{
  "<pid>": {
    source: string,        // organization
    dataset: string,       // dataset/indicator/table name
    version: string,       // version/vintage used
    year: number,          // data year
    url: string,           // retrieval URL
    license: string,       // license/terms
    derivation: string | null,  // formula/transform if computed, else null
    retrieved_at: string,  // ISO date
    notes?: string         // caveats (provisionality, harmonization, imputation)
  }
}
```

**pid format:** `"<source>:<dataset>:<year>[:<transform>]"` — e.g.
`wdi:NY.GDP.MKTP.CD:2023`, `baci:HS17:2023:pair-export-sum`,
`exio:v3.11.2:2023:tech-coef-io`, `derived:continent-gdp:2023`.
Granularity = per dataset × year × transformation (a record covers all values produced
by that transformation; the tile record additionally carries the raw value).

## 4. `l0.json` — continents

```ts
{
  lod: 0,
  year: 2023,
  nodes: [{
    id: "continent:EUR",        // "continent:<CODE>"
    label: "Europe",
    lat: number, lon: number,   // GDP-weighted centroid of member MVP countries
    x: number, y: number,
    gdp_usd: number,            // sum of member countries
    pop: number,
    hue_key: "NAM"|"SAM"|"EUR"|"AFR"|"ASN"|"OCE",
    pid: string                 // derived: continent aggregation
  }],
  edges: [{
    source: "continent:ASN",    // exporter
    target: "continent:EUR",    // importer
    value_usd: number,          // exports, FOB-equivalent (BACI harmonized)
    year: 2023,
    pid: string,
    is_estimate: false
  }]
}
```

Budget: ≤ 10 nodes, ≤ 60 edges.

## 5. `l1.json` — countries

```ts
{
  lod: 1,
  year: 2023,
  nodes: [{
    id: "country:DEU",          // "country:<ISO3>"
    iso3: "DEU",
    label: "Germany",
    lat: number, lon: number,   // country centroid (layout metadata; source in manifest)
    x: number, y: number,
    region: "NAM"|"SAM"|"EUR"|"AFR"|"ASN"|"OCE",
    gdp_usd: number,
    pop: number,
    hue_key: string,            // = region
    sectors: [{                 // ring segments: top-6 ISIC sections by VA + rest
      code: "C",                // ISIC Rev.4 section letter, or "*" for the rest aggregate
      label: "Manufacturing",   // ISIC section label, or "Other sections"
      va_usd: number,
      share: number,            // va_usd / gdp_usd (sector value added share)
      pid: string
    }],
    pid: string
  }],
  edges: [{
    source: "country:CHN",      // exporter
    target: "country:USA",      // importer
    value_usd: number,          // 2023 exports, all products summed, FOB-harmonized
    year: 2023,
    pid: string,
    is_estimate: false
  }]
}
```

- **All directed pairs** among the MVP set (≤ 60×59 ≈ 3,540 edges). No per-country caps.
- Sector source of truth: EXIOBASE where the country is covered (ISIC sections);
  WDI `NV.*` aggregates as documented fallback (flag `granularity` in provenance notes).
  Sector VAs must sum to ≈ GDP (acceptance check §9.2, ±2%).
- Budget: ≤ 60 nodes, ≤ 4,000 edges.

## 6. `l2/<ISO3>.json` — one country's industries + IO

```ts
{
  lod: 2,
  iso3: "DEU",
  label: "Germany",
  year: 2023,
  granularity: "exiobase" | "wdi_nv_fallback",  // honest coverage flag
  io_available: boolean,                        // false for wdi_nv_fallback countries
  nodes: [{
    id: "industry:DEU:C",        // "industry:<ISO3>:<SECTION>"
    isic_section: "C",
    label: "Manufacturing",
    va_usd: number,
    share: number,               // of country GDP
    pid: string
  }],
  edges: [{
    source: "industry:CHN:C",    // exporter region-industry (or domestic "industry:DEU:C")
    target: "industry:DEU:C",    // importer region-industry
    value_usd: number,           // intermediate flows, USD
    kind: "io_domestic" | "io_import",
    pid: string,
    is_estimate: boolean,
    method?: string
  }]
}
```

- `io_domestic`: within-country section→section (EXIOBASE diagonal blocks), **top 8** by value.
- `io_import`: cross-border imports into each domestic section, **top 3 source sections** per target.
- Countries not covered by EXIOBASE: `granularity: "wdi_nv_fallback"`, nodes from WDI
  `NV.AGR/NV.IND/NV.SRV` (3 segments), `io_available: false`, `edges: []`. Inspector
  shows the honest coverage note. Never fabricate IO for uncovered countries.
- Budget per file: ≤ 25 nodes, ≤ 300 edges.

## 7. `search-index.json`

```ts
[{
  id: "country:DEU" | "continent:EUR",
  type: "country" | "continent",
  label: string,
  aliases: string[],       // common names / ISO2 / ISO3
  iso3?: string,           // countries only
  lat: number, lon: number, x: number, y: number
}]
```

Industries of the focused country are searched client-side from its loaded `l2` tile
(no pipeline entry needed in Phase 1).

## 8. `checks.json` — acceptance numbers (brief §9)

```ts
{
  generated_at: string,
  year: 2023,
  world_gdp_graph_usd: number,     // sum of MVP + RoW as graph implies (document what "graph implies" means)
  world_gdp_wdi_usd: number,       // WDI WLD 2023
  world_gdp_delta_pct: number,     // must be reported; target ±2% for the covered set
  sector_sum_worst: { iso3: string, delta_pct: number },   // §9.2 worst country, target ±2%
  export_total_graph_usd: number,  // sum of l1 trade edges
  export_total_baci_usd: number,   // BACI published world total for 2023 (report source)
  export_reconcile_delta_pct: number,
  provenance_coverage_pct: number, // must be 100.0 — pipeline FAILS otherwise
  budgets: { l0_nodes: number, l0_edges: number, l1_nodes: number, l1_edges: number,
             l2_max_nodes: number, l2_max_edges: number },
  country_count: number,
  gdp_coverage_pct: number,
  exiobase_covered_countries: number,
  notes: string[]                  // provisional years, harmonizations, imputations
}
```

## 9. Palette & theme (frozen from Phase 0, Option A)

Dark theme (default):

| Token | Hex | Use |
|---|---|---|
| `bg` | `#0e1116` | canvas |
| `panel` | `#161b24` | inspector/legend panels |
| `border` | `#2a3140` | panel borders, ring hints |
| `text` | `#e6e9ef` | primary labels |
| `muted` | `#8b96a8` | secondary labels, est. styling |
| `faint` | `#5c6675` | grid, captions |

Region hues (Okabe-Ito brightened for dark theme):

| hue_key | Hex | Region |
|---|---|---|
| `NAM` | `#56B4E9` | North America |
| `SAM` | `#00C892` | South America |
| `EUR` | `#CC79A7` | Europe |
| `AFR` | `#E8D44D` | Africa |
| `ASN` | `#E8703D` | Asia |
| `OCE` | `#E69F00` | Oceania |
| (unknown) | `#8b96a8` | fallback |

Estimated data: dashed edges + `est.` badge + reduced saturation (use `muted`).
L2 industry/section colors: frontend picks a categorical colorblind-safe palette
(final hues validated by simulation in a later phase — see visual-language.md).

## 10. Interaction model (frozen MVP behavior)

- **L0** is the initial view: continents sized by GDP, trade ribbons between them.
- **Wheel/pinch zoom** past threshold (camera scale ≈ 2.2×) fades in **L1**: countries
  at contract `x/y` with sector-ring satellites (top-6 sections arranged around the
  country node, arc angle ∝ share) + bilateral trade edges.
- **Click a country** → fetch `l2/<ISO3>.json`, camera flies to it, industry nodes +
  IO edges render; breadcrumb shows `World / Germany`; **Esc** or Reset returns to L1.
- **Labels**: 2D canvas overlay synced to the camera; collision-avoided (grid
  occupancy); label density adapts to zoom (semantic zoom per visual-language.md).
- **Reset to world** button always returns to L0. **Minimap deferred** (Phase 4).
- Europe overlap at L1 is accepted for MVP (geo anchors only; cluster force-layout is
  a later refinement) — label collision handling keeps it readable.

## 11. MVP country set selection rule

Top **55 countries by WDI GDP 2023** (nominal), asserted to cover **≥ 90%** of world
GDP (`gdp_coverage_pct` in manifest). All G20 members are in the top ~22 by GDP, so
the rule satisfies the G20 guard implicitly; the pipeline asserts coverage and fails
otherwise. EXIOBASE-covered vs fallback split is reported in `checks.json`.

## 12. Fixtures (frontend dev)

Fixtures live at `web/fixtures/tiles/` (committed; marked `"fixture": true` in a
fixture manifest) while the pipeline is being built: 3 continents, ~8 countries,
2 `l2` files (one `exiobase`, one `wdi_nv_fallback`), ≥ 3 provenance records, a
`search-index.json`, and a `checks.json` with plausible placeholder numbers.
`web/scripts/sync-tiles.mjs` copies repo-root `tiles/` → `web/public/tiles/`
(real tiles win; fixtures are the fallback when root `tiles/` is absent). The
`dev` and `build` npm scripts run it first. `web/public/tiles/` itself is gitignored.

## 13. Clarifications (resolved during Phase 1 build — contract unchanged)

1. **Rest-aggregate code**: `"*"`, labeled "Other sections" (§5).
2. **L2 import sources**: foreign section nodes are not local graph nodes; the frontend
   draws them as overlay stubs with thin gray edges, domestic IO as section-colored
   curves (§6, §10).
3. **LOD hysteresis**: L1 enter threshold ≈ 2.2× camera scale, exit 1.9×
   (`web/src/renderState.ts`).
4. **`wdi_nv_fallback` section codes**: `AGR` / `IND` / `SRV` (WDI `NV.*` aggregates),
   3 segments, `io_available: false` (§6).
5. **Sector-sum reconciliation (§9.2)**: where raw sector VAs (EXIOBASE or WDI NV)
   diverge from the WDI GDP identity by more than 0.5%, the pipeline may scale sector
   VAs to GDP with a documented derivation in provenance (`derivation` field);
   `scripts/verify-tiles.mjs` enforces ±2% on the scaled values.