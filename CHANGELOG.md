# ChangeScope changelog

Plain-language history of the staged build (M0–M8). Every claim below points at
a real commit in this repository. The project was built milestone by milestone,
with gates and evidence recorded in `STATUS.md` and `docs/` at each step.

## 0.10.0 — M8 evidence-backed exportable reports (2026-11-21)

Reports whose every number is recomputable from the graph, exported locally as
JSON, CSV and HTML. Version 0.10.0 rather than 1.0.0: the same honest NOT RUN
that held back 1.0.0 at M7 still stands (the M5 `pallets/itsdangerous`
real-repository E2E flow has never run against live GitHub; owner decision
pending). All M8 gate criteria themselves passed — see `STATUS.md` and
`docs/screenshots/m8/e2e-results.json`.

### M8 — reports, serializers, export controls, verification

- **Report model** (`src/report/model.ts`): typed `ReportDocument` for
  rehearsal, compare and coverage, built only from results the app already
  holds — never a second analysis path. Every report carries a provenance
  header (tool version from `package.json` via a typed import, injectable
  clock, repository identity/ref/pinned SHA, data origin in the session
  chip's wording, the coverage statement with honest nulls for pre-M4
  snapshots) and a reproduce block (module ids + budget, pinned refs + SHAs +
  boundary rules). Demo data is always labelled `SYNTHETIC DEMO`. 17 unit
  tests including determinism and a banned-vocabulary audit extended to every
  new file (`M8(1)`).
- **Serializers** (`src/report/json.ts`, `csv.ts`, `html.ts`): plain JSON
  that round-trips to the document; RFC 4180 CSV, one file per table, CRLF
  rows, optional UTF-8 BOM, formula-injection defence (cells beginning with
  `= + - @` tab or CR get a leading quote); a self-contained script-free HTML
  page with one shared escape function, semantic tables, a visible provenance
  block and a print stylesheet. Tests: golden checks, hostile-name suites
  (`<img src=x onerror=...>`, `=HYPERLINK(...)`, RTL override, zero-width,
  200-char, emoji), CSV round trip through a parser written in the test, and
  re-derivation of every number from the graph fixtures (`M8(2)`).
- **Export controls** (`src/components/ExportMenu.tsx`): a shared keyboard
  operable menu (JSON / CSV / HTML / Print) on the Rehearsal, Compare and
  Coverage panels; Blob + object URL + temporary anchor with the URL revoked;
  file names from a sanitised identity-refs-kind-date slug; completion
  announced once in a polite status region; Escape closes and restores focus;
  disabled with an explanation when there is nothing to export (synthetic
  coverage); calm error line instead of a crash on Blob/quota failure. The
  print entry downloads the HTML report and says to open and print it — the
  app never opens tabs and the CSP stays unchanged (`M8(3)`).
- **Browser verification** (`scripts/e2e-m8.mjs`, 6 flows, 67 checks, all
  PASS, SIMULATED GitHub responses): demo rehearsal exports parse and match
  both the panel DOM and the pure engine on the same loaded graph;
  keyboard-only export works; the exported HTML opens standalone from
  `file://` with zero script elements and zero console errors; simulated-repo
  coverage and comparison exports match engine truth; hostile names are
  neutralised in CSV and escaped in HTML in the real browser; a simulated
  Blob failure stays calm; no horizontal overflow at 1440 and 390 with the
  menu open. Regressions re-run: e2e-m4 `--skip-real` 7/7, e2e-m5 10 pass /
  1 PARTIAL (the standing itsdangerous NOT RUN), e2e-m6 13/13, e2e-m7 7/7
  (`M8(4)`).
- **Docs and example**: "Reports" section in `README.md`; field-by-field
  `docs/REPORT_FORMAT.md`; export threat model in `docs/SECURITY.md`; an
  example rehearsal report generated from the synthetic demo committed at
  `docs/examples/rehearsal-report-demo.html` (plus `.json`), labelled
  synthetic in its provenance (`M8(5)`).

## 0.9.0 — M7 local release (2026-11-19)

Hardening, browser QA, benchmarks, accessibility, README and the local release
cut. Version 0.9.0 rather than 1.0.0: one honest NOT RUN remains in the gate
evidence (the M5 `pallets/itsdangerous` real-repository E2E flow has never run
against live GitHub — it needs an owner token or a committed seed), and 1.0.0
is left as a deliberate owner decision after that run. See `STATUS.md`.

