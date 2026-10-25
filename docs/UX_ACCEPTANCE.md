# M1 UX acceptance: premium semantic graph

## Visual bar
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
