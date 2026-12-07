// Atlas — the infinite canvas. sigma v2 (WebGL) renders nodes; two 2D overlay
// canvases stacked around sigma's canvas render ribbons/rings/IO (under) and
// labels/selection (over), synced to the sigma camera on every update.
//
// LOD model (contract §10): L0 continents at world fit; zooming past ~2.2x
// camera scale cross-fades in L1 countries + sector rings + bilateral trade;
// clicking a country flies to it and cross-fades in its L2 industry layout.
// Camera `ratio` is sigma's inverse-zoom (smaller = closer), so
// zoomFactor = initialRatio / ratio.

import { useEffect, useRef } from "react";
import Graph from "graphology";
import Sigma from "sigma";
import type { NodeDisplayData } from "sigma/types";
import { regionColor, sectionColor, THEME } from "../palette";
import { useStore } from "../store";
import type { CountryNode, L2Tile, RegionCode } from "../types";
import { cameraApi, registerCameraApi } from "../lib/cameraApi";
import { clamp, easeInOutCubic, formatPeople, formatUsd, hexToRgba, lerp } from "../lib/format";
import { framedFromWorld, graphY, pxPerWorldUnit, WORLD } from "../lib/geo";
import { drawOver, drawUnder, occPickAt } from "../lib/overlay";
import { LOD_ENTER_ZOOM, LOD_EXIT_ZOOM, L2_RATIO, rs, type L2Layout } from "../lib/renderState";
import { useL0, useL1, useL2, useOcc, useWages } from "../lib/tiles";

// ---------------------------------------------------------------------------
// node display (sigma reducers)
// ---------------------------------------------------------------------------

// Reducer sizes are in "ratio-1 screen px": sigma renders a node of reducer
// size S at radius S / sqrt(ratio), so nodes grow gently (√) as you zoom.
function nodeReducer(_node: string, data: Record<string, any>): Partial<NodeDisplayData> {
  const kind = data.kind as "continent" | "country" | "industry";
  let color: string = THEME.muted;
  let size = 1;
  let alpha = 0;

  if (kind === "continent") {
    color = regionColor(data.hueKey);
    size = clamp(46 * Math.sqrt((data.gdp ?? 0) / rs.maxContinentGdp), 16, 46);
    alpha = rs.alpha0;
    if (rs.regions[data.hueKey as RegionCode] === false) alpha *= 0.15;
  } else if (kind === "country") {
    color = regionColor(data.region);
    const focused = rs.focusedIso3 !== null && rs.focusedIso3 === data.iso3;
    size =
      clamp(17 * Math.sqrt((data.gdp ?? 0) / rs.maxCountryGdp), 5.5, 17) *
      (focused ? 0.45 : 1);
    alpha = Math.max(rs.alpha1, focused ? rs.alpha2 : 0);
    if (rs.regions[data.region as RegionCode] === false) alpha *= 0.15;
  } else if (kind === "industry") {
    color = sectionColor(data.section);
    size = clamp(6.6 * Math.sqrt((data.va ?? 0) / rs.maxIndustryVa), 2.2, 6.6);
    alpha = rs.alpha2;
  }

  // sigma v2 nodeReducer must return a TOTAL object (its result replaces the
  // node attributes, it is not merged) — hence the spreads.
  if (alpha < 0.03)
    return { ...data, hidden: true, color: hexToRgba(color, 0), size: 0.01 };
  return { ...data, color: hexToRgba(color, alpha), size };
}

// ---------------------------------------------------------------------------
// L2 layout: industry ring + import stubs, in world units around the country
// ---------------------------------------------------------------------------

