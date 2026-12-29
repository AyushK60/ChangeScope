# Engine benchmarks (M7)

Practical measurements of the pure engine on deterministic synthetic
repositories. Measured on demand; **never part of `npm test`**. The numbers are
observations on one machine, not guarantees.

## Command

```bash
npx vite-node scripts/bench-engine.ts                     # 100/300/1k/3k/10k, 5 runs each
npx vite-node scripts/bench-engine.ts --sizes=3000 --runs=3  # narrower run
```

The script builds each repository with `buildRepositoryGraphFromFiles` (real
source strings, real scan + resolution), then times every step separately. It
prints median (max) per step. No dependency is added; `vite-node` ships with the
existing Vitest install.

## Machine and date

- Date: 2026-11-19
- OS: Windows 10.0.26300 (x64), Intel Core i7-14650HX, 24 logical cores, 23.7 GB RAM
- Node: v24.22.0 (Vite-node runner), runs per size: 5

## Synthetic shape

Seeded (mulberry32), 10 modules per directory, ~3 imports per module: sibling
imports, cross-area imports, a few high fan-in hubs, a cycle every 37th module,
plus external (`lodash`) and unresolved specifiers. The 10k row had 10,000
nodes · 19,628 edges · 2,482 unresolved · 3 cycles. Both a base and a mutated
variant (one changed file, one added module) are built per repetition so the
diff/guardrail timings compare real graphs.

## Results (median, max)

| modules | scan+resolve+build | validate | index | SCC | metrics | layout+universe | rehearsal | diff | guardrails | graph JSON | snapshot | heap |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 4.6 ms (22.2) | 0.3 ms | 0.2 ms | 0.2 ms | 0.9 ms | 3.3 ms (12.8) | 2.6 ms | 1.1 ms | 0.1 ms | 66 KB | 66 KB | 28.8 MB |
| 300 | 16.0 ms (19.7) | 0.7 ms | 0.3 ms | 0.4 ms | 1.6 ms | 13.0 ms (15.1) | 2.3 ms | 3.5 ms | 0.2 ms | 208 KB | 209 KB | 33.5 MB |
| 1,000 | 74.0 ms (85.1) | 1.5 ms | 1.4 ms | 1.2 ms | 5.4 ms | 77.2 ms (88.9) | 10.0 ms | 13.7 ms | 0.3 ms | 704 KB | 704 KB | 51.4 MB |
| 3,000 | 669 ms (702) | 7.4 ms | 4.6 ms | 4.3 ms | 26.2 ms | 779 ms (867) | 45.7 ms | 79.8 ms | 1.9 ms | 2,149 KB | 2,149 KB | 94.7 MB |
| 10,000 | 3.47 s (7.31) | 17.5 ms | 15.7 ms | 17.4 ms | 74.0 ms | 4.89 s (6.60) | 165 ms | 533 ms (691) | 4.1 ms | 7,205 KB | 7,205 KB | 207.9 MB |

**160-file ingest cap path (the real product limit), in memory:** scan + resolve
+ build 8.6 ms (11.0), 160 nodes / 290 edges, graph JSON 114 KB.

## Reading

- **Interactive up to ~3,000 modules**: at 1,000 modules the whole measured
  pipeline (build + validate + index + SCC + metrics + layout + rehearsal + diff
  + guardrails) is ~190 ms; at 3,000 it is ~1.6 s, split almost entirely between
  graph build (0.67 s) and overview layout (0.78 s). No single engine step
  exceeds 1 s median at 3,000, and the slowest maximum observed was 0.87 s.
- **10,000 modules is not interactive**: build 3.5 s and layout 4.9 s per pass,
  and the snapshot is 7.2 MB. A module count that large is outside what the
  product ingests anyway (capped at 160 files per analysis), so it is reported
  as a scaling observation, not a supported size.
- **The product's stated practical limit is the ingest cap, not the engine**:
  160 analyzed files cost ~9 ms to build and produce a ~114 KB snapshot, so the
  cap is enforced for honesty about coverage and API cost, not for performance.
- Node heap grows roughly linearly (28 MB at 100 → 208 MB at 10,000). Heap is
  sampled without a forced GC, so it overstates live memory slightly.

## Optimization made in M7 (before → after)

The first 5-run measurement showed `layout+universe` at **2.93 s median at 3,000
modules** (3.98 s max), over the 1 s budget, and at 520 ms at 1,000. Two causes:

1. `moduleLayout` recomputed the 420-iteration group-anchor relaxation that
   `buildUniverse` had just computed — the work was done twice per layout.
2. The relaxation itself did `Map.get/set` on every pairwise force inside
   O(G² × 420) iterations.

Fixes: `moduleLayout` accepts the anchors computed by the caller (buildUniverse
passes them), and the relaxation now uses numeric typed arrays while preserving
the exact iteration order and arithmetic. After: **779 ms median at 3,000**
(867 ms max) and **77 ms at 1,000** — a 3.8× and 6.7× improvement with identical
layout geometry (the layout/universe tests still pass unchanged).

