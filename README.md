# ◈ ChangeScope

**Understand the architecture before you change the code.**

Paste the URL of a public GitHub repository and ChangeScope builds a fully
explorable map of its internal import graph — entirely in your browser.
Nothing to install, nothing leaves your machine: the analysis is parse-only
(source files are read and scanned, never executed).

## What you get

- **Adaptive graph** — directories read as colored regions from the overview;
  zoom (wheel) or click to descend into files. Semantic zoom keeps every level
  readable instead of a hairball of dots.
- **Search & inspect** — press `/`, search any module by name or path, and the
  inspector explains what a module imports, who imports it, and candidates
  that a change may affect (reverse-reachable dependents — potential, never
  proven).
- **Change rehearsal** — mark any module (or several) as a hypothetical change:
  its candidate dependents light up on the graph by hop distance, each with
  expandable import paths back to the change showing the real importing file,
  line, relation type and parser origin for every hop. Test files are mapped
  two ways, each labelled: traced through import edges, or matched by file
  naming only (no edge). Both lists carry the static-analysis caveat; a
  module with no dependents says exactly that — never that it is safe.
- **Revision comparison** — compare two refs of one public repository. Both
  refs are pinned to full 40-hex commit SHAs (shown in full, with copy
  buttons) and analyzed over the same file selection, so a cap cannot invent
  an add or a remove. The map shows the after revision with a labelled diff
  overlay (added modules marked `+`, content-modified marked `~`, removed
  imports ghosted; removed modules are listed, not drawn). The panel gives
  plain counts, added/removed import lists expandable to file, line, relation
  and parser evidence, the coverage of the compared subset, and deterministic
  guardrail results (PASS/FAIL against a stated rule, with evidence edges and
  plain PASS/FAIL counts — never a grade). User-defined area/path boundaries
  are stored per repository in your browser, and the whole rule set exports and
  imports as JSON. Repeating a comparison of two cached revisions makes zero
  API calls.
- **Guided tour** — a short, graph-derived tour (at most six steps) that
  focuses the real map: repository at a glance, the most-imported module, the
  widest importer, a cycle cluster when one exists, a rehearsal preview with
  real counts, and where to look next. Steps that do not apply are skipped.
- **Cycle detection** — strongly-connected import loops are listed as clusters
  with click-through navigation.
- **Hub detection** — top fan-in modules surface in the overview inspector.
- **Honest provenance** — every graph labels exactly where it came from
  (`synthetic fixture` / `analyzed from GitHub · revision <sha>`), what was
  skipped (vendored code, oversized blobs), and which revision was pinned.
- **Offline demo** — a clearly-labeled synthetic 28-module monorepo with one
  deliberate cycle, when there is no network or no repo at hand.

## Privacy model

- Talks only to the **public GitHub REST API** for repository trees and source
  blobs. Unauthenticated visitors get the public 60 requests/hour limit;
  you can optionally paste **your own token** (raised to 5,000/hr). The token
  lives in memory only — it is never stored, sent anywhere but GitHub, or
  logged.
- Results are cached in your browser's `localStorage` so re-analyzing is free.
  A comparison caches both pinned snapshots (graph + notes only, never source
  text); "Forget" removes them. User boundary rules are stored locally per
  repository identity and are never sent anywhere.
- ChangeScope never executes downloaded repository code and never uploads it
  anywhere.

## Limitations (by design, for now)

- Languages: JS/TS (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`) and Python
  (`.py`; `.pyi` stubs excluded), resolved with tsconfig aliases, path mapping,
  self-package awareness and Python package / relative-import semantics
  (PEP 328, PEP 420). Packages that are not part of the repo are external,
  never phantom nodes. Python limits (non-literal dynamic imports, star-import
  names, `sys.path` tricks) are stated honestly in every analysis's coverage.
- Bounded analysis: ≤160 source files per run (per-file budget 256 KB, total
  decoded budget 6 MB), so very large repositories hit rate limits before
  content limits. A repository bigger than a cap states exactly what was
  analyzed and what was skipped, by reason, in the Coverage panel
  ("N of M code files analyzed") — the structured numbers come from ingest,
  never estimation.
- Impact highlighting is structural (who imports this), not a guarantee that
  a runtime bug propagates. Rehearsals read static import structure only —
  dynamic imports, runtime wiring, framework conventions and capped files can
  hide dependents; the rehearsal UI states this and links to Coverage.
- Comparisons are bounded twice: both revisions must resolve inside the same
  repository, and the union of their code paths is subject to the single
  160-file / 256 KB-per-file / 6 MB total budgets (a cheap small-repo
  comparison costs roughly 4 + 2×files requests, so unauth quota is a real
  constraint). Guardrails observe this snapshot only: FAIL means the rule's
  condition is met in the after revision, not that anything fails at runtime.
  There are no severity, probability or health numbers anywhere in the UI.

## Run locally

```bash
npm ci             # clean, lockfile-exact install (npm install also works)
npm run typecheck  # tsc -b
npm run lint       # eslint
npm run dev        # http://localhost:5173
npm run test       # vitest unit suite
node scripts/e2e-m4.mjs   # M4 browser E2E over CDP (headless Edge, no extra deps)
node scripts/e2e-m5.mjs   # M5 browser E2E: rehearsal, tour, a11y, simulated large graph
node scripts/e2e-m6.mjs   # M6 browser E2E: SIMULATED GitHub responses for compare/guardrails
node scripts/e2e-m7.mjs   # M7 browser E2E: hostile inputs and degraded conditions (SIMULATED)
node scripts/real-compare.mjs  # one bounded REAL comparison (lukeed/clsx v2.0.0..v2.1.1)
npm run build      # relative-asset static build in dist/
npm run preview    # serve dist/ — the deploy artifact
node scripts/serve-dist.mjs dist                        # plain static server for dist/
node scripts/serve-dist.mjs dist --prefix=changescope   # same dist under /changescope/ (project-site style)
```

E2E notes: real-repository flows fall back to committed seed snapshots
(`docs/screenshots/m5/seed-*.json`, captured from real cold ingests) and keep
a hard guard on unauthenticated GitHub calls (~15/run); the large-graph flow
serves a generated fixture through CDP Fetch interception and is labelled
SIMULATED (not a real repo) in output and results. `e2e-m6.mjs` and
`e2e-m7.mjs` serve every GitHub response through the same CDP Fetch
interception and label the whole run SIMULATED; neither makes a real GitHub
request. `real-compare.mjs` is the only script that spends real quota (18
calls for the recorded run) and refuses to start when fewer than 25 requests
remain.

## Deploy

`dist/` is a plain static site with **relative** asset URLs and hash routing,
so it works as-is from any static host, including a GitHub Pages project site
(`https://<owner>.github.io/<repo>/`) without build configuration.

## Stack

Zero runtime dependencies beyond [Sigma.js](https://www.sigmajs.org/) +
[Graphology](https://graphology.github.io/) (2D WebGL rendering) and React.
The import scanner, resolver, graph builder, GitHub client, cache and graph
metrics are all hand-rolled and covered by unit tests.
