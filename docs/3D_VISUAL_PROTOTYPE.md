# 3D Visual Lab — observatory prototype

Isolated proof of concept on an **experiment branch** (`experiment/visual-3d`), route
`#/visual-lab`. The 2D Sigma explorer, landing page and all graph semantics are untouched; this
prototype exists so the product owner can judge a genuinely three-dimensional foundation before
authorizing any migration.

## Run

```
npm install
npm run dev
# open http://localhost:5173/#/visual-lab
```

The classic demo remains at `#/demo`; the lab has a "Classic demo" button and the demo is
unaffected (self-test 8/8 re-run on this branch).

## Renderer packages

| Package | Version | License | Role |
| --- | --- | --- | --- |
| three | 0.180.0 | MIT | WebGL scene core |
| @react-three/fiber | 9.8.2 | MIT | React renderer for three (React 19 compatible) |
| @react-three/drei | 10.x | MIT | OrbitControls, Line2, screen-space Html labels |
| @types/three | 0.180.0 | MIT | dev types |

`react-force-graph-3d` was evaluated and deliberately **not** adopted: its default sphere +
force-directed result is precisely the generic look the brief rejects. All geometry, layout and
material language is bespoke on R3F primitives.

## Scene architecture

```
src/visual3d/
  layout3d.ts     pure, deterministic 3D layout (persistent coordinate space)
  sceneModel.ts   graph + shared presentations → renderable primitives (pure)
  VisualLab.tsx   R3F canvas, camera rig, nodes/shells/links/labels, navigation UI
```

- **One persistent space** (mirrors the 2D persistent universe): all groups and modules keep
  fixed world positions for the whole session; navigation only moves the camera and changes
  visibility/emphasis. Spatial continuity across levels is structural, not faked.
- **Layout** (`layout3d.ts`): group anchors reuse the 2D degree-weighted ring, scaled up and
  lifted onto deterministic elevations; each group's modules orbit the anchor inside a
  **per-group tilted disc** (deterministic tilt ≤ ~35°), so the six regions read as distinct
  spatial objects. Containment is spatial — modules sit inside their shell; no anchor→member
  links exist.
- **Data adaptation** (`sceneModel.ts`): visibility/emphasis/edge roles per view come from the
  same `presentUniverse` the 2D explorer uses — total semantic parity with
  `docs/GRAPH_SCHEMA.md` (amber = incoming dependents, cyan = outgoing imports, slate =
  aggregates). Import links are drawn only from real fixture edges.
- **Camera rig**: position + orbit target tweened together (700 ms, easeInOutCubic),
  preserving the user's approach direction with an upward bias; any new transition cancels the
  previous one; reduced motion snaps; OrbitControls (orbit/pan/zoom) are disabled during
  transitions so they never fight the tween.
- **On-demand rendering**: `frameloop="demand"` — zero frames while idle (no force simulation,
  no permanent link animation). Node reveal/collapse eases via frame-tick lerp that stops on
  convergence.
- **Group shells**: faint glass sphere + crisp equatorial ring in the group's disc plane (a
  second graticule ring when entered). The shell surface is click-sensitive **only in the
  overview** — inside a group its front wall must not swallow clicks aimed at members.
- **Hover**: raycast chip tooltip (label, path, kind) + node scale-up; **selection**: enlarged
  near-white focus node with a halo, emphasized links gain direction cones (85 % along the
  edge, pointing at the imported target).
- **Labels**: screen-space DOM chips (crisp at every zoom), progressive disclosure per level,
  dimmed group anchors keep their names for orientation.

## What is interactive

- Click a group shell/anchor → camera flies to the group, members reveal.
- Click a member module → focus view (amber/cyan emphasized neighborhood, direction cones).
- Drag → orbit; wheel → zoom/pan per OrbitControls; Esc / ← Back → one level back;
  Overview button → repository; Reset camera → re-fit; 1-hop/2-hop toggle in focus.
- Hover → tooltip + node emphasis.

Not in the prototype: search (optional per brief), landing redesign, real-repo anything.

## Verification

See `docs/3D_VISUAL_ACCEPTANCE.md`. Summary: full navigation journey verified with real
pointer input and keyboard (plus a dev-only `window.__lab` hook for deterministic drives in the
flaky embedded pane — same pattern as the 2D lab's `__sigma`); screenshots + journey WebM in
`docs/screenshots/3d-lab/`; 120/120 unit tests (new layout3d suite: determinism, containment,
disc-tilt variance, elevation depth); typecheck/lint/build clean; classic demo self-test 8/8.
