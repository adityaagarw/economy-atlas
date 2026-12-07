// Minimap: whole-world orientation at any zoom. Draws the L1 country dots
// (region-colored, sized by GDP) plus a live viewport rectangle; click or
// drag to move the camera. Redraws on camera "updated" events only.
import { useEffect, useRef } from "react";

import { cameraApi } from "../lib/cameraApi";
import { WORLD } from "../lib/geo";
import { useStore } from "../store";
import { regionColor, THEME } from "../palette";
import { rs } from "../lib/renderState";

const W = 200;
const H = 112;
const PAD = 6;

export function Minimap() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef(false);
  const inspectorOpen = useStore((s) => !!s.selectedId);
  const last = useRef<{ x: number; y: number } | null>(null);
  const pxPerWorld = useRef(1);

  useEffect(() => {
    const draw = () => {
      const cv = ref.current;
      const ctx = cv?.getContext("2d");
      if (!cv || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(W * dpr)) {
        cv.width = Math.round(W * dpr);
        cv.height = Math.round(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const sx = (W - PAD * 2) / (WORLD.x1 - WORLD.x0);
      const sy = (H - PAD * 2) / (WORLD.y1 - WORLD.y0);
      const px = (x: number) => PAD + (x - WORLD.x0) * sx;
      const py = (y: number) => PAD + (y - WORLD.y0) * sy;
      const l1 = rs.l1;
      if (l1) {
        const vmax = Math.max(1, ...l1.nodes.map((n) => n.gdp_usd));
        for (const n of l1.nodes) {
          ctx.beginPath();
          ctx.arc(px(n.x), py(n.y), Math.max(1, 3.4 * Math.sqrt(n.gdp_usd / vmax)), 0, Math.PI * 2);
          ctx.fillStyle = regionColor(n.region);
          ctx.globalAlpha = 0.85;
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      const vp = cameraApi.getViewportWorld();
      if (vp) {
        const x0 = Math.max(1, px(vp.x0));
        const y0 = Math.max(1, py(vp.y0));
        const x1 = Math.min(W - 1, px(vp.x1));
        const y1 = Math.min(H - 1, py(vp.y1));
        ctx.strokeStyle = THEME.accent;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
    };
    draw();
    const unsub = cameraApi.subscribe(draw);
    // tiles arrive after mount; the camera never "updates" on a still view,
    // so poll at 4 Hz in addition to camera events.
    const timer = window.setInterval(draw, 250);
    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, []);

  const toWorld = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = ref.current;
    if (!cv) return null;
    const r = cv.getBoundingClientRect();
    return {
      x: WORLD.x0 + ((e.clientX - r.left - PAD) / (W - PAD * 2)) * (WORLD.x1 - WORLD.x0),
      y: WORLD.y0 + ((e.clientY - r.top - PAD) / (H - PAD * 2)) * (WORLD.y1 - WORLD.y0),
    };
  };

  return (
    <div
      className="minimap"
      aria-label="Minimap — drag to navigate"
      style={{ right: inspectorOpen ? 380 : 14 }}
    >
      <canvas
        ref={ref}
        style={{ width: W, height: H }}
        onPointerDown={(e) => {
          drag.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const w = toWorld(e);
          if (!w) return;
          last.current = w;
          const vp = cameraApi.getViewportWorld();
          pxPerWorld.current = vp ? rs.width / Math.max(1, vp.x1 - vp.x0) : 1;
          cameraApi.flyToWorld(w.x, w.y, rs.ratio);
        }}
        onPointerMove={(e) => {
          if (!drag.current || !last.current) return;
          const w = toWorld(e);
          if (!w) return;
          const k = pxPerWorld.current;
          cameraApi.panBy((w.x - last.current.x) * k, (w.y - last.current.y) * k);
          last.current = w;
        }}
        onPointerUp={(e) => {
          drag.current = false;
          last.current = null;
          e.currentTarget.releasePointerCapture(e.pointerId);
        }}
      />
    </div>
  );
}