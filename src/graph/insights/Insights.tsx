import { useState } from 'react'
import type { GraphIndex } from '../graphUtils'
import type { RepositoryGraph } from '../types'
import { analyzeStructure } from './index'
import './insights.css'

interface Props {
  graph: RepositoryGraph
  index: GraphIndex
  onOpenModule: (id: string) => void
}

const cache = new WeakMap<GraphIndex, ReturnType<typeof analyzeStructure>>()
const limit = 5

export function Insights(props: Props) {
  const [opened, setOpened] = useState<GraphIndex | null>(null)
  const open = opened === props.index
  if (opened && !open) setOpened(null)
  return (
    <section className="structural" aria-label="Structural insights">
      <button type="button" className="structural-toggle" data-testid="insights-toggle"
        aria-expanded={open} onClick={() => setOpened(open ? null : props.index)}>
        <span aria-hidden>{open ? '▾' : '▸'}</span> Structural insights
      </button>
      {open && <Findings {...props} />}
    </section>
  )
}

function Findings({ graph, index, onOpenModule }: Props) {
  let result = cache.get(index)
  if (!result) {
    result = analyzeStructure(index)
    cache.set(index, result)
  }
  const { incoming, outgoing, modules, total, crossing, boundaries, zero, cycles } = result
  const link = (id: string) => (
    <button type="button" className="structural-path" onClick={() => {
      onOpenModule(id)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=graph-expand]')?.focus({ preventScroll: true }))
    }}>{index.nodeById.get(id)?.path}</button>
  )
  const list = (rows: typeof modules, field: 'inDegree' | 'outDegree') => (
    <ol>{rows.slice(0, limit).map(row => (
      <li key={row.id}><strong>{row[field]}</strong> {link(row.id)}</li>
    ))}</ol>
  )
  return (
    <div data-testid="insights">
      <p>Across {modules.length} analyzed modules, each direct importer → imported pair counts once.
        Direct importers are files that import the named file. Dependencies are files it imports.
        A self-import counts once in each direction and forms a cycle. Lists show up to {limit} entries each.</p>
      <p className="structural-note">{graph.repository.source === 'synthetic' ? 'Synthetic fixture.' : graph.coverage.stats
          ? `${modules.length} of ${graph.coverage.stats.repositoryCodeFiles} code files analyzed.`
          : 'Total code files not recorded.'} Static links only. Unresolved relations · {graph.unresolved.length}. External and unresolved imports are excluded. Missing files or dynamic loading can hide connections.</p>
      {modules.length === 0 ? <p>No modules to examine.</p> : <>
        <div className="structural-columns">
          <div data-testid="insights-in"><h3>Direct importers</h3>{list(incoming, 'inDegree')}</div>
          <div data-testid="insights-out"><h3>Direct dependencies</h3>{list(outgoing, 'outDegree')}</div>
        </div>
        <h3>Zero known importers · {zero.length} of {modules.length}</h3>
        <p>Entry points and tests may run directly. These files can still be in use.</p>
        <ul>{zero.slice(0, limit).map(row => <li key={row.id}>{link(row.id)}</li>)}</ul>
        <h3>Cross-directory imports · {crossing} of {total} pairs</h3>
        <p>Immediate parent folders differ. Each row shows the count and one example in import direction.</p>
        <ol data-testid="insights-boundaries">{boundaries.slice(0, limit).map(pair =>
          <li key={JSON.stringify([pair.source, pair.target])}>
            <strong>{pair.count}</strong> {pair.source || '(root)'} → {pair.target || '(root)'}
            <div>{link(pair.from)} → {link(pair.to)}</div>
          </li>)}</ol>
        <h3>Cycle groups · {cycles.length}</h3>
        <p>Each group is a strongly connected component containing a loop. Every member can reach every other
          by following imports. One directed loop is shown per group.</p>
        {cycles.length === 0 && <p>No cycles found in these links.</p>}
        {cycles.slice(0, limit).map(({ members, path }) =>
          <Loop key={members[0]} size={members.length} path={path} link={link} />)}
      </>}
    </div>
  )
}

function Loop({ size, path, link }: {
  size: number
  path: ReturnType<typeof analyzeStructure>['cycles'][number]['path']
  link: (id: string) => React.ReactNode
}) {
  const [offset, setOffset] = useState(0)
  return <div className="structural-loop" data-testid="insights-loop">
    <h4 aria-live="polite">{size} {size === 1 ? 'module' : 'modules'} · Steps {offset + 1}–{Math.min(offset + limit, path.length)} of {path.length}</h4>
    <ol start={offset + 1}>{path.slice(offset, offset + limit).map(edge => {
      const first = edge.evidence[0]
      return <li key={edge.id}>
        {link(edge.source)} imports {link(edge.target)}
        <div className="structural-note">{edge.relationType} · {first
          ? <>{first.file}{first.line != null && ' L' + first.line}{first.column != null && ' col ' + first.column} · {first.origin}
            {first.note && ' · ' + first.note}{edge.evidence.length > 1 && ' · first of ' + edge.evidence.length}</>
          : 'Evidence unavailable'}</div>
      </li>
    })}</ol>
    {path.length > limit && <>
      <button className="ghost-button" disabled={!offset} onClick={() => setOffset(offset - limit)}>Previous steps</button>
      <button className="ghost-button" disabled={offset + limit >= path.length} onClick={() => setOffset(offset + limit)}>Next steps</button>
    </>}
  </div>
}
