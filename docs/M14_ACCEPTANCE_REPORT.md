# M14 acceptance · PASS locally

Track B on `feature/cli-ci` started clean at `4bd5af373c07dfd9086e5692dbbd02c4b9cbb5e3`. Implementation tip `2bcb90155059107cf684c97f2b7f0741a6f786c4` was clean before these docs. Windows, Intel Core i7-14650HX, Node v24.22.0, Git 2.56.0.windows.2. No external services or hosted runs. [Usage and limits](M14_CLI.md).

## Checkpoints

- cf77644 adapted the shared local reader, graph, rehearsal, comparison and M8 reports for a standalone build.
- 2382f74 added the private bin, folder reader, validation and output handling.
- d2b5bbb added local Git tree and blob reads, pinned comparisons and history gaps.
- 2bcb901 added the workflow example, fixture, integration and parity tests, graph checks and HTML provenance fixes.

## Verification

Baseline typecheck, lint and build passed. Baseline `npm.cmd test` passed 744/745. The existing Python AST oracle exceeded 5 seconds and took 5.96 seconds on focused retry. Subsequent full runs passed at the original timeout. No assertions or timeouts were changed.

| Final command | Result |
|---|---|
| npm.cmd run typecheck | PASS 0, application and CLI engine |
| npm.cmd run lint | PASS 0 |
| npm.cmd test | PASS 0, 747/747 across 50 files in 11.01 seconds |
| npm.cmd run build | PASS 0, 683.06 kB JS, 74.62 kB CSS, existing chunk warning |
| npm.cmd test -- src/tests/m14-engine.test.ts src/tests/history-contract.test.ts | PASS 3/3 including frozen synthetic sample |
| npm.cmd run test:cli | PASS 31 real invocations via declared package bin including exits 0/1/2/3 |
| npm.cmd exec --offline -- changescope --help | PASS 0, private local entry point |
| git diff --check 4bd5af3 | PASS |

Local logs are ignored under tmp/M14-base-*.log and tmp/M14-final-*.log. TypeScript checks the adapter. Node .mjs entry points are exercised by the separate CLI suite. The small reproducible [history fixture](../scripts/m14-demo.history.json) is committed. Its generator uses fixed author, committer and build dates in a temporary local Git repository. The second commit adds test.ts and two directed edges including src/core file.ts → src/app.ts. The third has no analyzable code and deliberately produces a gap and exit 3. The fourth recovers. Ready graphs pass the shared validator. Browser reader and adapter graphs matched on the same mixed Python and TypeScript input, including aliases, unresolved evidence, exclusions and reverse candidates at one and two hops.

The executable suite checks spaces, exact IDs and nonchronological selection, duplicate revisions, unknown refs, unavailable IDs, file caps, binary and ignored files, invalid options and rules, an import-record limit, absolute imports and URLs, junction and output safety, Git symlink and submodule modes, unchanged working tree, a new cycle versus a pre-existing one, boundary evidence, JSON repeatability, HTML provenance and CSV. Review caught unresolved rows printing undefined endpoints and HTML claiming a browser and cached comparison. The CLI now prints importer locations and local Git provenance.

## Additional runs at the implementation tip

```powershell
node cli/bin.mjs history --last 20 --out tmp/m14-twenty.history.json
node cli/bin.mjs compare 4bd5af373c07dfd9086e5692dbbd02c4b9cbb5e3 2bcb90155059107cf684c97f2b7f0741a6f786c4 --repo . --fail-new-cycles --format html --out tmp/m14-reviewed.html
node cli/bin.mjs analyze src/graph
node cli/bin.mjs rehearse types.ts --repo src/graph
```

PASS. The local branch produced 20 distinct frames, zero missing, 3,506,994 bytes. The read-only workflow dry run exited 0 and produced 16,848 bytes of HTML. YAML parsed locally with js-yaml. Use fresh output names on repeat. Selected terminal output follows.

```text
Local folder · 26 modules · 54 imports · 4 unresolved
Skipped {"unsupported file":1}
16 candidate dependents of types.ts
  1 hop(s)  compare.ts
  1 hop(s)  coverage.ts
```

## Review boundary

Hosted GitHub Actions, other operating systems, SHA-256 repositories, adversarial Git metadata and full 32 MiB saturation remain unverified. Use a trusted Git toolchain, stable local storage and reviewed metadata. Static selection, text-based Python parsing, shallow history, independently capped trees and credential pattern screening have the limits in the guide. JSON uses a documented epoch placeholder outside history by default. CI enforces only explicitly selected policy. The example is manual and has never been activated.

No shared source, history contract, sample, browser component or shared status edits. Package scripts, private bin and root lockfile bin metadata changed without new packages. No shared API change requested. The coordinator should verify the merge base, review both tips, rebuild the CLI, run the generated fixture and a fresh local history through M13 import, playback, adjacent diffs, gaps and exports, then rerun integration gates. Browser and keyboard integration remain pending there. No merge, push, publication or subsequent stage started.
