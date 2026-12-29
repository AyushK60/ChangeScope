import { buildRepositoryGraphFromFiles } from '../buildGraph'
import type { Selection } from './read'

export function buildLocal(selection:Selection, progress:(done:number,total:number)=>void = ()=>{}) {
  const result = buildRepositoryGraphFromFiles({
    source:'local', identity:'Local '+selection.kind, revision:null,
    analyzedAt:new Date().toISOString(), languages:[],
  },selection.files,{
    tsconfigText:selection.tsconfigText,
    packageJsonText:selection.packageJsonText,
    localWork:{progress,maxRelations:25000},
  })
  const coverage = result.graph.coverage
  if (coverage.stats) {
    coverage.stats.repositoryCodeFiles = selection.total
    coverage.stats.filesSkippedByReason = selection.skipped
  }
  coverage.notes.push('Local '+selection.kind+' · '+selection.used+' bytes read. No Git history or cached snapshot.')
  return {graph:result.graph,notes:coverage.notes}
}
