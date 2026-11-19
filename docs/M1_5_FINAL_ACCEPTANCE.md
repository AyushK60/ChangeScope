# M1.5 final acceptance — spatial navigation + premium landing page

- Date: 2026-10-26 · Branch `main`, local only, never pushed
- Base: `e67ec55` (M1.5-B2) · Checkpoint A: `d1d9847` + `6604e0a` · Checkpoint B: see `git log --oneline -3`
- Scope: Priority 0 layout defects, Checkpoint A (continuous spatial navigation), Checkpoint B
  (premium landing experience). No M2 work was started.

## 1. Changes made

**Priority 0 — layout defects (all fixed)**
- Root cause of the bottom clipping: the hero used a hardcoded `--chrome` constant (108px) that
  underestimated real chrome height, pushing the hero bottom below the viewport. The hero now
  resolves to 100% of the visible main area through the flex layout — nothing can clip.
- Horizontal overflow: `overflow-x: hidden` on the scroll container and body; the Sigma pane is
  `overflow: hidden`; tooltips are clamped inside the pane.
- Context card: bounded (`max-height: min(52%, 340px)`, scrollable), kept inside the hero.
- Legend: starts as a compact pill on all viewports, expands on demand; all prior functionality
  (hover emphasis, pin, plain-language rows) preserved.
- Layout headroom: overview circle and module-sector radii share `GROUP_RADIUS = 1.18` so fitted
  views keep margin for labels and overlays.

**Checkpoint A — continuous spatial navigation**
- `src/graph/universe.ts`: ONE persistent coordinate space — group nodes on the overview circle,
  module nodes in their group's sector (shared anchors). `presentUniverse()` derives, per semantic
  level (overview / group / focus 1-or-2-hop), which elements are visible, emphasized or dimmed,
  and where the camera should travel. Hidden elements render invisibly (background color, ~zero
  size) so the normalization — and therefore every position — never shifts.
- `src/lib/transitionPlayer.ts`: cancellable, staggered attribute tweens on a setTimeout heartbeat
  (works where rAF is throttled/absent); a new transition supersedes the running one; cancel() on
  unmount. Deterministic clock injected → unit-tested cancellation and easing.
- `src/components/GraphView.tsx`: persistent Sigma instance + persistent graphology graph for the
  whole explorer session. Navigation applies presentations and tweens the camera; newly revealed
  modules emerge from their group anchor with staggered motion; context groups shrink/dim instead
  of vanishing; the containing group stays identifiable in focus view. Camera anchors come from
  Sigma's own normalized display data. `prefers-reduced-motion` snaps instantly.
- Invariant: invisible edges carry `hidden: true` (solid-background lines would ghost against the
  tinted gradient); invisible nodes keep the extent stable.

**Checkpoint B — premium landing experience**
- `src/routes.ts` (+ tests): hash routing `#/` ⇄ `#/demo`; browser back/forward and refresh work
  through `hashchange`; direct load of `#/demo` opens the explorer.
- `src/components/Landing.tsx` + `src/Root.tsx`: landing page with hero (headline, subheading,
  Explore Demo, GitHub URL input), an illustrative animated architecture graph (SVG — decorative,
  visually separate from the verified demo fixture), scroll-driven parallax (skipped under reduced
  motion), a four-step walkthrough (import → explore → paths → rehearse) and a final CTA.
- Honesty: submitting a GitHub URL shows "Live repository analysis is coming in M2 — nothing was
  downloaded or analyzed…" and never fakes analysis. The demo's brand control returns to the
  landing page. No GitHub downloading or APIs implemented.

## 2. Renderer / camera lifecycle

A single Sigma instance and a single graphology graph live for the whole explorer session (mounted
once per demo entry; killed on route change away from the demo). Semantic navigation mutates
presentation attributes and tweens the camera — it never remounts the renderer. Camera tweens and
transition players are both generation-based cancellable; unmount cancels everything. Draw
discipline: `refresh() + render()` only — an explicit `process()` desynchronizes hit-testing from
the presented frame in the embedded pane (documented; avoided).

## 3. How spatial continuity works

All 34 nodes exist at fixed universe positions from mount. Overview shows the 6 group nodes;
drilling into a group reveals its 6 member modules at their fixed sector positions (they emerge
from the group anchor), keeps boundary modules visible-but-dim, and shrinks/dims the other group
nodes in place. Focus travels to the module's exact position, emphasizes its neighborhood
(amber/cyan direction semantics) and dims the rest — nothing vanishes, so orientation is preserved.
Back navigation reverses through the same space (modules return to their anchors on overview).

## 4. Overflow / clipping fixes