function computeL2Layout(l2: L2Tile, country: CountryNode, sigma: Sigma): L2Layout {
  const minDim = Math.min(rs.width, rs.height);
  const base1 = pxPerWorldUnit(sigma, 1); // px per world unit at world fit
  // Target ring screen radii (fractions of the smaller viewport dimension),
  // converted to world units at the L2 arrival ratio.
  const rIn = (0.14 * minDim * L2_RATIO) / base1;
  const rOut = (0.3 * minDim * L2_RATIO) / base1;

  const positions = new Map<string, { x: number; y: number }>();
  const stubs = new Map<string, { x: number; y: number }>();
  const angles = new Map<string, number>();

  let cum = 0;
  for (const n of l2.nodes) {
    const a = -Math.PI / 2 + (cum + n.share / 2) * Math.PI * 2;
    angles.set(n.id, a);
    positions.set(n.id, {
      x: country.x + rIn * Math.cos(a),
      y: country.y + rIn * Math.sin(a),
    });
    cum += n.share;
  }

  // Import sources (foreign sections) are not sigma nodes: place each stub on
  // the outer ring near its target, fanned out per target section.
  const perTarget = new Map<string, number>();
  for (const e of l2.edges) {
    if (e.kind !== "io_import" || stubs.has(e.source)) continue;
    const targetAngle = angles.get(e.target);
    if (targetAngle === undefined) continue;
    const i = perTarget.get(e.target) ?? 0;
    perTarget.set(e.target, i + 1);
    const a = targetAngle + (i - 1) * 0.26;
    stubs.set(e.source, {
      x: country.x + rOut * Math.cos(a),
      y: country.y + rOut * Math.sin(a),
    });
  }

  return { positions, stubs, center: { x: country.x, y: country.y }, rIn, rOut };
}

// ---------------------------------------------------------------------------
// component
// ---------------------------------------------------------------------------

