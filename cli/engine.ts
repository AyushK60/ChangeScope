import { readLocal } from '../src/ingest/local/read'
import { buildLocal } from '../src/ingest/local/build'
import { buildGraphIndex, validateRepositoryGraph } from '../src/graph/graphUtils'
import { planRehearsal } from '../src/graph/rehearsal'
import { diffGraphs } from '../src/graph/diff'
import { compareCounts, compareSummaryLines } from '../src/graph/compare'
import { evaluateGuardrails, parseRuleSetJson } from '../src/graph/guardrails'
import type { RepositoryGraph } from '../src/graph/types'
import { buildCompareReport, buildCoverageReport, buildRehearsalReport } from '../src/report/model'
import type { HistoryBundle, HistoryFrame } from '../src/exchange/history'
import { HISTORY_FORMAT } from '../src/exchange/history'

export { MAX_HISTORY_BYTES, MAX_HISTORY_FRAMES } from '../src/exchange/history'
export { validateHistory, HistoryLimitError, HistoryError } from '../src/exchange/validateHistory'
export { MAX_ENTRIES, safePath } from '../src/ingest/local/paths'
export { isLikelyVendored } from '../src/ingest/ingest'
export { MAX_RULESET_JSON_BYTES, GuardrailRuleError } from '../src/graph/guardrails'
export { reportTables, tableToCsv } from '../src/report/csv'
export { serializeReportHtml } from '../src/report/html'

type Entry = { path: string; file: Pick<File, 'size' | 'arrayBuffer'>; sha?: string }

export async function analyze(entries: Entry[], exclusions: string, skipped: Record<string, number>,
  identity: string, revision: string | null, date: Date) {
  // One wrapper keeps src/ intact even when every source lives below it.
  const files = entries.map(({path,file}) => ({path:'root/'+path, file:file as File}))
  const selection = await readLocal({kind:'folder',files}, exclusions, () => {})
  Object.assign(selection.skipped, skipped)
  const {graph} = buildLocal(selection)
  Object.assign(graph.repository, {identity, revision, analyzedAt:date.toISOString()})
  const hashes = new Map(entries.map(e => [e.path.normalize('NFC'),e.sha]))
  if (revision) {
    for (const node of graph.nodes) node.blobSha = hashes.get(node.path)
    graph.coverage.notes.pop()
    graph.coverage.notes.push('Local Git snapshot · '+selection.used+' bytes read.')
  }
  if (date.getTime() === 0) graph.coverage.notes.push('Reproducible output uses the Unix epoch for omitted analysis and report times.')
  if (Object.keys(skipped).length) graph.coverage.notes.push('Counts exclude skipped links, special files and pruned directories.')
  if (validateRepositoryGraph(graph).length) throw Error('Graph integrity check failed.')
  return graph
}

export function localReport(graph: RepositoryGraph, path: string | undefined, date: Date) {
  const options = {now: () => date}
  if (!path) return {doc:buildCoverageReport({graph},options), lines:[]}
  const plan = planRehearsal(graph,buildGraphIndex(graph),[path])
  return {doc:buildRehearsalReport({graph,plan},options), lines:[
    plan.totalCandidates+' candidate dependents of '+path,
    ...plan.candidates.map(c => '  '+c.hopDistance+' hop(s)  '+c.path),
  ]}
}

export function compare(beforeGraph: RepositoryGraph, graph: RepositoryGraph, rules: string | undefined,
  cycles: boolean, date: Date) {
  const boundaries = rules === undefined ? {version:1 as const,boundaries:[]} : parseRuleSetJson(rules,graph)
  const diff = diffGraphs(beforeGraph,graph)
  const guardrails = evaluateGuardrails(diff,graph,boundaries)
  const enforced = (id:string) => id.startsWith('boundary:') || (cycles && id === 'no-new-cycles')
  const failed = guardrails.some(r => enforced(r.ruleId) && r.status === 'fail')
  const beforeSha = beforeGraph.repository.revision!
  const afterSha = graph.repository.revision!
  const baseStats = beforeGraph.coverage.stats
  const notes = ['Local Git. Each tree selected independently. Check skips before interpreting additions and removals.',
    'Base coverage '+beforeGraph.nodes.length+' analyzed of '+baseStats?.repositoryCodeFiles+
      ' observed code files. Skipped '+JSON.stringify(baseStats?.filesSkippedByReason),
    'Enforced rules: '+(guardrails.filter(r=>enforced(r.ruleId)).map(r=>r.ruleId).join(', ') || 'none')]
  const comparison = {fullName:graph.repository.identity, beforeRef:beforeSha, afterRef:afterSha,
    beforeSha, afterSha, beforeGraph, diff, guardrails, boundaries, rulesNote:null,
    meta:{facts:null, counts:null, notes, reusedFromCache:false, identical:beforeSha===afterSha}}
  const doc = buildCompareReport({graph,comparison},{now:()=>date})
  doc.reproduce.howTo = 'Compare the listed local commit IDs with the same rules and exclusions.'
  return {doc,failed,lines:[beforeSha+' → '+afterSha, ...compareSummaryLines(compareCounts(diff)),
    ...guardrails.flatMap(r=>[r.status+' '+r.ruleId+(enforced(r.ruleId)?' (enforced)':' (advisory)'),
      ...r.evidence.slice(0,5).map(e=>'  '+(e.source && e.target ? e.source+' → '+e.target : e.file)+(e.line?':'+e.line:''))])]}
}

export function history(identity:string, frames:HistoryFrame[]):HistoryBundle {
  return {format:HISTORY_FORMAT, origin:'git', identity, frames}
}
