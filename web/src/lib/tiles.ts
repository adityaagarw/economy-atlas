// Tile fetching (contract §1): static JSON under ${BASE_URL}tiles/.
// TanStack Query caches per lod / iso3; a 404 is NOT retried (honest empty
// state), transient network errors retry once.

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type {
  Checks,
  L0Tile,
  L1Tile,
  L2Tile,
  Manifest,
  OccTile,
  ProvenanceTable,
  SearchEntry,
  WagesTile,
} from "../types";

const base = import.meta.env.BASE_URL; // always ends with "/"

export function tileUrl(rel: string): string {
  return `${base}tiles/${rel}`;
}

interface TileError extends Error {
  status?: number;
}

async function fetchTile<T>(rel: string): Promise<T> {
  const res = await fetch(tileUrl(rel));
  if (!res.ok) {
    const err = new Error(`Tile request failed: tiles/${rel} (HTTP ${res.status})`) as TileError;
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

const retryPolicy = (failureCount: number, error: unknown): boolean =>
  (error as TileError | undefined)?.status !== 404 && failureCount < 1;

function useTileQuery<T>(queryKey: string[], rel: string, enabled = true): UseQueryResult<T> {
  return useQuery<T>({
    queryKey,
    queryFn: () => fetchTile<T>(rel),
    enabled,
    staleTime: Infinity,
    retry: retryPolicy,
  });
}

export const useManifest = () => useTileQuery<Manifest>(["manifest"], "manifest.json");
export const useProvenance = () =>
  useTileQuery<ProvenanceTable>(["provenance"], "provenance.json");
export const useL0 = () => useTileQuery<L0Tile>(["l0"], "l0.json");
export const useL1 = () => useTileQuery<L1Tile>(["l1"], "l1.json");
export const useSearchIndex = () =>
  useTileQuery<SearchEntry[]>(["search-index"], "search-index.json");
export const useChecks = () => useTileQuery<Checks>(["checks"], "checks.json");
export const useOcc = () => useTileQuery<OccTile>(["occ"], "occ.json");
export const useWages = () => useTileQuery<WagesTile>(["wages"], "wages.json");
export const useL2 = (iso3: string | null) =>
  useTileQuery<L2Tile>(["l2", iso3 ?? ""], `l2/${iso3}.json`, !!iso3);
