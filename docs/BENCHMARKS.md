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

## Not measured here

- Browser rendering time, animation frame cost, and Sigma.js behaviour (M7 Part B
  browser QA).
- Cold start, bundle evaluation and first paint.
- Real GitHub ingest latency (network-bound; Part B / real comparisons).
- Memory with a forced GC.
