// 2D canvas overlay renderer — the "ribbons/rings/labels" layer.
//
// Renderer decision (documented in the final summary): sigma v2 stays the node
// renderer (WebGL), but trade ribbons, sector rings, IO edges, import stubs and
// ALL labels are drawn on two 2D overlay canvases stacked around sigma's
// canvas — below it (ribbons/rings/IO) and above it (labels). Rationale:
// sigma v2 edges are straight, undashed, single-width lines; the contract
// needs curved ribbons (width ∝ √value), dashed estimated edges, donut sector
// rings and collision-avoided semantic-zoom labels. The overlay is synced to
// the sigma camera via sigma.graphToViewport()/scaleSize() every redraw.

import type Sigma from "sigma";
import { sectionColor, THEME, regionColor, occColor } from "../palette";
import type { RegionCode } from "../types";
import { clamp, hexToRgba } from "./format";
import { graphY, WORLD } from "./geo";
import { LOD_ENTER_ZOOM, type RenderState } from "./renderState";
import { formatUsd } from "./format";

type Pt = { x: number; y: number };

// ---------------------------------------------------------------------------
// shared helpers
// ---------------------------------------------------------------------------

function nodeScreenRadius(sigma: Sigma, id: string): number {
  const dd = sigma.getNodeDisplayData(id);
  if (!dd || dd.hidden) return 0;
  return sigma.scaleSize(dd.size);
}

function regionAlpha(rs: RenderState, region: RegionCode | string): number {
  return rs.regions[region as RegionCode] === false ? 0.12 : 1;
}

type CurveLike = Pick<CanvasRenderingContext2D, "moveTo" | "quadraticCurveTo">;
/** Quadratic-curve ribbon path between two screen points (consistent bow side). */
function ribbonPath(ctx: CurveLike, p1: Pt, p2: Pt, bow: number): boolean {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return false;
  const off = Math.min(56, dist * bow);
  const cx = (p1.x + p2.x) / 2 - (dy / dist) * off;
  const cy = (p1.y + p2.y) / 2 + (dx / dist) * off;
  ctx.moveTo(p1.x, p1.y);
  ctx.quadraticCurveTo(cx, cy, p2.x, p2.y);
  return true;
}

function offScreen(p: Pt, w: number, h: number, margin: number): boolean {
  return p.x < -margin || p.x > w + margin || p.y < -margin || p.y > h + margin;
}

// ---------------------------------------------------------------------------
// UNDER layer: graticule, trade ribbons, sector rings, IO edges, stubs
// ---------------------------------------------------------------------------

