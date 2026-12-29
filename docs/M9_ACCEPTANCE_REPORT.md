# M9 • Track A • local intake

Branch feature/local-scale. Start 96640ec, baseline repair 108ec53, implementation
9108cbcab8b91c79584e4ac4ae74c6cd936598cd, final verification target 1022c46.

## Audit and verification

- The planning baseline passed npm.cmd run typecheck, npm.cmd run lint and
  npm.cmd run build (0). npm.cmd test failed (1, 699/702). Two timing failures
  disappeared with two workers. The scanner still took 9.8s for 20k keywords.
  Reusing line offsets and limiting test concurrency restored all 702 tests
  without editing test assertions. All four commands exited 0 at 108ec53.
- Baseline demo and four intercepted GitHub requests on Edge 159.0.4402.78
  captured by node scripts/e2e-m9.mjs --baseline. No real GitHub calls.
- npm.cmd install --offline --ignore-scripts --no-audit --no-fund --prefix tmp playwright-core@1.51.0 fflate@0.8.3
  installs ignored QA tools only. Inspected cached MIT fflate Inflate. It
  buffers output per push before ondata. Selected native deflate-raw streams
  and checked actual chunks in a disposable worker. No runtime package change.
- Focused node_modules/.bin/vitest.cmd run src/tests/local-m9.test.mjs passed
  23 checks with independent ZIP32 records, inconsistent sizes, links, CRC,
  encryption, duplicate and unsafe paths, protected roots, exclusions, binary
  and invalid UTF-8, byte and entry limits, cancellation and late results.
- Independent review caught ignored wrapper removal and misleading CSV/UI
  wording. Policy now checks original paths, even for a single protected
  root. CSV labels include origin on empty tables. An intermediate lint run
  saw an unused fixture import under tmp. Moved harness output to test-results.
- Browser reproduction uses node scripts/e2e-m9.mjs after build. Vite preview
  binds 127.0.0.1:5173 with production CSP. Generated folder and ZIP contain
  identical root tsconfig, nested alias import, relative Python package and
  excluded dependency. Expect 5 of 6 analyzed, 2 imports, 0 unresolved.
  Changing src/core.ts must find src/view/main.ts via line 1. Keyboard picker,
  search hover and Enter, rehearsal JSON, coverage HTML and CSV, reset, malformed
  ZIP then retry, directory drop, stop and retry tested. No storage change,
  no off-origin local requests, only worker assets. No browser errors.
- [Landing](screenshots/m9/landing.png), [390px](screenshots/m9/mobile.png),
  [folder](screenshots/m9/folder-rehearsal.png), [ZIP](screenshots/m9/ZIP-rehearsal.png),
  [demo](screenshots/m9/demo.png), [simulated GitHub](screenshots/m9/simulated-github.png).
  Desktop 1440 × 950, narrow 390 × 844, reduced motion.

## Boundary and follow-up

GitHub and demo retain the M8 flow. Local selections pass through Landing,
the store's run token, worker, buildRepositoryGraphFromFiles, sessionFor and
existing index, rehearsal and report builders. Local origin is the generic
identity Local folder or Local ZIP. No root path, revision, comparison or cache.
In B-owned GraphView.tsx, integration can replace the generic LOCAL ANALYSIS
watermark with graph.repository.identity.toUpperCase() for local graphs.
Inspector already shows the identity below the local badge. No edits to B files.

See SECURITY.md for ZIP subset, folder API trust and policy limits. Browser
picker confirmation itself is automated. No real GitHub, Firefox, Safari,
screen-reader, combined Track B or owner-run dependency audit claim. Main-thread
graph construction remains for M10. Vite's existing chunk warning remains.

## PASS · 1022c461a9768d7cc9b34e37a929c0e3ce732217

npm.cmd run typecheck, npm.cmd run lint, npm.cmd test (725/725, 44 files),
npm.cmd run build and node scripts/e2e-m9.mjs each exited 0. Both formats
matched the expected coverage and rehearsal above. M10 may proceed.
