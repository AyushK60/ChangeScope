# ChangeScope CLI

Use Node.js 24 and a recent Git supporting `--no-lazy-fetch`. Run from a trusted ChangeScope checkout after installing its dependencies. Only pass the repository under review as data. The browser and CLI builds are separate. Rebuild the CLI after changing shared source.

## Try it on ChangeScope

These examples use the working tree under `src` for file commands and the current Git checkout for revision commands. Choose fresh output names on subsequent runs. The second history command and the comparisons require a parent commit.

```sh
npm run build:cli
node cli/bin.mjs --help
node cli/bin.mjs analyze src --exclude tests
node cli/bin.mjs analyze src --exclude tests --json --out graph.json
node cli/bin.mjs rehearse graph/traversal.ts --repo src --exclude tests
node cli/bin.mjs rehearse graph/traversal.ts --repo src --exclude tests --format csv --table evidence --out evidence.csv
node cli/bin.mjs report --repo src --format html --out coverage.html
node cli/bin.mjs compare HEAD~1 HEAD --exclude src/tests
node cli/bin.mjs history --last 3 --exclude src/tests --label ChangeScope --out project.history.json
node cli/bin.mjs history HEAD~1 HEAD --exclude src/tests --out selected.history.json
```

Open `coverage.html` directly. Load either `.history.json` file into Architecture Time Machine. In this example the graph and rehearsal omit tests to focus on production imports. The coverage report includes them. For a different checkout, supply its root with `--repo` and adjust module and exclusion paths to match.

## Inputs and output

- Use `--repo DIR` or the positional analyze folder, default current directory. Relative paths for rules and output start at the invoking directory. Give modules and exclusions relative to the subject, with forward slashes. Quote names containing spaces.
- Repeat `--exclude PATH` or use comma-separated names. Matching uses exact files or whole directory prefixes, case sensitive, without globs. Exclusions affect source selection and resolution. They do not bypass tree validation or enumeration limits.
- Use `--label NAME` for a stable display identity across revisions. Use up to 64 ASCII letters, digits, spaces, dots, hyphens or underscores starting with a letter or digit. Avoid a trailing space or dot. Default labels are Local folder and Local Git. Choose distinct labels for separate projects.
- Default text summarizes static imports, unresolved counts and skipped entries. `--format json` or `--json` writes only JSON to stdout. `--out FILE` creates a new file exclusively in an existing directory. Diagnostics go to stderr. No implicit config file, cache, saved graph or previous session.
- For reproducible JSON the CLI uses the epoch as a documented placeholder for analysis and generation times. HTML and history use wall time. Set `SOURCE_DATE_EPOCH` to Unix seconds for a fixed build clock across formats. Commit times always come from Git.

| Command | JSON | HTML | CSV table names, default first |
|---|---|---|---|
| analyze [DIR] | schema 0.1 graph with evidence | coverage | coverage |
| report | v1 coverage document | coverage | coverage |
| rehearse PATH | v1 rehearsal document | candidates and evidence | dependents, evidence, tests |
| compare BASE HEAD | v1 comparison document | changes and guardrails | changes, guardrails |

Select one table using `--format csv --table evidence` for example. Use JSON or HTML for complete context. CSV contains only the selected table. Shared HTML escaping and CSV formula defenses apply. CLI HTML adjusts the browser and cache provenance labels.

A → B means A imports B. Changing B identifies candidate dependents by following incoming imports. Rehearsal preserves the shared path budget and test hints. Static coverage cannot prove runtime effects. Python scanning is text based. Dynamic expressions, aliases and skipped modules may leave unresolved evidence. Independent selection at each revision can create apparent additions or removals. Review both coverage records before interpreting changes.

## Policy and local dry run

Supply a trusted JSON rules file explicitly. No subject scripts or configuration code run. Example `rules.json` follows.

```json
{"version":1,"boundaries":[{"id":"graph-ui","kind":"path","from":"src/graph","notImport":"src/components"}]}
```

Use `kind` of `area` with exact after-graph group IDs or `path` with relative prefixes. The shared validator accepts at most 20 boundaries and 16 KiB of UTF-8 JSON. A boundary fails for any matching import in the after graph, including a pre-existing import. Use the same revision twice for a snapshot check. The optional `--fail-new-cycles` enforces newly introduced multi-module cycles under the shared SCC comparison. Other built-in findings remain advisory. An advisory failure can coexist with exit 0.

