# M1.6 acceptance — graph architecture repair & premium spatial UX

Date: 2026-10-26. Verdicts use the workspace convention: PASS / PARTIAL / FAIL with evidence.
Environment note: the embedded browser pane is partially degraded (documented in M1.5 and
re-confirmed here): GPU-picking readback, rAF, timers and the screenshot capture surface are
unreliable/occlusion-dependent. Functional evidence therefore comes from executed code paths,
canvas pixel probes, projection probes and the in-repo self-test harness; the visual pass must
still be confirmed by the product owner in a normal browser (gate unchanged from M1/M1.5).

## Verdict: PARTIAL — all functional gates PASS; final visual approval pending owner review

Functional checks executed this milestone all pass; what remains is the product-owner visual
review that M1.6 explicitly cannot grant itself.

## Checkpoint 1 — runtime stability (PASS)

- DEFECT-1 blank screen on legend hover/click: **reproduced, root-caused, fixed, regression-
  tested.** Evidence: `before-blank-screen-on-legend-hover.png` (blank page),
  console capture `NotFoundGraphError: Graph.edges: could not find the "[object Object]" node`,
  `root-emptied` React-root observation. Root cause and fix in `M1_6_DIAGNOSIS.md`.
- Error boundaries added at graph-pane and explorer level: recoverable failure card
  (components/ErrorBoundary.tsx). Recovery actions render (not browser-verified by forcing a
  crash — code path is standard React 19 class boundary; logic simple).
- Edge role sync + visible-only legend counts: unit-tested (95/95 at C1; 115/115 final) and
  verified live: overview legend shows **(7)** matching 7 rendered aggregates (was 48);
  group view graph attrs show `internal=7, cross-group=13`.
- Self-test harness (`?selftest=1`, dev-only): **8/8 PASS** live in-browser, twice (before and
  after the C2 renderer work). Covers hover-all, emphasis, pin/leave/unpin, rapid
  hover+click storm, role sync, visible counts, Escape back, console-error watch.

## Checkpoint 2 — spatial graph correctness (PASS functional; visuals pending owner)

- True semantic zoom (wheel → expand): **verified live.** Wheel-only zooming toward a group
  crossed the documented threshold (0.78× fitted overview ratio) and navigated to the group
  view — breadcrumb `packages / data`, 12 modules visible, no click. Evidence:
  `c2-wheel-expand-group-enclosure.png`.
- Zoom-out collapse: ratio raised past `1.5×` the level's fitted ratio → back one level;
  verified group→overview and focus→group live (breadcrumb + camera + visibility reads).
- Hysteresis: expand below `0.78×` vs collapse above `1.5×` — dead zone unit-tested
  (semanticZoom.test.ts); no flicker possible by construction (single navigation state).
- Click navigation intact: group click → group view; module click → focus; Esc → back.
  Verified live via both native handler path and (in the pane) the CPU fallback path.
- Containment enclosure: translucent padded convex hull under the WebGL layers, drawn from
  members' live positions, animated with emergence, alpha keyed to semantic role. Evidence:
  `c2-wheel-expand-group-enclosure.png` (expanded region), `c2-focus-view-enclosures-edges.png`
  (all groups' regions visible while dimmed). Membership visual only — no fabricated import
  edges (unit test `universe.test.ts` unchanged edge semantics).
- Bounds-aware camera: fitted overview shows all 6 groups + all 7 aggregates inside the
  viewport with no clipping (`c2-overview-fitted-camera.png`); group/focus fits center content
  in the overlay-free area (unit-tested recentering invariant). Narrow viewport path exists
  (FRAME_PAD_NARROW at <900px) — visually verified only at 1280×720 in the pane.
- Renderer decision: Sigma.js retained after a bounded spike — `docs/RENDERER_DECISION.md`.

## Checkpoint 3 — visual refinement (PASS functional; aesthetics pending owner)

- Enclosure hierarchy (expanded strongest, context secondary), softer fill/stroke, roomier
  hulls; restrained radial depth vignette on the graph pane. Evidence:
  `c3-group-view-refined-enclosure.png`.
- Hover tooltip verified live through the fallback path (logger module: label, path, language,
  group, counts).
- All navigation + legend cases re-run after polish: selftest 8/8; 115/115 unit tests;
  typecheck/lint/build clean.

## Test results (final)

| Gate | Result |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS (0 errors, 0 warnings) |
| `npm run test` | PASS — 115/115 (14 files) |
| `npm run build` | PASS — 457.85 kB / 130.02 kB gzip |
| Browser self-test (`?selftest=1`) | 8/8 PASS (live) |
| Semantic zoom live checks | PASS (expand, collapse ×2, click chain, Esc) |
| Legend live checks | PASS (hover/emphasis/pin/unpin/rapid/counts/roles) |

## NOT VERIFIED / limitations (honest list)

- **Real-recording of the 7-step user journey** (overview → zoom in → children emerge → select
  child → explore → zoom out → legend interactions): the pane's screenshot surface returns
  stale/mixed frames and its rAF/timers suspend when occluded; step-by-step functional evidence
  exists (probes + screenshots captured opportunistically), but a smooth recording was not
  obtainable in this environment. Manual reproduction: `npm run dev` → http://localhost:5173/#/demo
  → wheel-zoom toward any group → click a child → wheel out twice → hover/pin legend entries.
- Wheel zoom in the embedded pane dies after rAF suspension (Sigma's animated wheel zoom is
  rAF-based). Normal browsers unaffected. Documented in RENDERER_DECISION.md.
- Reduced-motion: implemented via existing snap paths (tweenCamera reducedMotion + nav effect);
  not re-verified with an emulated media query this milestone.
- GPU-picking fallback: verified to activate only in the degraded pane; the "probe passes in a
  normal browser" half is inferred from the pristine-code behavior (native handlers registered;
  M1 hover behavior) — owner's normal-browser pass should confirm hover tooltips natively.
- Narrow-viewport (≤900px) fitting uses the dedicated pad set but was not screenshot-verified.

## Regression protection added

- Unit: cameraFit (fitting invariants), semanticZoom (thresholds/hysteresis/capture), geometry
  (hull correctness/determinism), legend visible-only counts, universe role fidelity.
- Browser: `src/dev/legendSelfTest.ts` — repeatable in any browser via `?selftest=1` (dev build).
