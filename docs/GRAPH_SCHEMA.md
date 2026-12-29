# Graph contract v0.1 (M0 decides exact TypeScript types)

## Critical direction convention
**Directed edge `source -> target` means `source` imports / depends on `target`.**
- `dependencies(A)` = direct targets of edges starting at A.
- `dependents(B)` = direct sources of edges ending at B.
- `affectedByChanging(B)` = reverse-reachable dependents of B (candidates, not proven breakage).
- Indirect paths must preserve relation direction and evidence; avoid cycles/duplicate enumeration.

## Canonical document proposal

```
RepositoryGraph {
  schemaVersion: '0.1';
  repository: {source: 'synthetic'|'github'|'local'; identity: string; revision: string|null;
               analyzedAt: string; languages: string[]};
  nodes: ModuleNode[];
  edges: DependencyEdge[];
  groups: ModuleGroup[];
  unresolved: UnresolvedRelation[];
  coverage: {supportedFiles: number; skippedFiles: number; notes: string[]};
}
```

`ModuleNode`: stable project-relative ID, path, language, groupId, kind, optional metrics. IDs remain stable across layout refreshes; do not base IDs on node array indices or x/y coordinates.

`DependencyEdge`: stable ID, `source` (importer), `target` (imported), relation type, evidence array; source/target IDs must exist.

`RelationEvidence`: file path, optional line/column, parser/resolver origin, confidence/limitation; never fabricate line numbers.

`ModuleGroup`: ID, label, parentId|null, contained node IDs, grouping method (`directory`/`explicit`/`detected`), with explicit provenance.

`UnresolvedRelation`: importing file, import specifier, reason and optional evidence.

## M4 — structured coverage record

`CoverageInfo` gains an OPTIONAL `stats: CoverageStats` field (optional so
pre-M4 cached snapshots stay valid; the UI renders "not recorded" for a
missing record, never a fabricated zero):

```
CoverageStats {
  filesAnalyzedByLanguage: Record<language, number>   // from node data
  filesSkippedByReason: Record<reasonId, number>      // stable reason ids:
      'vendored' | 'oversized (per-file cap)' | 'oversized after decode'
      | 'beyond max-files cap' | 'download failed' | 'non-code'
  repositoryCodeFiles: number      // every code file the tree listed, before caps
  importsAnalyzed: number          // statements scanned, incl. unresolved
  externalImports: number
  externalImportsByReason: Record<reason, number>     // resolver's stated reason
  unresolved: number
  dynamicImports: number
  requireSyntaxImports: number
  pythonStarImports?: number       // present only when the graph contains Python
  pythonDynamicNonLiteral?: number
}
```

Every number is measured during ingest or graph build. `repositoryCodeFiles`
is what makes the coverage panel able to say "160 of 412 code files analyzed"
when a cap truncated the survey. `buildRepositoryGraphFromFiles` fills the
build-side record; `ingestPublicRepo` extends it with the repository-level
skip reasons only ingest can know (vendored policy, caps, failed downloads).
Cache snapshots round-trip the record unchanged; a snapshot saved before M4
has no `stats` field and remains loadable.

## Invariants
- Unique IDs, no dangling edge targets, no duplicate identical edges unless types differ deliberately.
- Graph data independent of node positions or visual layout.
- Never infer code quality/security from degree.
- A group is an abstraction: do not misrepresent directory hierarchy as runtime architecture.
- Store fixtures in `src/fixtures/` or `test/fixtures/` after frontend starts; clearly label synthetic.
- Traversals work on real graph utilities reused in UI and tests, not invented fixture counts.

## M1 required fixtures
At least five meaningful groups, one shared foundational module, isolated leaf modules, one actual directed cycle, and one nontrivial multi-hop impact path. Tests manually assert known dependents and path counts.

## M2+ constraints
For GitHub data, include exact SHA and explain unresolved aliases, dynamic imports and unsupported frameworks. No parser coverage metric may be fabricated.

## M3 — Python import graph
Python (`.py` only; `.pyi` stubs are deliberately excluded — type stubs do not
describe the runtime import graph) is scanned by a hand-written tokenizer-level
scanner (`src/ingest/pyImports.ts`) and resolved by `src/ingest/pyResolver.ts`.
Edges keep the global direction convention: `A -> B` means **A imports B**.

Semantics decisions:
- **From-imports (submodule-vs-attribute rule):** `from pkg import name` targets
  `pkg/name.py` or `pkg/name/__init__.py` when they exist (submodule); otherwise
  it targets `pkg/__init__.py` (name is an attribute) — or `pkg.py` when the
  container is a single module (`from .b import thing`). When nothing matches,
  the relation is `unresolved`, never guessed.
- **Plain dotted imports:** `import a.b.c` resolves to `a/b/c.py` (preferred) or
  `a/b/c/__init__.py`, and additionally records each existing parent package's
  `__init__.py` as an extra dependency target (importing a dotted path executes
  parent `__init__` files at runtime). Namespace directories have no
  `__init__.py` and are never nodes.
