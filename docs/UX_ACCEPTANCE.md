# M1 UX acceptance: premium semantic graph

## M4 additions — real data UI (coverage + evidence honesty) — v0.7 (current)

Applies on top of the Drafting Table amendment; no visual redesign, only new
panels built from the existing tokens/type system (`src/styles.css` M4 block).

- **Coverage panel (real sessions)**: a "Coverage" toggle sits in the details
  header, and the top-bar provenance chip is a real button that opens the same
  panel. It shows, always from the graph's structured coverage record: files
  analyzed (total + per language), files skipped by reason (vendored, per-file
  cap, max-files cap, oversized after decode, download failed, non-code), code
  files in the repository tree, import statements analyzed, external imports
  grouped by the resolver's stated reason, unresolved count, dynamic and
  require-syntax counts, the pinned 40-hex SHA and analysis time, and the
  honest limits (DEFAULT_MAX_FILES=160, per-file and total byte budgets).
- **Truncation is stated plainly**: when a cap applied, the panel opens with a
  highlighted sentence "This graph covers only part of the repository: N of M
  code files were analyzed".
- **Not recorded, never zero**: a pre-M4 cached snapshot without the
  structured record renders italic "not recorded" rows — the panel never
  fabricates numbers for data that was not measured.
- **Synthetic labelling**: for the demo, the same panel shows a labelled
  SYNTHETIC DEMO notice instead of statistics. A real session's explorer
  shows no "synthetic" wording anywhere except documentation/help copy.
- **Evidence traceability**: in a module focus view, every "Uses"/"Relied on
  by" row carries an expandable evidence block per relation: importing file
  (repo-relative), real `@L` line number, relation type, parser origin
  (`js-ts-importer@0.1` / `py-importer@0.1`) and the resolver note. Unresolved
  relations show file, line, specifier and reason. No source snippets are
  shown — only stored evidence.
- **Session keys are honest**: unsaved real graphs key `live:<fullName>@<sha>`
  (was the misleading `synthetic-fixture:ephemeral`); saved ones
  `snapshot:<fullName>@<sha>`. `isDemo` derives from graph data, not the key.
- **Failure honesty**: invalid text, non-GitHub URLs, 404s, simulated rate
  limits, network failures and truncated trees all leave the landing in the
  error state with NO session — the synthetic graph is never substituted. A
  quota-blocked cache save still opens the graph, chip titled "not cached
  locally".
- **Language awareness**: languages shown in the coverage panel come from node
  data; Python package markers read `pkg/__init__` (collision-free plated
  labels at group and focus level); mixed repos never imply cross-language
  edges (coverage states that languages resolve independently).
- **Landing input fix (M4)**: the URL field is `type="text"` so the advertised
  `owner/repo` shorthand and the placeholder format can actually be submitted;
  `type="url"` silently blocked both with native constraint validation.
- **M4 browser E2E**: `scripts/e2e-m4.mjs` (CDP over headless Edge, Node
  built-ins only) drives real cold ingests, coverage/evidence/search/drill
  checks, all negative flows and the demo-replacement flow at 1440×1000 and
  390 widths; results + screenshots in `docs/screenshots/m4/`.

## Drafting Table art-direction amendment — v0.6 (historical baseline for M4)

This amendment **supersedes the palette, surface and typography rules below**. Earlier sections
remain as history of how the interaction contracts were reached; their *behavioural* clauses
(navigation, containment semantics, honesty of counts, reduced motion, responsive reachability)
still apply. Only the visual language changed.

- **Direction**: a technical survey sheet on warm paper — cartography, not a dark instrument
  panel. Dark navy/cyan glass, glow accents and neon gradients are explicitly rejected.
- **Palette** (`src/theme.ts`, CSS variables in `src/styles.css`): vellum `#F4EFE4`, raised
  sheet `#FBF7EE`, ink `#1D1A15` with `#5C5345` / `#6E6555` secondaries (tertiary ink ≥ 5:1 on
  vellum); **vermilion `#C8451D` is reserved for impact and selection**, **blueprint `#1F4E79`
  marks usage/outgoing imports**. Group hues still derive from graph data (golden-angle, muted
  for ink on paper).
- **Typography**: editorial serif display for headings, monospace only for instrumentation
  (paths, revisions, counts, plate labels, micro-headers). Body copy is sans.
- **Landing**: a survey sheet — masthead and issue line, large serif hero, drafted SVG plate
  with registration marks, "field instrument" GitHub console, ticker of method claims,
  numbered trust notes, four method plates, and a closing plate with a marginal *Reading the
  plate* key plus colophon. No SaaS hero, no abstract particle field.
