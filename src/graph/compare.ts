/**
 * M6 Compare view-model (pure, deterministic, DOM-free).
 *
 * Turns the pure diff/guardrail results into the rows the Compare UI renders.
 * Nothing here computes a new judgement: it selects, counts and labels facts
 * that the diff engine already established.
 *
 * Direction reminder: an edge `source -> target` means the source imports the
 * target. Removed-edge rows keep their original source/target order.
 */

import type { ModuleNode, RelationEvidence, RelationType, RepositoryGraph } from './types'
import type { DiffResult, EdgeDiffEntry } from './diff'
import type { GuardrailResult } from './guardrails'
import { buildGraphIndex } from './graphUtils'

export interface DiffOverlay {
  addedNodes: string[]
  modifiedNodes: string[]
  addedEdges: Array<{ source: string; target: string }>
  /** Removed import edges whose endpoints both exist in the after graph. */
  removedEdges: Array<{ source: string; target: string }>
  /** Removed edges with at least one endpoint that no longer exists. */
  removedEdgesUnplaceable: number
  removedNodeIds: string[]
}

/** Project a DiffResult onto the ids the map can draw. */
export function overlayForDiff(diff: DiffResult): DiffOverlay {
  const afterIds = new Set<string>([...diff.nodes.unchanged, ...diff.nodes.modified.map((m) => m.id), ...diff.nodes.added.map((n) => n.id)])
  let unplaceable = 0
  const removedEdges: Array<{ source: string; target: string }> = []
  for (const edge of diff.edges.removed) {
    if (afterIds.has(edge.source) && afterIds.has(edge.target)) removedEdges.push({ source: edge.source, target: edge.target })
    else unplaceable += 1
  }
  return {
    addedNodes: diff.nodes.added.map((n) => n.id).sort(compare),
    modifiedNodes: diff.nodes.modified.map((m) => m.id).sort(compare),
    addedEdges: diff.edges.added.map((e) => ({ source: e.source, target: e.target })).sort(edgeOrder),
    removedEdges: removedEdges.sort(edgeOrder),
    removedEdgesUnplaceable: unplaceable,
    removedNodeIds: diff.nodes.removed.map((n) => n.id).sort(compare),
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function edgeOrder(
  a: { source: string; target: string },
  b: { source: string; target: string },
): number {
  return compare(a.source, b.source) || compare(a.target, b.target)
}

// ---- summary ---------------------------------------------------------------------------------

export interface CompareCounts {
  modulesAdded: number
  modulesRemoved: number
  modulesModified: number
  importsAdded: number
  importsRemoved: number
  unresolvedAdded: number
  unresolvedRemoved: number
  cyclesIntroduced: number
  cyclesBroken: number
}

export function compareCounts(diff: DiffResult): CompareCounts {
  return {
    modulesAdded: diff.nodes.added.length,
    modulesRemoved: diff.nodes.removed.length,
    modulesModified: diff.nodes.modified.length,
    importsAdded: diff.edges.added.length,
    importsRemoved: diff.edges.removed.length,
    unresolvedAdded: diff.unresolved.added.length,
    unresolvedRemoved: diff.unresolved.removed.length,
    cyclesIntroduced: diff.cycles.introduced.length,
    cyclesBroken: diff.cycles.broken.length,
  }
}

/** Plain sentences built only from counts. No grade, no aggregation. */
export function compareSummaryLines(counts: CompareCounts): string[] {
  const lines = [
    `${counts.modulesAdded} module${counts.modulesAdded === 1 ? '' : 's'} added, ${counts.modulesRemoved} removed, ${counts.modulesModified} modified.`,
    `${counts.importsAdded} import${counts.importsAdded === 1 ? '' : 's'} added, ${counts.importsRemoved} removed.`,
    `${counts.unresolvedAdded} unresolved import${counts.unresolvedAdded === 1 ? '' : 's'} added, ${counts.unresolvedRemoved} removed.`,
  ]
  if (counts.cyclesIntroduced > 0 || counts.cyclesBroken > 0) {
    lines.push(`${counts.cyclesIntroduced} import loop${counts.cyclesIntroduced === 1 ? '' : 's'} introduced, ${counts.cyclesBroken} removed.`)
  }
  return lines
}

// ---- edges -----------------------------------------------------------------------------------

export interface CompareEdgeRow {
  key: string
  source: string
  target: string
  relationType: RelationType
  evidence: RelationEvidence[]
  /** Which revision the evidence lines come from. */
  evidenceSide: 'before' | 'after'
}

export function addedEdgeRows(diff: DiffResult): CompareEdgeRow[] {
  return diff.edges.added.map((edge) => edgeRow(edge, 'after'))
}

export function removedEdgeRows(diff: DiffResult): CompareEdgeRow[] {
  return diff.edges.removed.map((edge) => edgeRow(edge, 'before'))
}

function edgeRow(edge: EdgeDiffEntry, side: 'before' | 'after'): CompareEdgeRow {
  return {
    key: edge.id,
    source: edge.source,
    target: edge.target,
    relationType: edge.relationType,
    evidence: edge.evidence.map((item) => ({ ...item })),
    evidenceSide: side,
  }
}

// ---- coverage --------------------------------------------------------------------------------

export interface CompareCoverageFacts {
  unionCodeFiles: number
  selectedFiles: number
  cappedCount: number
  oversizedCount: number
  droppedForDownloadCount: number
  vendoredCount: number
  coverageLabel: string | null
}

export interface CompareRunCounts {
  apiCalls: number
  blobsDownloaded: number
  blobsReused: number
  scansReused: number
}

export interface CompareCoverageLine {
  label: string
  value: string
}

/**
 * Coverage block. `facts` is null for a comparison assembled from cached
 * snapshots (the per-run selection/download figures were never stored); the
 * block then states that plainly and still reports each side's own coverage.
 */
export function compareCoverageLines(
  facts: CompareCoverageFacts | null,
  counts: CompareRunCounts | null,
  before: RepositoryGraph,
  after: RepositoryGraph,
): CompareCoverageLine[] {
  const lines: CompareCoverageLine[] = []
  const beforeFiles = before.coverage.stats?.repositoryCodeFiles
  const afterFiles = after.coverage.stats?.repositoryCodeFiles
  lines.push({ label: 'before — analyzed / tree', value: `${before.coverage.supportedFiles}${beforeFiles !== undefined ? ` of ${beforeFiles}` : ''}` })
  lines.push({ label: 'after — analyzed / tree', value: `${after.coverage.supportedFiles}${afterFiles !== undefined ? ` of ${afterFiles}` : ''}` })
  if (facts) {
    lines.push({ label: 'code files compared', value: String(facts.selectedFiles) })
    lines.push({ label: 'code files in the union of both trees', value: String(facts.unionCodeFiles) })
    if (facts.cappedCount > 0) lines.push({ label: 'code files beyond the analysis cap', value: String(facts.cappedCount) })
    if (facts.oversizedCount > 0) lines.push({ label: 'code files over the per-file size limit', value: String(facts.oversizedCount) })
    if (facts.droppedForDownloadCount > 0) lines.push({ label: 'code files dropped from both sides (download failed)', value: String(facts.droppedForDownloadCount) })
    if (facts.vendoredCount > 0) lines.push({ label: 'vendored files skipped by policy', value: String(facts.vendoredCount) })
  }
  if (counts) {
    lines.push({ label: 'GitHub API calls', value: String(counts.apiCalls) })
    lines.push({ label: 'distinct files downloaded', value: String(counts.blobsDownloaded) })
    lines.push({ label: 'downloads reused for identical blobs', value: String(counts.blobsReused) })
    lines.push({ label: 'import scans reused for identical content', value: String(counts.scansReused) })
  }
  return lines
}

// ---- guardrails ------------------------------------------------------------------------------

export interface GuardrailView {
  result: GuardrailResult
  statusLabel: string
  evidence: Array<{
    key: string
    title: string
    detail: string
    change: 'introduced' | 'pre-existing' | null
  }>
}

export type GuardrailStatusLabel = (result: GuardrailResult) => string

export function guardrailViews(
  results: readonly GuardrailResult[],
  labels: { pass: string; fail: string; notApplicable: string },
): GuardrailView[] {
  return results.map((result) => ({
    result,
    statusLabel: result.informational
      ? labels.notApplicable
      : result.status === 'pass'
        ? labels.pass
        : result.status === 'fail'
          ? labels.fail
          : labels.notApplicable,
    evidence: result.evidence.map((item, index) => ({
      key: `${result.ruleId}:${index}:${item.file}:${item.line ?? 0}:${item.source ?? ''}>${item.target ?? ''}:${item.specifier ?? ''}`,
      title: item.specifier
        ? `${item.file}${item.line !== undefined ? ` @L${item.line}` : ''} → "${item.specifier}"`
        : `${item.source ?? '?'} → ${item.target ?? '?'}`,
      detail: [
        `${item.file}${item.line !== undefined ? ` @L${item.line}` : ''}`,
        item.relationType ? `relation ${item.relationType}` : null,
        `parser ${item.origin}`,
        item.reason ? `reason: ${item.reason}` : null,
      ].filter((part): part is string => part !== null).join(' · '),
      change: item.change ?? null,
    })),
  }))
}

export function guardrailStatusCounts(results: readonly GuardrailResult[]): {
  pass: number
  fail: number
  notApplicable: number
  informational: number
} {
  let pass = 0
  let fail = 0
  let notApplicable = 0
  let informational = 0
  for (const result of results) {
    if (result.informational) informational += 1
    else if (result.status === 'pass') pass += 1
    else if (result.status === 'fail') fail += 1
    else notApplicable += 1
  }
  return { pass, fail, notApplicable, informational }
}

// ---- rehearsal handoff -----------------------------------------------------------------------

export interface RemovedModuleDependents {
  moduleId: string
  path: string
  dependents: string[]
}

/** Changed set for planRehearsal on the AFTER graph: added + modified modules. */
export function changedModulesForRehearsal(diff: DiffResult, after: RepositoryGraph): string[] {
  const ids = new Set(after.nodes.map((n) => n.id))
  const changed: string[] = []
  const seen = new Set<string>()
  for (const node of diff.nodes.added) {
    if (ids.has(node.id) && !seen.has(node.id)) { seen.add(node.id); changed.push(node.id) }
  }
  for (const node of diff.nodes.modified) {
    if (ids.has(node.id) && !seen.has(node.id)) { seen.add(node.id); changed.push(node.id) }
  }
  return changed.sort(compare)
}

/**
 * Direct dependents of removed modules, read from the BEFORE revision edges.
 * Direction: an edge `source -> removed` means source imports the removed
 * module, so `source` is a dependent.
 */
export function removedModuleDependents(before: RepositoryGraph, removed: readonly ModuleNode[]): RemovedModuleDependents[] {
  const index = buildGraphIndex(before)
  return removed
    .map((node) => {
      const dependents = [...new Set((index.edgesIn.get(node.id) ?? []).map((edge) => edge.source))].sort(compare)
      return { moduleId: node.id, path: node.path, dependents }
    })
    .sort((a, b) => compare(a.moduleId, b.moduleId))
}

// ---- rule editor options ---------------------------------------------------------------------

export interface BoundaryOptions {
  areas: Array<{ id: string; label: string; count: number }>
  prefixes: string[]
}

/**
 * Real ids and directory prefixes of the graph, for the boundary editor. Never
 * invented: areas come from graph.groups, prefixes from stored module paths.
 */
export function boundaryOptions(graph: RepositoryGraph): BoundaryOptions {
  const areas = graph.groups
    .map((group) => ({ id: group.id, label: group.label, count: group.nodeIds.length }))
    .sort((a, b) => compare(a.id, b.id))
  const prefixes = new Set<string>()
  for (const node of graph.nodes) {
    const parts = node.path.split('/')
    parts.pop()
    let prefix = ''
    for (const part of parts) {
      prefix = prefix === '' ? part : `${prefix}/${part}`
      prefixes.add(prefix)
    }
  }
  return { areas, prefixes: [...prefixes].sort(compare) }
}
