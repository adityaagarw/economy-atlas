# Economy Atlas

An interactive, zoomable map of the world economy: countries, industries, trade and
input-output flows — every number traceable to a provenance record.

**Status:** Phase 1 (MVP) in build. Phase 0 approved 2026-12-07 (visual language:
Option A geo-anchored hybrid; EXIOBASE non-commercial posture; scope approved).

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