See §1 Priority 0. Verified in-browser: `main-scroll` has no horizontal overflow; hero top/bottom
within the viewport; canvas fills the hero exactly; card fully visible; legend compact.

## 5. Exact test results

- `npm run typecheck` — PASS (0 errors)
- `npm run lint` — PASS (0 problems)
- `npm run test` — PASS **93/93** (69 prior preserved; 24 added: universe build/presentation,
  camera targets, edge-role classification, transition player easing/cancellation, hash routing)
- `npm run build` — PASS (dist 447 kB / 126 kB gzip)

## 6. Real browser interactions (embedded browser, 1440×900 + 390×844)

| Check | Result | Evidence |
| --- | --- | --- |
| P0: no horizontal overflow; hero fits; card visible; legend compact | PASS | DOM metrics (`scrollWidth<=clientWidth`, hero bounds, card bounds) on fresh tab |
| Overview → group: camera travels smoothly to the exact group | PASS | Sequential camera telemetry mid-transition: ratio 1.056 → 0.776 (mid-flight, x 0.517→0.710→0.866) → 0.55 at the group anchor |
| Persistent renderer across navigation | PASS | Same Sigma instance + canvas element across detail toggles and navigation (identity asserted) |
| Group view composition | PASS | 18 visible nodes (6 members + 6 boundary + 6 groups), 20 visible edges — exact design counts |
| Focus 1/2-hop emphasis, dim-not-vanish context | PASS (unit) | presentation tests: 5 → 7 emphasized modules at 1→2-hop, dim context > 0; M1-era real-input visual evidence for amber/cyan |
| Back (breadcrumb/crumb + Esc) | PASS | crumbs and camera return; Escape at root is a no-op |
| Landing loads; headline/steps/visual present | PASS | DOM checks + screenshot |
| URL submit honesty | PASS | Notice text captured: "Live repository analysis is coming in M2 — nothing was downloaded or analyzed…"; stays on landing |
| Explore Demo → demo; graph works after entry | PASS | `#/demo`, Sigma alive, camera at overview fit, details open works |
| Return to landing (brand control) | PASS | `#/` → landing |
| Browser back/forward | PASS | back → landing; forward → `#/demo` with live Sigma |
| Narrow viewport (390×844) | PASS | Landing single-column, headline fits; explorer hero 82% with compact legend pill (measured) |
| Reduced motion | PASS (code) | Player snaps instantly, camera duration 0, CSS kill-switch; not live-emulated (no emulateMedia in harness) |

## 7. Screenshots

`docs/archive/screenshots/m1-5/`: `checkpoint-a-overview.png` (graph-first overview, compact legend,
clean universe), `checkpoint-b-landing.png` (landing page), `legend-highlight-tools.png`
(legend emphasis), `overview-graph-first.png` (B2-era reference). Transition smoothness is
evidenced by sequential camera telemetry (§6) — the embedded pane's screenshot/recording surface
degraded during the session (see §8), so pixel captures of mid-transition frames were not
obtainable; the camera values are read directly from Sigma's state.

## 8. Remaining limitations (honest)

1. **Embedded-pane degradation**: during this session the in-app browser's capture surface
   (screenshots/recording) and input delivery became unreliable, and multi-update frames could
   present stale mixtures. All functional/telemetry evidence above was gathered while the pane was
   healthy; the final visual pass should happen in a normal browser (Chrome/Edge/Firefox).
2. No edge arrowheads (no Sigma-3 arrowhead package exists); direction is carried by edge color,
   weight, highlighting and explicit text — a custom WebGL edge program remains an M4 option.
3. Landing URL input is intentionally non-functional (M2) — it explains rather than fakes.
4. Focus camera ratios (0.5/0.55) are tuned for the 28-node fixture; large real graphs (M2+) may
   need level-of-detail tuning.
5. Playwright E2E remains deferred to M7 (per M1 report rationale).

## 9. Git checkpoints

- `e67ec55` — M1.5-B2 (base)
- `d1d9847` — feat(m1.5-A): persistent universe, transitions, Priority-0 layout fixes
- `6604e0a` — fix(m1.5-A): camera anchors from Sigma display data; hide invisible edges
- Checkpoint B commit: `feat(m1.5-B): ...` (see `git log --oneline -4`)

## 10. Verdicts

- **Priority 0: PASS** (all four defects fixed and measured).
- **Checkpoint A: PASS** (persistent renderer, spatial continuity, cancellation, reduced-motion,
  tests; visual smoothness evidenced by telemetry rather than pixel captures — pane limitation).
- **Checkpoint B: PASS** (landing, honesty, routing, entry/return, responsive; verified in-browser).

M1.5 is complete. STOP — M2 requires explicit product-owner authorization.
