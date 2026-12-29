/**
 * Inspector content: rich statistics for the current semantic level, rendered
 * inside the details section below the graph. Dual-audience labels — friendly
 * English first, precise term second — with extra technical rows revealed in
 * Technical mode. Every number is computed live from the fixture via src/graph
 * (the same implementations the unit tests pin down). No hardcoded numbers.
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
import { IMPACT_DISCLAIMER, SIZE_DISCLAIMER, TERMS } from '../graph/plainLanguage'
import { REHEARSAL_START_BUTTON } from '../graph/rehearsalCopy'

/** Count-aware wording. Naive `${term}s` produced "part of the applications". */
function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

function joinNames(ids: string[]): string {
  const names = ids.map((id) => moduleLabel(id))
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

interface InspectorProps {
  graph: RepositoryGraph
  index: GraphIndex
  view: View
  groupColorOf: (id: string) => string
  onOpenModule: (id: string) => void
  onOpenGroup: (id: string) => void
  /** M5: start a change rehearsal for the focused module. */
  onRehearse?: (id: string) => void
}

export function Inspector({ graph, index, view, groupColorOf, onOpenModule, onOpenGroup, onRehearse }: InspectorProps) {
  if (view.kind === 'overview')
    return (
      <OverviewInspector
        graph={graph}
        index={index}
        groupColorOf={groupColorOf}
        onOpenGroup={onOpenGroup}
        onOpenModule={onOpenModule}
      />
    )
  if (view.kind === 'group')
    return (
      <GroupInspector
        graph={graph}
        index={index}
        groupId={view.groupId}
        groupColorOf={groupColorOf}
        onOpenModule={onOpenModule}
      />
    )
  return (
    <ModuleInspector
      graph={graph}
      index={index}
      moduleId={view.moduleId}
      onOpenModule={onOpenModule}
      onOpenGroup={onOpenGroup}
      onRehearse={onRehearse}
    />
  )
}

function SyntheticChip() {
  return <span className="chip chip-synthetic">SYNTHETIC</span>
}

function OverviewInspector({
  graph,
  index,
  groupColorOf,
  onOpenGroup,
  onOpenModule,
}: {
  graph: RepositoryGraph
  index: GraphIndex
  groupColorOf: (id: string) => string
  onOpenGroup: (id: string) => void
  onOpenModule: (id: string) => void
}) {
  const metrics = useMemo(() => repositoryMetrics(graph, index), [graph, index])
  const stats = useMemo(() => groupStats(graph, index), [graph, index])

  return (
    <section className="inspector-section" data-testid="inspector-overview">
      <h2>
        Repository{' '}
        {graph.repository.source === 'synthetic' ? (
          <SyntheticChip />
        ) : graph.repository.source === 'github' ? (
          <span className="chip chip-repo">GitHub</span>
        ) : (
          <span className="chip chip-repo">local</span>
        )}
      </h2>
      <dl className="meta-list">
        <div>
          <dt>name</dt>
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

      <h3>
        The architecture at a glance <span className="tech-term">(graph metrics)</span>
      </h3>
      <div className="stat-grid" data-testid="inspector-metrics">
        <Stat
          friendly={`${graph.nodes.length} ${plural(graph.nodes.length, 'part', 'parts')} of the application`}
          label="modules (source files)"
          value={metrics.modules}
        />
        <Stat
          friendly={`${graph.edges.length} ${plural(graph.edges.length, 'connection', 'connections')} between parts`}
          label="import edges"
          value={metrics.imports}
        />
        <Stat
          friendly={`${graph.groups.length} ${plural(graph.groups.length, 'area', 'areas')} of the application`}
          label="module groups"
          value={metrics.groups}
        />
        <Stat
          friendly={`${metrics.cyclicModules} ${plural(metrics.cyclicModules, 'part', 'parts')} in a loop`}
          label="modules in dependency cycles"
          value={metrics.cyclicModules}
        />
        <Stat
          friendly={`${metrics.unresolved} ${plural(metrics.unresolved, 'connection', 'connections')} we could not trace`}
          label={TERMS.unresolved.technical}
          value={metrics.unresolved}
        />
      </div>

      <h3>
        Most relied-upon parts <span className="tech-term">({TERMS.fanIn.technical})</span>
      </h3>
      <ul className="fanin-list">
        {metrics.topFanIn.map((hub, i) => (
          <li key={hub.id}>
            <button type="button" className="list-link" onClick={() => onOpenModule(hub.id)}>
              <span className="rank">{i + 1}</span>
              <span className="list-label">{moduleLabel(hub.id)}</span>
              <span className="list-count">relied on by {hub.inDegree}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="fineprint">{SIZE_DISCLAIMER}</p>

      {metrics.cycles.length > 0 && (
        <>
          <h3 data-testid="cycles-panel">
            Cycle clusters <span className="tech-term">(strongly connected components)</span>
          </h3>
          <p className="fineprint">
            Modules within a cluster import each other (directly or in a loop). Being in a cycle is a structural
            observation, not a defect — but changes inside one cluster can affect the others in it.
          </p>
          <ul className="cycle-list">
            {metrics.cycles.map((cycle, i) => (
              <li key={cycle.join('|')} data-testid={`cycle-${i + 1}`}>
                <span className="cycle-rank" aria-hidden>
                  ⟳
                </span>
                <span className="chain">
                  {cycle.map((id, j) => (
                    <span key={id}>
                      {j > 0 && <span className="cycle-sep" aria-hidden>→</span>}
                      <button type="button" className="cycle-link" onClick={() => onOpenModule(id)}>
                        {moduleLabel(id)}
                      </button>
                    </span>
                  ))}
                  {cycle.length === 1 && <span className="cycle-sep" aria-hidden>self-import</span>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>
        Areas <span className="tech-term">(module groups)</span>
      </h3>
      <ul className="group-list">
        {graph.groups.map((group) => {
          const s = stats.get(group.id)
          return (
            <li key={group.id}>
              <button type="button" className="list-link" onClick={() => onOpenGroup(group.id)}>
                <span className="group-dot" style={{ background: groupColorOf(group.id) }} aria-hidden />
                <span className="list-label">{group.label}</span>
                <span className="list-count">
                  {group.nodeIds.length} parts · {s?.outgoingImports ?? 0} connections out
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {graph.unresolved.length > 0 && (
        <>
          <h3>
            Connections we could not trace <span className="tech-term">({TERMS.unresolved.technical})</span>
          </h3>
          <ul className="unresolved-list">
            {graph.unresolved.map((relation) => (
              <li key={`${relation.file}:${relation.specifier}`} data-testid="unresolved-relation">
                <span className="mono">{relation.specifier}</span>
                <span className="fineprint">
                  {' '}in <span className="mono">{relation.file}</span>
                  {relation.evidence?.[0]?.line !== undefined ? ` @L${relation.evidence[0].line}` : ''} —{' '}
                  {relation.reason}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="fineprint coverage-note">
        {graph.coverage.notes.join(' ')} Supported {graph.coverage.supportedFiles} / skipped{' '}
        {graph.coverage.skippedFiles} files.
      </p>
      <p className="fineprint tech-only">
        Schema {graph.schemaVersion} · direction contract: edge source imports target · evidence origin{' '}
        <span className="mono">synthetic-fixture</span>.
      </p>
    </section>
  )
}

function GroupInspector({
  graph,
  index,
  groupId,
  groupColorOf,
  onOpenModule,
}: {
  graph: RepositoryGraph
  index: GraphIndex
  groupId: string
  groupColorOf: (id: string) => string
  onOpenModule: (id: string) => void
}) {
  const group = index.groupById.get(groupId)
  const stats = useMemo(() => groupStats(graph, index).get(groupId), [graph, index, groupId])

  if (!group) {
    return (
      <section className="inspector-section">
        <h2>Unknown area</h2>
        <p className="fineprint">Group “{groupId}” does not exist in this fixture.</p>
      </section>
    )
  }

  return (
    <section className="inspector-section" data-testid="inspector-group">
      <h2>
        <span className="group-dot" style={{ background: groupColorOf(group.id) }} aria-hidden /> {group.label}
        <span className="tech-term">({TERMS.group.technical})</span>
      </h2>
      <p className="fineprint">{group.note}</p>
      <div className="stat-grid">
        <Stat friendly="parts in this area" label="modules (source files)" value={group.nodeIds.length} />
        <Stat friendly="connections inside the area" label="internal imports" value={stats?.internalImports ?? 0} />
        <Stat friendly="connections this area uses from others" label="imports out" value={stats?.outgoingImports ?? 0} />
        <Stat friendly="connections other areas rely on" label="imported by (edges in)" value={stats?.incomingDependents ?? 0} />
      </div>

      {stats && stats.importsToGroups.length > 0 && (
        <p className="fineprint">
          This area uses parts from: {stats.importsToGroups.map((id) => index.groupById.get(id)?.label ?? id).join(', ')}
        </p>
      )}
      {stats && stats.importedByGroups.length > 0 && (
        <p className="fineprint">
          Other areas relying on it: {stats.importedByGroups.map((id) => index.groupById.get(id)?.label ?? id).join(', ')}
        </p>
      )}

      <h3>
        Parts in this area <span className="tech-term">(modules)</span>
      </h3>
      <ul className="module-list">
        {group.nodeIds.map((id) => {
          const degree = degreeCounts(index, id)
          const cycle = affectedByChanging(index, id).onCycle
          return (
            <li key={id}>
              <button type="button" className="list-link" onClick={() => onOpenModule(id)}>
                <span className="list-label">
                  {moduleLabel(id)}
                  {cycle && <span className="chip chip-cycle" title="Part of an import cycle">in a loop</span>}
                </span>
                <span className="list-count">
                  uses {degree.outDegree} · relied on by {degree.inDegree}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <p className="fineprint">
        Pale dots in the graph are parts from other areas of the application that connect here.
      </p>
    </section>
  )
}

function ModuleInspector({
  graph,
  index,
  moduleId,
  onOpenModule,
  onOpenGroup,
  onRehearse,
}: {
  graph: RepositoryGraph
  index: GraphIndex
  moduleId: string
  onOpenModule: (id: string) => void
  onOpenGroup: (id: string) => void
  onRehearse?: (id: string) => void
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
        <h2>Unknown part</h2>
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
      <p className="fineprint tech-only">stable id: <span className="mono">{node.id}</span></p>

      <div className="stat-grid" data-testid="inspector-module-metrics">
        <Stat
          friendly={`uses ${metrics.outDegree} other ${plural(metrics.outDegree, 'part of the application', 'parts of the application')}`}
          label={TERMS.dependencies.technical}
          value={metrics.outDegree}
        />
        <Stat
          friendly={`relied on by ${metrics.inDegree} other ${plural(metrics.inDegree, 'part of the application', 'parts of the application')}`}
          label={TERMS.dependents.technical}
          value={metrics.inDegree}
        />
        <Stat
          friendly={`up to ${metrics.transitiveDependents} ${plural(metrics.transitiveDependents, 'part', 'parts')} may need checking`}
          label={TERMS.impact.technical}
          value={metrics.transitiveDependents}
          testId="stat-transitive-dependents"
        />
        <Stat
          friendly={`pulls in ${metrics.transitiveDependencies} ${plural(metrics.transitiveDependencies, 'part', 'parts')} through its connections`}
          label="transitive dependencies"
          value={metrics.transitiveDependencies}
        />
      </div>
      <p className="fineprint">{IMPACT_DISCLAIMER}</p>

      {onRehearse && (
        <button type="button" className="card-action rehearse-button" data-testid="rehearse-start" onClick={() => onRehearse(moduleId)}>
          {REHEARSAL_START_BUTTON}
        </button>
      )}

      {metrics.onCycle && (
        <p className="cycle-warning" data-testid="cycle-warning">
          {cyclePeers.length > 0
            ? `This part sits in a loop with ${joinNames(cyclePeers)}: they depend on one another. A change can travel around the loop, so review them together.`
            : 'This part imports itself in a loop. Review the import before changing it.'}
        </p>
      )}

      <h3>
        Uses ({deps.length}) <span className="tech-term">({TERMS.dependencies.technical})</span>
      </h3>
      {deps.length === 0 ? (
        <p className="fineprint">Uses nothing{node.groupId === 'g:packages/shared' ? ' — a foundation area by design.' : '.'}</p>
      ) : (
        <ul className="module-list">
          {deps.map((id) => (
            <NeighborRow
              key={id}
              id={id}
              index={index}
              moduleId={moduleId}
              onOpen={onOpenModule}
              direction="dependency"
            />
          ))}
        </ul>
      )}

      <h3>
        Relied on by ({dents.length}) <span className="tech-term">({TERMS.dependents.technical})</span>
      </h3>
      {dents.length === 0 ? (
        <p className="fineprint">No part relies on this one directly.</p>
      ) : (
        <ul className="module-list">
          {dents.map((id) => (
            <NeighborRow
              key={id}
              id={id}
              index={index}
              moduleId={moduleId}
              onOpen={onOpenModule}
              direction="dependent"
            />
          ))}
        </ul>
      )}

      {impact.affected.size > 0 && (
        <>
          <details className="impact-details" data-testid="impact-details">
            <summary>
              May need checking — {impact.affected.size} part{impact.affected.size === 1 ? '' : 's'} (potential)
            </summary>
            <p className="fineprint">
              {TERMS.impact.friendly} — {TERMS.impact.technical}. {IMPACT_DISCLAIMER}
            </p>
            <ul className="module-list compact">
              {[...impact.affected].sort().map((id) => (
                <NeighborRow key={id} id={id} index={index} moduleId={moduleId} onOpen={onOpenModule} direction="dependent" />
              ))}
            </ul>
          </details>
          {examplePath && (
            <div className="example-path" data-testid="example-path">
              <div className="fineprint">Example connection path from {moduleLabel(examplePath.from)}:</div>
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
        Edge evidence origin: <span className="mono">{evidenceOrigin(graph)}</span> —{' '}
        {graph.repository.source === 'synthetic'
          ? 'synthetic demo data; no line numbers are fabricated.'
          : `import statement positions from the static ${scannerLabel(graph)} scanner of the pinned revision.`}
      </p>
    </section>
  )
}

/** The parser origin recorded in the graph's own evidence, surfaced for auditability. */
function evidenceOrigin(graph: RepositoryGraph): string {
  const first = graph.edges[0]?.evidence[0]?.origin ?? 'unspecified'
  return first
}

/** Scanner honesty label derived from the languages actually present in nodes. */
function scannerLabel(graph: RepositoryGraph): string {
  const langs = new Set(graph.repository.languages)
  const jsTs = langs.has('javascript') || langs.has('typescript')
  const py = langs.has('python')
  if (jsTs && py) return 'JS/TS and Python'
  if (py) return 'Python'
  return 'JS/TS'
}

function NeighborRow({
  id,
  index,
  moduleId,
  onOpen,
  direction,
}: {
  id: string
  index: GraphIndex
  moduleId: string
  onOpen: (id: string) => void
  direction: 'dependent' | 'dependency'
}) {
  const node = index.nodeById.get(id)
  // Evidence traceability (M4): the actual edges between the focused module and
  // this neighbour — importing file, real line, relation type, parser origin.
  const edges = (
    direction === 'dependency' ? index.edgesOut.get(moduleId) : index.edgesIn.get(moduleId)
  )?.filter((edge) => (direction === 'dependency' ? edge.target === id : edge.source === id)) ?? []
  return (
    <li>
      <button type="button" className="list-link" onClick={() => onOpen(id)}>
        <span className={`dir-arrow ${direction}`} aria-hidden>
          {direction === 'dependent' ? '↑' : '↓'}
        </span>
        <span className="list-label">{moduleLabel(id)}</span>
        <span className="list-count">{index.groupById.get(node?.groupId ?? '')?.label ?? ''}</span>
      </button>
      {edges.length > 0 && (
        <details className="edge-evidence" data-testid="edge-evidence">
          <summary>
            evidence — {edges.length} {edges.length === 1 ? 'relation' : 'relations'}
          </summary>
          {edges.map((edge) => (
            <div key={edge.id} className="edge-evidence-item" data-testid="edge-evidence-item">
              <span className="mono edge-relation">{edge.relationType}</span>
              {edge.evidence.map((item, i) => (
                <p key={i} className="fineprint edge-evidence-line">
                  <span className="mono">{item.file}</span>
                  {item.line !== undefined ? ` @L${item.line}` : ''} · parser{' '}
                  <span className="mono">{item.origin}</span>
                  {item.note ? ` — ${item.note}` : ''}
                </p>
              ))}
            </div>
          ))}
        </details>
      )}
    </li>
  )
}

function Stat({
  label,
  value,
  friendly,
  testId,
}: {
  label: string
  value: number
  friendly?: string
  testId?: string
}) {
  return (
    <div className="stat" data-testid={testId}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
      {friendly && <span className="stat-friendly">{friendly}</span>}
    </div>
  )
}