## localStorage quota implication

The snapshot column is the character count of the payload `saveGraphSnapshot`
writes (identity, revision, graph, notes). Browsers apply a ~5 MB quota per
origin (some count UTF-16 code units, i.e. ~2 bytes per character), so:

- 160 files → ~114 KB, comfortably cached (the normal case);
- 1,000 modules → ~704 KB, cached;
- 3,000 modules → ~2.1 MB, cached near but under a 5 MB quota;
- ~7,000 modules → ~5 MB, at the edge; 10,000 modules → 7.2 MB, refused.

`saveGraphSnapshot` returns `{ saved: false, reason }` when storage refuses the
write (quota or private mode) and the analysis stays usable in-session; it never
throws. That path is covered by a fake storage that throws
`QuotaExceededError` in `src/tests/negative-json.test.ts` ("a storage that
refuses writes degrades to a typed refusal"). The index metadata write is also
best-effort, so a full quota degrades the cache, not the app.

## Browser render (M7)

Measured in a real (headless) browser over CDP by
`scripts/e2e-m7-perf.mjs` on the M5 large-graph fixture: ~307 generated code
files served as SIMULATED GitHub responses, capped at the product's real
160-file ingest limit. Run date 2026-11-19; same machine as the engine table
above (Windows 10.0.26300, i7-14650HX, 23.7 GB RAM); headless Edge
(`--headless=new`, GPU disabled), 1440×1000, Node v24.22.0. **No real GitHub
request is made** — the fixture is generated, labelled SIMULATED in the
results JSON.

| measurement | value |
|---|---|
| submit → graph canvas painted | 719 ms and 1,105 ms across two runs (cold vs warm Vite transform cache; run-to-run variance is real, treat ±400 ms as noise) |
| submit → loaded chip (full ingest incl. decode + parse + build + first render) | 776 ms and 1,114 ms |
| hover → tooltip visible (median of 5) | 14 ms and 30 ms across the two runs (includes CDP round-trips) |
| frame times over ~3 s of driven wheel-zoom + drag-pan (181 samples) | median 16.7 ms · p95 33.3 ms · worst 50.1 ms |
| rehearsal: click → card / → details panel | 364 ms / 804 ms |
| compare run: Run → panel (160-file union, small diff) | 1,456 ms |
| JS heap (`performance.memory`, before → after the whole run) | 10.5 MB → 38.3 MB (+27.8 MB) |

**Honest reading**

- At 160 modules the interactive tier holds up: the frame-time median sits at
  one 60 Hz frame and p95 at roughly two, during *continuous* synthetic
  zoom/pan. We do not claim 60 fps on real displays — headless compositing
  with GPU disabled is not a display, and the p95 tail (33–50 ms) reflects the
  camera-driven re-layout of the aggregate tier under worst-case input. There
  is no invented threshold here: no gate requires a specific fps, and we did
  not retrofit one. Because the median/p95 are not clearly poor, no hot-spot
  optimization was made in this step; the engine-side layout fix (3.8×) above
  already removed the dominant cost.
- Rehearsal (364 ms to the candidate card on a hub with >100 dependents) and a
  160-file comparison (1.5 s over the capped union, simulated zero-latency
  network) stay interactive.
- The heap grows ~28 MB across a full session (load + pan/zoom + rehearsal +
  compare). `performance.memory` cannot force GC, so this is an upper-bound
  observation, not a leak diagnosis.
- Dist sizes after M7: **639.89 kB JS (185.89 kB gzip) + 69.74 kB CSS
  (12.00 kB gzip)** in one application chunk plus the index. Compare, Tour and
  Coverage were deliberately **not** lazy-loaded: they render inside the
  explorer shell, the split would move tens of kB at most, and every E2E flow
  depends on their synchronous mount — an async boundary late in the release
  buys little and risks the verified flows. The pre-existing Vite
  chunk-size warning stays visible for exactly this reason.
- Not measured: real-display latency, GPU-accelerated compositing, pointer
  fidelity on trackpads, and behavior under thermal throttling.

## Not measured here (engine section)

- Real GitHub ingest latency (network-bound; Part B / real comparisons).
- Memory with a forced GC.
- (Measured as of 2026-11-19, see "Browser render" above: browser frame cost,
  ingest-to-first-paint, hover latency, rehearsal/compare latency, and
  unforced-GC heap growth. Still open: real-display latency and GPU compositing.)

## Local folder and ZIP checks through M15

On Windows with Chromium 134, one production run on generated TypeScript sources reached 1,000 modules in 1.11 s from a folder and 0.86 s from ZIP. At 3,000 modules it took 2.80 s and 2.57 s respectively. Both formats produced 2,549 edges and 2,249 candidate dependents on the larger fixture. The folder and ZIP views of ChangeScope’s development source tree agreed on 176 modules and 529 imports. These are individual measurements.
