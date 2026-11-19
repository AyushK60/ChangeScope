/**
 * Graph indexing and contract validation for RepositoryGraph documents.
 * Pure data layer: no React, no renderer, runs headlessly in Vitest.
 */

import type { DependencyEdge, ModuleGroup, ModuleNode, RepositoryGraph } from './types'

export interface GraphIndex {
  readonly nodeById: Map<string, ModuleNode>
  readonly groupById: Map<string, ModuleGroup>
  /** Outgoing edges per importer, sorted by (target id, relationType, edge id). */
  readonly edgesOut: Map<string, DependencyEdge[]>
  /** Incoming edges per imported module, sorted by (source id, relationType, edge id). */
  readonly edgesIn: Map<string, DependencyEdge[]>
  readonly edgeById: Map<string, DependencyEdge>
}

function compareEdges(a: DependencyEdge, b: DependencyEdge): number {
  return a.target.localeCompare(b.target) || a.relationType.localeCompare(b.relationType) || a.id.localeCompare(b.id)
}

function compareEdgesReversed(a: DependencyEdge, b: DependencyEdge): number {
  return a.source.localeCompare(b.source) || a.relationType.localeCompare(b.relationType) || a.id.localeCompare(b.id)
}

/** Build lookup indexes from a validated graph. Ordering is deterministic. */
export function buildGraphIndex(graph: RepositoryGraph): GraphIndex {
  const nodeById = new Map<string, ModuleNode>()
  const groupById = new Map<string, ModuleGroup>()
  const edgesOut = new Map<string, DependencyEdge[]>()
  const edgesIn = new Map<string, DependencyEdge[]>()
  const edgeById = new Map<string, DependencyEdge>()

  for (const node of graph.nodes) nodeById.set(node.id, node)
  for (const group of graph.groups) groupById.set(group.id, group)
  for (const edge of graph.edges) {
    edgeById.set(edge.id, edge)
    const out = edgesOut.get(edge.source)
    if (out) out.push(edge)
    else edgesOut.set(edge.source, [edge])
    const inc = edgesIn.get(edge.target)
    if (inc) inc.push(edge)
    else edgesIn.set(edge.target, [edge])
  }
  for (const list of edgesOut.values()) list.sort(compareEdges)
  for (const list of edgesIn.values()) list.sort(compareEdgesReversed)

  return { nodeById, groupById, edgesOut, edgesIn, edgeById }
}

/**
 * Validate a RepositoryGraph against docs/GRAPH_SCHEMA.md invariants.
 * Returns a deterministic list of human-readable violations; empty list = valid.
 */