### M7 — reliability, security, performance, accessibility, release

- **Independent hostile-input and fuzz suites** (`178fbe7`): five new test
  files (110 tests) attacking the scanners, resolver, ingest, graph shapes and
  storage paths, plus minimal real fixes they exposed — a JSX-text false
  positive, a duplicate tree-path race, typed 200/base64 failure handling, a
  decoded-byte budget, a BOM-in-tsconfig case, O(n²) snapshot behavior,
  hostile graph shapes, storage-read refusal, `..` Python roots, and iterative
  shortest-path counting.
- **Engine benchmarks and a layout hot-spot fix** (`c5f8966`): engine
  measurements for 100 → 10,000 modules in `docs/BENCHMARKS.md`; the overview
  layout was rebuilt around typed arrays and reuse of group anchors — 3,000
  modules went from 2.93 s to 0.78 s, 1,000 from 520 ms to 77 ms, with
  identical geometry and unchanged layout tests.
- **Scanner regression fix** (`95ce7b5`): a static import after a generic type
  alias (`type A = Array<string>`) is no longer dropped.
- **Security hardening** (`39d453d`): a strict CSP meta in `dist/` (stripped
  only for `vite dev`), `referrer no-referrer`, a banned-API and namespaced-key
  scan, token-handling tests (URLs, logs, errors, snapshots), and
  `docs/SECURITY.md` (threat model).
- **Graceful degradation** (`696372d`, `2ad0e38`): honest fallback cards when
  WebGL is unavailable and when storage refuses reads/writes, with typed
  errors and unit tests; tour-hint storage routed through `safeLocalStorage`.
- **Hostile and degraded-condition browser QA** (`c09c86a`): the `e2e-m7.mjs`
  suite (7 flows) drives hostile names, WebGL-off, blocked storage, corrupted
  cache, offline, mid-flight navigation and rapid abuse in a real browser —
  finding and fixing a real bug: the demo auto-start could silently discard an
  in-flight comparison.
- **Cold start and static hosting** (`f87301c`): a fresh-clone verification
  (`npm ci` → typecheck → lint → test → build → preview), a static server
  (`scripts/serve-dist.mjs`) verified at `/` and under `/changescope/`, and a
  CI workflow file (typecheck, lint, test, build).
- **Accessibility audit and fixes** (`52a2585`): a new 10-flow browser audit
  (`scripts/e2e-m7-a11y.mjs`) — keyboard-only walkthrough including the rule
  editor, dialog focus containment and restoration, announce-once live
  regions, `aria-describedby` error links, color-encoding alternatives, a
  full alpha-composited contrast sweep, 200% zoom and 320 px reflow,
  `prefers-reduced-motion` and forced-colors. Real fixes: a modal focus hook
  for the compare dialog and tour, visible focus rings on inputs that had
  `outline: none`, a landing `<main>` landmark, an inverted rehearsal hover
  (ink-on-vermilion was 3.57:1) and a darker `--ochre` (badge was 4.12:1).
  The canvas's screen-reader gap is stated honestly in `README.md` and
  `docs/UX_ACCEPTANCE.md`.
- **Browser render benchmarks** (`c79223c`): `scripts/e2e-m7-perf.mjs`
  measures ingest-to-paint, hover latency, frame times under driven pan/zoom
  (median 16.7 ms / p95 33.3 ms at 160 modules), rehearsal, compare and heap
  growth; recorded in `docs/BENCHMARKS.md`.
- **README, screenshots and hygiene** (`c7ab930`): the README rewritten for a
  first-time visitor with fresh current-design screenshots captured through
  the E2E harness (`scripts/e2e-m7-shots.mjs`, SIMULATED fixtures), M1-era
  screenshots archived to `docs/archive/screenshots/` with an index, and the
  package description updated. Banned-vocabulary copy fixes landed here too
  (footer, landing plate, legend).

### M6 — revision comparison and deterministic guardrails (`7eac53e` … `d476aed`)

- Revision-pair ingest pinned to full 40-hex SHAs with union file selection
  and blob reuse (`7eac53e`); the compare cache makes a repeat comparison of
  the same pair cost zero API calls.
