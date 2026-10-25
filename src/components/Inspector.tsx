/**
 * Persistent inspector: context for the current semantic level.
 * Every number is computed live from the fixture via src/graph utilities —
 * the same implementations the unit tests pin down. No hardcoded UI numbers.
 */

import { useMemo } from 'react'
import type { RepositoryGraph } from '../graph/types'
import type { GraphIndex } from '../graph/graphUtils'
import { moduleLabel } from '../graph/graphUtils'
import {
  affectedByChanging,
  dependencies,
  dependents,
  simplePathsTo,
  stronglyConnectedComponents,
} from '../graph/traversal'
import { degreeCounts, groupStats, moduleMetrics, repositoryMetrics } from '../graph/metrics'
import type { View } from '../state/navigation'
import { groupColor } from '../theme'

interface InspectorProps {
  graph: RepositoryGraph
  index: GraphIndex
  view: View
  onOpenModule: (id: string) => void
  onOpenGroup: (id: string) => void
}

export function Inspector({ graph, index, view, onOpenModule, onOpenGroup }: InspectorProps) {
  if (view.kind === 'overview')
    return (
      <OverviewInspector graph={graph} index={index} onOpenGroup={onOpenGroup} onOpenModule={onOpenModule} />
    )
  if (view.kind === 'group')
    return <GroupInspector graph={graph} index={index} groupId={view.groupId} onOpenModule={onOpenModule} />
  return (
    <ModuleInspector
      graph={graph}
      index={index}
      moduleId={view.moduleId}
      onOpenModule={onOpenModule}
      onOpenGroup={onOpenGroup}
    />
  )
}

function SyntheticChip() {
  return <span className="chip chip-synthetic">SYNTHETIC</span>
}

