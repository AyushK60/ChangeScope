# ◈ ChangeScope

**Understand the architecture before you change the code.**

ChangeScope maps imports in a local folder, ZIP archive or public GitHub
repository. Pick a file to see which modules depend on it and follow the
evidence for each connection. Local analysis stays in the browser. GitHub
imports contact the GitHub API. ChangeScope never runs the code it analyzes.

## What it is — and what it is not

- It **is** a local-first, parse-only cartography tool: it reads import
  statements, builds a directed graph (edge `A → B` means *A imports B*), and
  helps you explore it — areas, files, reverse-reachable dependents,
  cycles, and two pinned revisions of the same repository side by side.
- It **is not** a runtime profiler, a test runner, a security scanner or a
  predictor. Every "impact" list is a structural candidate list over the
  analyzed snapshot; it can never promise what a change will do. Node size
  encodes connection count only. There are no ratings, no probabilities and
  no verdicts anywhere in the interface — plain counts and PASS/FAIL against
  rules you can read.

## What it looks like

| | |
| --- | --- |
| ![Overview — a repository as colored areas](docs/screenshots/readme/overview.jpg) | ![Rehearsal — a hypothetical change with hop-by-hop evidence](docs/screenshots/readme/rehearsal.jpg) |

More views: [landing](docs/screenshots/readme/landing.jpg) ·
[group](docs/screenshots/readme/group.jpg) ·
[focus](docs/screenshots/readme/focus.jpg) ·
[coverage](docs/screenshots/readme/coverage.jpg) ·
[compare](docs/screenshots/readme/compare.jpg).
These captures were made on 2026-11-19 through the E2E harness
(`scripts/e2e-m7-shots.mjs`) with **simulated repository fixtures** — the
repository content is generated, and no
GitHub API quota was spent making them.

## Quickstart

On Windows with Node.js 24 installed, double-click **Start.bat**. It installs missing dependencies, starts a local server and opens the site in your browser. Keep the terminal open. Starting again reopens the same server. When finished, close the tab and double-click **Stop.bat** or press Ctrl+C in the server window. Closing a tab alone leaves the server running.

Use Node.js 24. For Git history and terminal commands see the [CLI guide](docs/M14_CLI.md).

```bash
npm ci             # clean, lockfile-exact install (npm install also works)
npm run typecheck  # tsc -b
npm run lint       # eslint
npm run dev        # http://localhost:5173
npm run test       # vitest unit suite
npm run build      # relative-asset static build in dist/
npm run preview    # serve dist/ — the deploy artifact
```

No network is needed to try the app: the landing page offers a clearly
labelled synthetic demo repository.

## Local surveys

Choose a folder, open a ZIP or drop one directory or ZIP on **On this device**.
The browser reads supported files in memory. No credentials, upload, saved
snapshot, Git history or comparison. Exports include relative paths and import
evidence. Review them before sharing. The demo and GitHub flows remain separate.

The picker root or one enclosing ZIP directory is removed when all files
share it. Use a wrapper matching the selected folder for parity. Names use NFC
and forward slashes. Exclusions are comma-separated exact file or directory
paths relative to that root, case-sensitive without globs. Choose exclusions
before picking. They cannot re-enable policy exclusions. Retry by selecting again.

Local limits are 3,000 source files, 256 KiB each and 6 MiB read including
root package.json and tsconfig.json. Those manifests come first, then sources
in path order. Skips appear in Coverage. At most 12,000 entries, 16 MiB ZIP
and 30 seconds for worker intake and graph construction. A local run stops
above 25,000 import records (including Python resolution expansions). The
[scale report](docs/BENCHMARKS.md) gives measured examples. Use a modern browser with workers. Directory drop
requires the Entries API. Use the picker if unavailable. Use folders for
unsupported ZIP variants. See [intake rules](docs/SECURITY.md).

## What you can do

- **Navigate the map** — expand the graph, use Inset on wider screens to
  follow the viewport and press Escape to restore the page.
- **Inspect structure** — open Details → Structural insights to see direct
  importers, dependencies, cross-directory links and evidence for import
  cycles. Select a file to explore it. Zero known importers can also mean an
  entry point or a gap in static analysis.
- **Understand coverage** — the Python scanner reads logical statements and
  import syntax without executing Python or constructing a full syntax tree.
  See [integration results](docs/BENCHMARKS.md) for measured
  limits and tests on ChangeScope's own source.

