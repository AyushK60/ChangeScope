# ChangeScope architecture decision record — v0.1 (M0)

## Scope of this document

M0 decisions that later milestones build on: frontend stack, graph renderer selection, and the
separation between graph data (pure, testable) and graph rendering (interactive). Product scope
itself lives in `docs/PRODUCT_SPEC.md`; edge semantics in `docs/GRAPH_SCHEMA.md`.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| UI framework | React 19 + TypeScript (strict) | Contract-ready typing for the graph schema; broad tooling |
| Build/dev server | Vite 7 | Fast local-first workflow; no backend in M1 |
| Renderer | **Sigma.js 3 + Graphology** | See comparison below |
| Unit tests | Vitest 3 | Runs the same TypeScript graph code the UI uses, headlessly |
| Lint / types | ESLint 9 (flat config, typescript-eslint) + `tsc` | `npm run lint` / `npm run typecheck` are separate gates |

## Renderer comparison (evaluated for M1+, thousands of directed relationships)

Factual comparison of the three candidates. Licensing from each project's published license text.

| Criterion | Sigma.js 3 + Graphology | Cytoscape.js | React Flow (xyflow) |
| --- | --- | --- | --- |
| Rendering | WebGL 2 (canvas fallback); built for large-graph exploration; commonly used with 10k+ nodes/edges | HTML5 canvas; comfortable in the low thousands of elements, needs edge culling beyond that | SVG edges + DOM nodes; excellent for editors, DOM cost per node limits dense graphs |
| Data model | Graphology: standalone typed graph model + algorithms; usable headlessly in Node/tests, independent of any renderer | Model lives inside the Cytoscape instance (headless mode exists but ecosystem centers on the visual instance) | Flow-model keyed to React nodes; graph theory is out of scope |
| Drill-down / semantic zoom | Not built in (by design); we own a semantic state machine (overview → group → module) and rebuild the rendered subgraph per level | Built-in layouts and element show/hide; drill-down typically via style/visibility filtering | Node/edge show/hide trivial; strongest for app-style panels rather than dense exploration |
| Direction encoding | Edge color/width programmable; no built-in arrowheads (trade-off accepted, see below) | Built-in `target-arrow-shape` arrowheads | Trivial (SVG markers) |
| React integration | Thin: own `useEffect` lifecycle around Sigma instance (~150 LOC), no wrapper dependency needed | Community wrappers of varying maintenance | Native React |
| License | Sigma.js MIT; Graphology MIT | MIT | MIT core (attribution requested; paid Pro components optional) |

### Decision: Sigma.js 3 + Graphology

Rationale:

1. **Performance headroom.** The product promise is "thousands of directed relationships" that stay
   interactive; WebGL rendering is the only one of the three designed for that scale first.
2. **Testable data model.** `docs/GRAPH_SCHEMA.md` requires graph data independent of layout and
   rendering, and traversals reused by UI and tests. Graphology is a plain data structure we can
   instantiate in Vitest without a DOM; the reverse-impact traversals used by the UI are the same
   functions the tests exercise.
3. **Deterministic layouts.** Force-directed animation fights reproducible screenshots and tests.
   Neither Sigma nor the contract demands it: we compute deterministic layouts in-repo (rings by
   semantic role), so identical input always yields identical geometry.
4. **License-clean.** MIT across the board.

Accepted trade-offs (revisited if they bite):

- **No built-in arrowheads.** Direction is encoded by (a) the legend "`A -> B` means A imports B",
  (b) edge color once a module is focused — cyan for outgoing imports, amber for incoming
  dependents — and (c) exact incoming/outgoing lists in the inspector. If arrowheads become
  necessary, `@sigma/edge-arrow` is a drop-in candidate to evaluate.
- **Lower-level styling** than Cytoscape/React Flow; we own label budget and interaction glue.

## Module layout (code architecture)

```
src/
  graph/        pure data layer: types, validation, traversal, metrics, layout, view models,
                search, groupColors (derived palette), plainLanguage (dual-audience terms),
                legend (legend model + emphasis rules), universe (persistent space + presentations)
  fixtures/     synthetic RepositoryGraph (clearly labeled, evidence origin 'synthetic-fixture')
  state/        navigation state machine (pure reducers, unit-tested)
  lib/          cameraTween (rAF-independent camera animation),
                transitionPlayer (cancellable staggered attribute tweens)
  components/   React shell: Root (hash routing), Landing, graph pane (persistent universe
                renderer), floating legend, contextual card, details panel, breadcrumbs, search
```

