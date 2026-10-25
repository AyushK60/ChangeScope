# M1 UX acceptance: premium semantic graph

## Visual Excellence Pass additions (Scientific Observatory) — v0.5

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
