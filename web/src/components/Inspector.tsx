// Node inspector: label, type, value + units + year, region, share, full
// provenance record (resolved via provenance.json), measured/derived badge,
// top-5 flows from tile edges, coverage/granularity note.

import { ISIC_SECTION_LABELS, sectionColor, REGION_COLORS, REGION_LABELS } from "../palette";
import { formatPeople, formatShare, formatUsd } from "../lib/format";
import { useL0, useL1, useL2, useOcc, useProvenance, useWages } from "../lib/tiles";
import { useStore } from "../store";
import type { ProvenanceRecord, RegionCode } from "../types";

interface Flow {
  edgeKey: string;
  dir: "out" | "in";
  otherId: string;
  valueUsd: number;
  kindLabel: string | null;
  isEstimate: boolean;
  method?: string;
}

function topFlows(
  id: string,
  edges: { source: string; target: string; value_usd: number; kind?: string; is_estimate: boolean; method?: string }[],
  labelOf: (otherId: string) => string,
  limit = 5
): Flow[] {
  return edges
    .filter((e) => e.source === id || e.target === id)
    .sort((a, b) => b.value_usd - a.value_usd)
    .slice(0, limit)
    .map((e, i) => ({
      edgeKey: `${e.source}->${e.target}#${i}`,
      dir: e.source === id ? ("out" as const) : ("in" as const),
      otherId: labelOf(e.source === id ? e.target : e.source),
      valueUsd: e.value_usd,
      kindLabel:
        e.kind === "io_domestic" ? "domestic IO" : e.kind === "io_import" ? "import IO" : null,
      isEstimate: e.is_estimate,
      method: e.method,
    }));
}

