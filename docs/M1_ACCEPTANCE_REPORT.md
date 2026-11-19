# M1 acceptance report — interactive architecture universe (synthetic demo)

- Date: 2026-10-25
- Branch: `main` (local only, never pushed)
- M0 base commit: `e6682b6` · M1 commit: see `git log -1 --oneline` after `feat(m1): ...`
- App: `npm run dev` → http://localhost:5173/ (local only)
- Data: `src/fixtures/syntheticRepo.ts` — 28 modules, 41 edges, 6 directory groups, 1 deliberate
  3-module import cycle (cache ⇄ session-store ⇄ cache-index), hub `packages/shared/src/result.ts`
  with fan-in 7, 2 isolated leaf scripts, 1 recorded unresolved import. Clearly labeled SYNTHETIC.

## Automated gates (exact commands, run 2026-10-25)

| Command | Result |
| --- | --- |
| `npm run typecheck` (`tsc -b`) | PASS — 0 errors |
| `npm run lint` (`eslint .`) | PASS — 0 problems |
| `npm run test` (`vitest run`) | PASS — 7 files, 57/57 tests |
| `npm run build` (`tsc -b && vite build`) | PASS — dist 426 kB (120 kB gzip) |

Unit tests pin the graph contract against the fixture: exact dependent/dependency sets for the hub,
exact 19-module reverse impact set, cycle SCC membership, bounded path enumeration (10 paths
main→result, truncation flag), validator negatives (dangling edge, duplicate edge, evidence-less
edge, wrong-group node, parent cycle), search ranking, navigation reducer, computed metrics
(including transitive counts 19/8 and cycle-aware "pulls in 4").

## Browser verification (real interactive session, in-app browser, 1440×900 + 390×844)

Per `docs/UX_ACCEPTANCE.md` navigation tests:

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Overview shows labeled groups, not every file | PASS | 6 group nodes only; screenshot `docs/archive/screenshots/overview-desktop.png` |
| 2a | Click group → true child drill-down | PASS | Canvas click on `packages / data` → 6 member modules + 6 slate boundary modules; inspector shows group stats (6 modules, 7 internal imports, 3 out, 3 in) |
| 2b | Breadcrumb / Back restores parent view | PASS | `repo → packages / data → cache` crumbs; Back: focus→group→overview; Esc at root is a no-op; breadcrumb links navigate |
| 3 | Click module → focus + configurable 1/2-hop | PASS | 1-hop and 2-hop toggles re-lay the neighborhood (dependents left/amber, dependencies right/cyan, cycle peers top); hop buttons `aria-pressed` |
| 4 | Hover → name, path, language/kind, direct counts | PASS | Tooltip on group node: "packages / data · group · 6 modules · directory grouping · imports 3 · imported by 3"; on module: path + language + kind + counts |
| 5 | Incoming vs outgoing distinguished + legend | PASS | Amber = "is imported by (candidate impact)", cyan = "imports (usage)"; legend in footer; inspector lists ↓ imports / ↑ imported by |
| 6 | Search finds target / says not found | PASS | "zzz-no-such-module" → explicit "No modules match" status; "session" → select → focus view with breadcrumbs; `/` shortcut focuses search |
| 7 | Fit/reset, pan, zoom, keyboard, reduced motion | PARTIAL | Zoom in/out/fit verified changing camera ratio (1 → 0.706 → …; fit returns to 1.0). Keyboard: all controls are native buttons/inputs, Escape = back, `/` = search, inspector lists are keyboard-navigable. Reduced motion: `matchMedia` + CSS `@media (prefers-reduced-motion)` implemented and unit-level reviewed; not live-emulated in this browser (no `emulateMedia` in harness surface) |
| 8 | Inspector shows computed stats, not hardcoded | PASS | Repository metrics (28/41/6/3/1) match fixture; module view: cache = 1 import, 3 imported-by, 8 candidate impact, 4 transitive pulls-in, cycle warning, example path server→router→cart→cart-repo→cache — all from `src/graph` at runtime |
| 9 | Works at desktop and narrow viewport | PASS | Narrow 390×844: inspector starts collapsed (graph 496px tall), "Show details" opens a 42vh scrollable drawer; search/metrics wrap; essential controls stay visible. Screenshot `docs/archive/screenshots/overview-narrow.png` |
| 10 | Screenshots overview / focused / narrow | PASS | `docs/archive/screenshots/overview-desktop.png`, `module-focus-desktop.png`, `group-view-desktop.png`, `overview-narrow.png` |

Direction honesty: no arrowheads (Sigma trade-off, documented in `docs/ARCHITECTURE.md`); direction
is encoded by edge color + legend + exact inspector lists; edge `A → B` = A imports B everywhere.

## Verification method notes (honest reporting)

- Early-session interactions used **real input**: hover tooltips (twice), canvas drill-down clicks
  (twice), inspector buttons, search typing/selection, Escape and `/` keys.
- Mid-session the automation harness stopped delivering button presses to this embedded pane
  (instrumented listeners showed `cua.click` producing only `mousemove`; even plain HTML-button
  Playwright clicks timed out), so remaining canvas interactions were replayed with
  `MouseEvent` sequences identical to the ones Sigma handles, and buttons via DOM `.click()`.
  This is documented as a harness limitation, not app behavior.
- This embedded pane never fires `requestAnimationFrame` (0 callbacks in 300 ms, measured), so
  Sigma's rAF-based scheduled renders/redraws never run here. The app now draws the first frame,
  every camera-tween step, and container resizes synchronously (`src/lib/cameraTween.ts`,
  `ResizeObserver` in `GraphView.tsx`), which also makes zoom/fit functional in such contexts.
  On normal browsers the same code path is simply immediate redraw.
- Playwright E2E suite: **deferred** (rationale: the built-in browser harness already executed the
  required interaction paths; adding Playwright means browser downloads — proposed for M7
  hardening per ENGINEERING_GATES). Not silently skipped: tracked as a limitation below.

## Limitations (known, honest)

1. Edge direction has no arrowheads (renderer trade-off, documented; revisit `@sigma/edge-arrow` in M4).
2. Wheel-zoom animation relies on Sigma's rAF loop: functional in normal browsers, not in rAF-less
   embedded panes (zoom buttons and fit work everywhere).
3. Reduced-motion honored by code (instant camera snaps + CSS kill-switch) but not live-emulated here.
4. Playwright E2E deferred to M7 (see above); unit tests + harness-driven browser session cover M1 gates.
5. The synthetic fixture is small (28 nodes); large-graph behaviors (label density, LOD) are untested by design until real data (M2+).
6. `window.__sigma` dev-only debug hook exists under `import.meta.env.DEV` for acceptance tooling.

## Not in M1 (per contract)

GitHub import, real code parsing, ML, backend/server, competitor UI copying — none implemented.

## Product-owner gate

Automated checks alone do not constitute visual approval. The owner must open the app
(`npm run dev`, http://localhost:5173/), interact with overview → group → focus → search → back,
and approve or request fixes before M2 starts.
