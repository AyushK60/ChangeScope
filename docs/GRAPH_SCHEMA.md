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
