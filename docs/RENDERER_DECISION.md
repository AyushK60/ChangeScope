# Renderer decision — M1.6 evaluation

Date: 2026-10-26. Mandate: do not replace Sigma automatically; evaluate whether the existing
renderer can satisfy M1.6's requirements (containment, semantic zoom, bounds-aware camera,
reliable animation) before considering Cytoscape.js or React Flow.

## Requirements the renderer must support

1. **Containment visualization** — a visible region per architectural group that is explicitly
   *not* an import edge (docs/GRAPH_SCHEMA.md: group membership ≠ dependency).
2. **Semantic zoom** — wheel/pinch crossing a threshold expands a group through the *same*
   navigation state as clicking; zoom-out collapses with hysteresis.
3. **Bounds-aware camera** — solve the camera so the level's important nodes fit the viewport
   area that remains after reserving overlay space.
4. **Animation reliability** — cancellable transitions, no render loops, reduced-motion snap,
   survives environments without requestAnimationFrame.
5. **Scale** — 28 nodes today; 250–1,000 in M2–M4; thousands of edges eventually.
6. **Preserve the contracts** — typed `RepositoryGraph`, pure `src/graph` logic reused by tests,
   deterministic layouts, MIT licensing.

## Findings (measured, not assumed)

- Sigma's coordinate pipeline is fully documented by its own source and introspectable at
  runtime: normalization is `0.5 + (graph − center)/maxSpan` (aspect-preserving), and
  `framedGraphToViewport(coords, { cameraState })` projects under a *hypothetical* camera.
  That made bounds-aware fitting a ~100-line pure module (`src/graph/cameraFit.ts`) with a
  numerically exact recentering step — no renderer change needed.
- Semantic zoom is a policy layer over the camera state (`src/graph/semanticZoom.ts`), driven
  from the camera's `updated` event. It needs no renderer support; hysteresis lives in the pure
  policy and is unit-tested.
- Containment was the only real gap: Sigma renders nodes and edges only. It is closed with a
  2D canvas layer *beneath* the WebGL layers that draws each group's padded convex hull
  (`src/graph/geometry.ts` — pure, deterministic) from the members' live positions. The hull
  animates naturally with the existing emergence animation and dims with the presentation.
  This is ~90 lines of drawing glue; no fork, no custom WebGL program.
- Hit-testing caveat found during the spike: Sigma picks nodes by reading a pixel from its GPU
  picking framebuffer. In some embedded preview panes that readback returns nothing (verified
  against *pristine* M1.5 code, so not an M1.6 regression). M1.6 adds a self-probing fallback:
  one pointermove probe at a node's projected center after mount; if native picking cannot
  fire `enterNode`, a small CPU nearest-node fallback drives hover/click. In normal browsers
  the probe passes and the fallback stays dormant.
- Animation: the M1.5 decision to drive tweens via setTimeout (rAF-independent) is confirmed
  correct for this product — the embedded pane suspends rAF when occluded, which froze Sigma's
  own animated wheel zoom. Our transitions kept working. Node emergence now uses a bounded
  per-node stagger (≤360 ms) instead of a growing per-task queue.

## Options considered

**Option A — keep Sigma.js 3 + Graphology (CHOSEN).** All M1.6 requirements implemented on top
of the existing renderer with three small new pure modules and one canvas layer. Zero migration
risk; typed graph schema, traversals, tests and navigation contracts untouched. Performance
headroom for M2+ (WebGL). MIT.

**Option B — Cytoscape.js compound nodes.** Native containment and arrowheads, but: canvas
renderer comfortable only in the low thousands of elements (we promise thousands+), graph model
lives inside the visual instance (weakens the headless test contract), replacement of the whole
rendering/presentation layer for features we already shipped, and compound-node hit/animation
semantics would *still* need our semantic-zoom policy. Migration cost high, benefit marginal.

**Option C — React Flow (xyflow, MIT core).** Superb for app-style node editors at small scale;
DOM cost per node limits dense exploration; no built-in large-graph ergonomics; the Pro examples
the team liked are not all freely licensed. Wrong tool for a zoomable universe at this scale.

## Decision

Stay with Sigma.js 3 + Graphology (Option A). The M1.6 spike demonstrated — with running code,
not projection — that containment, semantic zoom, bounds-aware camera and reliable animation are
achievable as thin, tested layers over the existing renderer.

## Revisit triggers

- A need for built-in arrowheads or compound-node semantics *inside* the renderer (not our hull
  layer) → re-evaluate `@sigma/edge-arrow` first, Cytoscape second.
- Sustained >10k visible elements in real usage → revisit label culling and hull layer cost.
- If the GPU-picking fallback ever triggers in a *normal* browser (it must not), investigate
  Sigma's picking pipeline before considering a renderer switch.
