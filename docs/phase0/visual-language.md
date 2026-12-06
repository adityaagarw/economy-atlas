# Economy Atlas — Visual Language Options (Phase 0)

Status: **PROPOSAL** — pending user approval (Phase 0 exit gate).
Mockups: `visuals/option-a-geo-hybrid.svg`, `visuals/option-b-cluster-graph.svg`, `visuals/option-c-radial-orbit.svg` (schematic; node sizes illustrative, not to scale with real GDP).

## Shared encoding system (applies to all options)

| Channel | Encoding | Notes |
|---|---|---|
| Node / arc size | area ∝ value (GDP, value added, employment) | sqrt scale, min/max clamped so small actors stay visible |
| Edge width | ∝ log(flow value) | log keeps the USA–CHN ribbon from drowning everything else |
| Hue | region (6 hues) | colorblind-safe base (Okabe–Ito), brightened variants for the dark theme; final palette validated with deuteranopia/protanopia simulation |
| Sector detail | ISIC-section ring / sub-encoding at L2+ | hue stays region-stable so orientation survives zoom |
| Estimated data | dashed edge + "est." badge + reduced saturation | measured-vs-estimated toggle in filters; never silently mixed (mission §2.2) |
| Labels | semantic zoom | L0: continent/global labels; L1: country labels when spacing allows (collision-avoided); L2+: industry labels on focus |
| Background | Option A: subtle graticule + landmass hint; B/C: neutral | geography is an orientation aid, not a choropleth |
| Theme | dark default, light toggle | |

Accessibility (all options): keyboard navigation (Tab through nodes, Enter = inspect, arrows = pan, +/− = zoom), reduced-motion mode (no animated flows, instant LOD swaps), high-contrast theme, screen-reader labels on the inspector.

## Option A — Geo-anchored hybrid (recommended)

Countries sit at approximate geo positions on an infinite canvas; zooming into a country "unfolds" its industry cluster (seeded force layout inside the country disk); trade renders as bezier arcs between country nodes; occupations/firms/finance orbit as toggleable side layers. Breadcrumb + minimap + "reset to world" per brief §6.

- **Pros:** geographic intuition (the mental model is "a map of the world economy"); matches the brief's default layout (§7); chain-trace arcs follow geography and read naturally; est. edges are easy to spot as dashed arcs.
- **Cons:** edge crossings in dense regions (Europe); geo anchoring constrains pure-graph readability; label collision handling needs care.
- **Interaction:** pan (drag), zoom (wheel/pinch/breadcrumb), fly-to from search, click → inspector.
- Mockup: `visuals/option-a-geo-hybrid.svg`.

## Option B — Abstract regional clusters

No geography. Six regional clusters at stable seeded positions; force layout inside; trade as wide ribbons between clusters. Pure graph semantics.

- **Pros:** cleanest graph readability (fewest crossings inside clusters), easiest label management, chain-trace paths highlight cleanly; simplest layout engine.
- **Cons:** loses the "map" mental model — users can't orient without reading labels; density differences (Europe vs Africa) expressed by cluster size, not geography; deviates from the brief's default layout.
- Mockup: `visuals/option-b-cluster-graph.svg`.

## Option C — Radial orbit / sunburst

Concentric rings: world → continents → countries → industries; arc length ∝ GDP; trade as chords through the center; zoom expands rings.

- **Pros:** maximum density (whole economy on one screen); strong composition structure; striking for demos.
- **Cons:** chord diagrams degrade badly with many edges; loses geographic intuition; chain-trace paths tangle across rings; radial zoom is a different interaction model from the required infinite-canvas pan/zoom; highest implementation risk.
- Mockup: `visuals/option-c-radial-orbit.svg`.

## Comparison

| Criterion | A geo-hybrid | B clusters | C radial |
|---|---|---|---|
| Geographic intuition | ✓✓ | ✗ | ✗ |
| Graph readability (crossings) | ✓ | ✓✓ | ✗ |
| Label collision handling | ✓ (care in Europe) | ✓✓ | ✗ |
| Information density | ✓ | ✓ | ✓✓ |
| Chain Trace legibility | ✓✓ | ✓ | ✗ |
| Fit with infinite-canvas UX | ✓✓ | ✓ | ✗ |
| Implementation risk | medium | low | high |
| Matches brief default (§7) | ✓ | deviation | deviation |

## Recommendation

**Option A**, with Option B's cluster-interior force layout as the mechanism inside country disks (A already subsumes B's core idea). Option C is documented for completeness but not recommended for the core canvas; its ring encoding could survive as a small "composition" inset in the inspector later.

## Decisions needed

1. Choose A / B / C (or a hybrid instruction).
2. Confirm the shared encoding system (size/width/hue/dashed-est/semantic-zoom labels).
3. Dark-default theme + colorblind-safe palette sign-off (final hues validated by simulation in Phase 1).