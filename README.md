![ChangeScope — Understand the architecture before you change the code.](docs/images/banner.svg)

**Which files should you check before changing a shared module?** ChangeScope maps JavaScript, TypeScript and Python imports, traces the files that depend on a module and shows the import locations behind each path.

**Try it locally** · With Node.js 24, double-click [Start.bat](Start.bat) on Windows or run `npm ci` then `npm run dev`. Choose **Explore the demo**. No account or token needed.

![Recorded session searching for money.ts, exploring two hops and tracing dashboard imports in Change Rehearsal](docs/images/walkthrough.gif)

*Recorded in the browser with Parcel, a synthetic TypeScript project. [Follow the steps with still images](docs/FEATURES.md) or [jump to installation](docs/GETTING_STARTED.md).*

## Read a codebase from the outside in

Open a folder, a ZIP or a public GitHub repository. Start with the areas on the map, select a group and press `/` to find a file. When onboarding, follow outgoing imports to see what a module needs. Before a refactor, follow incoming imports to see who relies on it.

![Built-in synthetic demo grouped into web, API, shared, core, data and tools areas](docs/images/architecture-overview.webp)

### Rehearse a change

Suppose the rounding behavior of `shared/money.ts` is about to change. **Change Rehearsal** finds seven direct importers and ten more files reachable through them in Parcel. Start with those seven. Then look for paths that explain why a more distant file might need testing.

![Rehearsal map with money in vermilion and candidate dependents organized by distance](docs/images/change-rehearsal.webp)

The dashboard has **two shortest paths** to money. Checking the cart alone would miss the summary. Each path reads in import direction, with line numbers for verification.

![Dashboard imports cart on line 1 and summary on line 3. Both import money.](docs/images/dependency-evidence.webp)

Add a second file to rehearse a combined change. Review reachable tests and export the evidence as HTML, JSON or CSV. Static reachability gives you a review list. Only execution or further investigation can confirm a runtime effect.

### Review an architectural change

Structural insights rank direct connections and show loops. Compare pinned revisions to see which files and imports changed, then inspect any new cycles or boundary violations. In this **simulated GitHub comparison**, adding discounts introduced a cycle through the quote and zone modules.

![Guardrail showing the new import cycle and evidence from the changed graph](docs/images/guardrails.webp)

### Replay local Git history

Build the CLI and run these commands from this checkout with Git history available. The last command creates a new file. Open **Time Machine** on the landing page and choose that file.

```sh
npm run build:cli
node cli/bin.mjs analyze src --exclude tests
node cli/bin.mjs rehearse graph/traversal.ts --repo src --exclude tests
node cli/bin.mjs history --last 3 --exclude src/tests --label ChangeScope --out project.history.json
```

![Time Machine paused at the fifth of six locally committed Parcel snapshots](docs/images/time-machine.webp)

**Evolution** compares adjacent available revisions in the sample. A missing frame leaves a gap. It cannot erase the project or establish what changed across the gap.

[Feature gallery](docs/FEATURES.md) · [CLI, comparisons and read-only CI](docs/CLI.md) · [Report formats](docs/REPORT_FORMAT.md)

## Run from source

Use **Node.js 24 with npm**. On Windows, keep the launcher window open and double-click [Stop.bat](Stop.bat) when finished. For a terminal session, run from the project root and open the loopback URL printed by Vite.

```sh
npm ci
npm run dev
```

Stop the development server with Ctrl+C. For a production preview, run `npm run build` followed by `npm run preview`. [Setup and troubleshooting](docs/GETTING_STARTED.md) covers browser support, Git requirements and first analysis.

## How it works

![Browser and CLI adapters share static analysis, a directed graph and evidence-based exports](docs/diagrams/system.svg)

A local browser worker reads selected sources. Language scanners find imports and resolvers match them to files. The TypeScript engine records **importer → dependency** and indexes both directions. Breadth-first traversal of incoming edges finds the nearest changed file. The original edges explain the result.

| Directory | Responsibility |
| --- | --- |
| [src/ingest](src/ingest) | Worker, ZIP reader, GitHub requests and language resolution |
| [src/graph](src/graph) | Graph indexes, layout, rehearsal, comparisons and guardrails |
| [src/components](src/components) | React controls and Sigma rendering over Graphology |
| [src/history](src/history) and [src/exchange](src/exchange) | Playback, evolution and history validation |
| [src/report](src/report) and [cli](cli) | Serializers, Node entry point and local Git adapter |
| [src/tests](src/tests) and [scripts](scripts) | Vitest suites, integration checks and benchmarks |

[Engineering decisions](docs/ARCHITECTURE.md) · [Graph schema](docs/GRAPH_SCHEMA.md) · [Visual conventions](docs/VISUAL_DESIGN_SYSTEM.md)

## Privacy and limits

ChangeScope reads source without executing it. Local folder and ZIP analysis stays in the browser. Public GitHub analysis contacts the GitHub API directly. Optional tokens stay in memory, while graph snapshots with paths and evidence can persist in local storage. Review exports before sharing. [Data handling](docs/SECURITY.md)

Check **Coverage** before drawing conclusions. Computed imports, unsupported aliases, runtime wiring and skipped files can hide dependencies. Local browser analysis accepts up to 3,000 source files within a 6 MiB budget. GitHub surveys select at most 160 source files. [Full limits](docs/LIMITATIONS.md)

On Windows with Edge, the median time to the first canvas frame for 1,000 synthetic files was **1.31 s from a folder** and **1.23 s from a ZIP** in a quieter three-run sample. A busier run on the same machine took 2.82 s and 2.61 s respectively. [Measurements and reproduction](docs/BENCHMARKS.md)

## Verify and contribute

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run build:cli
npm run test:cli
```

Local verification on Node.js 24 covered 774 Vitest tests across 53 files and 32 CLI invocations. See [Contributing](CONTRIBUTING.md) for change checks and privacy guidance.