function OverviewInspector({
  graph,
  index,
  onOpenGroup,
  onOpenModule,
}: {
  graph: RepositoryGraph
  index: GraphIndex
  onOpenGroup: (id: string) => void
  onOpenModule: (id: string) => void
}) {
  const metrics = useMemo(() => repositoryMetrics(graph, index), [graph, index])
  const stats = useMemo(() => groupStats(graph, index), [graph, index])

  return (
    <section className="inspector-section" data-testid="inspector-overview">
      <h2>
        Repository <SyntheticChip />
      </h2>
      <dl className="meta-list">
        <div>
          <dt>identity</dt>
          <dd className="mono">{graph.repository.identity}</dd>
        </div>
        <div>
          <dt>revision</dt>
          <dd className="mono">{graph.repository.revision ?? '—'}</dd>
        </div>
        <div>
          <dt>analyzed</dt>
          <dd>{new Date(graph.repository.analyzedAt).toLocaleString()}</dd>
        </div>
        <div>
          <dt>languages</dt>
          <dd>{graph.repository.languages.join(', ')}</dd>
        </div>
      </dl>

      <h3>Graph metrics</h3>
      <div className="stat-grid" data-testid="inspector-metrics">
        <Stat label="modules" value={metrics.modules} />
        <Stat label="imports" value={metrics.imports} />
        <Stat label="groups" value={metrics.groups} />
        <Stat label="modules in cycles" value={metrics.cyclicModules} />
        <Stat label="unresolved imports" value={metrics.unresolved} />
      </div>

      <h3>Largest fan-in (direct importers)</h3>
      <ul className="fanin-list">
        {metrics.topFanIn.map((hub, i) => (
          <li key={hub.id}>
            <button type="button" className="list-link" onClick={() => onOpenModule(hub.id)}>
              <span className="rank">{i + 1}</span>
              <span className="list-label">{moduleLabel(hub.id)}</span>
              <span className="list-count">imported by {hub.inDegree}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="fineprint">High fan-in means many importers — it is a size metric, not a risk score.</p>

      <h3>Groups</h3>
      <ul className="group-list">
        {graph.groups.map((group) => {
          const s = stats.get(group.id)
          return (
            <li key={group.id}>
              <button type="button" className="list-link" onClick={() => onOpenGroup(group.id)}>
                <span className="group-dot" style={{ background: groupColor(group.id) }} aria-hidden />
                <span className="list-label">{group.label}</span>
                <span className="list-count">
                  {group.nodeIds.length} modules · {s?.outgoingImports ?? 0} imports out
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {graph.unresolved.length > 0 && (
        <>
          <h3>Unresolved imports</h3>
          <ul className="unresolved-list">
            {graph.unresolved.map((relation) => (
              <li key={`${relation.file}:${relation.specifier}`}>
                <span className="mono">{relation.specifier}</span>
                <span className="fineprint"> in {relation.file} — {relation.reason}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="fineprint coverage-note">
        {graph.coverage.notes.join(' ')} Supported {graph.coverage.supportedFiles} / skipped{' '}
        {graph.coverage.skippedFiles} files.
      </p>
    </section>
  )
}

function GroupInspector({
  graph,
  index,
  groupId,
  onOpenModule,
}: {
  graph: RepositoryGraph
  index: GraphIndex
  groupId: string
  onOpenModule: (id: string) => void
}) {
  const group = index.groupById.get(groupId)
  const stats = useMemo(() => groupStats(graph, index).get(groupId), [graph, index, groupId])

  if (!group) {
    return (
      <section className="inspector-section">
        <h2>Unknown group</h2>
        <p className="fineprint">Group “{groupId}” does not exist in this fixture.</p>
      </section>
    )
  }

  return (
    <section className="inspector-section" data-testid="inspector-group">
      <h2>
        <span className="group-dot" style={{ background: groupColor(group.id) }} aria-hidden /> {group.label}
      </h2>
      <p className="fineprint">{group.note}</p>
      <div className="stat-grid">
        <Stat label="modules" value={group.nodeIds.length} />
        <Stat label="internal imports" value={stats?.internalImports ?? 0} />
        <Stat label="imports out" value={stats?.outgoingImports ?? 0} />
        <Stat label="imported by (edges in)" value={stats?.incomingDependents ?? 0} />
      </div>

      {stats && stats.importsToGroups.length > 0 && (
        <p className="fineprint">
          Imports into: {stats.importsToGroups.map((id) => index.groupById.get(id)?.label ?? id).join(', ')}
        </p>
      )}
      {stats && stats.importedByGroups.length > 0 && (
        <p className="fineprint">
          Imported by: {stats.importedByGroups.map((id) => index.groupById.get(id)?.label ?? id).join(', ')}
        </p>
      )}

      <h3>Modules</h3>
      <ul className="module-list">
        {group.nodeIds.map((id) => {
          const degree = degreeCounts(index, id)
          const cycle = affectedByChanging(index, id).onCycle
          return (
            <li key={id}>
              <button type="button" className="list-link" onClick={() => onOpenModule(id)}>
                <span className="list-label">
                  {moduleLabel(id)}
                  {cycle && <span className="chip chip-cycle" title="Part of an import cycle">cycle</span>}
                </span>
                <span className="list-count">
                  ↓{degree.outDegree} ↑{degree.inDegree}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <p className="fineprint">↓ = imports · ↑ = imported by. Slate nodes in the graph are boundary modules from other groups.</p>
    </section>
  )
}

function ModuleInspector({
  graph,
  index,
  moduleId,
  onOpenModule,
  onOpenGroup,
}: {
  graph: RepositoryGraph
  index: GraphIndex
  moduleId: string
  onOpenModule: (id: string) => void
  onOpenGroup: (id: string) => void
}) {
  const node = index.nodeById.get(moduleId)
  const metrics = useMemo(() => (node ? moduleMetrics(index, moduleId) : null), [index, moduleId, node])
  const impact = useMemo(() => (node ? affectedByChanging(index, moduleId) : null), [index, moduleId, node])
  const deps = useMemo(() => (node ? dependencies(index, moduleId) : []), [index, moduleId, node])
  const dents = useMemo(() => (node ? dependents(index, moduleId) : []), [index, moduleId, node])
  const cyclePeers = useMemo(() => {
    if (!node || !impact?.onCycle) return []
    const scc = stronglyConnectedComponents(index).find((component) => component.includes(moduleId))
    return (scc ?? []).filter((id) => id !== moduleId)
  }, [index, moduleId, node, impact])
  const examplePath = useMemo(() => {
    if (!node) return null
    const entrypoints = graph.nodes.filter((n) => n.kind === 'entrypoint')
    for (const entry of entrypoints) {
      const { paths } = simplePathsTo(index, entry.id, moduleId, { maxPaths: 1, maxDepth: 8 })
      if (paths.length > 0) return { from: entry.id, path: paths[0] }
    }
    return null
  }, [graph, index, moduleId, node])

  if (!node || !metrics || !impact) {
    return (
      <section className="inspector-section">
        <h2>Unknown module</h2>
        <p className="fineprint">Module “{moduleId}” does not exist in this fixture.</p>
      </section>
    )
  }

  const group = index.groupById.get(node.groupId)

  return (
    <section className="inspector-section" data-testid="inspector-module">
      <h2 className="module-title">{moduleLabel(moduleId)}</h2>
      <p className="mono module-path">{node.path}</p>
      <div className="chip-row">
        <span className="chip">{node.language}</span>
        <span className="chip">{node.kind}</span>
        {group && (
          <button type="button" className="chip chip-button" onClick={() => onOpenGroup(group.id)}>
            {group.label}
          </button>
        )}
      </div>

      <div className="stat-grid" data-testid="inspector-module-metrics">
        <Stat label="imports" value={metrics.outDegree} />
        <Stat label="imported by" value={metrics.inDegree} />
        <Stat label="candidate impact" value={metrics.transitiveDependents} testId="stat-transitive-dependents" />
        <Stat label="pulls in (transitive)" value={metrics.transitiveDependencies} />
      </div>

      {metrics.onCycle && (
        <p className="cycle-warning" data-testid="cycle-warning">
          This module sits on an import cycle with {cyclePeers.map((id) => moduleLabel(id)).join(', ')}.
          Impact can travel around the cycle; review peers together.
        </p>
      )}

      <h3>Imports ({deps.length})</h3>
      {deps.length === 0 ? (
        <p className="fineprint">Imports nothing{node.groupId === 'g:packages/shared' ? ' — foundational by design.' : '.'}</p>
      ) : (
        <ul className="module-list">
          {deps.map((id) => (
            <NeighborRow key={id} id={id} index={index} onOpen={onOpenModule} direction="dependency" />
          ))}
        </ul>
      )}

      <h3>Imported by ({dents.length})</h3>
      {dents.length === 0 ? (
        <p className="fineprint">No module imports this one directly.</p>
      ) : (
        <ul className="module-list">
          {dents.map((id) => (
            <NeighborRow key={id} id={id} index={index} onOpen={onOpenModule} direction="dependent" />
          ))}
        </ul>
      )}

      {impact.affected.size > 0 && (
        <>
          <details className="impact-details" data-testid="impact-details">
            <summary>Candidate impact — {impact.affected.size} module{impact.affected.size === 1 ? '' : 's'}</summary>
            <p className="fineprint">
              Modules with a directed import path into this one. Candidates for review, not proven
              breakage.
            </p>
            <ul className="module-list compact">
              {[...impact.affected].sort().map((id) => (
                <NeighborRow key={id} id={id} index={index} onOpen={onOpenModule} direction="dependent" />
              ))}
            </ul>
          </details>
          {examplePath && (
            <div className="example-path" data-testid="example-path">
              <div className="fineprint">Example path from {moduleLabel(examplePath.from)}:</div>
              <ol className="path-chain">
                {examplePath.path.map((id, i) => (
                  <li key={`${id}:${i}`}>
                    <button type="button" className="path-node" onClick={() => onOpenModule(id)}>
                      {moduleLabel(id)}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}

      <p className="fineprint coverage-note">
        Edge evidence origin: <span className="mono">synthetic-fixture</span> — synthetic demo data; no
        line numbers are fabricated.
      </p>
    </section>
  )
}

function NeighborRow({
  id,
  index,
  onOpen,
  direction,
}: {
  id: string
  index: GraphIndex
  onOpen: (id: string) => void
  direction: 'dependent' | 'dependency'
}) {
  const node = index.nodeById.get(id)
  return (
    <li>
      <button type="button" className="list-link" onClick={() => onOpen(id)}>
        <span className={`dir-arrow ${direction}`} aria-hidden>
          {direction === 'dependent' ? '↑' : '↓'}
        </span>
        <span className="list-label">{moduleLabel(id)}</span>
        <span className="list-count">{index.groupById.get(node?.groupId ?? '')?.label ?? ''}</span>
      </button>
    </li>
  )
}

function Stat({ label, value, testId }: { label: string; value: number; testId?: string }) {
  return (
    <div className="stat" data-testid={testId}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}
