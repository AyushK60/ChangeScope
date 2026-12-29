# Repository graph · schema 0.1

**A → B means A imports B.** Outgoing neighbors are dependencies. Incoming neighbors are direct dependents. A change to B can reach candidates through the incoming index, while its evidence reads from importer to imported module.

## Representation

[TypeScript definitions](../src/graph/types.ts) describe the portable document. [Graph utilities](../src/graph/graphUtils.ts) validate relationships and build in-memory indexes. Layout coordinates and camera state live outside this document.

| Field | Contract |
|---|---|
| `schemaVersion` | String `0.1`. Separate from the [report schema](REPORT_FORMAT.md). |
| `repository` | Source (`synthetic`, `github` or `local`), identity, nullable revision, analysis time and languages. |
| `nodes` | Unique project-relative module IDs, paths, language, group ID, kind and optional Git blob ID. |
| `edges` | Stable IDs with existing source and target IDs, relation type and supporting evidence. Types distinguish `import`, `type-import`, `re-export` and `dynamic-import`. |
| `groups` | IDs, labels, nullable parent, member IDs, grouping method and optional note. Group membership cannot establish an import. |
| `unresolved` | Importing file, original specifier, reason and optional evidence. |
| `coverage` | Supported and skipped counts, notes and optional structured statistics. |

Each piece of relation evidence records the importing file and origin. Line and column are one-based when known. Omit unknown positions. The [synthetic fixture](../src/fixtures/syntheticRepo.ts) exercises multiple groups, shared dependencies, isolated modules, a directed cycle and a multi-hop path. [Tests](../src/tests/fixture.test.ts) check the resulting graph.

## Coverage

`coverage.stats` records files by language, skips by reason, observed code files before caps, scanned imports, external imports by reason, unresolved references, dynamic imports and CommonJS calls. Optional Python fields count star imports and nonliteral dynamic calls. Missing statistics on older snapshots mean **unknown**. The denominator is bounded by what intake could enumerate. A pruned directory may contain files that are never counted.

## JavaScript and TypeScript

The [scanner](../src/ingest/jsImports.ts) preserves offsets while masking strings and comments, then retrieves specifiers from the original text. [Resolution](../src/ingest/resolver.ts) tries selected paths, extension and index variants, supported root aliases and package self-references. Only the first supported mapping target is considered. Inherited TypeScript compiler settings are not merged. See [language coverage](LIMITATIONS.md#language-coverage).

## Python import graph

The [Python scanner](../src/ingest/pyImports.ts) reads `.py` files and excludes `.pyi` stubs. The [resolver](../src/ingest/pyResolver.ts) considers the repository root and can infer top-level source containers such as `src/`. It prefers the importer's own root, then shorter paths and finally lexical order.

| Form | Recorded behavior |
|---|---|
| `from pkg import name` | Prefer a matching submodule. Otherwise use the package initializer or containing module when present. |
| `import a.b.c` | Resolve the module or package initializer and include existing parent initializers. Namespace directories without an initializer have no node. |
| `from .b import thing` | One dot starts at the importing package. Each additional dot climbs one level. A path beyond the root is unresolved. |
| `if TYPE_CHECKING:` or `if typing.TYPE_CHECKING:` | Recognized blocks produce type imports. Other conditional branches can create ordinary edges. |
| Literal `importlib.import_module` or `__import__` calls | Resolve as dynamic imports. Nonliteral calls contribute to coverage counts. |
| `from x import *` | Resolve the container without tracking individual names. |

A static standard-library name list helps classify external imports. A missing submodule under a known local package can remain unresolved. Evidence carries the statement line and form. The [builder](../src/ingest/buildGraph.ts) records `py-importer@0.1` or `js-ts-importer@0.1` as the parser origin. In mixed repositories each language family resolves against its own files.

## Change Rehearsal

[The planner](../src/graph/rehearsal.ts) accepts a graph, its index, changed IDs and an optional path budget. Unknown IDs raise `UnknownModuleError`. A plan records the changes, candidates sorted by distance and ID, test hints, coverage facts and the applied budget.

- `candidatesByHop` contains `hop1`, `hop2` and `hop3Plus` arrays. Distance counts imports along a shortest route to the nearest change. The changed files themselves are excluded.
- Each candidate records cycle membership, distance, shortest paths, total and omitted counts and truncation status. Each hop carries edge ID, type, endpoints and evidence. The default budget shows up to 12 paths per candidate and eight hops per path. Shortest-path counts saturate at 100,000. At that ceiling omitted and total counts are lower bounds.
- `testsReachableThroughImports` lists test-kind candidates with an import chain. `testsMatchedByName` checks other test-kind files against sibling patterns such as `base.test.ts`, `base.spec.ts`, `__tests__/base.ts`, `test_base.py` and `base_test.py`, including mirrors under `test/` or `tests/`. These are filename hints. Neither list measures test execution or coverage.
- `coverageFacts` includes unresolved imports from changed files and skip reasons. Zero dependents means no matching paths in the selected graph.

## Git revision comparison

A [live GitHub comparison](../src/ingest/revisionPair.ts) pins both refs to commits in the same repository. Both snapshots use a shared selection over the union of paths. A path dropped due to a download failure is omitted from both. A cached pair may lack per-run selection and download counts. [Local Git](CLI.md) reads each snapshot independently.

| [Diff](../src/graph/diff.ts) dimension | Identity and interpretation |
|---|---|
| Module | Stable path. Content modification requires comparable blob IDs. |
| Import | Source, target and relation type. Moving a line alone leaves the edge unchanged. |
| Unresolved | Importing file and specifier. |
| Area | Membership changes are reported only when the sets of area IDs match. |
| Cycle | Sorted member IDs of a strongly connected component, including singleton self-loops. An overlapping component can represent a split, contraction or expansion. |

[Guardrails](../src/graph/guardrails.ts) report pass, fail or not-applicable with notes and evidence. They check newly introduced multi-module cycles, production-to-test imports, new unresolved imports and explicit boundaries. Added cross-area imports are informational. Module kind uses filename heuristics. A matching boundary import fails even if it already existed.

The session holds the after graph plus the before graph, diff, rule set and guardrail results. Overlay-only removed edges do not participate in traversal. Rehearsal can start from added and modified files. Removed modules can only report dependents from the before revision.
