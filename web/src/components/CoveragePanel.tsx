// Coverage view (phase 2 labor contract): MVP country x ISCO-major availability
// (measured / derived / missing) plus wage-tile availability, built from
// occ.json + wages.json + checks.json. Missing stays missing — never imputed.

import { useChecks, useL1, useOcc, useWages } from "../lib/tiles";

export function CoveragePanel({ onClose }: { onClose: () => void }) {
  const l1 = useL1();
  const occ = useOcc();
  const wages = useWages();
  const checks = useChecks();
  const occTile = occ.data ?? null;
  const countries = l1.data?.nodes ?? [];
  const occs = occTile?.occupations ?? [];
  const wageBy = new Map((wages.data?.countries ?? []).map((c) => [c.iso3, c]));
  const delta = checks.data?.employment_delta_pct;

  return (
    <div className="coverage-panel" role="dialog" aria-label="Labor data coverage">
      <div className="coverage-head">
        <h2>Labor data coverage</h2>
        <button type="button" onClick={onClose} aria-label="Close coverage view">
          ×
        </button>
      </div>
      {occTile == null ? (
        <p className="coverage-empty">
          No occupation tile in this deployment — phase 2 labor data not built.
        </p>
      ) : (
        <>
          <p className="coverage-note">
            Employment {occTile.year} · ILOSTAT DF_EMP_TEMP_SEX_OCU_NB_A (CC BY 4.0) · covered{" "}
            {occTile.countries.length}/{countries.length} MVP countries
            {delta != null && (
              <>
                {" "}
                · employment vs ILO modelled headline {delta.toFixed(1)}% (flagged, &gt;5% target)
              </>
            )}
          </p>
          <div className="coverage-scroll">
            <table className="coverage-table">
              <thead>
                <tr>
                  <th scope="col">Country</th>
                  {occs.map((o) => (
                    <th key={o.code} scope="col" title={o.label}>
                      {o.code}
                    </th>
                  ))}
                  <th scope="col">Wages</th>
                </tr>
              </thead>
              <tbody>
                {countries.map((n) => {
                  const e = occTile.countries.find((c) => c.iso3 === n.iso3);
                  const w = wageBy.get(n.iso3);
                  return (
                    <tr key={n.id}>
                      <th scope="row">{n.label}</th>
                      {occs.map((o) => {
                        const share = e?.by_occ.find((s) => s.occ_id === o.id);
                        const cell = !share
                          ? "missing"
                          : share.is_estimate || e?.coverage === "derived"
                            ? "derived"
                            : "measured";
                        return (
                          <td key={o.code}>
                            <span
                              className={`cov-${cell}`}
                              title={
                                share
                                  ? `${o.label}: ${share.persons.toLocaleString("en-US")} people${cell === "derived" ? " (derived)" : ""}`
                                  : `${o.label}: no ILOSTAT series`
                              }
                            />
                          </td>
                        );
                      })}
                      <td className="cov-wages">{w ? w.year : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="coverage-legend">
            <span className="cov-measured" /> measured&nbsp;&nbsp;
            <span className="cov-derived" /> derived / imputed&nbsp;&nbsp;
            <span className="cov-missing" /> missing (never imputed)
          </p>
        </>
      )}
    </div>
  );
}