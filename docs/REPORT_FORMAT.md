# Reports · schema 1

The [report model](../src/report/model.ts) assembles coverage, rehearsal and comparison documents from results already in memory. JSON carries the full typed document. HTML presents the results for reading and printing. A CSV file contains just one table, so send the report alongside it when provenance or caveats matter.

Three other JSON files have different contracts. [CLI analysis](CLI.md) returns a [repository graph](GRAPH_SCHEMA.md). A [history bundle](../src/exchange/history.ts) carries replayable snapshots. A [Time Machine summary](../src/history/summary.ts) uses `changescope.evolution.v1` and lists frame metrics, cycle witnesses and adjacent changes. Its `changes` field is null when no preceding ready neighbor exists. Keep the history bundle for replay.

## Document (all kinds)

| Field | Type | Meaning |
|---|---|---|
| `schemaVersion` | `'1'` | Report schema version, independent of the graph's `'0.1'`. |
| `kind` | `'rehearsal' \| 'compare' \| 'coverage'` | Which panel produced the report. |
| `title` | string | Human title, e.g. `Change rehearsal report`. |
| `provenance` | object | See below. |
| `caveats` | string[] | Limitations of static analysis and any demo or filename-only test hints. |
| `reproduce` | object | Recorded parameters for repeating the analysis. Keep local inputs and exclusions separately. |
| `body` | discriminated union | `kind`-specific payload (see below). |

## `provenance`

| Field | Meaning |
|---|---|
| `tool` | `{ name, version }` — the version comes from `package.json` via a typed import (no drift). |
| `generatedAt` | ISO 8601 export timestamp from the injectable clock. |
| `source` | `{ identity, ref, revision }` — The repository or fixture label, optional ref text and pinned commit ID when available. |
| `dataOrigin` | `'demo' \| 'snapshot' \| 'live' \| 'local'`. |
| `dataOriginLabel` | The data origin in words, such as `SYNTHETIC DEMO` or `snapshot cached locally`. |
| `coverage` | `repositoryCodeFiles`, `filesAnalyzed`, `filesSkippedByReason` (array of `{ reason, count }`, count > 0, sorted), `capped`, `unresolvedImports`, `dynamicImports`, `graphNotes` (verbatim). A missing structured record (older snapshot) is carried as `null` — never a fabricated zero. |

Browser folder and ZIP reports identify the local input kind and have no pinned revision. Local coverage and rehearsal CSV tables add an origin column. Local `capped` checks file or byte limits independently of exclusions. For GitHub it reflects a shortfall between listed code files and analyzed files, so read the skip reasons too.

## `reproduce`

| Field | Present | Meaning |
|---|---|---|
| `howTo` | always | One sentence stating how to regenerate the numbers. |
| `graphSchemaVersion` | always | The graph document version the numbers came from. |
| `identity`, `revision`, `analyzedAt` | always | The graph the report describes (revision may be `null`). |
| `moduleIds` | rehearsal | The exact changed module ids, in order. |
| `budget` | rehearsal | `{ maxPaths, maxDepth }` — the path budget in force. |
| `refs` | compare | `{ before, beforeSha, after, afterSha }` — both pinned revisions. |
| `boundaryRules` | compare | The user boundary rules that were in force (`{ id, kind, from, notImport }`). |

## Rehearsal fields

- `changed` — the selected modules (`id`, `path`, `kind`, `language`, `onCycle`, `cyclePeers`).
- `candidates` / `hopBuckets.hop1|hop2|hop3Plus` — candidate dependents with
  `hopDistance`, `inCycle`, `totalShortestPaths`,
  `pathsShown`, `omittedShortestPaths`. Totals saturate at 100,000 shortest paths per candidate. At that ceiling omitted counts are lower bounds.
- `evidence` — one row per evidence entry of every shown path hop:
  `candidateId`, `pathIndex`, `hop` (1-based), `from` (importer), `to`
  (imported), `relationType`, `file`, `line` (`null` when the parser recorded
  none — never invented), `origin`, `note`. `evidenceNote` states that rows
  cover the shown paths only.
- `testsReachableThroughImports` / `testsMatchedByName` — `id`, `path`,
  `viaImportChain`, `hops`. The naming-only list is caveated at document level
  (naming convention only, no import edge).
- `coverageFacts` — `unresolvedFromChanged` (`{file, specifier, reason}`) and
  the templated `facts` sentences verbatim from the plan.
- `budget`, `anyPathsTruncated`, `truncationNote`.

## Compare fields

- `repository.fullName`, `refs` (both refs with pinned SHAs), `identical`.
- `counts` — from `compareCounts(diff)`, covering modules added/removed/modified,
  imports added/removed, unresolved added/removed, cycles introduced/broken.
- `modules` — added/removed rows (`id`, `path`, `language`, `kind`), modified
  rows (`beforeBlobSha`, `afterBlobSha`), `unchangedCount`,
  `contentComparison` (a node without blob SHAs on both sides is never
  reported as modified).
- `edges` — added/removed rows with their stored evidence (`file`, `line`,
  `origin`, `note`) and `unchangedCount` (a moved evidence line alone does not
  change an edge). `source -> target` means source imports
  target, everywhere, in every format.
- `unresolved` — added/removed `{file, specifier, reason}`, `unchangedCount`.
- `cycles` — introduced/broken `{members, changedEdges}`, `unchangedCount`.
- `languages`, `groups` (`groupingDiffers` + the accompanying note).
- `guardrails` — `ruleId`, `title`, `description`, `status`
  (`pass`/`fail`/`not-applicable`), `informational`, `notes`, and `evidence`
  rows (`source`, `target`, `file`, `line`, `relationType`, `origin`,
  `change`, `specifier`, `reason`). FAIL means only that the rule's condition
  is met in the after graph. Results are never combined or graded.
- `boundaries`, `rulesNote`, `runNotes`, `runFactsRecorded`,
  `runCountsRecorded` (false = "not recorded" for comparisons assembled from
  cached snapshots).

## Coverage fields

- `rows` — the exact rows the Coverage panel renders (`label`, `value`,
  `recorded`), from `coverageModel(graph)`.
- `truncation` — the cap sentence when a cap truncated the survey.
- `languages` — languages present in the analyzed nodes.
- `stats` — the structured `CoverageStats` record verbatim (`null` for older
  snapshots).
- `notes` — the graph's coverage notes verbatim.

## Serializers and filenames

- [Browser JSON](../src/report/json.ts) uses two spaces of indentation and a trailing newline. The CLI writes compact JSON. For reproducible timestamps see [CLI output](CLI.md#inputs-and-output).
- [CSV](../src/report/csv.ts) uses CRLF record separators and doubles embedded quotes. Rehearsals supply `dependents`, `evidence` and `tests`. Comparisons supply `changes` and `guardrails`. Coverage supplies `coverage`. Formula-like cells receive an apostrophe prefix.
- [HTML](../src/report/html.ts) includes headings, tables, provenance and print styling in one file. It requires no network access or JavaScript.
- [Browser filenames](../src/report/fileName.ts) combine a sanitized identity, optional refs, report kind, date and optional table identifier. The stem is capped at 80 characters and falls back to `report` if empty.

Review [sensitive export fields](SECURITY.md#exports-and-sharing) before sending a document. Candidate lists describe recorded import paths. A guardrail failure indicates that the after graph met the rule's condition. Neither result predicts runtime behavior.
