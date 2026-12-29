# Report format (M8) — schemaVersion `1`

Every report the app exports is a typed `ReportDocument` built by
`src/report/model.ts` from results the app already holds — the rehearsal plan
(`src/graph/rehearsal.ts`), the comparison (diff + guardrails from
`src/graph/diff.ts` / `src/graph/guardrails.ts`), or the graph's own coverage
record. **Builders never recompute analysis a second way**: a number in a
report is either lifted verbatim from an existing result object or it does not
appear.

Three formats are produced by pure serializers: JSON (`src/report/json.ts`),
CSV (`src/report/csv.ts`, one file per table) and HTML
(`src/report/html.ts`). All of them contain exactly the same document, so a
number can be cross-checked between formats.

## Document (all kinds)

| Field | Type | Meaning |
|---|---|---|
| `schemaVersion` | `'1'` | Report schema version, independent of the graph's `'0.1'`. |
| `kind` | `'rehearsal' \| 'compare' \| 'coverage'` | Which panel produced the report. |
| `title` | string | Human title, e.g. `Change rehearsal report`. |
| `provenance` | object | See below. |
| `caveats` | string[] | The honesty caveats the UI shows: static imports only, no prediction claims, demo labelling; rehearsal reports add the mandatory naming-only test caveat (verbatim from `rehearsalCopy`). |
| `reproduce` | object | Exact inputs needed to regenerate every number (see below). |
| `body` | discriminated union | `kind`-specific payload (see below). |

## `provenance`

| Field | Meaning |
|---|---|
| `tool` | `{ name, version }` — the version comes from `package.json` via a typed import (no drift). |
| `generatedAt` | ISO 8601 export timestamp from the injectable clock. |
| `source` | `{ identity, ref, revision }` — `identity` is `owner/name` (or the fixture label); `ref` is the ref text when the session recorded it (single-revision reports may carry `null`); `revision` is the pinned full 40-hex SHA, or `null` when unpinned; demo data is labelled via `dataOrigin`. |
| `dataOrigin` | `'demo' \| 'snapshot' \| 'live' \| 'local'`. |
| `dataOriginLabel` | The session chip's exact wording: `SYNTHETIC DEMO`, `snapshot cached locally`, `not cached locally`. |
| `coverage` | The coverage statement: `repositoryCodeFiles`, `filesAnalyzed`, `filesSkippedByReason` (array of `{ reason, count }`, count > 0, sorted), `capped`, `unresolvedImports`, `dynamicImports`, `graphNotes` (verbatim). A missing structured record (pre-M4 snapshot) is carried as `null` — never a fabricated zero. |

Local identity and origin label are **Local folder** or **Local ZIP**. Ref and
revision are null. CSV tables add a final source column with the origin in the
header even for empty tables. Reproduction requires the same files and
exclusions. Local capped indicates byte or file caps, independent of exclusions.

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

## Body: `rehearsal` (from an existing `RehearsalPlan`)

- `changed` — the selected modules (`id`, `path`, `kind`, `language`, `onCycle`, `cyclePeers`).
- `candidates` / `hopBuckets.hop1|hop2|hop3Plus` — candidate dependents with
  `hopDistance`, `inCycle`, `totalShortestPaths` (exact DAG count),
  `pathsShown`, `omittedShortestPaths` (exact omitted count, never estimated).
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

## Body: `compare` (from an existing `ComparisonInfo`)

- `repository.fullName`, `refs` (both refs with pinned SHAs), `identical`.
- `counts` — lifted from `compareCounts(diff)`: modules added/removed/modified,
  imports added/removed, unresolved added/removed, cycles introduced/broken.
- `modules` — added/removed rows (`id`, `path`, `language`, `kind`), modified
  rows (`beforeBlobSha`, `afterBlobSha`), `unchangedCount`,
  `contentComparison` (a node without blob SHAs on both sides is never
  reported as modified).
- `edges` — added/removed rows with their stored evidence (`file`, `line`,
  `origin`, `note`); `unchangedCount` (a moved evidence line alone does not
  change an edge). Direction reminder: `source -> target` means source imports
  target, everywhere, in every format.
- `unresolved` — added/removed `{file, specifier, reason}`, `unchangedCount`.
- `cycles` — introduced/broken `{members, changedEdges}`, `unchangedCount`.
- `languages`, `groups` (`groupingDiffers` + the honest note).
- `guardrails` — per rule: `ruleId`, `title`, `description`, `status`
  (`pass`/`fail`/`not-applicable`), `informational`, `notes`, and `evidence`
  rows (`source`, `target`, `file`, `line`, `relationType`, `origin`,
  `change`, `specifier`, `reason`). FAIL means only that the rule's condition
  is met in the after-graph; results are never combined or graded.
- `boundaries`, `rulesNote`, `runNotes`, `runFactsRecorded`,
  `runCountsRecorded` (false = "not recorded" for comparisons assembled from
  cached snapshots; never an invented zero).

## Body: `coverage` (from the graph's own record)

- `rows` — the exact rows the Coverage panel renders (`label`, `value`,
  `recorded`), from `coverageModel(graph)`.
- `truncation` — the cap sentence when a cap truncated the survey.
- `languages` — languages present in the analyzed nodes.
- `stats` — the structured `CoverageStats` record verbatim (`null` for pre-M4
  snapshots).
- `notes` — the graph's coverage notes verbatim.

## Serializers

- **JSON**: plain `JSON.stringify(doc, null, 2)` + newline. The document's own
  key order is deterministic by construction (sorted arrays, fixed insertion
  order); no re-ordering pass. Round-trips to the exact document.
- **CSV**: `reportTables(doc)` yields one table per area — rehearsal:
  `dependents`, `evidence`, `tests`; compare: `changes`, `guardrails`;
  coverage: `coverage`. RFC 4180 quoting; CRLF record separators; no trailing
  CRLF; optional UTF-8 BOM via `{ bom: true }` (default off) for spreadsheet
  applications that misread BOM-less UTF-8. Formula-injection defence: any
  cell beginning with `=`, `+`, `-`, `@`, tab or CR is prefixed with a single
  quote before quoting.
- **HTML**: one self-contained document (inline stylesheet only, no scripts,
  no links, no external URLs, no dynamic attribute values), semantic
  headings/tables, a visible provenance block, and a print stylesheet
  (`@page` margins, `break-inside: avoid` on table rows).

## Export file names

`reportFileName(doc, extension, leadParts, tailParts)` in
`src/report/fileName.ts` builds `<identity>-[refs]-<kind>-<date>[-<table>].<ext>`
from sanitised parts: control characters are removed, path separators and
anything outside `[A-Za-z0-9._-]` become dashes, the slug is collapsed,
trimmed and capped at 80 characters, with a `report` fallback for an empty
stem.

## What a report does NOT claim

No report claims that a static result predicts runtime behaviour, that any
module or change is reliable or unreliable, or that any count ranks or rates anything.
Candidates are structural candidates; guardrail FAIL states only that a
rule's condition is met in the after-graph; coverage numbers describe the
bounded static analysis, not the repository at runtime. The caveats the UI
shows travel into every exported format.
