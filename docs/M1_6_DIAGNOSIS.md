# M1.6 Diagnosis — graph architecture repair

Date: 2026-10-26. Scope: runtime stability, legend correctness, semantic zoom, containment,
camera framing, animation coordination. Evidence in `docs/archive/screenshots/m1-6/`.

## DEFECT-1 (release-blocking): blank screen on legend hover/click — REPRODUCED

**Reproduction** (real browser, Chromium-based IAB, dev server): open `#/demo`, expand the
legend, move the pointer over any group entry (e.g. `apps / web`) or the relationship entry.

**Captured runtime evidence** (`before-blank-screen-on-legend-hover.png` shows the dead page):

```
Uncaught NotFoundGraphError: Graph.edges: could not find the "[object Object]" node in the graph.
    at Graph.edges (graphology)
    at src/components/GraphView.tsx (legend emphasis effect)
root-emptied: React root lost all children
bodyBlank: true
```

**Root cause (confirmed, not suspected).** The legend-emphasis effect in `GraphView` loops over
`universe.nodes` (objects) and called `g.edges(node)` instead of `g.edges(node.id)`. Graphology
stringifies the object to `"[object Object]"` and throws `NotFoundGraphError`. The throw happens
inside a passive effect; React 19 with no error boundary unmounts the entire root — the whole
application goes blank until a manual refresh. The failure fired on the *first* hovered entry
because the group short-circuit (`node.groupKey === highlight.groupId`) fails on the very next
group node, and the relationship branch calls `g.edges(node)` unconditionally.

**Fixes:**

1. `g.edges(node.id)` in both branches (`src/components/GraphView.tsx`).
2. Added `ErrorBoundary` (`src/components/ErrorBoundary.tsx`) around the graph pane *and* the
   whole explorer (`src/Root.tsx`): a recoverable failure card with "Try overview again" /
   "Reload" — a crash can never blank the app silently again.
3. Dev-only browser regression harness `src/dev/legendSelfTest.ts`, mounted with `?selftest=1`:
   hovers every legend entry, group emphasis, pin/leave/unpin, rapid hover+click storm, live
   edge-role sync check, visible-count check, Escape back, console-error watch. StrictMode-safe
   (single-run guard). Result: **8/8 PASS**.

## DEFECT-2: edge role metadata stale — CONFIRMED

Edges were created once with `role: 'cross-group'` and `applyPresentation` never updated the
attribute, while the legend emphasis logic matched on it. In every non-overview view, hovering
"connections between areas" therefore matched *internal* edges too.

**Fix:** `applyPresentation` now writes `g.setEdgeAttribute(edge.id, 'role', present.role)` so the
attribute always mirrors the presentation. Verified live: group view shows `internal=7,
crossGroup=13` on the rendered graph.

## DEFECT-3: legend counts include hidden edges — CONFIRMED

`buildRelationshipLegend` counted *all* presentation edges. Overview displayed **48** connections
while only 7 aggregate edges were visible (41 module edges were hidden in the universe).

**Fix:** `buildRelationshipLegend`/`buildLegendModel` now skip edges with `visible === false`
(`src/graph/legend.ts`). Overview legend shows **(7)**, matching the rendered graph.

## DEFECT-4 (defect, fix deferred to Checkpoint 2): camera framing clips the universe

Overview screenshot `before-overview-clipped.png`: four of six group nodes render outside the
viewport (labels without nodes), edges run off-canvas, large empty regions. Cause: fixed camera
ratios (`overview 1.08 / group 0.55 / focus 0.5`) with normalization-independent geometry.
Addressed in Checkpoint 2 with bounds-aware camera fitting.

## DEFECT-5 (design debt, investigated): animation coordination

`transitionPlayer` staggers each task by `tasks.length * 18` — with 4 tasks per emerging node,
later modules accumulate large delays (node 20 ≈ +1.5s). Camera tween and node transitions use
independent setTimeout loops (chosen deliberately for throttled-rAF environments); they are
cancellable and snap under reduced motion. Re-staggering per *node* (not per task) and bounded
total stagger is implemented in Checkpoint 2; rAF-based scheduling with setTimeout fallback
evaluated in `docs/RENDERER_DECISION.md`.

## Suspected but NOT the cause

- Sigma.js v3 rendering, WebGL context loss, React state races, Graphology normalization — all
  exonerated by evidence: the crash reproduces deterministically in graphology argument handling
  before any renderer call; `__csErrors` shows no WebGL events.
