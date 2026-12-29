/**
 * M6 graph diff engine (pure, deterministic, DOM-free).
 *
 * Compares two RepositoryGraph documents of the SAME repository identity and
 * reports structural observations only: what was added, removed, modified or
 * left alone. Nothing here judges a change; it states which nodes, edges,
 * unresolved relations, languages, area memberships and import cycles differ.
 *
 * Direction convention (unchanged): an edge `source -> target` means the
 * source imports the target.
 *
 * Definitions (also in docs/GRAPH_SCHEMA.md, "M6 pure layer"):
 *   - node identity = node id (the project-relative path).
 *   - "modified" node = same id on both sides, both carry a blob SHA, SHAs
 *     differ. This is a content-level fact; it says nothing about imports.
 *     When a node lacks a blob SHA on either side it is reported as unchanged
 *     and counted in `nodes.contentComparison.notComparable`.
 *   - edge identity = (source, target, relationType). An edge present on both
 *     sides is "unchanged" even when its evidence line moved; both evidence
 *     lists are carried. A relationType change is one removed + one added edge.
 *   - unresolved identity = (file, specifier); duplicate keys collapse.
 *   - groups: membership changes are reported ONLY when both graphs have the
 *     same set of group ids. Otherwise `groups.groupingDiffers` is true and no
 *     membership changes are reported.
 *   - cycles = strongly connected components that are import cycles (size > 1,
 *     or a module importing itself), identified by their sorted member list.
 */

import type {
  DependencyEdge,
  ModuleNode,
  RelationEvidence,
  RelationType,
  RepositoryGraph,
  UnresolvedRelation,
} from './types'
import { buildGraphIndex } from './graphUtils'
import { cycleComponents } from './traversal'

export class DiffIdentityError extends Error {
  constructor(readonly beforeIdentity: string, readonly afterIdentity: string) {
    super(`Cannot compare graphs of different repositories ("${beforeIdentity}" vs "${afterIdentity}").`)
    this.name = 'DiffIdentityError'
  }
}

export interface EdgeDiffEntry {
  /** Stable id derived from the edge key, identical on both sides. */
  id: string
  source: string
  target: string
  relationType: RelationType
  /** Evidence from the graph that has this edge (added: after; removed: before). */
  evidence: RelationEvidence[]
}

export interface UnchangedEdgeEntry {
  id: string
  source: string
  target: string
  relationType: RelationType
  beforeEvidence: RelationEvidence[]
  afterEvidence: RelationEvidence[]
}

export interface ModifiedNode {
  id: string
  path: string
  beforeBlobSha: string
  afterBlobSha: string
  before: ModuleNode
  after: ModuleNode
}

export interface GroupMembershipChange {
  groupId: string
  /** Modules in the group after but not before (includes newly added modules). */
  joined: string[]
  /** Modules in the group before but not after (includes removed modules). */
  left: string[]
}

export interface CycleChange {
  /** Sorted member ids. */
  members: string[]
  /**
   * Introduced cycle: added edges whose both ends are members.
   * Broken cycle: removed edges whose both ends are members.
   */
  changedEdges: EdgeDiffEntry[]
  /**
   * Cycles on the other side that share at least one member (sorted member lists):
   * for an introduced cycle, earlier cycles it overlaps; for a broken one, later cycles it overlaps.
   * Non-empty means the cycle grew, shrank or split rather than appearing or vanishing outright.
   */
  overlapping: string[][]
}

export interface DiffResult {
  repository: { identity: string; beforeRevision: string | null; afterRevision: string | null }
  /** True when any list below (other than the "unchanged" ones) is non-empty. */
  hasChanges: boolean
  nodes: {
    added: ModuleNode[]
    removed: ModuleNode[]
    modified: ModifiedNode[]
    /** Ids present on both sides that are not reported as modified. */
    unchanged: string[]
    contentComparison: { comparable: number; notComparable: number }
  }
  edges: {
    added: EdgeDiffEntry[]
    removed: EdgeDiffEntry[]
    unchanged: UnchangedEdgeEntry[]
  }
  unresolved: {
    added: UnresolvedRelation[]
    removed: UnresolvedRelation[]
    unchangedCount: number
  }
  languages: { before: string[]; after: string[]; added: string[]; removed: string[] }
  groups: {
    groupingDiffers: boolean
    /** Plain statement of how groups were treated. */
    note: string
    groupIdsAdded: string[]
    groupIdsRemoved: string[]
    /** Empty whenever groupingDiffers is true. */
    membership: GroupMembershipChange[]
  }
  cycles: {
    introduced: CycleChange[]
    broken: CycleChange[]
    /** Member lists of cycles present on both sides. */
    unchanged: string[][]
  }
}

