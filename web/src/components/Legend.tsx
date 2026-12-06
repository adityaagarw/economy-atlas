// Legend (contract §9 encodings): area = GDP/VA, width = trade value,
// hue = region, dashed = estimated, ring = sector composition, gray = imports.

import { useState } from "react";
import { REGION_CODES, REGION_COLORS, REGION_LABELS } from "../palette";

export function Legend() {
  const [open, setOpen] = useState(true);

  return (
    <aside className="legend" aria-label="Legend">
      <button
        type="button"
        className="legend-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Legend {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="legend-body">
          <div className="legend-row">
            <span className="legend-sizes" aria-hidden="true">
              <i style={{ width: 8, height: 8 }} />
              <i style={{ width: 14, height: 14 }} />
              <i style={{ width: 22, height: 22 }} />
            </span>
            <span>Area ∝ GDP / value added (√ scale)</span>
          </div>
          <div className="legend-row">
            <span className="legend-widths" aria-hidden="true">
              <i style={{ height: 1 }} />
              <i style={{ height: 2.5 }} />
              <i style={{ height: 5 }} />
            </span>
            <span>Edge width ∝ √ trade value</span>
          </div>
          <div className="legend-row legend-swatches">
            {REGION_CODES.map((r) => (
              <span key={r} className="legend-swatch" title={REGION_LABELS[r]}>
                <i style={{ background: REGION_COLORS[r] }} aria-hidden="true" />
                {r}
              </span>
            ))}
          </div>
          <div className="legend-row legend-swatches-caption">Hue = region</div>
          <div className="legend-row">
            <span className="legend-dash" aria-hidden="true" />
            <span>Estimated data (dashed; toggle in filters)</span>
          </div>
          <div className="legend-row">
            <span className="legend-ring" aria-hidden="true" />
            <span>Sector ring: ISIC sections (top 6 + rest)</span>
          </div>
          <div className="legend-row">
            <span className="legend-import" aria-hidden="true" />
            <span>Import flows into industries (L2, gray)</span>
          </div>
        </div>
      )}
    </aside>
  );
}