- **Import a repository** — paste a public GitHub URL (or `owner/repo`) on
  the landing page. ChangeScope fetches the tree and source blobs through the
  public REST API, parses the imports and builds the graph. Unauthenticated
  visitors can use **Check quota** before surveying. This contacts GitHub
  only on request. The counter shows the latest reported allowance. A
  countdown never starts a new survey automatically. When GitHub supplies no
  retry time, the app suggests waiting one minute. Optional tokens stay in memory.
- **Save requests** — repeated surveys recheck the repository and commit.
  An unchanged commit can reuse a complete cached survey. Open a recent
  snapshot directly to make no requests. Each distinct source or manifest
  blob is fetched once per survey. If GitHub reports too little quota for
  the selected blobs, the survey stops before downloading them. Choose
  **Code → Download ZIP** on GitHub and **Open local ZIP** in ChangeScope
  to analyze offline.
- **Explore** — the overview shows directories as colored areas; zoom or
  click to descend into files. Search (`/`), inspect any module, and read the
  evidence for every edge: importing file, real line number, relation type
  and which parser produced it.
- **Coverage** — every analysis states exactly what it covered: files
  analyzed per language, files skipped by reason, the pinned 40-hex revision,
  and what could not be traced. Structured numbers, never estimates.
- **Rehearse a change** — mark one or more modules as a hypothetical change;
  their candidate dependents light up on the map by hop distance, each with
  expandable import paths back to the change. Test files are mapped two ways,
  each labelled: traced through import edges, or matched by file naming only.
  A module with no dependents says exactly that — never a clean bill.
- **Take the tour** — a short graph-derived tour (at most six steps):
  repository at a glance, the most-imported module, the widest importer, a
  cycle cluster when one exists, a rehearsal preview, and where to look next.
- **Compare revisions** — compare two refs of one repository. Both refs are
  pinned to full commit SHAs and analyzed over the same file selection, so a
  cap cannot invent an add or a remove. The map shows the after revision with
  a labelled diff overlay (added modules `+`, content-modified `~`, removed
  imports ghosted; removed modules are listed, not drawn), plus plain counts,
  per-import evidence, coverage of the compared subset, and deterministic
  guardrails: PASS/FAIL against a stated rule, with evidence edges. Boundary
  rules are stored per repository in your browser and export/import as JSON.
  Repeating a comparison of two cached revisions makes zero API calls.

## Reports (M8)

The Rehearsal, Compare and Coverage panels each carry an **Export** control
(JSON / CSV / HTML / Print). Every number in a report is lifted from results
the app already holds — the rehearsal plan, the diff and guardrail results,
or the graph's own coverage record — so each one is recomputable from the
graph snapshot named in its provenance header. A committed example generated
from the synthetic demo lives at `docs/examples/rehearsal-report-demo.html`
(labelled `SYNTHETIC DEMO` in its provenance); `docs/REPORT_FORMAT.md` is the
field-by-field schema.

- **What each format contains.** JSON is the full document (plain
  `JSON.stringify`, round-trips exactly). CSV is one file per table
  (`dependents`, `evidence`, `tests` for a rehearsal; `changes`,
  `guardrails` for a comparison; `coverage`), RFC 4180 with CRLF rows. HTML
  is a single self-contained page — no scripts, no links, no external
  requests — with the provenance block, caveats, reproduce inputs and every
  table, plus a print stylesheet (`@page` margins, no-break table rows).
- **Provenance travels with the file.** Tool name and version, generated-at
  timestamp, repository identity, ref and pinned 40-hex SHA where known, the
  data origin in the session chip's wording (SYNTHETIC DEMO / snapshot cached
  locally / not cached locally), and the coverage statement (files analyzed,
  skipped, capped, unresolved imports). Demo data is always labelled.
- **Reproduce block.** Every report states the exact inputs needed to
  regenerate its numbers: the changed module ids and path budget (rehearsal),
  both pinned refs with SHAs and the boundary rules (comparison), or the
  pinned revision (coverage).
- **What a report does NOT claim.** It does not predict what a change does at
  runtime, does not grade or combine anything, and carries the same caveats
  the UI shows: static import analysis only, capped/skipped files, unresolved
  imports, and the naming-only test-match caveat. Guardrail FAIL states only
  that a rule's condition is met in the after-graph.
- **Print/PDF.** The app never opens new tabs, and printing the live app view
  (canvas + floating cards) would be poor, so the menu's print entry downloads
  the HTML report — which carries its own print stylesheet — and says "open
  the HTML file and print it". That is the honest path to PDF: your browser's
  print-to-PDF on the standalone file.
