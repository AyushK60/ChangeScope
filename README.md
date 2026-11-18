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
  "Forget" removes them.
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
  a runtime bug propagates.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run test       # vitest suite (333 tests)
node scripts/e2e-m4.mjs   # browser E2E over CDP (headless Edge, no extra deps)
npm run build      # relative-asset static build in dist/
npm run preview    # serve dist/ — the deploy artifact
```

## Deploy

`dist/` is a plain static site with **relative** asset URLs and hash routing,
so it works as-is from any static host, including a GitHub Pages project site
(`https://<owner>.github.io/<repo>/`) without build configuration.

## Stack

Zero runtime dependencies beyond [Sigma.js](https://www.sigmajs.org/) +
[Graphology](https://graphology.github.io/) (2D WebGL rendering) and React.
The import scanner, resolver, graph builder, GitHub client, cache and graph
metrics are all hand-rolled and covered by unit tests.
