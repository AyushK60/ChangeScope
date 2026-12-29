# M12.5 · integration acceptance · PASS

Verified implementation d88f09f74e76253e1f3382a9abc23916d9f59e36 on integration/m9-m12, from A 98f10b5 and B 841c509. Both parents retained. No publication. Verification used a separate offline checkout populated from the combined index to protect prior screenshots. The benchmark JSON records its underlying HEAD (A). The tested source and scripts include both branches and M12.5.

## Findings closed

- Added accessible names to both hidden file inputs. The visible controls retained their styling. Production Edge exposed both button names through its accessibility tree. Pressing Enter opened the correct picker for each.
- M4 and M5 block unhandled GitHub requests in offline mode. M4 simulates the 404 and explicitly skips three live runs. The first offline retry exposed a stale recent list. Seed the captured clsx snapshot before starting the demo, then switch within that session. The final M5 run includes this corrected M4 check. Results count skips separately.
- Split traversal and diff/guardrail workloads into independent 50k tests. No operation budget, assertion or global timeout changed. Rechecked both and the 100k-edge star separately.
- M11 production checks use visible interactions and minimap output without development globals. The Python contract now describes the implemented static scanner. Full AST parsing remains outside this implementation.

## Reproduction

Use a disposable local checkout to avoid overwriting historical captures. All final commands below exited 0 on Windows, Node 24.22.0 and Edge 159. QA tools under tmp use the local package cache.

~~~powershell
npm.cmd ci --offline --no-audit --no-fund
npm.cmd install --prefix tmp --offline --no-fund --no-audit playwright-core@1.51.0 fflate@0.8.3
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
npm.cmd test -- --reporter=dot
npm.cmd test -- src/tests/negative-graph.test.ts src/tests/flow-summary.test.mjs
node scripts/e2e-m7-a11y.mjs --skip-real
node scripts/e2e-m5.mjs --skip-real
node scripts/e2e-m6.mjs --skip-real
node scripts/e2e-m7.mjs --skip-real
node scripts/e2e-m8.mjs --skip-real
node scripts/e2e-m9.mjs --skip-real
node scripts/cancel-m10.mjs
node scripts/scale-m10.mjs --integration
node scripts/e2e-m125.mjs
~~~

Run M11 and M12 on separate development and production server processes. Use npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort for node scripts/e2e-m11.mjs and node scripts/e2e-m12.mjs. Use npm.cmd run preview -- --host 127.0.0.1 --port 4174 --strictPort for both commands with --preview.

| Gate | Observed |
|---|---|
| Unit | 744/744 across 48 files, focused repeat 9/9 |
| M4 via M5 | 7 passed, 3 live skips |
| M5 | 9 passed, 2 live skips |
| M6 / M7 / accessibility / M8 | 13/13, 7/7, 10/10, 6/6 flows (67 export checks) |
| M9 / M10 | Local intake, parity, cancellation, retry, missing worker error and demo switch passed |
| M11 / M12 | 55 and 33 dev checks, 12 and 7 preview checks |
| M12.5 self-analysis | 163 modules and 470 imports in both formats. Matching coverage and insights, 25 unresolved relations, no external requests |

[Checks](screenshots/m12.5/checks.json) · [Self-analysis](screenshots/m12.5/self.json) · [Rehearsal](screenshots/m12.5/folder.jpg) · [Mobile](screenshots/m12.5/production-390.jpg) · [Cancellation](screenshots/m12.5/cancellation.json)

## Scale and limits

Generated TypeScript modules with 16 typed functions per file, chains, hubs, cycles and disconnected files. Production Edge with CSP. Single observations with other checks running, not guaranteed throughput. [Measurements](screenshots/m12.5/scale.json)

| Files | Source bytes | Edges | Dependents | Folder ready | ZIP ready |
|---|---:|---:|---:|---:|---:|
| 1,000 | 1,675,002 | 849 | 749 | 1,110 ms | 843 ms |
| 3,000 | 5,062,102 | 2,549 | 2,249 | 2,516 ms | 2,019 ms |

Worker results matched the synchronous engine. First and cached insight text matched across formats. Limits remain 3,000 files and 6 MiB aggregate. The main bundle triggers a Vite size warning (683.06 kB). GitHub coverage used simulated responses and a previously captured snapshot. No fresh positive live ingestion, physical touch testing, screen reader session or cross-browser certification. The WebGL canvas remains visual-only.
