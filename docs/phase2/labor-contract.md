# Phase 2 — Labor layer tile contract v1.0

Companion to `docs/phase1/tile-contract.md`. Same rules: every number resolves to a
`pid` in `provenance.json`; estimates carry `is_estimate: true` + method; honest
empties beat fabrications. Reference year: latest ILOSTAT final year with data
(record the actual year per series; do not force 2023).

## Files (canonical `tiles/`, promoted like Phase 1)

### `occ.json` — occupation overlay
```ts
{
  year: number,                       // latest common ILOSTAT employment year
  occupations: [                      // ISCO-08 major groups (10: codes 0-9, 0 = armed forces)
    { id: "occ:1", code: "1", label: "Managers", pid: string }
  ],
  countries: [                        // MVP country set (subset of l1), ordered by GDP
    {
      iso3: string,
      total_persons: number,          // total employment, ILOSTAT
      pid: string,
      by_occ: [                       // employment by ISCO major group
        { occ_id: "occ:3", persons: number, pid: string, is_estimate?: true }
      ],
      coverage: "ilo" | "derived",    // derived = shares imputed, see edges
    }
  ],
  labor_supply: [                     // occupation -> domestic industry employment
    {
      source: "occ:5",                // ISCO major
      target: "industry:DEU:C",       // l2 industry node id (ISIC section level)
      persons: number,
      year: number,
      pid: string,
      is_estimate: boolean            // true whenever the split is imputed, not survey
    }
  ]
}
```
- `by_occ` sums must reconcile to `total_persons` within 1% (residual into the
  largest group if the source leaves one, recorded in the pid derivation).
- If ILOSTAT publishes occupation x industry employment directly, `labor_supply`
  edges are measured (`is_estimate: false`). If not, derive by applying a global
  occupation-share matrix (source: the broadest measured cross-tab ILOSTAT offers,
  recorded per matrix in provenance) to each country's section-level employment;
  every such edge is `is_estimate: true` and the method is named in the pid.
- Countries without any ILOSTAT occupation data: omit from `countries`
  (coverage view shows them as missing — never impute silently).

### `wages.json` — optional, only if a real wage series exists
Per-country gross earnings by ISCO major group, monthly, local currency + USD PPP.
Absent file = honest empty; the UI says "no wage data for this series".

### `checks.json` extension
Add: `employment_total_persons`, `ilo_published_total_persons` (ILO modelled
estimates / ILOSTAT headline for the same year+scope), `employment_delta_pct`
(target within 5%, flag deviations), `occ_coverage_countries`, `occ_missing_countries`
(list of MVP countries absent from occ.json).

## Rendering contract (frontend consumes)
- Occupation overlay is a side layer, toggleable at any lod >= 1 (default off).
- Visual: ring of ISCO-major arcs around the country node (outside the sector
  ring), arc sweep proportional to share of national employment, thickness
  constant, hue from the occupation palette (colorblind-safe), `is_estimate` arcs
  drawn dashed. Hover tooltip: occupation label, persons (formatted), pid.
- `labor_supply` edges render only inside the L2 industry view (occupation stubs
  around the country ring, arcs to the industry nodes they feed).
- Coverage view (Phase 2 deliverable): table of MVP country x occupation
  availability (measured / derived / missing), built from `occ.json` + checks.

## Validation
`scripts/verify-tiles.mjs` gains an optional labor pass when `tiles/occ.json`
exists: pid resolution for every persons number, by_occ sum reconciliation,
labor_supply target ids exist in l2 tiles, checks block matches recomputation.
Run as `node scripts/verify-tiles.mjs <dir>` unchanged (auto-detect).