export function Inspector() {
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const focusedIso3 = useStore((s) => s.focusedIso3);
  const l0 = useL0().data;
  const l1 = useL1().data;
  const l2 = useL2(focusedIso3).data;
  const provenance = useProvenance().data;
  const occ = useOcc().data;
  const wages = useWages().data;
  // job titles + headcounts live in the ILOSTAT tile; show them for any
  // country the inspector is about (focused, or the selected country node)
  const occIso3 =
    focusedIso3 ?? (selectedId?.startsWith("country:") ? selectedId.slice(8) : null);
  const occEntry = occIso3 ? occ?.countries.find((c) => c.iso3 === occIso3) : undefined;
  const topOcc =
    occ && occEntry
      ? occEntry.by_occ
          .map((s) => ({
            code: s.occ_id.slice(4),
            def: occ.occupations.find((o) => o.code === s.occ_id.slice(4)),
            persons: s.persons,
            wage: wages?.countries
              .find((c) => c.iso3 === occIso3)
              ?.by_occ.find((o) => o.occ_id === s.occ_id)?.monthly_usd_ppp,
          }))
          .filter((r) => r.def)
          .sort((a, b) => b.persons - a.persons)
          .slice(0, 6)
      : [];

  if (!selectedId) return null;

  // ---- resolve the selected node -----------------------------------------
  let typeLabel = "";
  let title = "";
  let valueUsd = 0;
  let valueCaption = "";
  let year = 0;
  let pop: number | undefined;
  let region: RegionCode | undefined;
  let pid = "";
  let sectors: { code: string; label: string; va_usd: number; share: number }[] = [];
  let industryShare: number | undefined;
  let flows: Flow[] = [];

  const labelOf = (otherId: string): string => {
    if (otherId.startsWith("country:"))
      return l1?.nodes.find((n) => n.id === otherId)?.label ?? otherId;
    if (otherId.startsWith("continent:"))
      return l0?.nodes.find((n) => n.id === otherId)?.label ?? otherId;
    if (otherId.startsWith("industry:")) {
      const parts = otherId.split(":");
      const iso = parts[1] ?? "";
      const sec = parts[2] ?? "";
      const country = l1?.nodes.find((n) => n.iso3 === iso);
      const secLabel = ISIC_SECTION_LABELS[sec] ?? sec;
      return country ? `${country.label} · ${secLabel}` : `${iso} · ${secLabel}`;
    }
    return otherId;
  };

  const continent = selectedId.startsWith("continent:")
    ? l0?.nodes.find((n) => n.id === selectedId)
    : undefined;
  const country = selectedId.startsWith("country:")
    ? l1?.nodes.find((n) => n.id === selectedId)
    : undefined;
  const industry = selectedId.startsWith("industry:")
    ? l2?.nodes.find((n) => n.id === selectedId)
    : undefined;

  if (continent) {
    typeLabel = "Continent";
    title = continent.label;
    valueUsd = continent.gdp_usd;
    valueCaption = "GDP";
    year = l0?.year ?? 0;
    pop = continent.pop;
    region = continent.hue_key;
    pid = continent.pid;
    flows = topFlows(
      selectedId,
      l0?.edges ?? [],
      (otherId) => l0?.nodes.find((n) => n.id === otherId)?.label ?? otherId
    );
  } else if (country) {
    typeLabel = "Country";
    title = country.label;
    valueUsd = country.gdp_usd;
    valueCaption = "GDP";
    year = l1?.year ?? 0;
    pop = country.pop;
    region = country.region;
    pid = country.pid;
    sectors = country.sectors.map((s) => ({
      code: s.code,
      label: s.label,
      va_usd: s.va_usd,
      share: s.share,
    }));
    flows = topFlows(
      selectedId,
      l1?.edges ?? [],
      (otherId) => l1?.nodes.find((n) => n.id === otherId)?.label ?? otherId
    );
  } else if (industry) {
    typeLabel = "Industry";
    title = industry.label;
    valueUsd = industry.va_usd;
    valueCaption = "Value added";
    year = l2?.year ?? 0;
    pid = industry.pid;
    industryShare = industry.share;
    flows = topFlows(selectedId, l2?.edges ?? [], labelOf);
  } else {
    return (
      <aside className="inspector" aria-label="Node inspector">
        <div className="inspector-head">
          <h2>Not found</h2>
          <button type="button" aria-label="Close inspector" onClick={() => select(null)}>
            ×
          </button>
        </div>
        <p className="note">
          No tile contains a node with id <code>{selectedId}</code>.
        </p>
      </aside>
    );
  }

  const record: ProvenanceRecord | undefined = provenance?.[pid];
  const derived = record != null && record.derivation !== null;

  return (
    <aside className="inspector" aria-label={`Inspector: ${title}`}>
      <div className="inspector-head">
        <div>
          <h2>{title}</h2>
          <div className="inspector-chips">
            <span className="chip chip-type">{typeLabel}</span>
            {region && (
              <span className="chip chip-region">
                <span
                  className="chip-dot"
                  style={{ background: REGION_COLORS[region] }}
                  aria-hidden="true"
                />
                {REGION_LABELS[region]}
              </span>
            )}
            <span
              className={derived ? "badge badge-est" : "badge badge-measured"}
              title={
                derived && record?.derivation
                  ? `Derived value: ${record.derivation}`
                  : "Value taken as published by the source dataset"
              }
            >
              {derived ? "derived" : "measured"}
            </span>
          </div>
        </div>
        <button type="button" aria-label="Close inspector" onClick={() => select(null)}>
          ×
        </button>
      </div>

      <div className="inspector-value">
        <strong>{formatUsd(valueUsd)}</strong>
        <span>
          {valueCaption} · USD nominal · {year}
        </span>
        {pop !== undefined && <span>{formatPeople(pop)}</span>}
        {industryShare !== undefined && (
          <span>Share of country GDP: {formatShare(industryShare)}</span>
        )}
      </div>

      {l2?.granularity === "wdi_nv_fallback" && (
        <p className="note note-honest">
          This country is not covered by EXIOBASE. Industries come from World Bank NV
          aggregates (3 segments) and no input–output edges are available
          (<code>io_available: false</code>). No IO data is fabricated for uncovered
          countries.
        </p>
      )}
      {l2?.granularity === "exiobase" && (
        <p className="note">
          EXIOBASE coverage: full input–output detail available for this country.
        </p>
      )}

      {sectors.length > 0 && (
        <section className="inspector-section">
          <h3>Sector composition (value added share)</h3>
          <ul className="sector-list">
            {sectors.map((s) => (
              <li key={s.code}>
                <span
                  className="sector-dot"
                  style={{ background: sectionColor(s.code) }}
                  aria-hidden="true"
                />
                <span className="sector-label">{s.label}</span>
                <span className="sector-value">
                  {formatShare(s.share)} · {formatUsd(s.va_usd)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {topOcc.length > 0 && (
        <section className="inspector-section">
          <h3>Top occupations · {occ?.year}</h3>
          <ul className="sector-list">
            {topOcc.map((r) => (
              <li key={r.code} className="occ-row">
                <span className="sector-label">{r.def!.label}</span>
                <span className="sector-value">
                  {formatPeople(r.persons)}
                  {r.wage != null
                    ? ` · ${Math.round(r.wage).toLocaleString("en-US")} USD PPP/mo`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {flows.length > 0 && (
        <section className="inspector-section">
          <h3>Top flows</h3>
          <ul className="flow-list">
            {flows.map((f) => (
              <li key={f.edgeKey} title={f.method ? `Method: ${f.method}` : undefined}>
                <span className="flow-dir" aria-hidden="true">
                  {f.dir === "out" ? "→" : "←"}
                </span>
                <span className="flow-other">{f.otherId}</span>
                {f.kindLabel && <span className="flow-kind">{f.kindLabel}</span>}
                {f.isEstimate && (
                  <span className="badge badge-est" title={f.method ?? "Estimated"}>
                    est.
                  </span>
                )}
                <span className="flow-value">{formatUsd(f.valueUsd)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="inspector-section">
        <h3>Provenance</h3>
        {record ? (
          <dl className="prov">
            <div>
              <dt>Source</dt>
              <dd>{record.source}</dd>
            </div>
            <div>
              <dt>Dataset</dt>
              <dd>{record.dataset}</dd>
            </div>
            <div>
              <dt>Version</dt>
              <dd>{record.version}</dd>
            </div>
            <div>
              <dt>Year</dt>
              <dd>{record.year}</dd>
            </div>
            <div>
              <dt>URL</dt>
              <dd>
                <a href={record.url} target="_blank" rel="noreferrer">
                  {record.url.length > 46 ? `${record.url.slice(0, 46)}…` : record.url}
                </a>
              </dd>
            </div>
            <div>
              <dt>License</dt>
              <dd>{record.license}</dd>
            </div>
            <div>
              <dt>Derivation</dt>
              <dd>{record.derivation ?? "—"}</dd>
            </div>
            <div>
              <dt>Retrieved</dt>
              <dd>{record.retrieved_at}</dd>
            </div>
            {record.notes && (
              <div>
                <dt>Notes</dt>
                <dd>{record.notes}</dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="note note-honest">
            No provenance record found for pid <code>{pid}</code> — contract violation,
            this should not happen.
          </p>
        )}
      </section>
    </aside>
  );
}