- **Relative imports (PEP 328):** level 1 anchors at the importing file's own
  package directory, each further level climbs one directory. Climbing above the
  repository root is `unresolved` with reason "beyond top-level package".
- **Source roots:** repository root (`''`) always; `src/`-style container roots
  are top-level directories holding `.py` files with no direct `__init__.py`
  whose own name is never used as a first import segment (otherwise the
  directory is a package reachable via `''`). Tie-break: the importer's own
  root first, then shortest path, lexical as final decider.
- **Stdlib:** a static inline Python 3.12 top-level name snapshot classifies
  `external-package` with reason "stdlib". Unrecognized non-repo names are
  `external-package` "third-party / not in repository". A name that matches a
  repo top-level package/module but does not resolve is `unresolved`.
- **TYPE_CHECKING** (`if TYPE_CHECKING:` / `if typing.TYPE_CHECKING:`, exact
  forms) marks block imports `type-import`; all other conditional imports
  (try/except, plain `if`) are treated as real dependencies.
- **Dynamic imports:** `importlib.import_module("literal")` and
  `__import__("literal")` with a string literal are `dynamic-import` edges;
  non-literal arguments are counted in coverage notes and never guessed.
- **Star imports** (`from x import *`) resolve to the module/package only;
  coverage notes state that star-imported names are not tracked.

Parser origin for Python edges is `py-importer@0.1` (JS/TS remains
`js-ts-importer@0.1`). Every evidence entry carries the real statement line and
a note stating the statement form. `repository.languages` is derived from the
languages actually present in nodes. Mixed repositories are allowed; edges
NEVER cross languages (each language resolves only against its own files).

Known limits (stated in coverage notes on every Python graph): dynamic imports
with non-literal arguments are counted but unresolved; star-import names are
not tracked; conditional imports are treated as real; `sys.path` manipulation
and namespace-package edge cases are not modelled.

## M5 — Change Rehearsal result shape

`planRehearsal(graph, index, changedIds, budget?)` (`src/graph/rehearsal.ts`)
is the single rehearsal engine for UI and tests. **Direction reminder:** edge
`A -> B` means **A imports B**; for changed module(s) B the candidates are the
REVERSE-reachable set (importers of B, their importers, …). Every path is
enumerated along `dependencies()` only, so a hop that is not a real stored
edge in the stated direction can never be produced. Candidates are structural
CANDIDATES — never predictions, scores or safety statements.

```
RehearsalPlan {
  changed: RehearsalChangedModule[]       // {id, path, kind, language, onCycle, cyclePeers}
  candidatesByHop: { hop1, hop2, hop3Plus }[]   // exact distance; '3+' = distance >= 3
  candidates: RehearsalCandidate[]        // sorted by (hopDistance, id)
  testsReachableThroughImports: RehearsalTestEntry[]  // evidence: import edges
  testsMatchedByName: RehearsalTestEntry[]            // evidence: naming convention ONLY
  coverageFacts: { unresolvedFromChanged, skippedByReason, analyzedFiles,
                   repositoryCodeFiles, dynamicImports, facts[] }
  budget: Required<PathBudget>            // DEFAULT_PATH_BUDGET {maxPaths:12, maxDepth:8}
  anyPathsTruncated: boolean
}

RehearsalCandidate {
  id, path, kind, language, groupId, hopDistance, inCycle,
  paths: RehearsalPath[],                 // shortest paths only, bounded by budget
  totalShortestPaths,                     // exact count of shortest paths (DAG count)
  pathsTruncated, omittedShortestPaths    // exact omitted count, never estimated
}

RehearsalPath { nodes: [candidate, ..., changed]; hops: RehearsalHop[] }
RehearsalHop  { from, to, edgeId, relationType, evidence }  // evidence verbatim from the stored edge
```

- **Hop semantics:** `hopDistance` = length (in edges) of the shortest import
  chain from the candidate to the NEAREST changed module (multi-source BFS over
  incoming edges). `hop3Plus` buckets every candidate with distance ≥ 3.
- **Path semantics:** only SHORTEST paths are enumerated, over the shortest-path
  DAG (each step strictly decreases the distance), so cycles cannot loop. The
  budget bounds paths per candidate; `omittedShortestPaths` is computed exactly
  by counting the DAG, not estimated. `maxDepth` shorter than a candidate's
  distance yields zero shown paths and an honest `pathsTruncated` flag.
- **Unknown ids** throw `UnknownModuleError` — never a silent empty result.
- **Cycles:** changed modules on a cycle get `onCycle` + `cyclePeers` (their SCC
  peers); candidates inside any SCC get `inCycle`.
- **Zero dependents** is a plain empty result — the UI pairs it with the limits
  note and never a safety statement.