- **Explorer**: map is framed by a right marginalia rail (hairline at `right: 292px`) carrying
  the legend (top-right) and the contextual card (bottom-right). Sigma canvas background must
  equal `#f4efe4` exactly; the canvas has no vignette or glass.
- **Graph language**: group hubs with drafted rings + tick marks, member modules as ink dots,
  hairline import rules with arrowheads. Hover spotlights the group's members and touching
  edges and reveals labels only inside the spotlight. Area plate stack sits under each hub.
- **Legibility additions (2026-10-29 refinement)**: every node name sits on a vellum plate, and
  the cartography/hover canvases are ordered beneath Sigma's label canvas, so no edge, ring or
  spoke strikes through type. Hover annotation is placed by measured overlap in eight directions
  rather than a fixed offset; a hovered hub is annotated outside its survey ring and tied to it
  by a dashed leader drawn under labels. Dense overviews declare a tiered reduction
  (`full` / `selective` / `aggregate`) in the readout: cross-area hairlines drop first, then
  internal hairlines in areas above twelve files, with finer module ink. Hub glyph is a
  surveyed station (paper disc, inner ring, seated core, four cardinal ticks), not a crosshair.
- **Landing motion**: the survey plate is continuously alive — beads travel the three
  core-related imports and the candidate ring orbits; both stop/hide under reduced motion. The
  caption keeps its sentence without a figure number.
- **Camera**: custom Sigma bbox is set to the universe frame so fits are identical across
  visits; wide `{26,300,22,92}`, narrow `{14,14,14,140}`, phone `{14,56,14,140}` reserves.
- **Semantic zoom**: wheel/pinch only (capture-phase listeners), gated to gestures within the
  last 1.2 s; zoom buttons change camera ratio without changing semantic level.
- **Verification baseline at this amendment**: typecheck PASS, lint PASS, 225/225 tests PASS
  (19 files), build PASS; browser-verified 2026-10-29 at 1440/900/390 with cached
  `AXIOS/AXIOS @ 9D11464A75`, plus an earlier real `lukeed/clsx` GitHub ingest. The aggregate
  density *rendering* was exercised by temporarily lowering its threshold on cached axios
  (change reverted, not committed); a real >130-module ingest remains unverified because the
  unauth GitHub quota was exhausted.

## Visual Excellence Pass additions (Scientific Observatory) — v0.5 (historical palette)

- **Locked direction**: 75% scientific observatory / 20% precision engineering / 5% spatial
  constellation. Visual system documented in `docs/VISUAL_DESIGN_SYSTEM.md`.
- **Composition**: overview ring radius biased by group connection degree (hubs central);
  module sectors ordered by dependency locality; aggregate edge widths capped; no clipped
  nodes at any level (bounds-aware fitting with overlay reserves, narrow-viewport pads).
- **Containment**: entered group = solid boundary + dotted graticule ring + faint fill;
  context groups = faint dotted outlines only. Membership never becomes an import edge.
- **Hover/selection**: instrument-style hover (double ring + dark glass chip, group-tinted
  border) replaces white hover boxes; selection enlarges and colorizes focus with amber/cyan
  direction emphasis.
- **Motion**: direction-aware camera easing (approach 680 ms / retreat 540 ms), 500 ms node
  emergence with bounded stagger, enclosure alphas synced to camera direction, all transitions
  cancellable, zero rendering while idle, reduced-motion snaps.
- **Landing**: hero reuses the explorer's visual language (graticule region, selected ring,
  matched palette) with restrained breathe/parallax motion; demo + URL honesty unchanged.
- Regression protection: 115/115 unit tests, dev self-test 8/8, screenshot evidence under
  `docs/screenshots/visual-pass/`, matrix in `docs/FINAL_VISUAL_ACCEPTANCE.md`.

## M1.6 additions (semantic zoom + containment + fitted camera) — v0.4

- **True semantic zoom**: zooming toward a group with the wheel/trackpad expands it at a
  documented threshold (0.78× the fitted overview ratio) through the same navigation state as
  clicking it; zooming back out past 1.5× collapses one level (group → overview, focus →
  group). A dead zone between the thresholds prevents level flickering. Rapid navigation,
  tweening and cooldowns are guarded; `prefers-reduced-motion` snaps instantly.
- **Containment enclosure**: each expanded group shows a translucent, rounded hull region
  around its modules (color derived from the group palette) drawn beneath the graph; dimmed
  context groups show fainter regions. Membership is a *membership* visual and never becomes
  an import edge; edge directions stay source-backed.
