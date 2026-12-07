// Contract types — mirror docs/phase1/tile-contract.md v1.0 exactly.
// Field names/shapes here MUST stay in sync with the frozen contract.

export type RegionCode = "NAM" | "SAM" | "EUR" | "AFR" | "ASN" | "OCE";
export type Lod = 0 | 1 | 2;

export interface ProvenanceRecord {
  source: string;
  dataset: string;
  version: string;
  year: number;
  url: string;
  license: string;
  derivation: string | null;
  retrieved_at: string;
  notes?: string;
}
export type ProvenanceTable = Record<string, ProvenanceRecord>;

// ---- occ.json (phase 2 labor contract v1.0) ---------------------------------
export interface OccDefinition {
  id: string;
  code: string;
  label: string;
  pid: string;
}
export interface OccShare {
  occ_id: string;
  persons: number;
  pid: string;
  is_estimate?: boolean;
}
export interface OccCountryEntry {
  iso3: string;
  total_persons: number;
  pid: string;
  by_occ: OccShare[];
  coverage: "ilo" | "derived";
}
export interface LaborSupplyEdge {
  source: string;
  target: string;
  persons: number;
  year: number;
  pid: string;
  is_estimate: boolean;
}
export interface OccTile {
  year: number;
  occupations: OccDefinition[];
  countries: OccCountryEntry[];
  labor_supply: LaborSupplyEdge[];
}

// ---- wages.json (phase 2 labor contract; optional tile) ---------------------
export interface WageShare {
  occ_id: string;
  monthly_lcu: number | null;
  monthly_usd_ppp: number | null;
  pid: string;
}
export interface WageCountryEntry {
  iso3: string;
  year: number;
  total?: number;
  by_occ: WageShare[];
}
export interface WagesTile {
  year: number;
  countries: WageCountryEntry[];
}

// ---- l0.json (§4) -----------------------------------------------------------
export interface ContinentNode {
  id: string; // "continent:<CODE>"
  label: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  gdp_usd: number;
  pop: number;
  hue_key: RegionCode;
  pid: string;
}
export interface TradeEdge {
  source: string; // exporter
  target: string; // importer
  value_usd: number;
  year: number;
  pid: string;
  is_estimate: boolean;
  method?: string;
}
export interface L0Tile {
  lod: 0;
  year: number;
  nodes: ContinentNode[];
  edges: TradeEdge[];
}

// ---- l1.json (§5) -----------------------------------------------------------
export interface SectorShare {
  code: string; // ISIC Rev.4 section letter, or "*" for the rest aggregate
  label: string;
  va_usd: number;
  share: number; // va_usd / gdp_usd
  pid: string;
}
export interface CountryNode {
  id: string; // "country:<ISO3>"
  iso3: string;
  label: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  region: RegionCode;
  gdp_usd: number;
  pop: number;
  hue_key: string; // = region
  sectors: SectorShare[];
  pid: string;
}
export interface L1Tile {
  lod: 1;
  year: number;
  nodes: CountryNode[];
  edges: TradeEdge[];
}

// ---- l2/<ISO3>.json (§6) ----------------------------------------------------
export interface IndustryNode {
  id: string; // "industry:<ISO3>:<SECTION>"
  isic_section: string;
  label: string;
  va_usd: number;
  share: number; // of country GDP
  pid: string;
}
export type IOEdgeKind = "io_domestic" | "io_import";
export interface IOEdge {
  source: string;
  target: string;
  value_usd: number;
  kind: IOEdgeKind;
  pid: string;
  is_estimate: boolean;
  method?: string;
}
export interface L2Tile {
  lod: 2;
  iso3: string;
  label: string;
  year: number;
  granularity: "exiobase" | "wdi_nv_fallback";
  io_available: boolean;
  nodes: IndustryNode[];
  edges: IOEdge[];
}

// ---- search-index.json (§7) --------------------------------------------------
export interface SearchEntry {
  id: string; // "country:<ISO3>" | "continent:<CODE>"
  type: "country" | "continent";
  label: string;
  aliases: string[];
  iso3?: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
}

// ---- manifest.json (§2) ------------------------------------------------------
export interface ManifestSource {
  source: string;
  dataset: string;
  version: string;
  vintage_year: number;
  url: string;
  license: string;
  retrieved_at: string;
}
export interface Manifest {
  pipeline_version: string;
  generated_at: string;
  year: number;
  projection: string;
  units: string;
  country_count: number;
  gdp_coverage_pct: number;
  sources: ManifestSource[];
  layout: { centroid_source: string };
  fixture?: boolean;
}

// ---- checks.json (§8) --------------------------------------------------------
export interface Checks {
  generated_at: string;
  year: number;
  world_gdp_graph_usd: number;
  world_gdp_wdi_usd: number;
  world_gdp_delta_pct: number;
  sector_sum_worst: { iso3: string; delta_pct: number };
  export_total_graph_usd: number;
  export_total_baci_usd: number;
  export_reconcile_delta_pct: number;
  provenance_coverage_pct: number;
  budgets: {
    l0_nodes: number;
    l0_edges: number;
    l1_nodes: number;
    l1_edges: number;
    l2_max_nodes: number;
    l2_max_edges: number;
  };
  country_count: number;
  gdp_coverage_pct: number;
  exiobase_covered_countries: number;
  notes: string[];
  fixture?: boolean;
  // phase 2 labor contract (optional until the labor layer ships)
  employment_total_persons?: number;
  ilo_published_total_persons?: number;
  employment_delta_pct?: number;
  occ_coverage_countries?: number;
  occ_missing_countries?: string[];
}
