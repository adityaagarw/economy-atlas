// Search: autocomplete over search-index.json (continents + countries, with
// aliases/ISO2/ISO3) plus client-side industry search of the focused country's
// loaded l2 tile (contract §7). "/" focuses; Enter/click flies + opens the
// inspector; Esc closes.

import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store";
import { cameraApi } from "../lib/cameraApi";
import { COUNTRY_VIEW_RATIO } from "../lib/renderState";
import { useL2, useSearchIndex } from "../lib/tiles";
import type { SearchEntry } from "../types";

interface Result {
  id: string;
  label: string;
  kind: "continent" | "country" | "industry";
  sub: string;
  entry?: SearchEntry;
}

function matchScore(entry: SearchEntry, q: string): number {
  const ql = q.toLowerCase();
  const fields = [entry.label, ...(entry.iso3 ? [entry.iso3] : []), ...entry.aliases];
  let best = 0;
  for (const f of fields) {
    const fl = f.toLowerCase();
    if (fl === ql) best = Math.max(best, 100);
    else if (fl.startsWith(ql)) best = Math.max(best, 80);
    else if (fl.includes(ql)) best = Math.max(best, 50);
  }
  return best;
}

export function SearchBar() {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const searchQuery = useSearchIndex();
  const focusedIso3 = useStore((s) => s.focusedIso3);
  const l2Query = useL2(focusedIso3);
  const select = useStore((s) => s.select);

  const results = useMemo<Result[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const out: Result[] = [];
    const scored: { entry: SearchEntry; score: number }[] = [];
    for (const entry of searchQuery.data ?? []) {
      const score = matchScore(entry, q);
      if (score > 0) scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score);
    for (const { entry } of scored.slice(0, 8)) {
      out.push({
        id: entry.id,
        label: entry.label,
        kind: entry.type,
        sub: entry.type === "continent" ? "Continent" : (entry.iso3 ?? ""),
        entry,
      });
    }
    // Industries of the focused country (client-side, contract §7).
    const l2 = l2Query.data;
    if (l2) {
      const ql = q.toLowerCase();
      for (const n of l2.nodes) {
        if (out.length >= 10) break;
        if (n.label.toLowerCase().includes(ql) || n.isic_section.toLowerCase() === ql) {
          out.push({
            id: n.id,
            label: n.label,
            kind: "industry",
            sub: `${l2.label} · section ${n.isic_section}`,
          });
        }
      }
    }
    return out;
  }, [query, searchQuery.data, l2Query.data]);

  // "/" focuses search from anywhere (except when already typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))
        return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function activate(r: Result) {
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
    if (r.kind === "continent" && r.entry) {
      cameraApi.flyToWorld(r.entry.x, r.entry.y, 0.667);
      select(r.id);
    } else if (r.kind === "country" && r.entry) {
      cameraApi.flyToWorld(r.entry.x, r.entry.y, COUNTRY_VIEW_RATIO);
      select(r.id);
    } else if (r.kind === "industry") {
      select(r.id);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
      setOpen(true);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = results[active];
      if (r) activate(r);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  }

  return (
    <div className="search">
      <input
        id="atlas-search"
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="atlas-search-results"
        aria-activedescendant={
          open && results[active] ? `atlas-search-opt-${active}` : undefined
        }
        aria-autocomplete="list"
        aria-label="Search continents, countries, and industries of the focused country"
        placeholder="Search countries, continents…  ( / )"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
      />
      {open && results.length > 0 && (
        <ul id="atlas-search-results" role="listbox" aria-label="Search results">
          {results.map((r, i) => (
            <li
              key={`${r.kind}:${r.id}`}
              id={`atlas-search-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "search-opt search-opt-active" : "search-opt"}
              onMouseDown={(e) => {
                e.preventDefault();
                activate(r);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="search-opt-label">{r.label}</span>
              <span className="search-opt-sub">{r.sub}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
