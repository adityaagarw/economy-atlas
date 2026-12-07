// Global app state (zustand). Camera state deliberately lives outside the
// store (too chatty); only LOD/selection/filters/motion live here.

import { create } from "zustand";
import type { Lod, RegionCode } from "./types";
import { REGION_CODES } from "./palette";

export interface Filters {
  regions: Record<RegionCode, boolean>;
  showEstimates: boolean;
  showTrade: boolean;
  showIO: boolean;
  showOcc: boolean;
}

const allRegionsOn = (): Record<RegionCode, boolean> =>
  Object.fromEntries(REGION_CODES.map((r) => [r, true])) as Record<RegionCode, boolean>;

interface AtlasStore {
  lod: Lod;
  focusedIso3: string | null;
  selectedId: string | null;
  filters: Filters;
  reducedMotion: boolean;

  setLod: (lod: Lod) => void;
  setFocused: (iso3: string | null) => void;
  select: (id: string | null) => void;
  toggleRegion: (region: RegionCode) => void;
  setFilters: (patch: Partial<Omit<Filters, "regions">>) => void;
  setReducedMotion: (v: boolean) => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export const useStore = create<AtlasStore>((set) => ({
  lod: 0,
  focusedIso3: null,
  selectedId: null,
  filters: { regions: allRegionsOn(), showEstimates: true, showTrade: true, showIO: true, showOcc: false },
  reducedMotion: prefersReducedMotion(),

  setLod: (lod) => set({ lod }),
  setFocused: (iso3) => set({ focusedIso3: iso3 }),
  select: (id) => set({ selectedId: id }),
  toggleRegion: (region) =>
    set((s) => ({
      filters: {
        ...s.filters,
        regions: { ...s.filters.regions, [region]: !s.filters.regions[region] },
      },
    })),
  setFilters: (patch) => set((s) => ({ filters: { ...s.filters, ...patch } })),
  setReducedMotion: (v) => set({ reducedMotion: v }),
}));

/** True when the OS prefers reduced motion (used for the initial toggle state). */
export { prefersReducedMotion };
