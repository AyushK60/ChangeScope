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
