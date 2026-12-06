// Geo/camera math. The contract projection is equirectangular, world box
// x ∈ [0, 1000], y ∈ [0, 500] (tile-contract §0). Sigma normalizes the graph
// (fixed via setCustomBBox) into framed space: framed = 0.5 + (world - c) / R
// with c = (500, 250) and R = max extent = 1000.

import type Sigma from "sigma";

export const WORLD = { x0: 0, x1: 1000, y0: 0, y1: 500 } as const;
const CX = (WORLD.x0 + WORLD.x1) / 2; // 500
const CY = (WORLD.y0 + WORLD.y1) / 2; // 250
const NORM = Math.max(WORLD.x1 - WORLD.x0, WORLD.y1 - WORLD.y0); // 1000

/** World-space point -> sigma framed space (matches createNormalizationFunction). */
export function framedFromWorld(x: number, y: number): { x: number; y: number } {
  return { x: 0.5 + (x - CX) / NORM, y: 0.5 + (y - CY) / NORM };
}

/**
 * World y -> sigma graph y. Sigma's framed space is y-UP (its
 * framedGraphToViewport multiplies by 1 - y), while tile/world y is
 * y-DOWN (y = 0 at the north pole). Every world point entering sigma
 * (node attributes, camera state) must go through here; the overlay does
 * the same so ribbons/rings/labels stay glued to the nodes.
 */
export function graphY(worldY: number): number {
  return WORLD.y1 - worldY;
}

/** Screen pixels per world unit at a given camera ratio (measured, not guessed). */
export function pxPerWorldUnit(sigma: Sigma, ratio: number): number {
  const state = { x: 0.5, y: 0.5, angle: 0, ratio };
  const a = sigma.graphToViewport({ x: WORLD.x0, y: CY }, { cameraState: state });
  const b = sigma.graphToViewport({ x: WORLD.x0 + 100, y: CY }, { cameraState: state });
  return (b.x - a.x) / 100;
}