**Test mapping caveats (mandatory UI companions):** `testsReachableThroughImports`
lists test-kind candidates whose import chains reach a change — evidence type
"import edges stored in the graph". `testsMatchedByName` lists test-kind nodes
matched purely by file naming — evidence type "naming convention only, no
import edge backs this list" — and excludes tests already traced through
imports. The naming rule (`testNamingMatches`): for changed `dir/base.ext`,
matches `dir/base.test.ext`, `dir/base.spec.ext`, `dir/__tests__/base.ext`,
`dir/test_base.ext`, `dir/base_test.ext`, and the same stems mirrored under a
top-level `tests/` (or `test/`) directory. Both lists always render with the
caveat: static only; no coverage data is read; fixtures, mocks, dynamic
imports, conftest and snapshot tests are invisible; absence does not mean a
change is untested; tests are never ranked and no run command is implied.

**Session scoping:** rehearsal state lives in memory per loaded session and is
reset whenever the session changes. Demo sessions deep-link it as
`#/demo?rehearse=<url-encoded ids>`; real-repository sessions deliberately keep
rehearsal state out of the URL (a hash that outlives the session would imply
the graph is still loaded when it is not).

**Guided tour:** `buildTour(graph, index)` derives at most six deterministic,
templated steps (glance / most-imported / widest importer / one cycle cluster /
rehearsal preview / where to look next) from real metrics; steps that do not
apply are skipped, never faked, and every number comes from the graph.

## M6 pure layer (Git revision comparison; no UI yet)

- **Direction reminder:** `A -> B` still means **A imports B** everywhere below. Diff and guardrail output never invert it.
- **Pinning rule:** both revisions are resolved to full 40-hex commit SHAs through the commit endpoint. A ref that resolves to two different commits inside one run is a `RevisionPinError`. Same owner/repo on both sides only; anything else is an `InvalidInputError`.
- **Union-selection rule:** the candidate code-path set is the union of paths in both trees (code extension, not vendored). The existing caps (`DEFAULT_MAX_FILES`, per-file bytes, total bytes) are applied once to that union. Each side then analyzes exactly the selected paths, so a cap cannot create a phantom add or remove. Paths beyond the cap are on neither side and are counted as capped. Coverage reads "N of M code files".
- **Blob rule:** `ModuleNode.blobSha` is optional and set only by the revision-pair ingest. A node without it is "not comparable" for content, never "modified".
- **DiffResult shape** (`src/graph/diff.ts`): `nodes {added, removed, modified, unchanged, contentComparison}`; `edges {added, removed, unchanged}` keyed by `(source, target, relationType)`, where a moved evidence line is still "unchanged" and both evidence lists are kept; `unresolved {added, removed}` keyed by `(file, specifier)`; `languages`; `groups {groupingDiffers, membership}`; `cycles {introduced, broken, unchanged}` compared by sorted member list.
- **groupingDiffers rule:** if the two graphs do not have the same set of area ids, `groups.groupingDiffers` is `true`, membership changes are empty, and the note says so. Membership is reported only when the area sets are identical.
- **Guardrail result shape** (`src/graph/guardrails.ts`): `{ ruleId, title, description, status: 'pass' | 'fail' | 'not-applicable', evidence: [{ source?, target?, file, line?, relationType?, origin, change?: 'introduced' | 'pre-existing', specifier?, reason? }], notes, informational? }`. FAIL means only that the rule's condition is met in the after-graph. Counts are plain counts; nothing is combined.
- **Rules:** `no-new-cycles`, `production-must-not-import-test` (kind is a filename heuristic), `no-new-unresolved-imports`, `cross-area-edges-added` (informational), and user `boundary:<id>` rules (area or path prefix), validated against the graph. Rule sets serialize to and parse from JSON with a size limit, unknown fields rejected, and typed errors.
- **Assumptions and limits:** exported as `ASSUMPTIONS_AND_LIMITS` in `guardrails.ts`.

### M6 loaded-comparison shape (UI layer)

A comparison session loads the AFTER graph as the repository graph and carries
`comparison: ComparisonInfo` alongside it:

```
ComparisonInfo {
  fullName, beforeRef, afterRef, beforeSha, afterSha
  beforeGraph: RepositoryGraph        // the before revision; never the session graph
  diff: DiffResult
  guardrails: GuardrailResult[]
  boundaries: GuardrailRuleSet       // validated user rules (possibly empty)
  meta: { facts: CompareCoverageFacts|null, counts: CompareRunCounts|null,
          notes, reusedFromCache, identical }
  rulesNote: string|null             // set when stored rules were ignored
}
```

- `facts`/`counts` are `null` for a comparison assembled from cached snapshots
  (per-run selection and download figures were never stored); the UI says so
  and never renders an invented zero.
- The diff overlay is derived (`overlayForDiff`) and is display-only. Removed
  edges in it are NOT part of the session graph and are never traversed;
  `planRehearsal` and all navigation read the after graph only.
- Rehearsal handoff: `changedModulesForRehearsal` returns added + modified ids
  present in the after graph. Removed modules are reported separately with
  their direct dependents from `beforeGraph` and labelled as before-revision
  facts.
- A comparison session is dropped whenever another session is loaded. The
  `#/compare?...` route only renders the explorer when the loaded pair matches
  the hash inputs, so a different pair can never inherit a previous diff.
