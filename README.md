# Economy Atlas

An interactive, zoomable map of the world economy: countries, industries, trade and
input-output flows — every number traceable to a provenance record.

**Status:** Phase 2 complete — labor layer deployed 2026-12-07 — https://adityaagarw.github.io/economy-atlas/
(55 countries, 94.3% of world GDP; 6 continents; WDI + BACI + EXIOBASE v3.11.2, year 2023).
Labor: ILOSTAT DF_EMP_TEMP_SEX_OCU_NB_A (2025, 37 countries) + occupation×industry
cross-tab `labor_supply` edges + monthly earnings (44 countries); ISCO ring at L1,
stubs + supply ribbons at L2, coverage view; employment vs ILO modelled headline
−9.6% (flagged: definition/method gap between series, contract requires flag not fail).
Phase 0 approved 2026-12-07 (visual language: Option A geo-anchored hybrid).

## Layout

| Path | Contents |
|---|---|
| `docs/phase0/` | Data audit, ontology/schema proposal, visual-language options + mockups (approved) |
| `docs/phase1/tile-contract.md` | **The shared contract**: tile JSON shapes, palette, budgets, provenance model |
| `pipeline/` | Data pipeline (Python + DuckDB): WDI + BACI + EXIOBASE adapters → tiles. Owned by data workstream |
| `web/` | Frontend (Vite + React + TS + sigma.js v2), option-A renderer. Owned by frontend workstream |
| `tiles/` | Generated, committed, versioned tile bundle (canonical output of the pipeline) |

## Hard rules (project non-negotiables)

1. No number renders without a provenance record (`pid` → `tiles/provenance.json`).
2. Estimates are dashed + badged + method-documented; never silently mixed with measured.
3. Every phase ships a working, demoable app.

## Dev

- Pipeline: see `pipeline/README.md` (one-command idempotent refresh).
- Frontend: `cd web && npm install && npm run dev` (renders fixture tiles until real
  tiles exist; `npm run build` syncs `../tiles` → `web/public/tiles`).

## Refresh & deploy

- Data: `py pipeline/run.py` — idempotent; writes canonical `tiles/`, runs the contract
  validator, and promotes to `web/public/tiles/` only on PASS (`pipeline/README.md`).
- App: `cd web && npm run build` (copies `public/`, incl. promoted tiles, into `dist/`).
- Pages: the `pages` branch holds the built site (served at repo root `/`). Redeploy:
  rebuild, then push `web/dist` to that branch, e.g.
  `git worktree add -b deploy-tmp /tmp/p HEAD && cd /tmp/p && git rm -rq . && cp -r <repo>/web/dist/. . && git add -A && git commit -m deploy && git push -f origin HEAD:pages`.
- Contract gate (run any time): `node scripts/verify-tiles.mjs web/public/tiles`.