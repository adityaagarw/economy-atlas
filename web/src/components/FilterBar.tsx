// Compact filter bar: region dimming, measured-vs-estimated toggle, and
// flow-type visibility (trade at L0/L1, IO at L2).

import { REGION_CODES, REGION_COLORS, REGION_LABELS } from "../palette";
import { useStore } from "../store";
import { useOcc } from "../lib/tiles";

export function FilterBar() {
  const filters = useStore((s) => s.filters);
  const toggleRegion = useStore((s) => s.toggleRegion);
  const setFilters = useStore((s) => s.setFilters);
  const occQuery = useOcc();

  return (
    <div className="filterbar" role="group" aria-label="Map filters">
      <div className="filter-chips" role="group" aria-label="Region filter (dims non-matching countries)">
        {REGION_CODES.map((r) => (
          <button
            key={r}
            type="button"
            className={filters.regions[r] ? "chip chip-on" : "chip chip-off"}
            aria-pressed={filters.regions[r]}
            aria-label={`${REGION_LABELS[r]}: ${filters.regions[r] ? "shown" : "dimmed"}`}
            onClick={() => toggleRegion(r)}
          >
            <span className="chip-dot" style={{ background: REGION_COLORS[r] }} aria-hidden="true" />
            {r}
          </button>
        ))}
      </div>
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={filters.showEstimates}
          onChange={(e) => setFilters({ showEstimates: e.target.checked })}
        />
        Estimates
      </label>
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={filters.showTrade}
          onChange={(e) => setFilters({ showTrade: e.target.checked })}
        />
        Trade flows
      </label>
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={filters.showIO}
          onChange={(e) => setFilters({ showIO: e.target.checked })}
        />
        IO flows (L2)
      </label>
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={filters.showOcc}
          onChange={(e) => setFilters({ showOcc: e.target.checked })}
        />
        Occupations (L1+)
      </label>
      {occQuery.error &&
        "status" in occQuery.error &&
        occQuery.error.status === 404 && (
          <span className="filter-note" role="status">
            no occupation data yet
          </span>
        )}
    </div>
  );
}