- A graph diff engine with symmetry and cycle tests (`6e4f7fe`) and plain
  counts (added / removed / modified modules and imports).
- Deterministic guardrail rules — cycles, production-imports-test, and
  user-defined area/path boundaries — evaluated with per-edge evidence tags
  distinguishing "introduced by this change" from pre-existing (`0443ed4`).
  PASS/FAIL against stated rules only; no grades or probabilities anywhere.
- The compare UI (`554eb68`): the after-revision map with a labelled diff
  overlay, evidence lists, coverage of the compared subset, a rule editor
  persisted per repository, and JSON export/import. Removed modules are
  listed, never drawn; ghost edges are display-only.
- Real evidence from a live comparison (`4deb329`): `lukeed/clsx`
  v2.0.0 → v2.1.1, 18 API calls, cached repeat with zero calls.
- Accessibility and copy audit for the compare surfaces (`7863cb5`).

### M5 — guided exploration, rehearsal and tour (`c3847a0` … `c8e2a9d`)

- The pure rehearsal engine (`c3847a0`): reverse-reachable candidate
  dependents by hop distance with real import-path evidence, plus test-file
  mapping two labelled ways (traced through imports vs matched by file
  naming), with static-analysis caveats everywhere.
- The guided tour (`c316204`, `0a4c827`): at most six graph-derived steps
  focusing the real map; steps that do not apply are skipped.
- The rehearsal UI (`0a4c827`): multi-module changes, hop evidence paths, and
  an honest "no static dependents found" state.
- The M5 browser E2E harness (`af6a2e7`) with simulated large-graph flows and
  a banned-copy audit; post-E2E fixes and evidence (`c8e2a9d`).

### M4 — real repositories rendered end to end (`ff15ecd` … `891b917`)

- The CDP E2E harness (`ff15ecd`) and honest negative flows; structured
  coverage statistics with per-language and skip-reason records (`996a1bd`);
  the coverage panel and per-edge evidence rows (`70a0a5b`); a framework-free
  analysis store with no silent demo substitution (`20dcddc`); mixed
  JS+Python fixture verification (`1021fcb`); readable Python package labels
  (`14eee6c`); Enter-key search selection and per-flow evidence JSON
  (`c3c85d4`).

### M3 — Python import graphs (`bccaf9f` … `5333a30`)

- A Python import scanner with hostile-input tests (`bccaf9f`); a resolver
  for roots, PEP 328/420 package semantics and a stdlib snapshot (`661f7ba`);
  language-aware graph build and ingest (`f707ecd`); fixtures, a python-ast
  oracle and cache round-trip (`ddf0369`).

### M2 — bounded public-repo intake (`441c47d` … `ec2c2ed`)

- The core ingest engine — JS/TS import scanner, module resolver, graph
  builder (`441c47d`); public GitHub intake with allowlisted URLs, pinned
  SHA, guarded blobs and honest coverage (`71c3f1c`); a validated
  localStorage snapshot cache with a recents index (`d9cd52f`); live session
  plumbing from landing to explorer (`cf735c0`, `be8367d`, `530f6f0`).

### M1 — the graph experience (`96500b1` … `6450862`)

- The interactive architecture universe with semantic navigation (`96500b1`);
  continuous spatial navigation on a persistent universe (`d1d9847`,
  `6604e0a`); the graph-first landing (`e5ad7e8`, `e67ec55`); legend and
  semantic-zoom fixes with acceptance reports (`f78e0b4`, `071c638`,
  `6bba3fe`, `543c89d`); the Observatory art direction and motion pass
  (`0407085`, `18935d6`, `69da6b1`, `a7b3ea0`); the Mission Control Atlas
  redesign (`de22a17`, `1d776e7`); and the Drafting Table art direction — the
  current paper palette, archipelago, cartography plates and landing
  (`2c7b316`, `3bf87c8`, `63fd4a8`, `d038002`, `6450862`).

### M0 — foundations (`e6682b6`, `86e2a7b`, `1cb5ede`, `e3d53a0`)

- Toolchain, the 2D renderer decision (Sigma.js + Graphology over WebGL), a
  typed graph core and the synthetic fixture with 57 tests (`e6682b6`); the
  3D prototype removed so 2D is the sole renderer (`86e2a7b`, `e3d53a0`).
