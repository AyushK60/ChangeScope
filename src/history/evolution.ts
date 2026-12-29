import { diffGraphs } from '../graph/diff'
import { buildGraphIndex } from '../graph/graphUtils'
import { analyzeStructure } from '../graph/insights'
import type { Sequence, Slot } from './github'

export function measure(frame:Slot) {
  if (frame.status !== 'ready') return null
  const {graph} = frame
  const {stats,skippedFiles} = graph.coverage
  const total = stats?.repositoryCodeFiles
  const modules = graph.nodes.length
  const unresolved = graph.unresolved.length
  const partial = !!(skippedFiles || unresolved || (total !== undefined && modules < total))
  return {modules, edges:graph.edges.length, unresolved, total, skippedFiles,
    coverage:partial?'Partial':stats?'Recorded':'Unknown',
    cycles:analyzeStructure(buildGraphIndex(graph)).cycles}
}

export function adjacent({frames}:Sequence, at:number) {
  const before = frames[at-1], after = frames[at]
  return before?.status==='ready' && after?.status==='ready' ? diffGraphs(before.graph,after.graph) : null
}

export const limitations = 'Only adjacent ready samples are compared in the supplied order. Branches may diverge. Gaps break comparisons. Changes describe observed paths and typed imports. Different coverage can change counts. No renames, ancestry or runtime effects are inferred.'
export const revisionOf = (f:Slot) => f.status === 'unresolved' ? f.requested : f.revision