Rules:

- `src/graph` and `src/state` must not import React or Sigma; they run headlessly in Vitest.
- The React layer only renders presentations derived by `src/graph/universe.ts`; it never
  recomputes traversals inline, so UI numbers and test numbers come from one implementation.
- Node sizes are bounded functions of a **named metric** (direct degree), never a "risk score".
- Group colors are **derived from graph data** (`buildGroupColorMap`, golden-angle hues, hex for
  the WebGL renderer) — never hardcoded per repository group.
- Legend emphasis rules are pure functions (`src/graph/legend.ts`); the renderer applies them by
  direct attribute mutation (Sigma's hover mechanism) — dimmed elements stay visible.

## Persistent universe navigation (M1.5 Checkpoint A)

One Sigma instance and one graphology graph hold all 34 nodes (6 groups + 28 modules) at fixed
positions for the whole explorer session. Semantic navigation never remounts the renderer:
`presentUniverse()` derives per-level visibility/emphasis/camera, newly revealed modules emerge
from their group anchor with staggered cancellable tweens, context dims without vanishing, and the
camera anchors come from Sigma's own normalized display data. Hidden elements render invisibly
(bg color, ~zero size; edges use `hidden`) so the normalization — and therefore every position —
stays stable. Draw discipline: `refresh() + render()` only; do NOT call `process()` outside mount
(it desynchronizes hit-testing from the presented frame in embedded panes).

## Landing page (M1.5 Checkpoint B)

Hash routing (`#/` ⇄ `#/demo`) via `src/routes.ts`; `src/Root.tsx` switches between `Landing`
and the explorer. The landing's URL input honestly explains that repository analysis arrives in
M2 and never fakes an analysis. The illustrated hero graph is decorative SVG, visually separate
from the verified demo fixture.

## M1.6 — semantic zoom, containment, bounds-aware camera

Three new pure modules in `src/graph` (unit-tested, headless):

- `semanticZoom.ts` — wheel/pinch navigation policy. Expanding a group by zooming uses the
  same reducer actions as clicking; expand below `0.78×` and collapse above `1.5×` of each
  level's fitted ratio form a hysteresis dead zone. GraphView debounces camera `updated`
  events and guards against its own tweens plus a cooldown.
- `cameraFit.ts` — bounds-aware camera: fits the level's undimmed nodes (with node+label
  clearance) into the overlay-free viewport rect, recentered exactly on that rect via a 2×2
  projector solve, then verify-and-relax by real projection. Replaces all fixed ratios
  (including on resize).
- `geometry.ts` — deterministic convex hull + outward expansion for group enclosures.

Renderer additions (GraphView): a 2D hull canvas beneath the WebGL layers draws each expanded
group's containment region from members' live positions (membership visual — never import
edges); a separate alpha transition player prevents emergence-task cancellation; emergence
stagger is bounded per node (≤360 ms). `buildUniverse` normalization now replicates Sigma's
exactly (`0.5 + (x − center)/maxSpan`, aspect-preserving, no flip) — camera targets, semantic
zoom capture and fitting all share Sigma's framing space. Sigma is retained after a bounded
evaluation (see `docs/RENDERER_DECISION.md`); the GPU-picking probe + CPU fallback keeps
hover/click alive in embedded panes whose framebuffer readback is dead (self-probing, dormant
in normal browsers). Crash containment: `ErrorBoundary` wraps the graph pane and the explorer
root — renderer/graph failures degrade to a recoverable card, never a blank page.


## Verification hooks

- `npm run typecheck` / `npm run lint` / `npm run test` / `npm run build` — all must pass before a
  milestone commit.
- Browser verification uses the real dev server (`npm run dev`) with interactive checks; see
  `docs/M1_ACCEPTANCE_REPORT.md`.

## Revisit triggers

- Graphs > ~50k edges where label culling degrades → revisit layout levels-of-detail.
- M4 real-repo import if edge arrowheads are required for readability → evaluate `@sigma/edge-arrow`.
- If Cytoscape-style built-in layouts ever become needed, Graphology's ecosystem
  (`@graphology/layout`) keeps us in-place rather than forcing a renderer switch.
