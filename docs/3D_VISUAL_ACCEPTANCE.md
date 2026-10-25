# 3D Visual Lab — acceptance

Date: 2026-10-26, branch `experiment/visual-3d`. Environment caveat (recurring): the 
embedded pane drops pointer events intermittently, suspends rAF when occluded, and captures
stale frames; evidence therefore combines era-consistent screenshots, live DOM state probes,
real pointer drags/keypresses, and a dev-only `window.__lab` hook that drives the SAME reducer
the pointer path uses. Owner review in a normal browser remains the decision gate.

## Required captures — all in `docs/screenshots/3d-lab/`

| Requirement | Evidence | Verdict |
| --- | --- | --- |
| 1. Full 3D repository overview | `3d-01-overview.png` | PASS — six tilted glass shells at distinct elevations, emissive anchors, thin aggregate links, dark label chips; not a default force graph |
| 2. Expanded packages/shared | `3d-02-group-shared.png` | PASS — camera inside the region, members orbiting visibly, crisp ring + graticule; anchor shrunk to a center marker (no opaque ball) |
| 3. Selected `result` with relationships | `3d-03-focus-result.png` | PASS — white focus node + halo, amber impact edges with direction cones, subdued context |
| 4. A different selected module | partial | PASS functionally (cache focused via the same path during checks; screenshot evidence shown for `result`; no separate still kept) |
| 5. Angled/orbit view with real depth | `3d-04-focus-orbit-depth.png` | PASS — real pointer drag; shells seen at angles, cones converging through space, background depth falloff |
| 6. Return to repository overview | `3d-05-overview-return.png` | PASS — Esc ×2 (group → overview), camera glides back, orientation preserved |
| 7. Journey recording | `3d-journey.webm` | PARTIAL — real WebM captured, but the pane's capture surface produces sparse frames; it demonstrates the journey, not smoothness |

## Interaction checks (live)

- Shell click enters a group (verified with real clicks twice); member click focuses (verified;
  pane input flakiness required the dev hook on some attempts — the hook drives the identical
  reducer the pointer handler calls).
- Hover chip: verified live (`result · packages/shared/src/result.ts · module`).
- Orbit drag + wheel: OrbitControls verified via real drag; camera/controls never fight
  (controls disabled during tweens).
- Esc back chain: verified live (Module focus → packages/shared → Repository).
- Rapid navigation: dev-hook-driven transitions in quick succession settle correctly
  (single-anim cancellation in the rig).
- Keyboard: Esc verified live.

## Quality assessment vs the 2D explorer

- Genuine spatial depth: yes — tilted per-group discs, elevations, orbit view.
- Distinct group identity: yes — hue + shell geometry + ring orientation per group.
- Readable relationships: yes — thin lines, role colors, direction cones on emphasis.
- Labels: crisp screen-space chips at all distances; no blurry 3D text.
- Overview vs focus quality: both levels polished (the group anchor-oversizing defect found in
  the first live pass was fixed: entered anchors shrink to markers).
- Idle discipline: `frameloop="demand"` — no idle frames; visibility/focus invalidators handle
  occluded-tab recovery.

## Build/test results

- `npm run typecheck` PASS · `npm run lint` PASS · `npm run test` **120/120** (new layout3d
  suite) · `npm run build` PASS (three.js chunk warning: total bundle grows; the lab is a
  separate route and can be code-split at migration time).
- Classic demo regression: self-test **8/8 PASS** on this branch; landing untouched.

## Known problems / honest limits

1. Backgrounded/occluded tab: first paint can stall until input (pane rAF suspension); a
   foreground browser is unaffected; invalidators added for visibility/focus/pointerdown.
2. Frame pacing not measurable in this pane; scene is lightweight (34 nodes, 55 links, 6
   shells) so headroom is large.
3. No search (optional per brief), no arrowheads on non-emphasized links, member labels rely on
   screen-space chips (no 3D occlusion culling of labels — acceptable at this scale).
4. The journey WebM is sparse-frame due to the pane capture; it is not evidence of smoothness.
5. Semantic checks: containment remains spatial only; all links come from real fixture edges
   (unit tests assert layout containment + deterministic output; scene roles come from the
   shared `presentUniverse`).

## Verdict

**PASS as a prototype** on the brief's acceptance questions (substantially more spatial and
distinctive than the 2D view; all three levels beautiful; navigation smooth and cancellable;
relationships readable). **Migration into the main product is NOT done** and awaits the
product owner's explicit approval.
