/**
 * Shared minimal graph builder for rehearsal/tour tests: ids are file paths;
 * edges are `[importer, imported]` pairs (A -> B means A imports B). Evidence
 * carries a REAL line number (3) so UI/engine comparisons can assert @L
 * matching, unlike the synthetic fixture which deliberately omits lines.
 */

import type { DependencyEdge, ModuleKind, ModuleNode, RepositoryGraph, UnresolvedRelation } from '../../graph/types'

export type NodeOverride = ModuleKind | { kind: ModuleKind; language: string }

export function graphOf(
  edges: Array<[string, string]>,
  overrides: Partial<Record<string, NodeOverride>> = {},
  options: { unresolved?: UnresolvedRelation[]; coverageNotes?: string[] } = {},
): RepositoryGraph {
  const ids = [...new Set([...edges.flat(), ...Object.keys(overrides)])]
  const nodes: ModuleNode[] = ids.map((id) => {
    const override = overrides[id]
    const structured = typeof override === 'object' ? override : undefined
    return {
      id,
      path: id,
      language: (structured?.language ?? 'typescript') as ModuleNode['language'],
      groupId: 'g:all',
      kind: structured?.kind ?? (override as ModuleKind | undefined) ?? 'module',
    }
  })
  const edgeRows: DependencyEdge[] = edges.map(([source, target]) => ({
    id: `e:${source}->${target}`,
    source,
    target,
    relationType: 'import',
    evidence: [{ file: source, line: 3, origin: 'test-fixture', note: 'test fixture evidence' }],
  }))
  return {
    schemaVersion: '0.1',
    repository: {
      source: 'synthetic',
      identity: 'test/rehearsal-fixture',
      revision: null,
      analyzedAt: '2026-11-19T00:00:00.000Z',
      languages: ['typescript'],
    },
    nodes,
    edges: edgeRows,
    groups: [{ id: 'g:all', label: 'all', parentId: null, nodeIds: ids, method: 'explicit' }],
    unresolved: options.unresolved ?? [],
    coverage: { supportedFiles: ids.length, skippedFiles: 0, notes: options.coverageNotes ?? [] },
  }
}
