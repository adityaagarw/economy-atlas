// Palette & theme — frozen from tile-contract.md §9 (Option A, dark theme).
// Region hues: Okabe-Ito brightened for dark theme. Fallback: muted.

import type { RegionCode } from "./types";

export const THEME = {
  bg: "#070a12",
  panel: "#101623",
  border: "#232c3d",
  text: "#eef2f8",
  muted: "#93a0b4",
  faint: "#5a6577",
  accent: "#7aa2ff",
} as const;

export const REGION_CODES: RegionCode[] = ["NAM", "SAM", "EUR", "AFR", "ASN", "OCE"];

export const REGION_COLORS: Record<RegionCode, string> = {
  NAM: "#56B4E9",
  SAM: "#00C892",
  EUR: "#CC79A7",
  AFR: "#E8D44D",
  ASN: "#E8703D",
  OCE: "#E69F00",
};

export const REGION_LABELS: Record<RegionCode, string> = {
  NAM: "North America",
  SAM: "South America",
  EUR: "Europe",
  AFR: "Africa",
  ASN: "Asia",
  OCE: "Oceania",
};

export const FALLBACK_COLOR = THEME.muted;

export function regionColor(key: string | null | undefined): string {
  if (key && key in REGION_COLORS) return REGION_COLORS[key as RegionCode];
  return FALLBACK_COLOR;
}

// ---- ISIC section colors (frontend categorical palette, contract §9) ---------
// Colorblind-safe base (Okabe-Ito, brightened for dark theme), assigned
// deterministically by section letter so a section keeps its color across
// countries. "*" (rest aggregate) is always muted.

const SECTION_PALETTE = [
  "#56B4E9", // sky blue
  "#E69F00", // orange
  "#00C892", // bluish green
  "#CC79A7", // reddish purple
  "#E8D44D", // yellow
  "#E8703D", // vermillion
  "#9A8CFF", // lavender (7th categorical slot)
  "#6FD3C7", // teal (8th categorical slot)
];

const FALLBACK_SECTION_COLORS: Record<string, string> = {
  AGR: "#00C892", // WDI NV.AGR — agriculture
  IND: "#E69F00", // WDI NV.IND — industry
  SRV: "#56B4E9", // WDI NV.SRV — services
};

export function sectionColor(code: string): string {
  if (code === "*") return THEME.muted;
  if (FALLBACK_SECTION_COLORS[code]) return FALLBACK_SECTION_COLORS[code];
  const letter = code.charCodeAt(0) - 65; // "A" -> 0
  if (letter >= 0 && letter < 26) return SECTION_PALETTE[letter % SECTION_PALETTE.length];
  return FALLBACK_COLOR;
}

export const ISIC_SECTION_LABELS: Record<string, string> = {
  A: "Agriculture, forestry & fishing",
  B: "Mining & quarrying",
  C: "Manufacturing",
  D: "Electricity, gas & water",
  E: "Water supply, sewerage & waste",
  F: "Construction",
  G: "Wholesale & retail trade",
  H: "Transport & storage",
  I: "Accommodation & food services",
  J: "Finance & insurance",
  K: "Real estate",
  L: "Professional, scientific & technical",
  M: "Administrative & support services",
  N: "Public admin, defence & social insurance",
  O: "Education",
  P: "Human health & social work",
  Q: "Arts, entertainment & recreation",
  R: "Other service activities",
  S: "Repair & personal services",
  T: "Activities of households",
  U: "Extra-territorial organisations",
  AGR: "Agriculture (WDI NV.AGR)",
  IND: "Industry (WDI NV.IND)",
  SRV: "Services (WDI NV.SRV)",
  "*": "Other sections",
};

// ---- ISCO-08 major-group colors (phase 2 labor contract) --------------------
// Okabe-Ito + Tol brights brightened for dark theme; consecutive majors get
// maximally distinct hues. Fallback: muted.
const OCC_COLORS: Record<string, string> = {
  "0": "#BB77EE", // armed forces (ISCO major 0)
  "1": "#E69F00",
  "2": "#56B4E9",
  "3": "#009E73",
  "4": "#CC79A7",
  "5": "#F0E442",
  "6": "#0072B2",
  "7": "#D55E00",
  "8": "#BBBBBB",
  "9": "#AA3377",
};

export function occColor(code: string): string {
  return OCC_COLORS[code] ?? FALLBACK_COLOR;
}