function drawGraticule(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  // Faint atlas texture at L0; slightly stronger once countries/industries
  // carry the view so deep zooms never read as empty black space.
  const gA = rs.alpha0 > 0.02 ? 1 : 0.6 * Math.max(rs.alpha1, rs.alpha2);
  if (gA <= 0.02) return;
  ctx.save();
  ctx.lineWidth = 1;
  ctx.setLineDash([1, 4]);
  // meridians every 30° (12 across the world box), parallels every 30°.
  for (let i = 0; i <= 12; i++) {
    const x = WORLD.x0 + ((WORLD.x1 - WORLD.x0) * i) / 12;
    const a = sigma.graphToViewport({ x, y: graphY(WORLD.y0) });
    const b = sigma.graphToViewport({ x, y: graphY(WORLD.y1) });
    ctx.strokeStyle = hexToRgba(THEME.faint, (i === 6 ? 0.3 : 0.15) * gA);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  for (let i = 0; i <= 6; i++) {
    const y = WORLD.y0 + ((WORLD.y1 - WORLD.y0) * i) / 6;
    const a = sigma.graphToViewport({ x: WORLD.x0, y: graphY(y) });
    const b = sigma.graphToViewport({ x: WORLD.x1, y: graphY(y) });
    ctx.strokeStyle = hexToRgba(THEME.faint, (i === 3 ? 0.3 : 0.15) * gA);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

interface RibbonOpts {
  maxW: number;
  vmax: number;
  alpha: number;
  bow: number;
  glow: boolean;
  /** Drop measured edges below this fraction of vmax (visual LOD aggregation). */
  minFrac: number;
  /** Fade chords longer than this many px (L1 spaghettification guard). */
  lenFade?: number;
}

interface RibbonTile {
  nodes: { id: string; x: number; y: number; hue_key?: string; region?: string }[];
  edges: { source: string; target: string; value_usd: number; is_estimate: boolean }[];
}

function drawTradeRibbons(
  ctx: CanvasRenderingContext2D,
  sigma: Sigma,
  rs: RenderState,
  tile: RibbonTile,
  opts: RibbonOpts
): void {
  if (opts.alpha <= 0.02 || !rs.showTrade) return;
  const pos = new Map(tile.nodes.map((n) => [n.id, n]));
  const regionOf = (n: { hue_key?: string; region?: string }): RegionCode | string =>
    n.region ?? n.hue_key ?? "";
  ctx.save();
  ctx.lineCap = "round";
  for (const e of tile.edges) {
    if (!rs.showEstimates && e.is_estimate) continue;
    const s = pos.get(e.source);
    const t = pos.get(e.target);
    if (!s || !t) continue;
    const p1 = sigma.graphToViewport({ x: s.x, y: graphY(s.y) });
    const p2 = sigma.graphToViewport({ x: t.x, y: graphY(t.y) });
    if (offScreen(p1, rs.width, rs.height, 160) && offScreen(p2, rs.width, rs.height, 160))
      continue;
    const w = Math.max(0.6, opts.maxW * Math.sqrt(e.value_usd / opts.vmax));
    let alpha = opts.alpha * regionAlpha(rs, regionOf(s)) * regionAlpha(rs, regionOf(t));
    if (opts.lenFade) {
      const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (d > opts.lenFade) alpha *= clamp(1 - (d - opts.lenFade) / 1000, 0.1, 1);
    }
    const path = new Path2D();
    if (!ribbonPath(path, p1, p2, opts.bow)) continue;
    if (!e.is_estimate && e.value_usd < opts.vmax * opts.minFrac) continue;
    if (e.is_estimate) {
      ctx.lineWidth = w;
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = hexToRgba(THEME.muted, 0.62 * alpha);
      ctx.stroke(path);
      continue;
    }
    const g = ctx.createLinearGradient(p1.x, p1.y, p2.x, p2.y);
    g.addColorStop(0, hexToRgba(regionColor(regionOf(s)), 0.6 * alpha));
    g.addColorStop(1, hexToRgba(regionColor(regionOf(t)), 0.6 * alpha));
    if (opts.glow && w > 2) {
      // additive halo pass: neon-on-dark presence for the few fat ribbons only
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.16;
      ctx.lineWidth = w * 2.8;
      ctx.strokeStyle = g;
      ctx.stroke(path);
      ctx.restore();
    }
    ctx.lineWidth = w;
    ctx.setLineDash([]);
    ctx.strokeStyle = g;
    ctx.stroke(path);
  }
  ctx.setLineDash([]);
  ctx.restore();
}

function drawSectorRings(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  if (rs.alpha1 <= 0.02 || !rs.l1) return;
  ctx.save();
  for (const n of rs.l1.nodes) {
    const rNode = nodeScreenRadius(sigma, n.id);
    if (rNode < 2.5) continue;
    const c = sigma.graphToViewport({ x: n.x, y: graphY(n.y) });
    if (offScreen(c, rs.width, rs.height, 80)) continue;
    const alpha = rs.alpha1 * regionAlpha(rs, n.region);
    if (alpha <= 0.03) continue;
    const r0 = rNode + 4;
    const th = clamp(rNode * 0.42, 3.5, 9);
    // faint full-circle track so the segments read as one object
    ctx.beginPath();
    ctx.arc(c.x, c.y, r0 + th / 2, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba("#ffffff", 0.05 * alpha);
    ctx.stroke();
    let angle = -Math.PI / 2;
    ctx.lineWidth = th;
    for (const sec of n.sectors) {
      const span = sec.share * Math.PI * 2;
      if (span > 0.004) {
        const gap = Math.min(0.03, span * 0.18);
        ctx.beginPath();
        ctx.arc(c.x, c.y, r0 + th / 2, angle + gap / 2, angle + span - gap / 2);
        ctx.strokeStyle = hexToRgba(sectionColor(sec.code), 0.96 * alpha);
        ctx.stroke();
      }
      angle += span;
    }
  }
  ctx.restore();
}

function drawIOEdges(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  const layout = rs.l2Layout;
  if (rs.alpha2 <= 0.02 || !rs.l2 || !layout || !rs.showIO) return;
  const alpha = rs.alpha2;
  const vmax = Math.max(1, ...rs.l2.edges.map((e) => e.value_usd));
  ctx.save();
  ctx.lineCap = "round";
  for (const e of rs.l2.edges) {
    const sPos = layout.positions.get(e.source) ?? layout.stubs.get(e.source);
    const tPos = layout.positions.get(e.target) ?? layout.stubs.get(e.target);
    if (!sPos || !tPos) continue;
    const p1 = sigma.graphToViewport({ x: sPos.x, y: graphY(sPos.y) });
    const p2 = sigma.graphToViewport({ x: tPos.x, y: graphY(tPos.y) });
    if (offScreen(p1, rs.width, rs.height, 60) && offScreen(p2, rs.width, rs.height, 60))
      continue;
    // long chords fade so the industry ring stays readable at L2
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const fade = len < 160 ? 1 : Math.max(0.15, 1 - (len - 160) / 380);
    const domestic = e.kind === "io_domestic";
    const w = domestic
      ? Math.max(0.8, 1 + 4 * Math.sqrt(e.value_usd / vmax))
      : Math.max(0.6, 0.7 + 2.2 * Math.sqrt(e.value_usd / vmax));
    ctx.lineWidth = w;
    if (e.is_estimate) {
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = hexToRgba(THEME.muted, 0.6 * alpha * fade);
    } else if (domestic) {
      ctx.setLineDash([]);
      const srcSection = e.source.split(":").pop() ?? "";
      ctx.strokeStyle = hexToRgba(sectionColor(srcSection), 0.5 * alpha * fade);
    } else {
      // import flows: thin, desaturated, visually distinct from domestic IO
      ctx.setLineDash([]);
      ctx.strokeStyle = hexToRgba(THEME.faint, 0.42 * alpha * fade);
    }
    ctx.beginPath();
    ribbonPath(ctx, p1, p2, domestic ? 0.14 : 0.1);
    ctx.stroke();
  }
  // import-source stubs (foreign sections are not sigma nodes; drawn here)
  for (const [src, p] of layout.stubs) {
    const c = sigma.graphToViewport({ x: p.x, y: graphY(p.y) });
    if (offScreen(c, rs.width, rs.height, 40)) continue;
    const sec = src.split(":").pop() ?? "";
    ctx.beginPath();
    ctx.setLineDash([]);
    ctx.arc(c.x, c.y, 3.6, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = hexToRgba(sectionColor(sec), 0.55 * alpha);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c.x, c.y, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(sectionColor(sec), 0.9 * alpha);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Occupation overlay (phase 2 labor contract v1.0)
// ---------------------------------------------------------------------------

interface OccArc {
  code: string;
  start: number;
  span: number;
  is_estimate: boolean;
}

/** ISCO-major arcs for one country, ordered by numeric code from -90°. */
export function occArcsOf(entry: {
  by_occ: { occ_id: string; persons: number; is_estimate?: boolean }[];
  total_persons: number;
}): OccArc[] {
  const sorted = [...entry.by_occ].sort((a, b) =>
    a.occ_id.localeCompare(b.occ_id, "en", { numeric: true })
  );
  const arcs: OccArc[] = [];
  let angle = -Math.PI / 2;
  for (const o of sorted) {
    const span = entry.total_persons > 0 ? (o.persons / entry.total_persons) * Math.PI * 2 : 0;
    arcs.push({
      code: o.occ_id.slice("occ:".length),
      start: angle,
      span,
      is_estimate: !!o.is_estimate,
    });
    angle += span;
  }
  return arcs;
}

/** Occ ring sits outside the sector ring; geometry shared by draw + pick. */
export function occRingGeom(rNode: number): { r0: number; th: number } {
  const sectorTh = clamp(rNode * 0.42, 3.5, 9);
  return { r0: rNode + 4 + sectorTh + 4, th: 4 };
}

function drawOccArcs(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  if (!rs.showOcc || !rs.occ || rs.alpha1 <= 0.02 || !rs.l1) return;
  ctx.save();
  for (const entry of rs.occ.countries) {
    const n = rs.l1.nodes.find((x) => x.iso3 === entry.iso3);
    if (!n) continue;
    const rNode = nodeScreenRadius(sigma, n.id);
    if (rNode < 2.5) continue;
    const c = sigma.graphToViewport({ x: n.x, y: graphY(n.y) });
    if (offScreen(c, rs.width, rs.height, 80)) continue;
    const alpha = rs.alpha1 * regionAlpha(rs, n.region);
    if (alpha <= 0.03) continue;
    const { r0, th } = occRingGeom(rNode);
    ctx.lineWidth = th;
    for (const a of occArcsOf(entry)) {
      if (a.is_estimate && !rs.showEstimates) continue;
      if (a.span <= 0.004) continue;
      const gap = Math.min(0.02, a.span * 0.2);
      ctx.beginPath();
      ctx.setLineDash(a.is_estimate ? [3, 3] : []);
      ctx.arc(c.x, c.y, r0 + th / 2, a.start + gap / 2, a.start + a.span - gap / 2);
      ctx.strokeStyle = hexToRgba(occColor(a.code), 0.92 * alpha);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** L2: occupation stubs on the outer ring + labor_supply arcs to industries. */
function drawOccSupply(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  const layout = rs.l2Layout;
  if (!rs.showOcc || !rs.occ || rs.alpha2 <= 0.02 || !layout || !rs.focusedIso3) return;
  const entry = rs.occ.countries.find((c) => c.iso3 === rs.focusedIso3);
  if (!entry) return;
  const alpha = rs.alpha2;
  const center = sigma.graphToViewport({ x: layout.center.x, y: graphY(layout.center.y) });
  const edge = sigma.graphToViewport({
    x: layout.center.x + layout.rOut,
    y: graphY(layout.center.y),
  });
  const rOutPx = Math.hypot(edge.x - center.x, edge.y - center.y);
  const r0 = rOutPx + 10;
  const th = 4;
  const arcs = occArcsOf(entry);
  const vmax = Math.max(1, ...rs.occ.labor_supply.map((e) => e.persons));
  ctx.save();
  ctx.lineCap = "round";
  for (const e of rs.occ.labor_supply) {
    const arc = arcs.find((a) => `occ:${a.code}` === e.source);
    const tPos = layout.positions.get(e.target);
    if (!arc || !tPos || arc.span <= 0) continue;
    if (e.is_estimate && !rs.showEstimates) continue;
    const mid = arc.start + arc.span / 2;
    const sx = center.x + Math.cos(mid) * (r0 + th / 2);
    const sy = center.y + Math.sin(mid) * (r0 + th / 2);
    const p2 = sigma.graphToViewport({ x: tPos.x, y: graphY(tPos.y) });
    if (
      offScreen({ x: sx, y: sy }, rs.width, rs.height, 60) &&
      offScreen(p2, rs.width, rs.height, 60)
    )
      continue;
    ctx.lineWidth = Math.max(0.8, 0.8 + 2.6 * Math.sqrt(e.persons / vmax));
    ctx.setLineDash(e.is_estimate ? [5, 4] : []);
    ctx.strokeStyle = hexToRgba(occColor(arc.code), 0.55 * alpha);
    ctx.beginPath();
    ribbonPath(ctx, { x: sx, y: sy }, p2, 0.18);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sx, sy, 3, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(occColor(arc.code), 0.95 * alpha);
    ctx.fill();
  }
  ctx.restore();
}

/** Hover pick for occupation arcs (L1 rings) and labor stubs (L2). */
export function occPickAt(sigma: Sigma, rs: RenderState, vx: number, vy: number): string | null {
  if (!rs.showOcc || !rs.occ) return null;
  if (rs.alpha2 > 0.5 && rs.l2Layout && rs.focusedIso3) {
    const layout = rs.l2Layout;
    const entry = rs.occ.countries.find((c) => c.iso3 === rs.focusedIso3);
    if (entry) {
      const center = sigma.graphToViewport({ x: layout.center.x, y: graphY(layout.center.y) });
      const edge = sigma.graphToViewport({
        x: layout.center.x + layout.rOut,
        y: graphY(layout.center.y),
      });
      const rOutPx = Math.hypot(edge.x - center.x, edge.y - center.y);
      const r0 = rOutPx + 10;
      for (const a of occArcsOf(entry)) {
        const mid = a.start + a.span / 2;
        const sx = center.x + Math.cos(mid) * (r0 + 2);
        const sy = center.y + Math.sin(mid) * (r0 + 2);
        if (Math.hypot(vx - sx, vy - sy) <= 7) return `occ:${entry.iso3}:${a.code}`;
      }
    }
  }
  if (rs.alpha1 > 0.5 && rs.l1) {
    for (const entry of rs.occ.countries) {
      const n = rs.l1.nodes.find((x) => x.iso3 === entry.iso3);
      if (!n) continue;
      const rNode = nodeScreenRadius(sigma, n.id);
      if (rNode < 2.5) continue;
      const c = sigma.graphToViewport({ x: n.x, y: graphY(n.y) });
      const d = Math.hypot(vx - c.x, vy - c.y);
      const { r0, th } = occRingGeom(rNode);
      if (d < r0 - 2 || d > r0 + th + 2) continue;
      const ang = Math.atan2(vy - c.y, vx - c.x);
      for (const a of occArcsOf(entry)) {
        let t = ang - a.start;
        while (t < 0) t += Math.PI * 2;
        while (t >= Math.PI * 2) t -= Math.PI * 2;
        if (t <= a.span) return `occ:${entry.iso3}:${a.code}`;
      }
    }
  }
  return null;
}

const fract = (n: number) => n - Math.floor(n);
const hash01 = (n: number) => fract(Math.sin(n * 127.1) * 43758.5453);

/** Static nebula glows + deterministic starfield. Cheap enough to redraw
 *  every ambient frame; no state, so it never drifts between frames. */
function drawBackdrop(ctx: CanvasRenderingContext2D, rs: RenderState): void {
  ctx.save();
  const g1 = ctx.createRadialGradient(
    rs.width * 0.24, rs.height * 0.16, 0,
    rs.width * 0.24, rs.height * 0.16, rs.width * 0.55
  );
  g1.addColorStop(0, "rgba(70, 92, 190, 0.10)");
  g1.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, rs.width, rs.height);
  const g2 = ctx.createRadialGradient(
    rs.width * 0.82, rs.height * 0.9, 0,
    rs.width * 0.82, rs.height * 0.9, rs.width * 0.5
  );
  g2.addColorStop(0, "rgba(34, 150, 152, 0.08)");
  g2.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, rs.width, rs.height);
  for (let i = 0; i < 130; i++) {
    ctx.globalAlpha = 0.05 + hash01(i + 55) * 0.16;
    ctx.fillStyle = hash01(i + 7) > 0.8 ? THEME.accent : THEME.muted;
    const s = 0.4 + hash01(i + 17) * 0.9;
    ctx.fillRect(hash01(i) * rs.width, hash01(i + 913) * rs.height, s, s);
  }
  ctx.restore();
}

/** Two particles per major trade ribbon, moving source→target along the
 *  same quadratic the ribbon uses. Fades at the ends, scales with flow
 *  volume; skipped entirely under reduced motion. */
function drawFlowParticles(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  if (rs.reducedMotion || !rs.showTrade) return;
  const tile = rs.alpha1 > 0.02 ? rs.l1 : rs.alpha0 > 0.02 ? rs.l0 : null;
  if (!tile) return;
  const alpha = tile === rs.l1 ? rs.alpha1 : rs.alpha0;
  const bow = tile === rs.l1 ? 0.13 : 0.16;
  const vmax = Math.max(1, ...tile.edges.map((e) => e.value_usd));
  const pos = new Map<string, { x: number; y: number }>();
  const colorOf = new Map<string, string>();
  for (const n of tile.nodes) {
    pos.set(n.id, { x: n.x, y: n.y });
    colorOf.set(n.id, "region" in n ? regionColor(n.region) : regionColor(n.hue_key));
  }
  const edges = [...tile.edges].sort((a, b) => b.value_usd - a.value_usd).slice(0, 48);
  ctx.save();
  for (const e of edges) {
    const s = pos.get(e.source);
    const t = pos.get(e.target);
    if (!s || !t) continue;
    const p1 = sigma.graphToViewport({ x: s.x, y: graphY(s.y) });
    const p2 = sigma.graphToViewport({ x: t.x, y: graphY(t.y) });
    if (offScreen(p1, rs.width, rs.height, 40) && offScreen(p2, rs.width, rs.height, 40)) continue;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const cx = mx - (p2.y - p1.y) * bow;
    const cy = my + (p2.x - p1.x) * bow;
    const speed = 0.05 + 0.11 * Math.sqrt(e.value_usd / vmax);
    const phase = hash01(e.value_usd % 977);
    const col = colorOf.get(e.source) ?? THEME.accent;
    for (let k = 0; k < 2; k++) {
      const u = fract(rs.time * speed + phase + k * 0.5);
      const iu = 1 - u;
      const x = iu * iu * p1.x + 2 * iu * u * cx + u * u * p2.x;
      const y = iu * iu * p1.y + 2 * iu * u * cy + u * u * p2.y;
      if (offScreen({ x, y }, rs.width, rs.height, 20)) continue;
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(col, 0.7 * alpha * Math.sin(Math.PI * u));
      ctx.fill();
    }
  }
  ctx.restore();
}

export function drawUnder(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  ctx.clearRect(0, 0, rs.width, rs.height);
  drawBackdrop(ctx, rs);
  drawGraticule(ctx, sigma, rs);
  drawNodeHalos(ctx, sigma, rs);

  if (rs.l0 && rs.alpha0 > 0.02) {
    const vmax = Math.max(1, ...rs.l0.edges.map((e) => e.value_usd));
    drawTradeRibbons(ctx, sigma, rs, rs.l0, {
      maxW: 11,
      vmax,
      alpha: rs.alpha0,
      bow: 0.16,
      glow: true,
      minFrac: 0,
    });
  }
  if (rs.l1 && rs.alpha1 > 0.02) {
    const vmax = Math.max(1, ...rs.l1.edges.map((e) => e.value_usd));
    drawTradeRibbons(ctx, sigma, rs, rs.l1, {
      maxW: 4.6,
      vmax,
      alpha: rs.alpha1,
      bow: 0.13,
      glow: false,
      minFrac: 0.02,
      lenFade: 520,
    });
    drawSectorRings(ctx, sigma, rs);
    drawOccArcs(ctx, sigma, rs);
  }
  drawFlowParticles(ctx, sigma, rs);
  drawIOEdges(ctx, sigma, rs);
  drawOccSupply(ctx, sigma, rs);
}

// ---------------------------------------------------------------------------
// OVER layer: collision-avoided semantic-zoom labels + selection ring
// ---------------------------------------------------------------------------

interface LabelSpec {
  x: number;
  y: number;
  r: number;
  text: string;
  sub?: string; // value line drawn under the name when there is room
  size: number;
  weight: number;
  color: string;
  alpha: number;
  priority: number;
  forced: boolean;
}

const GRID_CELL = 18;

class OccupancyGrid {
  private cells = new Set<number>();
  private key(cx: number, cy: number): number {
    return (cx + 5000) * 20000 + (cy + 5000);
  }
  free(x0: number, y0: number, x1: number, y1: number): boolean {
    const cx0 = Math.floor(x0 / GRID_CELL);
    const cx1 = Math.floor(x1 / GRID_CELL);
    const cy0 = Math.floor(y0 / GRID_CELL);
    const cy1 = Math.floor(y1 / GRID_CELL);
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cy = cy0; cy <= cy1; cy++) if (this.cells.has(this.key(cx, cy))) return false;
    return true;
  }
  occupy(x0: number, y0: number, x1: number, y1: number): void {
    const cx0 = Math.floor(x0 / GRID_CELL);
    const cx1 = Math.floor(x1 / GRID_CELL);
    const cy0 = Math.floor(y0 / GRID_CELL);
    const cy1 = Math.floor(y1 / GRID_CELL);
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cy = cy0; cy <= cy1; cy++) this.cells.add(this.key(cx, cy));
  }
}

function collectLabels(sigma: Sigma, rs: RenderState): LabelSpec[] {
  const specs: LabelSpec[] = [];
  const push = (
    n: { id: string; x: number; y: number; label: string },
    value: number,
    alpha: number,
    size: number,
    sub?: string
  ) => {
    if (alpha <= 0.05) return;
    const p = sigma.graphToViewport({ x: n.x, y: graphY(n.y) });
    if (offScreen(p, rs.width, rs.height, 60)) return;
    specs.push({
      x: p.x,
      y: p.y,
      r: nodeScreenRadius(sigma, n.id),
      text: n.label,
      size,
      weight: 600,
      color: THEME.text,
      alpha,
      priority: value,
      forced: false,
      sub,
    });
  };

  const sel = rs.selectedId;
  if (rs.l0)
    for (const n of rs.l0.nodes) if (n.id !== sel) push(n, n.gdp_usd, rs.alpha0, 13, formatUsd(n.gdp_usd));
  if (rs.l1) {
    const size = 11 + clamp((rs.zoomFactor - LOD_ENTER_ZOOM) * 0.7, 0, 3);
    for (const n of rs.l1.nodes)
      if (n.id !== sel)
        push(
          n,
          n.gdp_usd,
          rs.alpha1,
          size,
          rs.zoomFactor > LOD_ENTER_ZOOM + 0.4 ? formatUsd(n.gdp_usd) : undefined
        );
  }
  if (rs.l2 && rs.l2Layout)
    for (const n of rs.l2.nodes) {
      if (n.id === sel) continue;
      const p = rs.l2Layout.positions.get(n.id);
      if (p) push({ id: n.id, x: p.x, y: p.y, label: n.label }, n.va_usd, rs.alpha2, 11, formatUsd(n.va_usd));
    }

  // selected node label is forced (drawn first, placed even on collision)
  if (rs.selectedId) {
    const node = findNode(rs, rs.selectedId);
    if (node) {
      const alpha =
        node.id.startsWith("continent:") ? rs.alpha0 : node.id.startsWith("country:") ? Math.max(rs.alpha1, rs.alpha2) : rs.alpha2;
      const v =
        node.id.startsWith("continent:")
          ? rs.l0?.nodes.find((x) => x.id === node.id)?.gdp_usd
          : node.id.startsWith("country:")
            ? rs.l1?.nodes.find((x) => x.id === node.id)?.gdp_usd
            : rs.l2?.nodes.find((x) => x.id === node.id)?.va_usd;
      push(node, Number.MAX_SAFE_INTEGER, alpha, 12, v != null ? formatUsd(v) : undefined);
      const spec = specs[specs.length - 1];
      if (spec) spec.forced = true;
    }
  }
  return specs;
}

function findNode(rs: RenderState, id: string): { id: string; x: number; y: number; label: string } | null {
  if (id.startsWith("continent:") && rs.l0)
    return rs.l0.nodes.find((n) => n.id === id) ?? null;
  if (id.startsWith("country:") && rs.l1) {
    const n = rs.l1.nodes.find((n) => n.id === id);
    return n ? { id: n.id, x: n.x, y: n.y, label: n.label } : null;
  }
  if (id.startsWith("industry:") && rs.l2 && rs.l2Layout) {
    const n = rs.l2.nodes.find((n) => n.id === id);
    const p = n ? rs.l2Layout.positions.get(n.id) : undefined;
    return n && p ? { id: n.id, x: p.x, y: p.y, label: n.label } : null;
  }
  return null;
}

function drawLabels(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  const specs = collectLabels(sigma, rs).sort((a, b) => b.priority - a.priority);
  const grid = new OccupancyGrid();
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const s of specs) {
    ctx.font = `${s.weight} ${s.size}px "Inter Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    const tw = ctx.measureText(s.text).width + 8;
    const th = s.size + 6 + (s.sub ? s.size + 2 : 0);
    const candidates: Pt[] = [
      { x: s.x, y: s.y + s.r + 4 + th / 2 },
      { x: s.x, y: s.y - s.r - 4 - th / 2 },
      { x: s.x + s.r + 6 + tw / 2, y: s.y },
      { x: s.x - s.r - 6 - tw / 2, y: s.y },
    ];
    let placed: Pt | null = null;
    if (s.forced) {
      placed = candidates[0];
    } else {
      for (const c of candidates) {
        if (grid.free(c.x - tw / 2, c.y - th / 2, c.x + tw / 2, c.y + th / 2)) {
          placed = c;
          break;
        }
      }
    }
    if (!placed) continue; // density adapts to zoom: skip when crowded
    grid.occupy(placed.x - tw / 2, placed.y - th / 2, placed.x + tw / 2, placed.y + th / 2);
    ctx.globalAlpha = s.alpha;
    ctx.strokeStyle = hexToRgba(THEME.bg, 0.92);
    ctx.lineWidth = 3.5;
    ctx.strokeText(s.text, placed.x, placed.y);
    ctx.fillStyle = s.color;
    ctx.fillText(s.text, placed.x, placed.y);
    if (s.sub) {
      const sy = placed.y + s.size + 3;
      ctx.font = `500 ${s.size - 2}px "Inter Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.strokeStyle = hexToRgba(THEME.bg, 0.92);
      ctx.lineWidth = 3;
      ctx.strokeText(s.sub, placed.x, sy);
      ctx.fillStyle = THEME.muted;
      ctx.fillText(s.sub, placed.x, sy);
    }
  }
  ctx.restore();
}

function drawSelectionRing(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  if (!rs.selectedId) return;
  const dd = sigma.getNodeDisplayData(rs.selectedId);
  if (!dd || dd.hidden) return;
  const p = sigma.graphToViewport({ x: dd.x, y: dd.y });
  const r = sigma.scaleSize(dd.size) + 4;
  ctx.save();
  ctx.shadowColor = hexToRgba(THEME.accent, 0.8);
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  // slow counter-rotating dash = "target locked" orbit; static under reduced motion
  ctx.setLineDash([5, 7]);
  ctx.lineDashOffset = rs.time * -26;
  ctx.strokeStyle = hexToRgba(THEME.text, 0.95);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, r - 2.5, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(THEME.accent, 0.55);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawHoverRing(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  if (!rs.hoverId || rs.hoverId === rs.selectedId) return;
  const dd = sigma.getNodeDisplayData(rs.hoverId);
  if (!dd || dd.hidden) return;
  const p = sigma.graphToViewport({ x: dd.x, y: dd.y });
  const r = sigma.scaleSize(dd.size) + 3;
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(THEME.accent, 0.65);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

export function drawOver(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  ctx.clearRect(0, 0, rs.width, rs.height);
  drawLabels(ctx, sigma, rs);
  drawHoverRing(ctx, sigma, rs);
  drawSelectionRing(ctx, sigma, rs);
}


/** Soft radial halo behind each node (under-canvas, so it sits under ribbons+nodes). */
function drawNodeHalos(ctx: CanvasRenderingContext2D, sigma: Sigma, rs: RenderState): void {
  const halo = (id: string, wx: number, wy: number, color: string, alpha: number) => {
    const dd = sigma.getNodeDisplayData(id);
    if (!dd || dd.hidden || alpha <= 0.03) return;
    const p = sigma.graphToViewport({ x: wx, y: graphY(wy) });
    const core = sigma.scaleSize(dd.size);
    const g = ctx.createRadialGradient(p.x, p.y, core * 0.6, p.x, p.y, core * 2.2);
    g.addColorStop(0, hexToRgba(color, 0.28 * alpha));
    g.addColorStop(1, hexToRgba(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, core * 2.2, 0, Math.PI * 2);
    ctx.fill();
  };
  if (rs.l0 && rs.alpha0 > 0.02)
    for (const n of rs.l0.nodes) halo(n.id, n.x, n.y, regionColor(n.hue_key), rs.alpha0);
  if (rs.l1 && rs.alpha1 > 0.02)
    for (const n of rs.l1.nodes) halo(n.id, n.x, n.y, regionColor(n.region), rs.alpha1);
}