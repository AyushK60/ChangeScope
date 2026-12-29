/**
 * Change Rehearsal engine (M5) — pure view-model over the traversal layer.
 *
 * DIRECTION CONTRACT (docs/GRAPH_SCHEMA.md): edge A -> B means **A imports B**.
 * For changed module(s) B the candidate set is the REVERSE-reachable set:
 * importers of B, their importers, and so on. Every path here runs from a
 * dependent INTO a changed module along real stored edges — never inverted.
 *
 * Honesty contracts:
 *  - Every result is a structural CANDIDATE list, never a prediction. No
 *    scores, no probabilities, no "safe/unsafe" language anywhere.
 *  - Each candidate carries its shortest import path(s) back to a changed
 *    module, and each hop carries the stored edge evidence (importing file,
 *    real line number when the parser recorded one, relation type, parser
 *    origin). A hop that is not an edge in the graph can never be produced,
 *    because paths are enumerated along `dependencies()` only.
 *  - Path enumeration is bounded by the same PathBudget as simplePathsTo;
 *    truncation is reported with the exact number of omitted shortest paths
 *    (computed by counting the shortest-path DAG, not guessed).
 *  - Cycles are safe by construction: shortest paths strictly decrease the
 *    distance-to-changed, so a loop can never be enumerated twice.
 *  - Unknown module ids throw a typed error — never a silent empty result.
 */

import type { DependencyEdge, ModuleKind, ModuleLanguage, RelationEvidence, RelationType, RepositoryGraph, UnresolvedRelation } from './types'
import type { GraphIndex } from './graphUtils'
import { DEFAULT_PATH_BUDGET, affectedByChanging, cyclicModules, dependencies, stronglyConnectedComponents } from './traversal'
import type { PathBudget } from './traversal'

/** Raised when a rehearsal names a module the graph does not contain. */
export class UnknownModuleError extends Error {
  constructor(readonly moduleId: string) {
    super(`Rehearsal target '${moduleId}' does not exist in the analyzed graph.`)
    this.name = 'UnknownModuleError'
  }
}

/** One hop on a rehearsal path: a real edge, with its stored evidence. */
export interface RehearsalHop {
  /** Importer (edge source). */
  from: string
  /** Imported (edge target). */
  to: string
  edgeId: string
  relationType: RelationType
  /** Evidence exactly as stored on the edge — never synthesized. */
  evidence: RelationEvidence[]
}

/** A complete directed chain `candidate -> ... -> changed` along import edges. */
export interface RehearsalPath {
  /** Module ids from the candidate (index 0) to the changed module (last). */
  nodes: string[]
  /** One entry per edge; hops.length === nodes.length - 1. */
  hops: RehearsalHop[]
}

export interface RehearsalCandidate {
  id: string
  path: string
  kind: ModuleKind
  language: ModuleLanguage
  groupId: string
  /** Minimum hops through imports from this candidate to the nearest changed module. */
  hopDistance: number
  /** True when this module sits in an import cycle (SCC or self-import). */
  inCycle: boolean
  /** Shortest paths back to a changed module, bounded by the path budget. */
  paths: RehearsalPath[]
  /** Exact number of shortest paths that exist in the graph (before any budget). */
  totalShortestPaths: number
  /** True when the budget cut the shortest-path list (omittedShortestPaths > 0). */
  pathsTruncated: boolean
  omittedShortestPaths: number
}

export interface RehearsalChangedModule {
  id: string
  path: string
  kind: ModuleKind
  language: ModuleLanguage
  /** True when imports leaving this module can return to it (import cycle). */
  onCycle: boolean
  /** Other members of the same strongly connected component (when onCycle). */
  cyclePeers: string[]
}

/** A test file connected to the change, labelled with its evidence type. */
export interface RehearsalTestEntry {
  id: string
  path: string
  /** Reachable tests: the shortest import chain that reaches the changed module. */
  via: RehearsalPath | null
}

export interface RehearsalCoverageFacts {
  /** Unresolved imports declared FROM the changed files (their own outgoing imports that failed to resolve). */
  unresolvedFromChanged: UnresolvedRelation[]
  /** Repository-level skip record from the structured coverage stats (null when not recorded). */
  skippedByReason: Record<string, number> | null
  /** Files analyzed vs code files in the repository tree (null when not recorded). */
  analyzedFiles: number | null
  repositoryCodeFiles: number | null
  /** Repo-wide dynamic import count from the structured record (never resolvable statically). */
  dynamicImports: number | null
  /** Honest templated sentences derived from the record above. */
  facts: string[]
}