export function validateRepositoryGraph(graph: RepositoryGraph): string[] {
  const errors: string[] = []
  const err = (message: string) => errors.push(message)

  if (typeof graph !== 'object' || graph === null) return ['graph must be an object']
  if (graph.schemaVersion !== '0.1') err(`schemaVersion must be '0.1', got ${String(graph.schemaVersion)}`)

  // Cached snapshots and imported JSON are untrusted: a malformed shape is a
  // validation error, never a crash. Typed arrays of the wrong kind are
  // rejected wholesale and the remaining checks run on safe defaults.
  const nodes: ModuleNode[] = Array.isArray(graph.nodes) ? graph.nodes : []
  const groupsRaw: ModuleGroup[] = Array.isArray(graph.groups) ? graph.groups : []
  const edgesRaw: DependencyEdge[] = Array.isArray(graph.edges) ? graph.edges : []
  if (!Array.isArray(graph.nodes)) err('nodes must be an array')
  if (!Array.isArray(graph.groups)) err('groups must be an array')
  if (!Array.isArray(graph.edges)) err('edges must be an array')

  const nodeById = new Map<string, ModuleNode>()
  for (const node of nodes) {
    if (typeof node !== 'object' || node === null || typeof node.id !== 'string') {
      err('node entries must be objects with a string id')
      continue
    }
    if (nodeById.has(node.id)) err(`duplicate node id '${node.id}'`)
    nodeById.set(node.id, node)
  }

  const groupById = new Map<string, ModuleGroup>()
  for (const group of groupsRaw) {
    if (typeof group !== 'object' || group === null || typeof group.id !== 'string') {
      err('group entries must be objects with a string id')
      continue
    }
    if (groupById.has(group.id)) err(`duplicate group id '${group.id}'`)
    groupById.set(group.id, group)
  }

  // Node <-> group membership consistency (both directions).
  const membership = new Map<string, string>()
  // Set lookup, not array.includes: group membership checks must stay linear on
  // 100k-node snapshots (a hostile cache entry should not cost O(n^2)).
  const membersByGroup = new Map<string, Set<string>>()
  for (const group of groupById.values()) {
    membersByGroup.set(group.id, new Set(Array.isArray(group.nodeIds) ? group.nodeIds : []))
  }
  for (const node of nodes) {
    if (typeof node !== 'object' || node === null || typeof node.id !== 'string') continue
    if (!nodeById.has(node.id)) continue
    membership.set(node.id, node.groupId)
    const group = groupById.get(node.groupId)
    if (!group) {
      err(`node '${node.id}' references unknown group '${node.groupId}'`)
      continue
    }
    const memberIds = membersByGroup.get(group.id) ?? new Set<string>()
    if (!memberIds.has(node.id)) {
      err(`node '${node.id}' missing from its group's nodeIds ('${node.groupId}')`)
    }
  }
  for (const group of groupById.values()) {
    const memberIds = Array.isArray(group.nodeIds) ? group.nodeIds : []
    for (const nodeId of memberIds) {
      if (!nodeById.has(nodeId)) err(`group '${group.id}' lists unknown node '${nodeId}'`)
      else if (membership.get(nodeId) !== group.id) {
        err(`group '${group.id}' lists node '${nodeId}' whose own groupId is '${String(membership.get(nodeId))}'`)
      }
    }
  }

  // Group hierarchy: existing parents, no self-parent, no cycles.
  for (const group of groupById.values()) {
    if (group.parentId === group.id) err(`group '${group.id}' lists itself as parent`)
    else if (group.parentId != null && !groupById.has(group.parentId)) {
      err(`group '${group.id}' references unknown parent '${group.parentId}'`)
    }
  }
  for (const group of groupById.values()) {
    const seen = new Set<string>([group.id])
    let parent = group.parentId
    while (parent != null) {
      if (seen.has(parent)) {
        err(`group parent cycle detected starting at '${group.id}'`)
        break
      }
      seen.add(parent)
      parent = groupById.get(parent)?.parentId ?? null
    }
  }

  // Edges: unique ids, existing endpoints, no identical duplicates, evidence present and honest.
  const edgeIdSet = new Set<string>()
  const edgeKeys = new Set<string>()
  for (const edge of edgesRaw) {
    if (typeof edge !== 'object' || edge === null || typeof edge.id !== 'string') {
      err('edge entries must be objects with a string id')
      continue
    }
    if (edgeIdSet.has(edge.id)) err(`duplicate edge id '${edge.id}'`)
    edgeIdSet.add(edge.id)
    if (!nodeById.has(edge.source)) err(`edge '${edge.id}' has unknown source '${edge.source}'`)
    if (!nodeById.has(edge.target)) err(`edge '${edge.id}' has unknown target '${edge.target}'`)
    const key = `${edge.source}\u0000${edge.target}\u0000${edge.relationType}`
    if (edgeKeys.has(key)) err(`duplicate identical edge ${edge.source} -> ${edge.target} (${edge.relationType})`)
    edgeKeys.add(key)
    const evidenceList = Array.isArray(edge.evidence) ? edge.evidence : []
    if (!Array.isArray(edge.evidence) || evidenceList.length === 0) {
      err(`edge '${edge.id}' (${edge.source} -> ${edge.target}) has no evidence`)
    }
    for (const evidence of evidenceList) {
      if (typeof evidence !== 'object' || evidence === null) {
        err(`edge '${edge.id}' has a malformed evidence entry`)
        continue
      }
      if (!evidence.origin) err(`edge '${edge.id}' evidence missing origin`)
      if (evidence.file !== edge.source) {
        err(`edge '${edge.id}' evidence file '${evidence.file}' does not match importer '${edge.source}'`)
      }
    }
  }

  return errors
}

/** Deterministic module ids for a group, in fixture order. */
export function modulesOfGroup(graph: RepositoryGraph, groupId: string): ModuleNode[] {
  const group = graph.groups.find((g) => g.id === groupId)
  if (!group) return []
  return group.nodeIds.map((id) => graph.nodes.find((n) => n.id === id)).filter((n): n is ModuleNode => Boolean(n))
}

/** Short display label for a module: file base name without extension. */
export function moduleLabel(modulePath: string): string {
  const normalized = modulePath.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  // Python package markers would all collapse to the same bare word ("every
  // package's __init__ looks identical"), so qualify them with their package:
  // `src/itsdangerous/__init__.py` reads "itsdangerous/__init__".
  if (base === '__init__.py' || base === '__main__.py') {
    const marker = base.slice(0, -3) // '__init__' | '__main__'
    const parentDir = normalized.slice(0, normalized.length - base.length - 1)
    const parent = normalized.length > base.length ? parentDir.split('/').pop() ?? '' : ''
    return parent === '' ? marker : `${parent}/${marker}`
  }
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}
