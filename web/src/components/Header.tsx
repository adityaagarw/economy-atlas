// Top bar: brand, breadcrumb (World / <country>), search, motion toggle.
import { useState } from "react";

import { cameraApi } from "../lib/cameraApi";
import { COUNTRY_VIEW_RATIO } from "../lib/renderState";
import { useL1 } from "../lib/tiles";
import { useStore } from "../store";
import { SearchBar } from "./SearchBar";
import { CoveragePanel } from "./CoveragePanel";
import { Tour } from "./Tour";
import { exportCSV, exportGeoJSON, exportPNG, exportSVG } from "../lib/export";

export function Header() {
  const focusedIso3 = useStore((s) => s.focusedIso3);
  const selectedId = useStore((s) => s.selectedId);
  const reducedMotion = useStore((s) => s.reducedMotion);
  const setReducedMotion = useStore((s) => s.setReducedMotion);
  const [showCoverage, setShowCoverage] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const l1 = useL1().data;

  const focused = focusedIso3 ? l1?.nodes.find((n) => n.iso3 === focusedIso3) : undefined;
  const crumbNode =
    focused ??
    (selectedId?.startsWith("country:")
      ? l1?.nodes.find((n) => n.id === selectedId)
      : undefined);
  const year = l1?.year ?? 2023;

  return (
    <>
    <header className="topbar">
      <div className="brand">
        <h1>Economy Atlas</h1>
        <span className="brand-sub">world economy · {year}</span>
      </div>

      <nav className="breadcrumb" aria-label="Breadcrumb">
        <button type="button" onClick={() => cameraApi.resetWorld()}>
          World
        </button>
        {crumbNode && (
          <>
            <span aria-hidden="true">/</span>
            <button
              type="button"
              onClick={() => cameraApi.flyToWorld(crumbNode.x, crumbNode.y, COUNTRY_VIEW_RATIO)}
            >
              {crumbNode.label}
            </button>
          </>
        )}
      </nav>

      <SearchBar />

      <button
        type="button"
        className="motion-toggle tour-restart"
        aria-label="Restart the guided tour"
        title="Guided tour"
        onClick={() => window.dispatchEvent(new CustomEvent("atlas:tour"))}
      >
        ?
      </button>

      <button
        type="button"
        className="motion-toggle coverage-toggle"
        aria-pressed={showCoverage}
        aria-label="Open labor data coverage view"
        onClick={() => setShowCoverage(true)}
      >
        Coverage
      </button>

      <div className="export-wrap">
        <button
          type="button"
          className="motion-toggle"
          aria-haspopup="menu"
          aria-expanded={showExport}
          onClick={() => setShowExport(!showExport)}
        >
          Export
        </button>
        {showExport && (
          <div className="menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { exportPNG(); setShowExport(false); }}>
              PNG snapshot
            </button>
            <button type="button" role="menuitem" onClick={() => { exportSVG(); setShowExport(false); }}>
              SVG snapshot
            </button>
            <button type="button" role="menuitem" onClick={() => { exportCSV(); setShowExport(false); }}>
              CSV · visible subgraph
            </button>
            <button type="button" role="menuitem" onClick={() => { exportGeoJSON(); setShowExport(false); }}>
              GeoJSON · visible subgraph
            </button>
          </div>
        )}
      </div>

      <button
        type="button"
        className="motion-toggle"
        aria-pressed={reducedMotion}
        aria-label={
          reducedMotion
            ? "Motion is reduced. Activate to enable camera animation."
            : "Motion is full. Activate to reduce motion (no camera animation, instant LOD swaps)."
        }
        onClick={() => setReducedMotion(!reducedMotion)}
      >
        {reducedMotion ? "Motion: reduced" : "Motion: full"}
      </button>
    </header>
    {showCoverage && <CoveragePanel onClose={() => setShowCoverage(false)} />}
      <Tour />
    </>
  );
}
