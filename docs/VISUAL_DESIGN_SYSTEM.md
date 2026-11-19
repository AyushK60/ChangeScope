# ChangeScope visual design system — Drafting Table

> **Current direction (v0.6): "Drafting Table".** The palette, surface and typography rules in
> this document's *Scientific Observatory* section are historical and superseded. Behavioural
> contracts (composition, containment semantics, motion discipline, accessibility, honesty)
> still hold. See `docs/UX_ACCEPTANCE.md` § "Drafting Table art-direction amendment — v0.6" for
> the acceptance summary.

## Drafting Table foundations (v0.6)

- **Surface**: warm vellum paper `#F4EFE4`; raised sheets `#FBF7EE` / `#FFFDF8`. No vignette,
  no glass, no translucency stack. The graph canvas is exactly `#f4efe4`.
- **Inks**: primary `#1D1A15`, secondary `#5C5345`, tertiary `#6E6555` (≥ 5:1 on vellum);
  hairlines are `rgba(29,26,21,0.14)` (rule) and `rgba(29,26,21,0.32)` (strong rule).
- **Reserved accents**: vermilion `#C8451D` = impact + selection only; blueprint `#1F4E79` =
  usage / outgoing imports; amber `#9A6A12` = synthetic-provenance marker; green `#3F6B46` =
  affirmative state. Nothing decorative uses the reserved hues.
- **Group hues**: golden-angle from graph data (`src/graph/groupColors.ts`, `S46 L38–44`), tuned
  so they read as drafting inks on paper, not neon. Never hardcoded per group.
- **Typography**: editorial serif display (headings, hero), monospace for instrumentation
  (paths, revisions, counts, plate labels, uppercase micro-headers with letter-spacing),
  sans for body copy.
- **Sheet furniture**: registration L-marks, plate numbers (`FIG. 1`), scale ticks, ruled
  hairlines and a colophon. Motion is drafting-like (emerge, sweep, glow) and never idle.

## M6 comparison encodings (narrow amendment, no new tokens)

A revision comparison adds meaning to the existing Drafting Table vocabulary;
it adds no colour token and changes no reserved accent.

- **Added module** — moss `#3F6B46` (the existing affirmative ink) ring plus a
  `+` glyph above the node and the panel label "added in the after revision".
- **Content-modified module** — ochre `#9A6A12` (the existing synthetic/note
  ink) dashed ring plus a `~` glyph above the node and the label "content
  modified (Git blob SHA differs)".
- **Added import** — moss dashed rule with an arrowhead at the imported module
  (direction stays literal: A → B means A imports B).
- **Removed import** — ghosted ink-3 `#6E6555` dashes with an arrowhead; drawn
  only when both endpoints exist in the after revision, and never traversed.
- **Removed module** — listed in the panel with a struck-through id, never
  drawn on the after map; the legend states why.
- Vermilion stays reserved for impact and selection (including keyboard focus);
  blueprint stays usage. The canvas plate gains one mono readout line,
  `COMPARE · …`, in the blueprint ink used by other instrumentation readouts.
- Every encoding pairs colour with a glyph or a text label, so no meaning is
  carried by hue alone.

## Scientific Observatory (historical, v0.4–v0.5)

Locked direction: **75% Scientific Observatory + 20% Precision Engineering + 5% Spatial
Constellation.** This document is the single source of truth for the visual language introduced
by the Visual Excellence Pass. It describes what exists in code, not aspirations.

## Foundations

- **Surface**: dark graphite-navy (`--bg #0a0e13`) with a restrained radial depth vignette on
  the graph pane and hero panel — depth through light falloff, never decorative gradient chrome.
- **Glass instruments**: floating overlays (legend, context card, zoom controls, hover chips)
  use one recipe — `rgba(16,22,31,0.8)` fill, `blur(10px)`, `--border-strong` hairline, one soft
  shadow. Nothing else in the UI may introduce stronger translucency.
- **Group colors**: derived from graph data (golden-angle hues, `S52 L61` — refined, not neon;
  `src/graph/groupColors.ts`). The same group keeps the same hue at every level; palettes are
  never hardcoded per group.
- **Direction encoding** (reserved for edges only): amber `#e2a25c` = incoming dependents
  (impact side), cyan `#54b6e6` = outgoing imports (usage side), muted slate `#46597c` =
  cross-group aggregates, `#3a4f68` internal. The legend states the semantics in plain language.
- **Typography**: system sans for UI and node labels; monospace (`--mono`) for paths, revisions,
  counts metadata. Node labels 12px/500; technical metadata 11–11.5px with letter-spaced
  uppercase micro-headers.

## Graph composition

- **Overview**: groups sit on a ring whose radius is biased by cross-group connection degree —
  hubs closer to the center (shorter aggregate edges), peripheral groups at full radius
  (`computeGroupAnchors`). Aggregate edge width is capped (`1 + min(1.8, count×0.26)`) so no
  line dominates. Deterministic; no force simulation.
- **Modules** fan around their group anchor in dependency-locality order (deterministic DFS
  over internal import edges) so related modules sit adjacent on the sector ring.
- **Containment regions** (2D canvas beneath WebGL): the *entered* group draws a solid boundary
  + fill (α 0.10) + a dotted graticule ring slightly outside the boundary; context groups draw
  only a faint dotted hairline outline (α ≤ 0.3). Draw order puts the entered region last.
  Containment is a *membership* visual — it never becomes an import edge.
- **Hover** (`defaultDrawNodeHover` override): crisp double ring in the node's color + a dark
  glass label chip with a group-tinted border. Sigma's default white hover box is disabled.
- **Selection/focus**: enlarged node, near-white fill, amber/cyan edge emphasis, everything
  unrelated dimmed but visible.

## Motion system

- Camera travel: `tweenCamera` with direction-aware easing — **approach** (`easeInOutCubic`,
  680 ms) when descending into a region; **standard** (`easeOutCubic`, 540 ms) when retreating.
  Zoom buttons 220 ms, fit 380–420 ms. All tweens cancel the previous one; reduced motion snaps.
- Node emergence: 500 ms ease-out glide from the group anchor, per-node stagger 30 ms capped at
  330 ms; labels appear after emergence. Enclosure alpha tweens are synchronized to the camera
  direction (620/480 ms) on a **separate** transition player so node animation is never
  cancelled by region updates.
- Semantic zoom thresholds (documented, pure `src/graph/semanticZoom.ts`): expand below
  `0.78×` the fitted overview ratio near a group; collapse above `1.5×` the current level's
  fitted ratio. The dead zone between them is the hysteresis. Debounced camera checks
  (150 ms) + tween guard + 700 ms cooldown after each auto-navigation.
- **Idle discipline**: no timers, rAF loops or renders run while idle (verified: zero
  `afterRender` events across idle windows). All motion is interaction-driven.

## Landing ↔ explorer identity

The landing hero re-uses the explorer's language at lower fidelity: same palette, a graticule
containment ellipse around the highlighted cluster, double-ring selected node, calm edges —
slightly more cinematic (breathe animation, parallax fade on scroll), disabled under
reduced motion. The hero demonstrates architectural exploration; it never shows arbitrary
particles or fake connections.

## Accessibility & honesty rules

- `prefers-reduced-motion` disables float/breathe animations and snaps camera+emergence.
- Sizes encode a named metric (direct connection count) only; impact is always labeled
  potential; containment ≠ dependency, in copy as well as pixels.
- Legend counts always match the *visible* edges of the current view.