- **Privacy.** Reports are generated locally in the browser and downloaded
  straight to your disk; nothing is uploaded anywhere, and the exported HTML
  makes zero network requests. CSV cells beginning with `= + - @` or tab are
  neutralised (leading quote) against spreadsheet formula injection, and all
  dynamic text is escaped in HTML; hostile file names are part of the test
  suites (unit and browser).

## Honest limits

- **Size.** The GitHub ingest cap is 160 source files per run (per-file budget
  256 KB, total decoded budget 6 MB) — enforced so coverage and API cost stay
  honest. Local folder and ZIP runs have their own measured limits above.
- **GitHub quota.** Unauthenticated API access is 60 requests/hour — roughly
  one or two medium repositories per hour. A comparison costs about
  4 + 2×files requests. A token raises this to 5,000/hour.
- **Static import analysis only.** Dynamic imports, runtime wiring,
  framework conventions and capped files can hide dependents. Rehearsals and
  guardrails describe the analyzed snapshot only; a FAIL means the rule's
  condition is met in the analyzed revision, not that anything fails at
  runtime.
- **Languages.** JS/TS (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`):
  tsconfig aliases, path mapping, self-package awareness. Python (`.py`;
  `.pyi` stubs excluded): package and relative-import semantics (PEP 328,
  PEP 420). Non-literal dynamic imports, star-import names and `sys.path`
  tricks are stated as uncovered in every analysis's Coverage panel. Packages
  outside the repo are external — never phantom nodes.
- **Accessibility.** The WebGL canvas is not screen-reader accessible. Every
  fact it shows is also reachable as text — search, the module/group lists in
  the details panel, the inspector, coverage and rehearsal readouts. The
  remaining gap (spatial/graph-shape perception) is stated honestly in
  `docs/UX_ACCEPTANCE.md`.
- **No `file://` support.** The app is a hash-routed static site that talks
  to the GitHub API; serve it over HTTP (`npm run dev`, `npm run preview`, or
  `node scripts/serve-dist.mjs dist`), not from the filesystem.
- The 2026-11-19 build is 638.55 kB JavaScript (185.42 kB gzip) and
  69.50 kB CSS (12.00 kB gzip) — one pre-existing chunk-size warning from
  Vite (the Sigma.js renderer), kept visible rather than silenced.

## Privacy and security

- Talks only to the **public GitHub REST API** for repository trees and
  source blobs. A pasted token lives in memory only — never stored, never
  sent anywhere but GitHub, never logged.
- GitHub results are cached in your browser's `localStorage` so re-analyzing is
  free. Comparison snapshots cache graph + notes, never source text.
  Boundary rules are stored locally per repository identity. "Forget"
  removes them.
- ChangeScope never executes downloaded repository code and never uploads it
  anywhere. The threat model, CSP and token-handling details are in
  [docs/SECURITY.md](docs/SECURITY.md).

## Tests and E2E scripts

```bash
npm test                        # unit/integration tests (vitest)
node scripts/e2e-m4.mjs --skip-real   # M4 browser E2E, committed seeds, no API calls
node scripts/e2e-m5.mjs --skip-real   # M5 browser E2E: rehearsal, tour, a11y, simulated large graph
node scripts/e2e-m6.mjs         # M6 browser E2E: compare/guardrails (SIMULATED GitHub)
node scripts/e2e-m7.mjs         # M7 browser E2E: hostile inputs, degraded conditions (SIMULATED)
node scripts/e2e-m7-shots.mjs   # capture the README screenshot set (SIMULATED)
npx vite-node scripts/bench-engine.ts # engine benchmarks (never part of npm test)
node scripts/real-compare.mjs   # one bounded REAL comparison (spends ~18 API calls)
```

Use `--skip-real` on the M4 and M5 scripts for offline checks. The real comparison uses GitHub API quota. For the production history check, install the browser harness with `npm install --prefix tmp --no-audit --no-fund playwright-core@1.51.0 fflate@0.8.3`, run `npm run build` and `npm run build:cli`, then `node scripts/m14-test.mjs --browser`. Set `E2E_BROWSER` to a Chromium executable if Edge is unavailable.

## Project structure

```
src/
  ingest/    GitHub client, ingest caps, revision pairing
  graph/     scanner, resolvers, graph build, rehearsal, tour, diff, guardrails
  components/ React UI (landing, explorer, inspector, rehearsal, compare, tour)
  lib/       storage, WebGL fallback, rendering helpers
  tests/     unit + integration suites (hostile inputs, copy audit, security)
docs/        architecture, graph schema, UX acceptance, benchmarks, security
scripts/     E2E harnesses, benchmarks, static server, real-compare
cli/         offline analysis and Git history export
```
