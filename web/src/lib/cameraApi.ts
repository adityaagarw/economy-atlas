// Imperative camera bridge: UI components (search, breadcrumb, reset button,
// keyboard) talk to <Atlas/> through this singleton instead of prop drilling.

export interface CameraApi {
  /** Animated (or instant, under reduced motion) reset to the world view. */
  resetWorld: () => void;
  /** Fly to a world-space point at a target camera ratio. */
  flyToWorld: (x: number, y: number, ratio: number) => void;
  /** Pan by a screen-pixel delta. */
  panBy: (dxPx: number, dyPx: number) => void;
  /** Zoom by a factor around the viewport center (>1 = zoom in). */
  zoomBy: (factor: number) => void;
}

let api: CameraApi | null = null;

export function registerCameraApi(next: CameraApi | null): void {
  api = next;
}

export const cameraApi = {
  resetWorld: () => api?.resetWorld(),
  flyToWorld: (x: number, y: number, ratio: number) => api?.flyToWorld(x, y, ratio),
  panBy: (dxPx: number, dyPx: number) => api?.panBy(dxPx, dyPx),
  zoomBy: (factor: number) => api?.zoomBy(factor),
};
