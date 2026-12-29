import type { DependencyEdge } from '../graph/types'
import { adjacent, limitations, measure } from './evolution'
import type { Sequence } from './github'

// Explicit projection. Never serialize source text, free-form notes or request errors.
function dependency({source,target,relationType,evidence}:Omit<DependencyEdge,'id'>) {
  return {source,target,relationType,evidence:evidence.map(({file,line,column,origin})=>({file,line,column,origin}))}
}

export function summary(series:Sequence) {
  const frames = series.frames.map((frame,i)=>{
    if(frame.status==='unresolved') return {...frame,revision:null,changes:null}
    const {status,revision,committedAt,requested} = frame
    const meta = {status,revision,committedAt,requested}
    if(frame.status==='missing') return {...meta,reason:frame.reason,changes:null}
    const {graph} = frame
    const diff = adjacent(series,i)
    const facts = measure(frame)!
    const {stats} = graph.coverage
    return {...meta, analyzedAt:graph.repository.analyzedAt, languages:graph.repository.languages,
      modules:facts.modules, edges:facts.edges, unresolved:facts.unresolved,
      coverage:{status:facts.coverage,repositoryCodeFiles:facts.total,skippedFiles:facts.skippedFiles,
        importsAnalyzed:stats?.importsAnalyzed,externalImports:stats?.externalImports},
      cycles:facts.cycles.map(c=>({members:c.members,path:c.path.map(dependency)})),
      changes:diff ? {
        from:diff.repository.beforeRevision,
        modules:{added:diff.nodes.added.map(n=>n.path),removed:diff.nodes.removed.map(n=>n.path),
          modified:diff.nodes.modified.map(({path,beforeBlobSha,afterBlobSha})=>({path,beforeBlobSha,afterBlobSha})),
          contentComparison:diff.nodes.contentComparison},
        edges:{added:diff.edges.added.map(dependency),removed:diff.edges.removed.map(dependency)},
        cycles:{introduced:diff.cycles.introduced.map(c=>c.members),broken:diff.cycles.broken.map(c=>c.members)}
      } : null}
  })
  return {format:'changescope.evolution.v1',identity:series.identity,origin:series.origin,
    semantics:'Source imports target. Cycles are strongly connected groups including self-loops.',limitations,frames}
}

export function downloadSummary(series:Sequence) {
  const json = JSON.stringify(summary(series),null,2)
  const url = URL.createObjectURL(new Blob([json],{type:'application/json'}))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = 'changescope-evolution.json'
    link.click()
  } finally {
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
}