```powershell
node cli/bin.mjs compare HEAD~1 HEAD --exclude src/tests --rules rules.json --fail-new-cycles --format html --out changes.html
$LASTEXITCODE
node cli/bin.mjs compare HEAD HEAD --exclude src/tests --rules rules.json --format csv --table guardrails
npm run test:cli
```

| Exit | Meaning |
|---|---|
| 0 | Completed without enforced violations. Review skips and advisory findings. |
| 1 | Enforced policy failed. Report still produced. |
| 2 | Invalid arguments, rule set, unknown ref, rejected path or unusable source selection. |
| 3 | Operational error, hard resource limit, existing output or history containing gaps. Check stderr and whether a new bundle was written. |

The [manual workflow example](../.github/workflows/changescope-example.yml) restricts dispatch to the default branch and requests contents read only. Review the tooling revision before use. Only that trusted checkout gets dependencies. A separate full checkout supplies local objects, with no persisted credentials. Both inputs must be full lowercase SHA-1 IDs already present. The command reads objects without switching to input revisions. It writes a runner-local report, posts nothing and has no upload step. No hosted activation was tested. Locally use the compare command above without rules to reproduce the cycle-only policy.

## History and limits

Use a normal, stationary local checkout root with a real .git directory and trusted Git installation and metadata. Linked worktrees, bare repositories and remote URLs are unsupported. Never run the CLI from a subject-controlled tool installation. Folder analysis reads disk, including uncommitted files. Compare and history read committed trees and raw blobs only. No checkout, shell interpolation, filters, hooks, project dependencies, remote lookup or automatic deepening. A shallow clone can shorten the available history or omit a ref.

- `history --last N --out NAME.history.json` takes 1–20 first-parent commits ending at HEAD and reverses that list. Alternatively provide 1–20 distinct positional revisions in the desired oldest-first order. Use simple local refs, tags, full IDs or ancestry such as HEAD~2. No date sorting or ranges.
- The v1 bundle contains a shared identity, Git origin, full IDs, UTC commit times or null, and local graphs with blob IDs. Unavailable full IDs, no readable sources and bounded snapshot failures can yield missing frames. An unknown symbolic ref fails because it has no known ID. A missing frame never represents an empty graph. Do not compare across gaps. The 32 MiB cap reserves space for remaining frame metadata.
- Selection uses the shared 3,000 source, 256 KiB per file, 6 MiB total and 25,000 import record limits. Folder enumeration allows 12,000 visited entries, Git allows 12,000 tree leaves and 12 MiB of tree output. Folder traversal prunes dependency, build, VCS and sensitive directories. Counts exclude their unseen contents. Git links and submodules, disk links, hard-linked files and special files are skipped. See `coverage.stats.filesSkippedByReason` for details. A cap can still leave a usable partial graph.
- Git calls have 15-second timeouts. The worker process has a 120-second timeout, a 512 MiB V8 old-space limit and a 64 MiB ordinary output cap. These limits do not sandbox native Git. Use stable local files without concurrent writers.
- Output contains relative names and import evidence. Common absolute paths, URLs, controls and credential patterns cause rejection. This is no guarantee of secret detection. Use exclusions and review before sharing. No source bodies, raw Git diagnostics or absolute checkout paths are intentionally included.

The [generated fixture](../scripts/m14-demo.history.json) comes from four real local commits with generated source. Expect 2 modules / 1 edge, 3 / 3 with a cycle, an unavailable frame with no source, then 2 / 1. `npm run test:cli` recreates it in an isolated temporary repository and checks structural equality.

### Browser interoperability

The CLI validates each serialized history snapshot with the same v1 validator as Time Machine. Each graph supports 512 groups including the root, with up to 4,096 evidence entries per dependency or unresolved import. A list overflow produces a missing frame with reason `limit`, a diagnostic on stderr and exit 3. Other eligible frames remain available. No comparison spans a gap. Unsupported metadata or incompatible content fails before output. These history limits do not lower the standalone analysis limits.

### Optional browser check

After building the browser app and CLI, install the optional browser tools as described in [Benchmarks](BENCHMARKS.md). Run `node scripts/m14-test.mjs --browser` with Microsoft Edge installed and loopback port 4195 available. The harness builds temporary Git fixtures, loads CLI history in the production preview and verifies playback, gaps, size limits and summary downloads. The default `npm run test:cli` needs neither a browser nor Playwright.
