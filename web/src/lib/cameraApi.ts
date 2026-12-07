// Imperative camera bridge: UI components (search, breadcrumb, reset button,
// keyboard) talk to <Atlas/> through this singleton instead of prop drilling.

export interface CameraApi {
  /** Animated (or instant, under reduced motion) reset to the world view. */
  resetWorld: () => void;
  /** Fly to a world-space point at a target camera ratio. */
  flyToWorld: (x: number, y: number, ratio: number) => void;
  /** Fly to a country node (L1 tile) at the given view ratio. */
  flyToIso3: (iso3: string, ratio: number) => void;
  /** Pan by a screen-pixel delta. */
  panBy: (dxPx: number, dyPx: number) => void;
  /** Zoom by a factor around the viewport center (>1 = zoom in). */
  zoomBy: (factor: number) => void;
  /** Viewport corners in world space (y-down), for minimap + export. */
  getViewportWorld: () => { x0: number; y0: number; x1: number; y1: number } | null;
  /** World point (y-down) to viewport px, or null when off-canvas. */
  project: (x: number, y: number) => { x: number; y: number } | null;
  /** Observe camera updates; returns an unsubscribe function. */
  subscribe: (cb: () => void) => () => void;
}

let api: CameraApi | null = null;

export function registerCameraApi(next: CameraApi | null): void {
  api = next;
}

export const cameraApi = {
  resetWorld: () => api?.resetWorld(),
  flyToWorld: (x: number, y: number, ratio: number) => api?.flyToWorld(x, y, ratio),
  flyToIso3: (iso3: string, ratio: number) => api?.flyToIso3(iso3, ratio),
  panBy: (dxPx: number, dyPx: number) => api?.panBy(dxPx, dyPx),
  zoomBy: (factor: number) => api?.zoomBy(factor),
  getViewportWorld: () => api?.getViewportWorld() ?? null,
  project: (x: number, y: number) => api?.project(x, y) ?? null,
  subscribe: (cb: () => void) => api?.subscribe(cb) ?? (() => {}),
};