- **Bounds-aware framing**: every semantic level (overview, group, 1/2-hop focus, narrow
  viewport, resize) fits the important nodes with node/label clearance into the viewport area
  left over after the legend, contextual card and controls are reserved. No clipped group
  nodes at overview; no empty-space extremes.
- **Stability**: legend hover/click/pin/unpin can never blank the page — the crash root cause
  is fixed and both graph pane and explorer are wrapped by error boundaries offering a
  recoverable failure state. Legend relationship counts always match the *visible* edges of
  the current view; edge role metadata always matches the current presentation.
- **Dev-only regression harness**: `#/demo?selftest=1` (dev build) runs the legend + role
  interaction suite in-browser and reports PASS/FAIL per case.

## M1.5 final additions (spatial navigation + landing) — v0.3

- **Spatial continuity**: navigation between overview, group and module focus must not feel like
  loading another diagram. One persistent renderer holds all group and module nodes in a single
  coordinate space; the camera travels to the selection, newly revealed modules emerge from their
  group anchor, context groups/modules shrink and dim without vanishing, and the containing group
  stays identifiable. Rapid navigation supersedes running animations; `prefers-reduced-motion`
  snaps instantly; the explorer stays functional where rAF is throttled.
- **Landing page**: the app opens on a product landing page (hero headline/subheading, Explore
  Demo, illustrative animated graph, four-step walkthrough, final CTA). `#/demo` opens the
  explorer; the demo's brand control returns to the landing page; browser back/forward and refresh
  work. The GitHub URL input never fakes analysis — submitting explains that live repository
  analysis arrives in M2.

## M1.5 Phase B2 additions (manager-friendly experience) — v0.2

- Graph-first workspace: the interactive graph fills the hero (~80% of the viewport below top
  navigation); no permanently open side panel; richer statistics live in a collapsible details
  section below the graph and never block navigation.
- Floating legend: semi-transparent, collapsible, top-right of the graph. Area entries derive
  names/colors/counts from the current graph data (no hardcoded group colors); connection entries
  use live counts from the current view. Hovering or pinning an entry emphasizes matching elements
  and dims the rest; dimmed elements stay visible.
- Dual-audience language: friendly explanations first, precise terms secondary ("parts of the
  application (modules)", "may need checking (candidate impact)"); a Technical-terms switch reveals
  additional technical rows. Impact is always labeled potential; sizes/disclaimers state that
  connection counts are not quality, importance or risk.
- Progressive disclosure: overview shows identity/revision, counts and navigation hints in a compact
  contextual card; a selected module gets name, connections, reliance counts, potential impact and
  an "Open technical details" affordance.
- Responsive: narrow viewports keep the hero dominant, collapse the legend to a pill, and fit the
  contextual card; details remain reachable.

## Visual bar (M1 baseline, unchanged)
Polished developer-tool aesthetic; graph is main attraction. Clear, calm colors and typography; readable nodes, directional edges/legend, contrast and hierarchy. No flashy 3D dependency universe or copy of competitor UX.

## Navigation tests
1. Overview has meaningful labeled groups, not every low-level file simultaneously.
2. Click group -> true child-node drill-down; breadcrumb/back -> overview with preserved orientation where practical.
3. Click module -> focus on it and configurable 1/2-hop neighborhood.
4. Hover -> name, full path, language, direct dependent/dependency counts.
5. Distinguish incoming vs outgoing edges (dependents vs dependencies) with legend and controls.
6. Search -> finds target and focuses or clearly says not found.
7. Fit/reset, pan, zoom, keyboard/screen reader affordance, and reduced-motion support.
8. Inspector shows real computed graph statistics from synthetic fixture, not hardcoded UI numbers.
9. Page works at desktop and narrow/mobile-ish viewport; inspector doesn't cover essential controls.
10. At least one actual browser interaction test per major path; screenshots overview/focused/narrow.

## Important design choices
- Smooth transitions are allowed but do not hide evidence, alter edge meaning, or impede use.
- Node radius based on a named metric, bounded size scaling; no fabricated 'risk score'.
- Large graphs favor collapse, level-of-detail, and selective edge rendering.
- Show clear **SYNTHETIC DEMO** tag before M2 integration.
- Accessibility includes keyboard selection/alternatives to mouse-only graph interactions.

## Product-owner gate
User must inspect real app and approve or request fixes before M2; successful automated tests alone do not constitute visual approval.
