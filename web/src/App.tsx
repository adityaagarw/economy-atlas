import { useEffect, useState } from "react";
import { Atlas } from "./components/Atlas";
import { FilterBar } from "./components/FilterBar";
import { Header } from "./components/Header";
import { Inspector } from "./components/Inspector";
import { Legend } from "./components/Legend";
import { Minimap } from "./components/Minimap";
import { useL0, useL1, useL2 } from "./lib/tiles";
import { useStore } from "./store";

export function App() {
  const l0Query = useL0();
  const l1Query = useL1();
  const selectedId = useStore((s) => s.selectedId);
  const lod = useStore((s) => s.lod);
  const focusedIso3 = useStore((s) => s.focusedIso3);
  const l2Query = useL2(focusedIso3);
  const [announcement, setAnnouncement] = useState("");

  // Esc chain: close inspector, then L2 -> L1. The search input handles its
  // own Esc (stopPropagation), so typing is unaffected.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))
        return;
      const s = useStore.getState();
      if (s.selectedId) s.select(null);
      else if (s.focusedIso3) {
        s.setFocused(null);
        s.setLod(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Screen-reader announcements for view/selection changes.
  useEffect(() => {
    let msg: string;
    if (selectedId) {
      const label =
        l0Query.data?.nodes.find((n) => n.id === selectedId)?.label ??
        l1Query.data?.nodes.find((n) => n.id === selectedId)?.label ??
        l2Query.data?.nodes.find((n) => n.id === selectedId)?.label ??
        selectedId;
      msg = `Selected ${label}`;
    } else if (lod === 2) msg = "Country industry view";
    else if (lod === 1) msg = "Country level";
    else msg = "World level";
    setAnnouncement(msg);
  }, [selectedId, lod, focusedIso3, l0Query.data, l1Query.data, l2Query.data]);

  const tilesMissing = l0Query.isError || l1Query.isError;
  const loading = !tilesMissing && (l0Query.isLoading || l1Query.isLoading);

  return (
    <div className="app">
      <Header />
      <FilterBar />
      <main className="canvas-wrap">
        <Atlas />
        {selectedId && <Inspector />}
        <Legend />
        {loading && <div className="canvas-status">Loading tiles…</div>}
        <Minimap />
        {tilesMissing && (
          <div className="canvas-status canvas-status-error" role="alert">
            <h2>Tiles not found</h2>
            <p>
              Could not load <code>tiles/l0.json</code> / <code>tiles/l1.json</code>. Run
              the data pipeline to produce <code>tiles/</code> at the repo root (then
              re-run <code>npm run dev</code>), or check that{" "}
              <code>web/fixtures/tiles/</code> is intact.
            </p>
          </div>
        )}
      </main>
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}
