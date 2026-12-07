// Snapshot + subgraph export. PNG/SVG mirror exactly what the canvases show
// (composited / re-drawn from the same render state); CSV/GeoJSON cover the
// nodes + edges currently inside the viewport. Exports add no numbers: every
// value originates from a tile that already carries provenance.
import { regionColor, sectionColor, THEME } from "../palette";
import { cameraApi } from "./cameraApi";
import { clamp } from "./format";
import { rs } from "./renderState";

interface VisNode {
  id: string;
  label: string;
  kind: "continent" | "country" | "industry";
  x: number; // viewport px
  y: number;
  r: number; // viewport px
  color: string;
  alpha: number;
  value: number;
  lon?: number;
  lat?: number;
}

function stageCanvases(): [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement] | null {
  const cont = document.querySelector(".atlas-stage");
  if (!cont) return null;
  const overlays = [...cont.querySelectorAll("canvas.atlas-overlay")] as HTMLCanvasElement[];
  // sigma layers its own canvases (edges/nodes/labels/...); only the node
  // canvas draws graph nodes — everything else we paint on our two overlays.
  const nodes = cont.querySelector("canvas.sigma-nodes");
  if (overlays.length < 2 || !nodes) return null;
  return [overlays[0], nodes as HTMLCanvasElement, overlays[overlays.length - 1]];
}

function visibleNodes(): VisNode[] {
  const out: VisNode[] = [];
  const project = (x: number, y: number) => cameraApi.project(x, y);
  if (rs.l0 && rs.alpha0 > 0.02)
    for (const n of rs.l0.nodes) {
      const p = project(n.x, n.y);
      if (!p) continue;
      const s = clamp(46 * Math.sqrt(n.gdp_usd / rs.maxContinentGdp), 16, 46);
      out.push({
        id: n.id,
        label: n.label,
        kind: "continent",
        x: p.x,
        y: p.y,
        r: s / Math.sqrt(rs.ratio),
        color: regionColor(n.hue_key),
        alpha: rs.alpha0,
        value: n.gdp_usd,
        lon: n.lon,
        lat: n.lat,
      });
    }
  if (rs.l1 && rs.alpha1 > 0.02)
    for (const n of rs.l1.nodes) {
      const p = project(n.x, n.y);
      if (!p) continue;
      const focused = rs.focusedIso3 === n.iso3;
      const s =
        clamp(17 * Math.sqrt(n.gdp_usd / rs.maxCountryGdp), 5.5, 17) * (focused ? 0.45 : 1);
      out.push({
        id: n.id,
        label: n.label,
        kind: "country",
        x: p.x,
        y: p.y,
        r: s / Math.sqrt(rs.ratio),
        color: regionColor(n.region),
        alpha: rs.alpha1,
        value: n.gdp_usd,
        lon: n.lon,
        lat: n.lat,
      });
    }
  if (rs.l2 && rs.alpha2 > 0.02 && rs.l2Layout)
    for (const n of rs.l2.nodes) {
      const p0 = rs.l2Layout.positions.get(n.id);
      if (!p0) continue;
      const p = project(p0.x, p0.y);
      if (!p) continue;
      const s = clamp(6.6 * Math.sqrt(n.va_usd / rs.maxIndustryVa), 2.2, 6.6);
      out.push({
        id: n.id,
        label: n.label,
        kind: "industry",
        x: p.x,
        y: p.y,
        r: s / Math.sqrt(rs.ratio),
        color: sectionColor(n.isic_section),
        alpha: rs.alpha2,
        value: n.va_usd,
      });
    }
  return out;
}

function download(name: string, blob: Blob): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function exportPNG(): void {
  const cvs = stageCanvases();
  if (!cvs) return;
  const [under, nodes, over] = cvs;
  const out = document.createElement("canvas");
  out.width = under.width;
  out.height = under.height;
  const ctx = out.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(under, 0, 0);
  ctx.drawImage(nodes, 0, 0);
  ctx.drawImage(over, 0, 0);
  out.toBlob((b) => b && download("economy-atlas.png", b), "image/png");
}