export interface RehearsalPlan {
  changed: RehearsalChangedModule[]
  /** Candidates grouped by hop distance; '3+' buckets every distance >= 3. */
  candidatesByHop: { hop1: RehearsalCandidate[]; hop2: RehearsalCandidate[]; hop3Plus: RehearsalCandidate[] }
  /** Every candidate, sorted by (hopDistance, id). */
  candidates: RehearsalCandidate[]
  totalCandidates: number
  /** Tests whose import chains reach a changed module (evidence: import edges). */
  testsReachableThroughImports: RehearsalTestEntry[]
  /** Tests matching the changed file by naming convention only (evidence: file name). */
  testsMatchedByName: RehearsalTestEntry[]
  coverageFacts: RehearsalCoverageFacts
  budget: Required<PathBudget>
  /** True when any candidate's path list was cut by the budget. */
  anyPathsTruncated: boolean
}

/** Cap on the counted (not shown) shortest paths per candidate, so adversarial DAGs cannot spin. */
const COUNT_CAP = 100_000

/**
 * Plan a change rehearsal for one or more changed modules.
 *
 * Throws {@link UnknownModuleError} if any id is not a graph node.
 */
export function planRehearsal(
  graph: RepositoryGraph,
  index: GraphIndex,
  changedIds: readonly string[],
  budget: PathBudget = {},
): RehearsalPlan {
  const bounded = { ...DEFAULT_PATH_BUDGET, ...budget }
  if (changedIds.length === 0) throw new UnknownModuleError('(no module selected)')
  const changedSet = new Set<string>()
  for (const id of changedIds) {
    if (!index.nodeById.has(id)) throw new UnknownModuleError(id)
    changedSet.add(id)
  }

  // Distance from every module TO the nearest changed module, following OUT
  // edges (import direction). Computed by a multi-source BFS over IN edges —
  // the reverse traversal the direction contract prescribes.
  const dist = new Map<string, number>()
  let frontier: string[] = []
  for (const id of changedIds) {
    dist.set(id, 0)
    frontier.push(id)
  }
  while (frontier.length > 0) {
    const nextFrontier: string[] = []
    for (const current of frontier) {
      // Importers of `current` are one hop FARTHER from the change.
      for (const edge of index.edgesIn.get(current) ?? []) {
        if (!dist.has(edge.source)) {
          dist.set(edge.source, (dist.get(current) as number) + 1)
          nextFrontier.push(edge.source)
        }
      }
    }
    frontier = nextFrontier
  }

  // Cycle facts, computed once: SCC membership for peers, cyclic set for candidates.
  const components = stronglyConnectedComponents(index)
  const sccOf = new Map<string, string[]>()
  for (const component of components) {
    for (const id of component) sccOf.set(id, component)
  }
  const cyclic = cyclicModules(index)

  const changed: RehearsalChangedModule[] = changedIds.map((id) => {
    // Validated above: every changed id is a graph node.
    const node = index.nodeById.get(id)!
    const onCycle = affectedByChanging(index, id).onCycle
    const peers = onCycle ? (sccOf.get(id) ?? [id]).filter((peer) => peer !== id) : []
    return { id, path: node.path, kind: node.kind, language: node.language, onCycle, cyclePeers: peers }
  })

  // Shortest-path DAG counting + bounded enumeration per candidate.
  // Counted iteratively in ascending distance: a 50k-module import chain would
  // overflow the call stack if this walked the DAG recursively.
  const countMemo = new Map<string, number>()
  for (const id of changedSet) countMemo.set(id, 1)
  const byDistance = [...dist.entries()].sort((a, b) => a[1] - b[1])
  for (const [id, here] of byDistance) {
    if (changedSet.has(id)) continue
    let total = 0
    for (const next of dependencies(index, id)) {
      if (dist.get(next) !== here - 1) continue
      total += countMemo.get(next) ?? 0
      if (total >= COUNT_CAP) {
        total = COUNT_CAP
        break
      }
    }
    countMemo.set(id, total)
  }
  const countShortest = (id: string): number => countMemo.get(id) ?? 0
  const edgeBetween = (from: string, to: string): DependencyEdge | null =>
    (index.edgesOut.get(from) ?? []).find((edge) => edge.target === to) ?? null

  const enumerateShortest = (candidateId: string): Pick<RehearsalCandidate, 'paths' | 'totalShortestPaths' | 'pathsTruncated' | 'omittedShortestPaths'> => {
    const total = countShortest(candidateId)
    const shortestLength = dist.get(candidateId) as number
    if (total === 0 || shortestLength > bounded.maxDepth) {
      // Nothing reachable within the budget: everything that exists is omitted.
      return { paths: [], totalShortestPaths: total, pathsTruncated: total > 0, omittedShortestPaths: total }
    }
    const paths: RehearsalPath[] = []
    const walk = (node: string, acc: string[]): void => {
      if (paths.length >= bounded.maxPaths) return
      if (changedSet.has(node)) {
        const hops: RehearsalHop[] = []
        for (let i = 0; i < acc.length - 1; i += 1) {
          const edge = edgeBetween(acc[i] as string, acc[i + 1] as string)
          // Cannot be null: every step follows dependencies(), which reads
          // real edges; the guard keeps the contract explicit.
          if (!edge) throw new Error(`rehearsal path construction failed: ${acc[i]} -> ${acc[i + 1]} is not an edge`)
          hops.push({ from: edge.source, to: edge.target, edgeId: edge.id, relationType: edge.relationType, evidence: edge.evidence })
        }
        paths.push({ nodes: [...acc], hops })
        return
      }
      const here = dist.get(node) as number
      for (const next of dependencies(index, node)) {
        if (dist.get(next) === here - 1) {
          acc.push(next)
          walk(next, acc)
          acc.pop()
          if (paths.length >= bounded.maxPaths) return
        }
      }
    }
    walk(candidateId, [candidateId])
    const omitted = Math.max(0, total - paths.length)
    return { paths, totalShortestPaths: total, pathsTruncated: omitted > 0, omittedShortestPaths: omitted }
  }

  // Candidates: every module at finite distance that is not itself changed.
  const candidates: RehearsalCandidate[] = []
  for (const [id, distance] of dist) {
    if (changedSet.has(id) || distance === 0) continue
    const node = index.nodeById.get(id)
    if (!node) continue // cannot happen: BFS only walks edges between known nodes
    candidates.push({
      id,
      path: node.path,
      kind: node.kind,
      language: node.language,
      groupId: node.groupId,
      hopDistance: distance,
      inCycle: cyclic.has(id),
      ...enumerateShortest(id),
    })
  }
  candidates.sort((a, b) => a.hopDistance - b.hopDistance || a.id.localeCompare(b.id))

  const candidatesByHop = {
    hop1: candidates.filter((c) => c.hopDistance === 1),
    hop2: candidates.filter((c) => c.hopDistance === 2),
    hop3Plus: candidates.filter((c) => c.hopDistance >= 3),
  }

  // ---- test mapping (M5 gate: caveats are mandatory) ------------------------
  const reachableTestPaths = new Map<string, RehearsalPath>()
  for (const candidate of candidates) {
    if (candidate.kind !== 'test') continue
    reachableTestPaths.set(candidate.id, candidate.paths[0] ?? { nodes: [candidate.id], hops: [] })
  }
  const testsReachableThroughImports: RehearsalTestEntry[] = [...reachableTestPaths.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, via]) => {
      const node = index.nodeById.get(id)!
      return { id, path: node.path, via }
    })

  const testsMatchedByName: RehearsalTestEntry[] = []
  for (const node of graph.nodes) {
    if (node.kind !== 'test' || changedSet.has(node.id) || reachableTestPaths.has(node.id)) continue
    const matched = changedIds.some((changedId) => {
      const changedNode = index.nodeById.get(changedId)
      return changedNode ? testNamingMatches(changedNode.path, node.path) : false
    })
    if (matched) testsMatchedByName.push({ id: node.id, path: node.path, via: null })
  }
  testsMatchedByName.sort((a, b) => a.id.localeCompare(b.id))

  // ---- coverage facts touching the changed modules ---------------------------
  const unresolvedFromChanged = graph.unresolved.filter((relation) => changedSet.has(relation.file))
  const stats = graph.coverage.stats ?? null
  const facts: string[] = []
  if (unresolvedFromChanged.length > 0) {
    facts.push(
      `${unresolvedFromChanged.length} import statement${unresolvedFromChanged.length === 1 ? '' : 's'} in the changed part${changedIds.length === 1 ? '' : 's'} could not be resolved — importers hiding behind those statements are not in the graph.`,
    )
  }
  if (stats && stats.dynamicImports > 0) {
    facts.push(`${stats.dynamicImports} dynamic import call${stats.dynamicImports === 1 ? '' : 's'} across the analyzed files: their targets are counted but never resolved, so dependents behind them are invisible to this rehearsal.`)
  }
  if (stats) {
    const skipped = Object.entries(stats.filesSkippedByReason ?? {}).filter(([, count]) => count > 0)
    if (skipped.length > 0) {
      facts.push(`Files the analysis skipped (${skipped.map(([reason, count]) => `${count} ${reason}`).join(', ')}): their import relationships are unknown.`)
    }
    if (sumValues(stats.filesAnalyzedByLanguage) < stats.repositoryCodeFiles) {
      facts.push(`Only ${sumValues(stats.filesAnalyzedByLanguage)} of ${stats.repositoryCodeFiles} repository code files were analyzed — dependents in unanalyzed files cannot appear here.`)
    }
  }

  return {
    changed,
    candidatesByHop,
    candidates,
    totalCandidates: candidates.length,
    testsReachableThroughImports,
    testsMatchedByName,
    coverageFacts: {
      unresolvedFromChanged,
      skippedByReason: stats ? stats.filesSkippedByReason : null,
      analyzedFiles: stats ? sumValues(stats.filesAnalyzedByLanguage) : null,
      repositoryCodeFiles: stats ? stats.repositoryCodeFiles : null,
      dynamicImports: stats ? stats.dynamicImports : null,
      facts,
    },
    budget: bounded,
    anyPathsTruncated: candidates.some((candidate) => candidate.pathsTruncated),
  }
}

