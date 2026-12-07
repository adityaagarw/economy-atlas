// Mutable per-frame render state shared between the sigma reducers, the 2D
// overlay canvases and the camera bridge. NOT reactive — React components
// read data through the query hooks; this object only feeds the imperative
// render loop. Mutations are followed by explicit sigma.refresh()/redraws.

import type { L0Tile, L1Tile, L2Tile, Lod, OccTile, RegionCode, WagesTile } from "../types";

export interface L2Layout {
  /** World-space position of each domestic industry node. */
  positions: Map<string, { x: number; y: number }>;
  /** World-space position of each import-source stub (foreign section). */
  stubs: Map<string, { x: number; y: number }>;
  /** World-space center (the country node). */
  center: { x: number; y: number };
  /** Ring radii in world units (domestic ring / stub ring). */
  rIn: number;
  rOut: number;
}

export interface RenderState {
  // LOD cross-fade alphas (L0 continents / L1 countries / L2 industries)
  alpha0: number;
  alpha1: number;
  alpha2: number;

  // camera mirror
  ratio: number;
  time: number; // seconds, drives ambient particles/pulse; frozen when reduced motion
  initialRatio: number;
  zoomFactor: number; // initialRatio / ratio (1 = world fit, >1 = zoomed in)
  width: number;
  height: number;

  // current view
  lod: Lod;
  focusedIso3: string | null;
  selectedId: string | null;

  // filters
  regions: Record<RegionCode, boolean>;
  showEstimates: boolean;
  showTrade: boolean;
  showIO: boolean;
  showOcc: boolean;

  reducedMotion: boolean;
  // hover (Atlas mousemove pick; drives the hover ring + tooltip)
  hoverId: string | null;

  // tile data (synced from query results by <Atlas/>)
  l0: L0Tile | null;
  l1: L1Tile | null;
  l2: L2Tile | null;
  l2Layout: L2Layout | null;
  occ: OccTile | null;
  wages: WagesTile | null;

  // precomputed value scales (max in current tiles)
  maxContinentGdp: number;
  maxCountryGdp: number;
  maxIndustryVa: number;
}

export const rs: RenderState = {
  alpha0: 1,
  alpha1: 0,
  alpha2: 0,

  ratio: 1,
  time: 0,
  initialRatio: 1,
  zoomFactor: 1,
  width: 0,
  height: 0,

  lod: 0,
  focusedIso3: null,
  selectedId: null,

  regions: { NAM: true, SAM: true, EUR: true, AFR: true, ASN: true, OCE: true },
  showEstimates: true,
  showTrade: true,
  showIO: true,
  showOcc: false,

  reducedMotion: false,
  hoverId: null,

  l0: null,
  l1: null,
  l2: null,
  l2Layout: null,
  occ: null,
  wages: null,

  maxContinentGdp: 1,
  maxCountryGdp: 1,
  maxIndustryVa: 1,
};

/** LOD zoom threshold from contract §10: L1 fades in past ~2.2x camera scale. */
export const LOD_ENTER_ZOOM = 2.2;
/** Hysteresis exit so the LOD doesn't flap right at the threshold. */
export const LOD_EXIT_ZOOM = 1.9;

/** Camera ratio used when flying to a country's industry view (L2). */
export const L2_RATIO = 0.09;
/** Camera ratio used when flying to a country from search (L1 detail view). */
export const COUNTRY_VIEW_RATIO = 1 / 2.8;
