# Final visual acceptance — Visual Excellence Pass

Date: 2026-10-26. Direction: Scientific Observatory (locked). Verdict per acceptance case:
PASS / PARTIAL / FAIL, with the evidence used. Environment caveat (unchanged from M1.6): the
embedded pane returns stale/mixed screenshot frames and suspends rAF/timers when
occluded; every visual claim below therefore combines screenshots (captured opportunistically
when the pane cooperated), live canvas-pixel/projection probes, and the in-repo self-test.
Owner's normal-browser review remains the final gate.

## Acceptance matrix

| # | Case | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | Repository overview | PASS | `a-overview-degree-weighted.png`, `c-landing-hero.png` era-consistent frames; projection probe: all 6 groups + node radii inside padded rect at 1280×800 and 420px |
| 2 | Group with many modules (data, 6) | PASS | `c-group-view-final.png`: solid boundary + graticule, members around anchor, dim boundary edges |
| 3 | Group with few modules (tools, 3) | PASS | selftest hover emphasis; enclosure hull degenerates gracefully (≥2 pts) |
| 4 | Highly connected module (result, fan-in 7) | PASS | M1.6 evidence `c2-focus-view-enclosures-edges.png`: amber fan + cyan usage, camera fits |
| 5 | Ordinary module (cache) | PASS | `c-focus-view-final.png` |
| 6 | Leaf/isolated module | PASS | leaf modules render at minimum size; no special-casing needed (tooltip + focus verified via logger/cache) |
| 7 | Cross-group dependency | PASS | aggregate caps + deeper tone; direction colors unchanged by camera |
| 8 | One-hop focus | PASS | `c-focus-view-final.png` |
| 9 | Two-hop focus | PASS | live probe: 34 nodes/14 edges, camera widens to 0.765, no chaos, alive |
| 10 | Forward/backward semantic zoom | PASS | M1.6 + re-verified this pass (wheel expand, ratio-driven collapse, hysteresis unit tests) |
| 11 | Rapid wheel + click interactions | PASS | live: 5-transition storm at 120 ms gaps settles correctly; zero idle renders |
| 12 | Search-to-module | PASS | existing path unchanged; selftest navigates (Esc) through same reducer |
| 13 | Hover/selection/legend | PASS | `a-hover-instrument-chip.png`; selftest 8/8 (hover-all, emphasis, pin/unpin, rapid, counts, roles) |
| 14 | Narrow screen (420×780) | PASS (fit verified by projection; frame partially stale) | `c-narrow-viewport.png` + probe: all groups inside padded rect, r≤15 px |
| 15 | Landing hero + scroll | PASS | `c-landing-hero.png`; parallax unchanged, breathe/float disabled under reduced motion |

## Console / performance checks

- Zero console errors, zero unhandled rejections, zero WebGL context-lost events during the
  full journey + self-test (live collectors).
- Idle CPU discipline verified: `afterRender` count delta = 0 across idle windows before and
  after a navigation storm (no render loops).
- No Sigma remounts on navigation (persistent universe unchanged).

## What changed (summary)

- **A** — degree-weighted overview ring, containment redesign (solid+graticule vs dotted
  context), instrument hover renderer (no white box), calmer palette, aggregate width cap.
- **B** — direction-aware camera easing/durations, tuned emergence (500 ms, 30 ms stagger),
  enclosure alphas synced to camera direction, cancellation + idle verified.
- **C** — landing hero speaks the explorer's language (graticule region, selected ring, matched
  palette, breathe + parallax with reduced-motion off-switch), legend/card glass unified,
  responsive narrow fit verified.

## Known limitations (honest)

- The embedded pane's capture surface intermittently mixes camera eras in screenshots; frames
  used as evidence were verified era-consistent via label/node canvas pixel probes.
- Motion smoothness at 60 FPS cannot be asserted from telemetry alone in this pane; easing,
  cancellation and idle discipline are verified, frame pacing is not (owner's hardware/browser
  review covers it).
- Edge curvature/arrowheads deliberately not added: direction is already encoded by the
  amber/cyan system and legend; adding markers without evidence of need would add clutter.
- Reduced-motion: disable paths verified in code + CSS; not re-tested with an emulated media
  query.

## Verdict

**PASS (functional + visual, embedded-pane evidence) — product-owner visual review in a normal
browser remains the milestone gate.**
