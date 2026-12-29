/**
 * Deterministic graph traversal utilities.
 *
 * Direction contract (docs/GRAPH_SCHEMA.md): edge A -> B means **A imports B**.
 * - Following OUT edges walks what a module imports (dependencies).
 * - Following IN edges walks what imports a module (dependents), i.e. the candidate
 *   impact set when the module changes. Candidates are never proven breakage.
 */

import type { GraphIndex } from './graphUtils'

/** Modules that `id` directly imports (unique, sorted). */
export function dependencies(index: GraphIndex, id: string): string[] {
  const out = index.edgesOut.get(id) ?? []
  return [...new Set(out.map((edge) => edge.target))].sort()
}

/** Modules that directly import `id` (unique, sorted). */
export function dependents(index: GraphIndex, id: string): string[] {
  const inc = index.edgesIn.get(id) ?? []
  return [...new Set(inc.map((edge) => edge.source))].sort()
}

export type NeighborhoodRole = 'dependent' | 'dependency' | 'both'

export interface NeighborhoodNode {
  id: string
  distance: 1 | 2
  role: NeighborhoodRole
}

export interface Neighborhood {
  focus: string
  hops: 1 | 2
  /** Focus node excluded. Deterministic iteration order: distance asc, then id. */
  nodes: Map<string, NeighborhoodNode>
}

/**
 * Directed BFS within `hops` of `focus`.
 * Role is relative to the focus: 'dependent' = can reach focus (importer side),
 * 'dependency' = reachable from focus (imported side), 'both' = reachable both ways.
 */
export function neighborhood(index: GraphIndex, focus: string, hops: 1 | 2): Neighborhood {
  const nodes = new Map<string, NeighborhoodNode>()
  const record = (id: string, distance: 1 | 2, side: 'dependent' | 'dependency') => {
    if (id === focus) return
    const existing = nodes.get(id)
    if (!existing) {
      nodes.set(id, { id, distance, role: side })
      return
    }
    if (existing.distance > distance) existing.distance = distance
    if (existing.role !== side && existing.role !== 'both') existing.role = 'both'
  }

  const queueDirect: Array<{ id: string; side: 'dependent' | 'dependency' }> = []
  for (const target of dependencies(index, focus)) {
    record(target, 1, 'dependency')
    queueDirect.push({ id: target, side: 'dependency' })
  }
  for (const source of dependents(index, focus)) {
    record(source, 1, 'dependent')
    queueDirect.push({ id: source, side: 'dependent' })
  }
  if (hops === 2) {
    for (const first of queueDirect) {
      if (first.side === 'dependency') {
        for (const target of dependencies(index, first.id)) record(target, 2, 'dependency')
      } else {
        for (const source of dependents(index, first.id)) record(source, 2, 'dependent')
      }
    }
  }

  return { focus, hops, nodes }
}

export interface ImpactResult {
  /** All modules with a directed import path INTO `id` (candidate impact of changing `id`). Excludes `id`. */
  affected: Set<string>
  /** True when `id` sits on an import cycle (some affected module can also be reached from `id`). */
  onCycle: boolean
}

/**
 * Reverse-reachable dependents of `id` — the honest "candidates affected by changing id" set.
 * Cycle-safe via visited sets; deterministic traversal order.
 */
export function affectedByChanging(index: GraphIndex, id: string): ImpactResult {
  const affected = new Set<string>()
  const queue: string[] = [id]
  const seen = new Set<string>([id])
  while (queue.length > 0) {
    const current = queue.shift() as string
    for (const source of dependents(index, current)) {
      if (!seen.has(source)) {
        seen.add(source)
        affected.add(source)
        queue.push(source)
      }
    }
  }
  // `id` is on a cycle iff following its own OUT edges returns to it.
  const onCycle = reachableFrom(index, id).has(id)
  return { affected, onCycle }
}

/** All modules reachable from `id` following OUT edges (what id pulls in, transitively). */
export function reachableFrom(index: GraphIndex, id: string): Set<string> {
  const seen = new Set<string>()
  const queue: string[] = [id]
  while (queue.length > 0) {
    const current = queue.shift() as string
    for (const target of dependencies(index, current)) {
      if (!seen.has(target)) {
        seen.add(target)
        queue.push(target)
      }
    }
  }
  return seen
}

export interface BoundedPaths {
  /** Directed simple paths from `from` to `to` following OUT edges (import direction). */
  paths: string[][]
  /** True when enumeration stopped because of the path/depth budget. */
  truncated: boolean
}

