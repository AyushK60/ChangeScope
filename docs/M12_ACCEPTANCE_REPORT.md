# M12 · PASS · structural insights

Track B · feature/explorer-insights · base plan/parallel 96640ecc150b809330c447a56a70862eea3c1ba9. Entered after [M11 PASS](M11_ACCEPTANCE_REPORT.md), implementation 6016d1469ed446e46311fb0200ea103eecf57048 and evidence 0c0bee59b4a5619b1406eac8f2365d37b94eb845. Tested M12 code b315c482962455d3099df3d16fe81da335bb7ac2.

## Reading the findings

Open Details → Structural insights. The collapsed section computes on first use, caches by GraphIndex in a WeakMap and resets when the index changes. All navigation uses the existing module callback. No new source assumptions, dependencies, graph fields, report changes or persistent state.

- Unique internal source → target pairs count once across evidence and relation types. Self-imports count once in each direction and form a cycle. Resolved dynamic imports count, external and unresolved imports do not. Zero known importers cannot establish that code is unused.
- Cross-directory counts use immediate parent paths, including root, independent of display groups. Direction is preserved in the count and example links.
- Reuses degreeCounts and iterative cycleComponents. One breadth-first witness per disjoint cyclic component, starting at its first sorted ID. A multi-member witness bypasses the start's trivial self-loop. Edge objects retain source, target, relation and evidence. The UI shows the first evidence record with available coordinates and origin. Missing line numbers stay absent. After independent review, deterministic code-unit tie breaking was added to witness selection to avoid locale-dependent paths.
- Linear auxiliary storage. Sorting costs up to O((V+E) log(V+E)) for ordinary map access and fixed-length keys. Five rows per list and five steps per cycle page. No all-pairs analysis, historical data or runtime predictions.

## Verification

PowerShell settings as in M11, unchanged test bounds. Each verification command below exited 0. Servers ran separately and bound only to loopback.

~~~powershell
(Get-Process -Id $PID).ProcessorAffinity = 21845
$env:VITEST_MAX_FORKS='3'
$env:VITEST_MIN_FORKS='1'
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd test -- src/tests/m12Insights.test.ts
npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort
node scripts/e2e-m12.mjs
npm.cmd run preview -- --host 127.0.0.1 --port 4174 --strictPort
node scripts/e2e-m12.mjs --preview
~~~

- 714/714 tests in 45 files, including 8 M12 tests. Build 676.89 kB JS, 73.94 kB CSS, existing >500 kB chunk warning. Focused suite includes isolated entry, chain, diamond, parallel imports, repeated evidence, self-loop, absent endpoints in unresolved records, root crossings, ties, negative direction and mutation checks. 1,000 leaves → hub gives 1,000 importers. A 10,000-node ring returned 10,000 evidence edges in one closed witness, 57 ms in one focused run on i7-14650HX, Node 24.22.0. Engine only, excludes indexing, ingestion and UI. No browser scale claim.
- [Dev checks](screenshots/m12/after/checks.json) 33 PASS, [captures](screenshots/m12/after) at 1440×960 and 390×844. Real Edge clicks, Enter selection, Back, rehearsal, Escape, reset, re-open and switching via landing. Demo result.ts has 7 direct importers, cache-index → cache → session-store → cache-index from synthetic evidence. Generated TypeScript fixture, 160 of 304 files analyzed, kernel.ts has 157 direct importers, loopA → loopB → loopC → loopA at line 1. No stale findings after switching.
- [Preview checks](screenshots/m12/preview/checks.json) 7 PASS on the production build with CSP present. Seven generated files form one loop. Checked five steps then [steps 6–7](screenshots/m12/preview/seven-step-return.jpg) including 6.ts → 0.ts and Previous steps. Fixed a test selector that originally treated the evidence caption as a button. Both runs had zero console errors. The 163 dev and 10 preview GitHub responses were CDP simulations. No live API request.

## Coordinator handoff

No pending shared-source patch. B changed GraphView, its scoped styles and locator, graph layout and plateLabels, DetailsPanel, graph/insights, milestone tests, independent CDP scripts and evidence. No edits to A's checkout, shared docs, M4–M8 captures or build settings. B stops here. In integration, reconcile shared status, verify local provenance wording and coverage totals, and run the combined folder/ZIP, worker CSP, report, comparison and scale matrix in parallel/README.md. Measure first open and cached insights separately. Keep the 160-file public fixture distinct from local scale tests. Live GitHub, physical touch, screen reader and combined M9–M10 behavior remain unverified here.