export function exportSVG(): void {
  const nodes = visibleNodes();
  if (!nodes.length) return;
  const pos = new Map(nodes.map((n) => [n.id, n]));
  const edges: { d: string; color: string; w: number; a: number }[] = [];
  const addEdges = (
    tile: { edges: { source: string; target: string; value_usd: number }[] } | null,
    colorOf: (s: string) => string,
    bow: number,
    maxW: number,
    alpha: number,
  ) => {
    if (!tile || alpha <= 0.02) return;
    const vmax = Math.max(1, ...tile.edges.map((e) => e.value_usd));
    for (const e of tile.edges) {
      const s = pos.get(e.source);
      const t = pos.get(e.target);
      if (!s || !t) continue;
      const mx = (s.x + t.x) / 2;
      const my = (s.y + t.y) / 2;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const cx = mx - dy * bow;
      const cy = my + dx * bow;
      const w = Math.max(0.6, maxW * Math.sqrt(e.value_usd / vmax));
      edges.push({
        d: `M${s.x.toFixed(1)},${s.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${t.x.toFixed(1)},${t.y.toFixed(1)}`,
        color: colorOf(e.source),
        w,
        a: 0.55 * alpha,
      });
    }
  };
  const idOf = (s: string) => s;
  addEdges(rs.l0, (s) => regionColor(rs.l0?.nodes.find((n) => n.id === idOf(s))?.hue_key), 0.16, 11, rs.alpha0);
  addEdges(
    rs.l1,
    (s) => regionColor(rs.l1?.nodes.find((n) => n.id === idOf(s))?.region),
    0.13,
    4.6,
    rs.alpha1,
  );
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${rs.width}" height="${rs.height}" viewBox="0 0 ${rs.width} ${rs.height}">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="${THEME.bg}"/>`);
  parts.push(
    `<g fill="none" stroke-linecap="round">${edges
      .map((e) => `<path d="${e.d}" stroke="${e.color}" stroke-width="${e.w.toFixed(2)}" opacity="${e.a.toFixed(2)}"/>`)
      .join("")}</g>`,
  );
  parts.push(
    nodes
      .map(
        (n) =>
          `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r.toFixed(1)}" fill="${n.color}" fill-opacity="${n.alpha.toFixed(2)}"/>`,
      )
      .join(""),
  );
  parts.push(
    nodes
      .filter((n) => n.kind !== "continent")
      .map(
        (n) =>
          `<text x="${n.x.toFixed(1)}" y="${(n.y + n.r + 12).toFixed(1)}" fill="${THEME.text}" font-family="Inter,system-ui,sans-serif" font-size="11" text-anchor="middle">${esc(n.label)}</text>`,
      )
      .join(""),
  );
  parts.push("</svg>");
  download("economy-atlas.svg", new Blob([parts.join("\n")], { type: "image/svg+xml" }));
}

export function exportCSV(): void {
  const rows = ["id,label,kind,lon,lat,value_usd"];
  for (const n of visibleNodes())
    rows.push(
      [n.id, `"${n.label.replace(/"/g, '""')}"`, n.kind, n.lon ?? "", n.lat ?? "", n.value].join(","),
    );
  download("economy-atlas-visible.csv", new Blob([rows.join("\n")], { type: "text/csv" }));
}

export function exportGeoJSON(): void {
  const nodes = visibleNodes();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const features: object[] = [];
  for (const n of nodes) {
    if (n.lon === undefined || n.lat === undefined) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [n.lon, n.lat] },
      properties: { id: n.id, label: n.label, kind: n.kind, value_usd: n.value },
    });
  }
  const addLines = (tile: { edges: { source: string; target: string; value_usd: number }[] } | null) => {
    if (!tile) return;
    for (const e of tile.edges) {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (!s || !t || s.lon === undefined || t.lon === undefined) continue;
      features.push({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [s.lon, s.lat],
            [t.lon, t.lat],
          ],
        },
        properties: { kind: "edge", source: e.source, target: e.target, value_usd: e.value_usd },
      });
    }
  };
  addLines(rs.l1);
  addLines(rs.l0);
  download(
    "economy-atlas-visible.geojson",
    new Blob([JSON.stringify({ type: "FeatureCollection", features }, null, 1)], {
      type: "application/geo+json",
    }),
  );
}
