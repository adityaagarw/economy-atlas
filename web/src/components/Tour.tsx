// Guided tour: a six-step narrator that flies the camera and flips the
// filters a newcomer would otherwise have to discover. Auto-starts on the
// first visit (localStorage flag); the header "?" button restarts it via the
// "atlas:tour" window event. Every step's claims point at real tiles.
import { useEffect, useState } from "react";

import { cameraApi } from "../lib/cameraApi";
import { COUNTRY_VIEW_RATIO } from "../lib/renderState";
import { useStore } from "../store";

const STORE_KEY = "economy-atlas-tour";

interface Step {
  title: string;
  body: string;
  run: () => void;
}

const STEPS: Step[] = [
  {
    title: "The world economy at a glance",
    body: "Each glowing circle is a continent — its area is GDP (World Bank WDI). The ribbons between them are trade flows (BACI/CEPII, 2023): wider means bigger. Dashed edges are estimates, and they stay flagged everywhere they appear.",
    run: () => {
      const st = useStore.getState();
      st.setLod(0);
      st.setFocused(null);
      st.select(null);
      cameraApi.resetWorld();
    },
  },
  {
    title: "Zoom into a country",
    body: "Brazil, mid-flight. A country is a ring of sectors: each colored arc is one ISIC section's share of national value added (World Bank). A bigger arc, a bigger slice of the economy.",
    run: () => {
      const st = useStore.getState();
      st.setFocused("BRA");
      st.setLod(1);
      cameraApi.flyToIso3("BRA", COUNTRY_VIEW_RATIO);
    },
  },
  {
    title: "Open the economy up",
    body: "Decomposed: industries (ISIC 2-digit) around the country, input–output chords showing who buys from whom inside the economy, and stubs for what it imports. Click any industry for its value added and flows.",
    run: () => {
      const st = useStore.getState();
      st.setFocused("BRA");
      st.setLod(2);
      st.select("country:BRA");
      cameraApi.flyToIso3("BRA", 1 / 5.2);
    },
  },
  {
    title: "Jobs and wages",
    body: "The occupations overlay rings the country with ISCO-08 major groups (ILOSTAT modelled estimates, 2025): headcount and PPP wages per occupation. Hover the ring, or read Top occupations in the inspector.",
    run: () => {
      useStore.getState().setFilters({ showOcc: true });
    },
  },
  {
    title: "Every number has a source",
    body: "Hover any node or ribbon for its value, year and a provenance id. Coverage shows which country × sector × year cells are measured vs imputed, and Method & Sources lists every dataset, vintage and license.",
    run: () => {},
  },
  {
    title: "Now explore freely",
    body: "Search countries, industries and occupations; drag the minimap; filter flows; export the visible subgraph as PNG, SVG, CSV or GeoJSON. The inspector traces any node's flows, values and provenance.",
    run: () => {
      const st = useStore.getState();
      st.setLod(0);
      st.setFocused(null);
      st.select(null);
      cameraApi.resetWorld();
    },
  },
];

export function Tour() {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);

  // first visit: open shortly after load; header "?" restarts at any time
  useEffect(() => {
    const restart = () => {
      setI(0);
      setOpen(true);
    };
    window.addEventListener("atlas:tour", restart);
    if (!localStorage.getItem(STORE_KEY)) {
      const t = setTimeout(restart, 900);
      return () => {
        clearTimeout(t);
        window.removeEventListener("atlas:tour", restart);
      };
    }
    return () => window.removeEventListener("atlas:tour", restart);
  }, []);

  useEffect(() => {
    if (open) STEPS[i].run();
  }, [open, i]);

  const close = () => {
    localStorage.setItem(STORE_KEY, "1");
    setOpen(false);
  };

  if (!open) return null;
  const step = STEPS[i];
  const last = i === STEPS.length - 1;

  return (
    <div className="tour-card" role="dialog" aria-label="Guided tour of the atlas">
      <div className="tour-step">
        Step {i + 1} / {STEPS.length}
      </div>
      <h2>{step.title}</h2>
      <p>{step.body}</p>
      <div className="tour-dots" aria-hidden="true">
        {STEPS.map((_, k) => (
          <i key={k} className={k <= i ? "on" : ""} />
        ))}
      </div>
      <div className="tour-actions">
        <button type="button" className="motion-toggle" onClick={close}>
          Skip tour
        </button>
        {i > 0 && (
          <button type="button" className="motion-toggle" onClick={() => setI(i - 1)}>
            Back
          </button>
        )}
        <button
          type="button"
          className="motion-toggle tour-next"
          onClick={() => (last ? close() : setI(i + 1))}
        >
          {last ? "Finish" : "Next"}
        </button>
      </div>
    </div>
  );
}