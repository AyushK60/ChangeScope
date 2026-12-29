# M11 · PASS · explorer refinement

Track B, feature/explorer-insights. Clean baseline plan/parallel 96640ecc150b809330c447a56a70862eea3c1ba9. Tested code 6016d1469ed446e46311fb0200ea103eecf57048. No changes to shared contracts, theme, props, ingestion or analytical data.

## Reproduction and results

Windows, Node 24.22.0, i7-14650HX. Offline lockfile install `npm.cmd ci --offline --no-audit --no-fund` exited 0. Initial baseline test exited 1 (699/702). A limited-worker retry still timed out in the Python oracle and JS pathological scanner, including in isolation. On this hybrid CPU the following process-local scheduling passed without changing any assertions or timeouts. The JS prefix scan remains timing sensitive (4722 ms against 5000 ms in the final run). Coordinator should consider indexing line starts in src/ingest/jsImports.ts if this recurs.

~~~powershell
(Get-Process -Id $PID).ProcessorAffinity = 21845
$env:VITEST_MAX_FORKS='3'
$env:VITEST_MIN_FORKS='1'
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort
# separate terminal
node scripts/e2e-m11.mjs
~~~

All four gates exited 0 at baseline (702 tests, 43 files) and M11 (706 tests, 44 files). JS 666.56 → 671.12 kB, existing chunk warning. Vite served this checkout as confirmed in the transformed GraphView source. Edge 159 CDP, fresh in-workspace cache profile, ephemeral port. Browser exit 0, [55 checks](screenshots/m11/after/checks.json), zero console errors. Dev mode exposes Sigma and the graph to the harness. No external API calls.

## Review

- [Original captures](screenshots/m11/before) and [final captures](screenshots/m11/after) cover demo and dense at 1440×960 and 390×844, overview, group, focus and rehearsal. Additional expanded captures show intentional zoom. Baseline used the B harness on unchanged app code with --before in stages. The before JSON covers only the last dense phone retry. Baseline hub clicks there selected an underlying module, so two zoom steps were needed to capture the original group. The new fit supports direct hub clicks at both widths.
- Synthetic demo 28 modules / 41 imports, generated M7-style TypeScript tree via 163 intercepted GitHub responses, capped at 160 modules / 160 imports. Actual Edge pointer hover and click through apps/web → checkout and src/api → mod00, Back and Escape, negative search, Enter search, two hops, zoom, fit, rehearsal and reset. Graph JSON stayed byte-identical within each session. No graph schema, direction or semantic zoom changes.
- Measured plates flip or omit names before overlap. Dense directed arcs use staggered radii within each hop. Independent review identified overpainted phone captions and distracting context dots. Follow-up captures show unobstructed labels and a clear active line. Existing Drafting Table paper, grid, palette and type retained.
- Inset is a collapsible 2D projection of visible nodes and viewport, hidden on narrow screens. Zoom changes its pixels. Expand isolates the pane, Escape restores focus without navigating. Reduced motion emulated. Back remains reachable beside a horizontally scrollable action strip. The canvas remains visual-only and labels can be omitted at high density. Expand is for map inspection, restore for external controls. No screen reader, physical touch, remote GitHub or combined folder/ZIP verification here.

M12 authorized by owner after this checkpoint. Integrated scale and origin matrix belongs to coordinator.