export function Atlas() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const graphRef = useRef<Graph | null>(null);
  const underRef = useRef<HTMLCanvasElement | null>(null);
  const overRef = useRef<HTMLCanvasElement | null>(null);
  const redrawRef = useRef<() => void>(() => {});
  const syncGraphRef = useRef<() => void>(() => {});
  const fadeFrameRef = useRef<number | null>(null);
  const clearHoverRef = useRef<() => void>(() => {});
  const focusedIso3Ref = useRef<string | null>(null);

  const l0Query = useL0();
  const l1Query = useL1();
  const focusedIso3 = useStore((s) => s.focusedIso3);
  const l2Query = useL2(focusedIso3);
  const occQuery = useOcc();
  const wagesQuery = useWages();
  const lod = useStore((s) => s.lod);
  focusedIso3Ref.current = focusedIso3;
  const selectedId = useStore((s) => s.selectedId);
  const filters = useStore((s) => s.filters);
  const reducedMotion = useStore((s) => s.reducedMotion);

  useEffect(() => {
    rs.selectedId = selectedId;
    redrawRef.current();
  }, [selectedId]);

  useEffect(() => {
    rs.regions = filters.regions;
    rs.showEstimates = filters.showEstimates;
    rs.showTrade = filters.showTrade;
    rs.showIO = filters.showIO;
    rs.showOcc = filters.showOcc;
    rs.reducedMotion = reducedMotion;
    sigmaRef.current?.refresh();
    redrawRef.current();
  }, [filters, reducedMotion]);

  useEffect(() => {
    rs.occ = occQuery.data ?? null;
    redrawRef.current();
  }, [occQuery.data]);

  // Mirror focus/lod into renderState: overlay draws (L2 occ stubs, L2 picks)
  // read these every frame and the store is React-side only.
  useEffect(() => {
    rs.focusedIso3 = focusedIso3;
    rs.lod = lod;
    redrawRef.current();
  }, [focusedIso3, lod]);

  useEffect(() => {
    rs.wages = wagesQuery.data ?? null;
    redrawRef.current();
  }, [wagesQuery.data]);


  function updateL2() {
    const data = l2Query.data ?? null;
    rs.l2 = data;
    rs.l2Layout = null;
    rs.maxIndustryVa = 1;
    if (data && focusedIso3 && rs.l1 && sigmaRef.current) {
      const country = rs.l1.nodes.find((n) => n.iso3 === focusedIso3);
      if (country) {
        rs.maxIndustryVa = Math.max(1, ...data.nodes.map((n) => n.va_usd));
        rs.l2Layout = computeL2Layout(data, country, sigmaRef.current);
      }
    }
  }

  function syncGraph() {
    const graph = graphRef.current;
    const sigma = sigmaRef.current;
    if (!graph || !sigma) return;
    graph.clear();
    if (rs.l0)
      for (const n of rs.l0.nodes)
        graph.addNode(n.id, {
          kind: "continent",
          x: n.x,
          y: graphY(n.y),
          gdp: n.gdp_usd,
          hueKey: n.hue_key,
        });
    if (rs.l1)
      for (const n of rs.l1.nodes)
        graph.addNode(n.id, {
          kind: "country",
          x: n.x,
          y: graphY(n.y),
          gdp: n.gdp_usd,
          region: n.region,
          iso3: n.iso3,
        });
    if (rs.l2 && rs.l2Layout)
      for (const n of rs.l2.nodes) {
        const p = rs.l2Layout.positions.get(n.id);
        if (p)
          graph.addNode(n.id, {
            kind: "industry",
            x: p.x,
            y: graphY(p.y),
            va: n.va_usd,
            section: n.isic_section,
          });
      }
    sigma.refresh();
    redrawRef.current();
  }
  syncGraphRef.current = syncGraph;

  // Sync tile data into render state; rebuild the sigma graph.
  useEffect(() => {
    rs.l0 = l0Query.data ?? null;
    rs.maxContinentGdp = rs.l0 ? Math.max(1, ...rs.l0.nodes.map((n) => n.gdp_usd)) : 1;
    rs.l1 = l1Query.data ?? null;
    rs.maxCountryGdp = rs.l1 ? Math.max(1, ...rs.l1.nodes.map((n) => n.gdp_usd)) : 1;
    updateL2();
    syncGraph();
  }, [l0Query.data, l1Query.data]);

  useEffect(() => {
    updateL2();
    syncGraph();
  }, [l2Query.data, focusedIso3]);

  // LOD cross-fade (contract §10). Reduced motion: instant swaps.
  useEffect(() => {
    const from = { a0: rs.alpha0, a1: rs.alpha1, a2: rs.alpha2 };
    const to =
      lod === 0
        ? { a0: 1, a1: 0, a2: 0 }
        : lod === 1
          ? { a0: 0, a1: 1, a2: 0 }
          : { a0: 0, a1: 0, a2: 1 };
    clearHoverRef.current(); // hovered node may be hidden by the LOD swap
    if (from.a0 === to.a0 && from.a1 === to.a1 && from.a2 === to.a2) return;
    const sigma = sigmaRef.current;
    if (!sigma || rs.reducedMotion) {
      rs.alpha0 = to.a0;
      rs.alpha1 = to.a1;
      rs.alpha2 = to.a2;
      sigma?.refresh();
      redrawRef.current();
      return;
    }
    if (fadeFrameRef.current !== null) cancelAnimationFrame(fadeFrameRef.current);
    const t0 = performance.now();
    const DURATION = 320;
    const step = (now: number) => {
      const t = clamp((now - t0) / DURATION, 0, 1);
      const e = easeInOutCubic(t);
      rs.alpha0 = lerp(from.a0, to.a0, e);
      rs.alpha1 = lerp(from.a1, to.a1, e);
      rs.alpha2 = lerp(from.a2, to.a2, e);
      sigma.refresh();
      redrawRef.current();
      fadeFrameRef.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    fadeFrameRef.current = requestAnimationFrame(step);
    return () => {
      if (fadeFrameRef.current !== null) cancelAnimationFrame(fadeFrameRef.current);
      fadeFrameRef.current = null;
    };
  }, [lod]);

  // Sigma init / teardown.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // The under-overlay must exist before sigma appends its own canvases so
    // that paint order is: ribbons/rings -> sigma nodes -> labels.
    const under = document.createElement("canvas");
    under.className = "atlas-overlay";
    under.setAttribute("aria-hidden", "true");
    container.appendChild(under);
    underRef.current = under;

    const graph = new Graph();
    graphRef.current = graph;

    const sigma = new Sigma(graph, container, {
      renderLabels: false,
      renderEdgeLabels: false,
      stagePadding: 24,
      minCameraRatio: 0.03,
      maxCameraRatio: 1.15,
      defaultNodeColor: THEME.muted,
      nodeReducer,
    });
    sigmaRef.current = sigma;
    // Pin the normalization box to the contract world box so adding/removing
    // LOD nodes never changes the projection.
    sigma.setCustomBBox({ x: [WORLD.x0, WORLD.x1], y: [WORLD.y0, WORLD.y1] });
    sigma.getCamera().setState({ x: 0.5, y: 0.5, angle: 0, ratio: 1 });
    rs.initialRatio = 1;

    const over = document.createElement("canvas");
    over.className = "atlas-overlay";
    over.setAttribute("aria-hidden", "true");
    container.appendChild(over);
    overRef.current = over;

    const camera = sigma.getCamera();
    rs.ratio = 1;
    rs.zoomFactor = 1;

    let redrawPending = false;
    redrawRef.current = () => {
      if (redrawPending) return;
      redrawPending = true;
      requestAnimationFrame(() => {
        redrawPending = false;
        const s = sigmaRef.current;
        if (!s) return;
        const uctx = underRef.current?.getContext("2d");
        if (uctx) drawUnder(uctx, s, rs);
        const octx = overRef.current?.getContext("2d");
        if (octx) drawOver(octx, s, rs);
        // motion re-enabled after a reduced-motion stretch: restart ambient
        if (!rs.reducedMotion && ambientFrame === null) ambientFrame = requestAnimationFrame(ambientStep);
      });
    };

    // Ambient loop: advances rs.time and repaints the UNDER canvas at ~30 fps
    // so trade particles and the selection orbit keep moving. Labels stay
    // event-driven — collision layout is too costly to run per frame.
    let ambientFrame: number | null = null;
    let lastAmbient = 0;
    const ambientStep = (t: number) => {
      if (rs.reducedMotion) {
        ambientFrame = null;
        return;
      }
      ambientFrame = requestAnimationFrame(ambientStep);
      if (t - lastAmbient < 33) return;
      lastAmbient = t;
      rs.time = t / 1000;
      const s = sigmaRef.current;
      const uctx = underRef.current?.getContext("2d");
      if (s && uctx) drawUnder(uctx, s, rs);
    };
    if (!rs.reducedMotion) ambientFrame = requestAnimationFrame(ambientStep);

    const animateCamera = (state: { x: number; y: number; ratio: number; angle: number }) => {
      if (rs.reducedMotion) {
        camera.setState(state);
        return;
      }
      camera.animate(state, { duration: 750, easing: "cubicInOut" });
    };

    const flyToCountry = (iso3: string, ratio: number) => {
      const country = rs.l1?.nodes.find((n) => n.iso3 === iso3);
      if (!country) return;
      const f = framedFromWorld(country.x, graphY(country.y));
      animateCamera({ x: f.x, y: f.y, ratio, angle: 0 });
    };

    // LOD detection, debounced so fly-to/reset animations don't flap.
    let lodTimer: number | null = null;
    const detectLod = () => {
      const store = useStore.getState();
      const zf = rs.zoomFactor;
      if (store.focusedIso3) {
        // Zooming back out of a country view unwinds to L1.
        if (zf < 1.35) {
          store.setFocused(null);
          store.setLod(1);
        }
        return;
      }
      if (store.lod === 0 && zf >= LOD_ENTER_ZOOM) store.setLod(1);
      else if (store.lod === 1 && zf < LOD_EXIT_ZOOM) store.setLod(0);
    };
    const scheduleLodDetect = () => {
      if (lodTimer !== null) window.clearTimeout(lodTimer);
      lodTimer = window.setTimeout(() => {
        lodTimer = null;
        detectLod();
      }, 140);
    };

    const onCameraUpdated = () => {
      const st = camera.getState();
      rs.ratio = st.ratio;
      rs.zoomFactor = rs.initialRatio / st.ratio;
      scheduleLodDetect();
      redrawRef.current();
    };
    camera.on("updated", onCameraUpdated);

    // The pinned sigma@2.4.0 never dispatches "clickNode"/"clickStage" (verified
    // against node_modules: zero occurrences in its source). Pick manually with
    // the same graphToViewport transform the overlay uses, so a click lands
    // exactly where the node is drawn.
    const screenRadius = (id: string): number => {
      const dd = sigma.getNodeDisplayData(id);
      return !dd || dd.hidden ? 0 : sigma.scaleSize(dd.size);
    };
    const pickAt = (vx: number, vy: number): string | null => {
      const layer = (items: { id: string; x: number; y: number }[]): string | null => {
        let best: string | null = null;
        let bestD = Infinity;
        for (const n of items) {
          const r = screenRadius(n.id);
          if (r <= 0) continue; // hidden nodes are not clickable
          const p = sigma.graphToViewport({ x: n.x, y: graphY(n.y) });
          const d = Math.hypot(p.x - vx, p.y - vy);
          if (d <= Math.max(r, 10) && d < bestD) {
            bestD = d;
            best = n.id;
          }
        }
        return best;
      };
      if (rs.l2 && rs.l2Layout && focusedIso3Ref.current) {
        const layout = rs.l2Layout;
        const hit = layer(
          rs.l2.nodes
            .filter((n) => layout.positions.has(n.id))
            .map((n) => ({ id: n.id, ...layout.positions.get(n.id)! }))
        );
        if (hit) return hit;
      }
      if (rs.l1) {
        const hit = layer(rs.l1.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })));
        if (hit) return hit;
      }
      if (rs.l0) return layer(rs.l0.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })));
      return null;
    };
    const activate = (id: string | null) => {
      const store = useStore.getState();
      if (!id) {
        store.select(null);
        return;
      }
      if (id.startsWith("continent:")) {
        store.select(id);
      } else if (id.startsWith("country:")) {
        const iso3 = id.slice("country:".length);
        store.setFocused(iso3);
        store.setLod(2);
        store.select(id);
        flyToCountry(iso3, L2_RATIO);
      } else if (id.startsWith("industry:")) {
        store.select(id);
      }
    };
    const containerEl = sigma.getContainer() as HTMLElement;
    // Custom wheel zoom: sigma's built-in step is coarse (~1.7x per notch),
    // which skips the semantic-zoom sweet spots. Gentler factor, anchored at
    // the pointer. Window-capture so it pre-empts sigma's own wheel listener.
    const onWheel = (e: WheelEvent) => {
      if (!containerEl.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const factor = Math.exp(dy * 0.0012);
      const st = camera.getState();
      const newRatio = camera.getBoundedRatio(st.ratio * factor);
      if (newRatio === st.ratio) return;
      const rect = containerEl.getBoundingClientRect();
      camera.setState(
        sigma.getViewportZoomedState(
          { x: e.clientX - rect.left, y: e.clientY - rect.top },
          newRatio,
        ),
      );
    };
    window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    let downX = 0;
    let downY = 0;
    const onDown = (e: MouseEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return; // pan drag, not a click
      const rect = containerEl.getBoundingClientRect();
      activate(pickAt(e.clientX - rect.left, e.clientY - rect.top));
    };
    containerEl.addEventListener("mousedown", onDown);
    containerEl.addEventListener("mouseup", onUp);

    // Hover: pick on mousemove, drive the DOM tooltip + hover ring (rs.hoverId).
    const tip = document.createElement("div");
    tip.className = "atlas-tooltip";
    tip.setAttribute("aria-hidden", "true");
    container.appendChild(tip);
    const infoFor = (id: string): { label: string; sub: string } | null => {
      if (id.startsWith("continent:") && rs.l0) {
        const n = rs.l0.nodes.find((x) => x.id === id);
        return n ? { label: n.label, sub: `${formatUsd(n.gdp_usd)} GDP` } : null;
      }
      if (id.startsWith("country:") && rs.l1) {
        const n = rs.l1.nodes.find((x) => x.id === id);
        return n ? { label: n.label, sub: `${formatUsd(n.gdp_usd)} GDP` } : null;
      }
      if (id.startsWith("industry:") && rs.l2) {
        const n = rs.l2.nodes.find((x) => x.id === id);
        return n ? { label: n.label, sub: `${formatUsd(n.va_usd)} value added` } : null;
      }
      if (id.startsWith("occ:") && rs.occ) {
        const [, iso3, code] = id.split(":");
        const entry = rs.occ.countries.find((c) => c.iso3 === iso3);
        const def = rs.occ.occupations.find((o) => o.code === code);
        const share = entry?.by_occ.find((o) => o.occ_id === `occ:${code}`);
        if (entry && def && share) {
          const w = rs.wages?.countries
            .find((c) => c.iso3 === iso3)
            ?.by_occ.find((o) => o.occ_id === `occ:${code}`);
          const wage =
            w?.monthly_usd_ppp != null
              ? ` · ${Math.round(w.monthly_usd_ppp).toLocaleString("en-US")} USD PPP/mo`
              : "";
          return {
            label: def.label,
            sub: `${formatPeople(share.persons)} · ${rs.occ.year} · ${share.pid}${wage}`,
          };
        }
      }
      return null;
    };
    let hoverLast: string | null = null;
    let tipLast: string | null = null;
    const setHover = (id: string | null, cx: number, cy: number) => {
      if (id !== hoverLast) {
        hoverLast = id;
        rs.hoverId = id;
        containerEl.style.cursor = id ? "pointer" : "";
        if (id !== tipLast) {
          tipLast = id;
          const info = id ? infoFor(id) : null;
          tip.textContent = "";
          if (info) {
            const a = document.createElement("div");
            a.className = "tt-label";
            a.textContent = info.label;
            const b = document.createElement("div");
            b.className = "tt-sub";
            b.textContent = info.sub;
            tip.append(a, b);
          }
        }
        redrawRef.current();
      }
      // Cursor-following placement: no camera math, always where the pointer is.
      if (!hoverLast || tip.childElementCount === 0) {
        tip.classList.remove("on");
        return;
      }
      tip.style.transform = `translate(${Math.round(Math.min(cx + 14, rs.width - 190))}px, ${Math.round(Math.max(cy - 44, 8))}px)`;
      tip.classList.add("on");
    };
    const onMove = (e: MouseEvent) => {
      const rect = containerEl.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setHover(occPickAt(sigma, rs, cx, cy) ?? pickAt(cx, cy), cx, cy);
    };
    const onLeave = () => setHover(null, 0, 0);
    containerEl.addEventListener("mousemove", onMove);
    containerEl.addEventListener("mouseleave", onLeave);
    clearHoverRef.current = () => setHover(null, 0, 0);
    // Redraw once the webfont is ready so canvas labels use Inter, not fallback.
    document.fonts?.ready.then(() => redrawRef.current());

    const resizeOverlays = () => {
      const dims = sigma.getDimensions();
      rs.width = dims.width;
      rs.height = dims.height;
      const dpr = window.devicePixelRatio || 1;
      for (const cv of [under, over]) {
        cv.width = Math.max(1, Math.round(dims.width * dpr));
        cv.height = Math.max(1, Math.round(dims.height * dpr));
        cv.style.width = `${dims.width}px`;
        cv.style.height = `${dims.height}px`;
        cv.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      // Keep L2 rings proportional to the viewport after a resize.
      const iso = focusedIso3Ref.current;
      if (rs.l2 && iso && rs.l1) {
        const country = rs.l1.nodes.find((n) => n.iso3 === iso);
        if (country) {
          rs.l2Layout = computeL2Layout(rs.l2, country, sigma);
          syncGraph();
        }
      }
      redrawRef.current();
    };

    const ro = new ResizeObserver(() => {
      sigma.resize();
      resizeOverlays();
    });
    ro.observe(container);
    resizeOverlays();

    registerCameraApi({
      resetWorld: () => {
        const store = useStore.getState();
        store.setFocused(null);
        store.select(null);
        store.setLod(0);
        animateCamera({ x: 0.5, y: 0.5, ratio: rs.initialRatio, angle: 0 });
      },
      flyToWorld: (x, y, ratio) => {
        const f = framedFromWorld(x, graphY(y));
        animateCamera({ x: f.x, y: f.y, ratio, angle: 0 });
      },
      flyToIso3: (iso3, ratio) => flyToCountry(iso3, ratio),
      panBy: (dxPx, dyPx) => {
        const st = camera.getState();
        const a = sigma.viewportToGraph({ x: rs.width / 2, y: rs.height / 2 });
        const b = sigma.viewportToGraph({ x: rs.width / 2 + dxPx, y: rs.height / 2 + dyPx });
        camera.setState({
          x: st.x + (b.x - a.x),
          y: st.y + (b.y - a.y),
          ratio: st.ratio,
          angle: st.angle,
        });
      },
      zoomBy: (factor) => {
        const st = camera.getState();
        const newRatio = camera.getBoundedRatio(st.ratio / factor);
        camera.setState(
          sigma.getViewportZoomedState({ x: rs.width / 2, y: rs.height / 2 }, newRatio)
        );
      },
      getViewportWorld: () => {
        const tl = sigma.viewportToGraph({ x: 0, y: 0 });
        const br = sigma.viewportToGraph({ x: rs.width, y: rs.height });
        return { x0: tl.x, x1: br.x, y0: WORLD.y1 - br.y, y1: WORLD.y1 - tl.y };
      },
      project: (x, y) => {
        const p = sigma.graphToViewport({ x, y: graphY(y) });
        if (p.x < -40 || p.y < -40 || p.x > rs.width + 40 || p.y > rs.height + 40) return null;
        return p;
      },
      subscribe: (cb) => {
        camera.on("updated", cb);
        return () => camera.removeListener("updated", cb);
      },
    });

    return () => {
      if (lodTimer !== null) window.clearTimeout(lodTimer);
      containerEl.removeEventListener("mousedown", onDown);
      containerEl.removeEventListener("mouseup", onUp);
      containerEl.removeEventListener("mousemove", onMove);
      containerEl.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("wheel", onWheel, { capture: true });
      ro.disconnect();
      registerCameraApi(null);
      camera.removeListener("updated", onCameraUpdated);
      if (ambientFrame !== null) cancelAnimationFrame(ambientFrame);
      sigma.kill(); // also clears the container DOM (overlay canvases included)
      sigmaRef.current = null;
      graphRef.current = null;
      underRef.current = null;
      overRef.current = null;
    };
  }, []);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = 60;
    switch (e.key) {
      case "ArrowLeft":
        cameraApi.panBy(-step, 0);
        break;
      case "ArrowRight":
        cameraApi.panBy(step, 0);
        break;
      case "ArrowUp":
        cameraApi.panBy(0, -step);
        break;
      case "ArrowDown":
        cameraApi.panBy(0, step);
        break;
      case "+":
      case "=":
        cameraApi.zoomBy(1.35);
        break;
      case "-":
      case "_":
        cameraApi.zoomBy(1 / 1.35);
        break;
      case "Home":
      case "0":
        cameraApi.resetWorld();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  return (
    <div
      ref={containerRef}
      className="atlas-stage"
      role="application"
      tabIndex={0}
      aria-label="World economy map. Drag to pan, scroll to zoom. Arrow keys pan, plus and minus zoom, Home resets. Press slash to focus search."
      onKeyDown={onKeyDown}
    />
  );
}