function sumValues(record: Record<string, number>): number {
  return Object.values(record).reduce((sum, value) => sum + value, 0)
}

/**
 * File-naming test match — NOT backed by an import edge. Deterministic rule
 * (documented in docs/GRAPH_SCHEMA.md § M5):
 *   changed `dir/base.ext` matches a test file when the test path equals
 *   one of, with `T` a top-level test mirror (`tests/` or `test/`):
 *     dir/base.test.ext   dir/base.spec.ext   dir/__tests__/base.ext
 *     dir/test_base.ext   dir/base_test.ext    (Python-style names, any language)
 *     T/<dir>/base.test.ext and the same pattern set under T/<dir>/
 *   Multi-dot bases keep their stem (`widget.ts` -> `widget.test.ts`;
 *   `widget.core.ts` -> `widget.core.test.ts`).
 */
export function testNamingMatches(changedPath: string, testPath: string): boolean {
  const changed = changedPath.replace(/\\/g, '/')
  const test = testPath.replace(/\\/g, '/')
  if (changed === test) return false
  const changedExt = changed.includes('.') ? changed.slice(changed.lastIndexOf('.') + 1) : ''
  if (!changedExt) return false
  const slash = changed.lastIndexOf('/')
  const dir = slash === -1 ? '' : changed.slice(0, slash)
  const base = slash === -1 ? changed.slice(0, changed.lastIndexOf('.')) : changed.slice(slash + 1, changed.lastIndexOf('.'))
  const ext = changedExt
  const stems = [
    `${base}.test.${ext}`,
    `${base}.spec.${ext}`,
    `__tests__/${base}.${ext}`,
    `test_${base}.${ext}`,
    `${base}_test.${ext}`,
  ]
  const candidatePaths = new Set<string>()
  for (const stem of stems) {
    candidatePaths.add(dir === '' ? stem : `${dir}/${stem}`)
    for (const mirror of ['tests', 'test']) {
      candidatePaths.add(dir === '' ? `${mirror}/${stem}` : `${mirror}/${dir}/${stem}`)
    }
  }
  return candidatePaths.has(test)
}