// ---- helpers ------------------------------------------------------------------------------

/** Locale-independent comparison so output order never depends on the runtime. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function edgeKey(edge: Pick<DependencyEdge, 'source' | 'target' | 'relationType'>): string {
  return `${edge.source}\u0000${edge.target}\u0000${edge.relationType}`
}

function edgeDiffId(edge: Pick<DependencyEdge, 'source' | 'target' | 'relationType'>): string {
  return `dep:${edge.source}=>${edge.target}:${edge.relationType}`
}

function unresolvedKey(entry: Pick<UnresolvedRelation, 'file' | 'specifier'>): string {
  return `${entry.file}\u0000${entry.specifier}`
}

function cloneEvidence(evidence: readonly RelationEvidence[]): RelationEvidence[] {
  return evidence.map((item) => ({ ...item }))
}

function byKey<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T> {
  const map = new Map<string, T>()
  for (const item of items) {
    const key = keyOf(item)
    if (!map.has(key)) map.set(key, item) // duplicate keys collapse to the first occurrence
  }
  return map
}

function sortedKeys<T>(map: Map<string, T>): string[] {
  return [...map.keys()].sort(compare)
}

function memberKey(members: readonly string[]): string {
  return members.join('\u0000')
}

function importCycles(graph: RepositoryGraph): string[][] {
  return cycleComponents(buildGraphIndex(graph)).map((members) => [...members].sort(compare)).sort((a, b) => compare(memberKey(a), memberKey(b)))
}

// ---- engine -------------------------------------------------------------------------------

export function diffGraphs(before: RepositoryGraph, after: RepositoryGraph): DiffResult {
  if (before.repository.identity !== after.repository.identity) {
    throw new DiffIdentityError(before.repository.identity, after.repository.identity)
  }

  // nodes
  const beforeNodes = byKey(before.nodes, (n) => n.id)
  const afterNodes = byKey(after.nodes, (n) => n.id)
  const addedNodes: ModuleNode[] = []
  const removedNodes: ModuleNode[] = []
  const modifiedNodes: ModifiedNode[] = []
  const unchangedNodeIds: string[] = []
  let comparable = 0
  let notComparable = 0
  for (const id of sortedKeys(afterNodes)) if (!beforeNodes.has(id)) addedNodes.push(afterNodes.get(id) as ModuleNode)
  for (const id of sortedKeys(beforeNodes)) {
    const beforeNode = beforeNodes.get(id) as ModuleNode
    const afterNode = afterNodes.get(id)
    if (!afterNode) {
      removedNodes.push(beforeNode)
      continue
    }
    if (beforeNode.blobSha && afterNode.blobSha) {
      comparable += 1
      if (beforeNode.blobSha !== afterNode.blobSha) {
        modifiedNodes.push({
          id,
          path: afterNode.path,
          beforeBlobSha: beforeNode.blobSha,
          afterBlobSha: afterNode.blobSha,
          before: beforeNode,
          after: afterNode,
        })
        continue
      }
    } else {
      notComparable += 1
    }
    unchangedNodeIds.push(id)
  }

  // edges
  const beforeEdges = byKey(before.edges, edgeKey)
  const afterEdges = byKey(after.edges, edgeKey)
  const toEntry = (edge: DependencyEdge): EdgeDiffEntry => ({
    id: edgeDiffId(edge),
    source: edge.source,
    target: edge.target,
    relationType: edge.relationType,
    evidence: cloneEvidence(edge.evidence),
  })
  const addedEdges: EdgeDiffEntry[] = []
  const removedEdges: EdgeDiffEntry[] = []
  const unchangedEdges: UnchangedEdgeEntry[] = []
  for (const key of sortedKeys(afterEdges)) {
    const afterEdge = afterEdges.get(key) as DependencyEdge
    const beforeEdge = beforeEdges.get(key)
    if (!beforeEdge) addedEdges.push(toEntry(afterEdge))
    else {
      unchangedEdges.push({
        id: edgeDiffId(afterEdge),
        source: afterEdge.source,
        target: afterEdge.target,
        relationType: afterEdge.relationType,
        beforeEvidence: cloneEvidence(beforeEdge.evidence),
        afterEvidence: cloneEvidence(afterEdge.evidence),
      })
    }
  }
  for (const key of sortedKeys(beforeEdges)) {
    if (!afterEdges.has(key)) removedEdges.push(toEntry(beforeEdges.get(key) as DependencyEdge))
  }

  // unresolved
  const beforeUnresolved = byKey(before.unresolved, unresolvedKey)
  const afterUnresolved = byKey(after.unresolved, unresolvedKey)
  const addedUnresolved = sortedKeys(afterUnresolved).filter((k) => !beforeUnresolved.has(k)).map((k) => afterUnresolved.get(k) as UnresolvedRelation)
  const removedUnresolved = sortedKeys(beforeUnresolved).filter((k) => !afterUnresolved.has(k)).map((k) => beforeUnresolved.get(k) as UnresolvedRelation)
  const unchangedUnresolved = sortedKeys(afterUnresolved).filter((k) => beforeUnresolved.has(k)).length

  // languages
  const beforeLanguages = [...new Set<string>(before.repository.languages)].sort(compare)
  const afterLanguages = [...new Set<string>(after.repository.languages)].sort(compare)
  const languages = {
    before: beforeLanguages,
    after: afterLanguages,
    added: afterLanguages.filter((l) => !beforeLanguages.includes(l)),
    removed: beforeLanguages.filter((l) => !afterLanguages.includes(l)),
  }

  // groups
  const beforeGroupIds = [...new Set(before.groups.map((g) => g.id))].sort(compare)
  const afterGroupIds = [...new Set(after.groups.map((g) => g.id))].sort(compare)
  const groupIdsAdded = afterGroupIds.filter((id) => !beforeGroupIds.includes(id))
  const groupIdsRemoved = beforeGroupIds.filter((id) => !afterGroupIds.includes(id))
  const groupingDiffers = groupIdsAdded.length > 0 || groupIdsRemoved.length > 0
  const membership: GroupMembershipChange[] = []
  if (!groupingDiffers) {
    for (const groupId of afterGroupIds) {
      const joined = [...afterNodes.values()]
        .filter((n) => n.groupId === groupId && beforeNodes.get(n.id)?.groupId !== groupId)
        .map((n) => n.id).sort(compare)
      const left = [...beforeNodes.values()]
        .filter((n) => n.groupId === groupId && afterNodes.get(n.id)?.groupId !== groupId)
        .map((n) => n.id).sort(compare)
      if (joined.length > 0 || left.length > 0) membership.push({ groupId, joined, left })
    }
  }
  const groupNote = groupingDiffers
    ? 'The two revisions group modules into different sets of areas, so area membership changes are not reported.'
    : 'Both revisions use the same set of areas; membership changes are reported per area.'

  // cycles (compared by sorted member list)
  const beforeCycles = importCycles(before)
  const afterCycles = importCycles(after)
  const beforeCycleKeys = new Set(beforeCycles.map(memberKey))
  const afterCycleKeys = new Set(afterCycles.map(memberKey))
  const edgesAmong = (members: readonly string[], edges: readonly EdgeDiffEntry[]): EdgeDiffEntry[] => {
    const set = new Set(members)
    return edges.filter((e) => set.has(e.source) && set.has(e.target))
  }
  const overlapping = (members: readonly string[], others: readonly string[][]): string[][] => {
    const set = new Set(members)
    return others.filter((other) => other.some((m) => set.has(m)))
  }
  const introduced: CycleChange[] = afterCycles
    .filter((members) => !beforeCycleKeys.has(memberKey(members)))
    .map((members) => ({ members, changedEdges: edgesAmong(members, addedEdges), overlapping: overlapping(members, beforeCycles) }))
  const broken: CycleChange[] = beforeCycles
    .filter((members) => !afterCycleKeys.has(memberKey(members)))
    .map((members) => ({ members, changedEdges: edgesAmong(members, removedEdges), overlapping: overlapping(members, afterCycles) }))
  const unchangedCycles = afterCycles.filter((members) => beforeCycleKeys.has(memberKey(members)))

  const hasChanges =
    addedNodes.length + removedNodes.length + modifiedNodes.length > 0
    || addedEdges.length + removedEdges.length > 0
    || addedUnresolved.length + removedUnresolved.length > 0
    || languages.added.length + languages.removed.length > 0
    || groupingDiffers
    || membership.length > 0
    || introduced.length + broken.length > 0

  return {
    repository: {
      identity: after.repository.identity,
      beforeRevision: before.repository.revision,
      afterRevision: after.repository.revision,
    },
    hasChanges,
    nodes: {
      added: addedNodes,
      removed: removedNodes,
      modified: modifiedNodes,
      unchanged: unchangedNodeIds,
      contentComparison: { comparable, notComparable },
    },
    edges: { added: addedEdges, removed: removedEdges, unchanged: unchangedEdges },
    unresolved: { added: addedUnresolved, removed: removedUnresolved, unchangedCount: unchangedUnresolved },
    languages,
    groups: { groupingDiffers, note: groupNote, groupIdsAdded, groupIdsRemoved, membership },
    cycles: { introduced, broken, unchanged: unchangedCycles },
  }
}