export interface PathBudget {
  maxPaths?: number
  maxDepth?: number
}

export const DEFAULT_PATH_BUDGET: Required<PathBudget> = { maxPaths: 12, maxDepth: 8 }

/**
 * Enumerate directed simple paths `from -> ... -> to` along import edges, sorted
 * (shorter first, then lexicographic) and bounded to keep large graphs tractable.
 */
export function simplePathsTo(
  index: GraphIndex,
  from: string,
  to: string,
  budget: PathBudget = {},
): BoundedPaths {
  const { maxPaths, maxDepth } = { ...DEFAULT_PATH_BUDGET, ...budget }
  const paths: string[][] = []
  let truncated = false

  const walk = (current: string, path: string[], onPath: Set<string>): void => {
    if (paths.length >= maxPaths) {
      truncated = true
      return
    }
    if (current === to) {
      paths.push([...path])
      return
    }
    if (path.length > maxDepth) {
      truncated = true
      return
    }
    for (const next of dependencies(index, current)) {
      if (onPath.has(next)) continue
      path.push(next)
      onPath.add(next)
      walk(next, path, onPath)
      path.pop()
      onPath.delete(next)
      if (paths.length >= maxPaths) {
        truncated = true
        return
      }
    }
  }

  walk(from, [from], new Set<string>([from]))
  paths.sort((a, b) => a.length - b.length || a.join('\u0000').localeCompare(b.join('\u0000')))
  return { paths, truncated }
}

/**
 * Strongly connected components (iterative Tarjan). Deterministic output:
 * each component sorted by id; components sorted by (size desc, first id asc).
 */
export function stronglyConnectedComponents(index: GraphIndex): string[][] {
  const nodes = [...index.nodeById.keys()].sort()
  const nodeIndex = new Map<string, number>()
  const lowlink = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const components: string[][] = []
  let counter = 0

  for (const start of nodes) {
    if (nodeIndex.has(start)) continue
    // Iterative DFS with explicit frames: [node, nextNeighborPosition]
    const frames: Array<{ node: string; next: string[]; cursor: number }> = []
    const pushNode = (node: string) => {
      nodeIndex.set(node, counter)
      lowlink.set(node, counter)
      counter += 1
      stack.push(node)
      onStack.add(node)
      frames.push({ node, next: dependencies(index, node), cursor: 0 })
    }
    pushNode(start)

    while (frames.length > 0) {
      const frame = frames[frames.length - 1]
      if (frame.cursor < frame.next.length) {
        const next = frame.next[frame.cursor++]
        if (!nodeIndex.has(next)) {
          pushNode(next)
        } else if (onStack.has(next)) {
          lowlink.set(frame.node, Math.min(lowlink.get(frame.node) as number, nodeIndex.get(next) as number))
        }
      } else {
        frames.pop()
        if ((lowlink.get(frame.node) as number) === (nodeIndex.get(frame.node) as number)) {
          const component: string[] = []
          let popped: string
          do {
            popped = stack.pop() as string
            onStack.delete(popped)
            component.push(popped)
          } while (popped !== frame.node)
          component.sort()
          components.push(component)
        }
        const parentFrame = frames[frames.length - 1]
        if (parentFrame) {
          lowlink.set(
            parentFrame.node,
            Math.min(lowlink.get(parentFrame.node) as number, lowlink.get(frame.node) as number),
          )
        }
      }
    }
  }

  components.sort((a, b) => b.length - a.length || (a[0] ?? '').localeCompare(b[0] ?? ''))
  return components
}

/** Modules that sit on an import cycle (SCC of size > 1, or a direct self-import). */
export function cyclicModules(index: GraphIndex): Set<string> {
  const cyclic = new Set<string>()
  for (const component of stronglyConnectedComponents(index)) {
    if (component.length > 1) for (const id of component) cyclic.add(id)
  }
  for (const [id, edges] of index.edgesOut) {
    if (edges.some((edge) => edge.target === id)) cyclic.add(id)
  }
  return cyclic
}

/**
 * The full cycle clusters: every SCC whose members form an import loop
 * (size > 1, or a single module importing itself). Deterministic order via
 * stronglyConnectedComponents; a view-model for the cycles panel, never a
 * risk score.
 */
export function cycleComponents(index: GraphIndex): string[][] {
  return stronglyConnectedComponents(index).filter(
    (component) =>
      component.length > 1 || (component.length === 1 && dependencies(index, component[0] ?? '').includes(component[0] ?? '')),
  )
}
