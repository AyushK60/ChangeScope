import type { GraphIndex } from '../graphUtils'
import { degreeCounts } from '../metrics'
import { cycleComponents, dependencies } from '../traversal'
import type { DependencyEdge } from '../types'

const byId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const directory = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/** One witness per disjoint SCC. BFS from its first member until
 * an internal edge leads back to the start. Never enumerate alternative paths. */
function witness(index: GraphIndex, members: string[]) {
  const inside = new Set(members)
  const start = members[0]
  const queue = [start]
  const seen = new Set(queue)
  const parent = new Map<string, DependencyEdge>()
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    // The shared index uses localeCompare. Resolve equal-length witnesses
    // by code unit on a copy so changing browser locale cannot change evidence.
    const edges = [...(index.edgesOut.get(id) ?? [])].sort((a, b) =>
      byId(a.target, b.target) || byId(a.relationType, b.relationType) || byId(a.id, b.id))
    for (const edge of edges) {
      if (!inside.has(edge.target)) continue
      if (edge.target === start) {
        if (id === start && members.length > 1) continue
        const path = [edge]
        let cursor = id
        while (cursor !== start) {
          const prev = parent.get(cursor)!
          path.push(prev)
          cursor = prev.source
        }
        return path.reverse()
      }
      if (seen.has(edge.target)) continue
      seen.add(edge.target)
      parent.set(edge.target, edge)
      queue.push(edge.target)
    }
  }
  throw new Error('Cycle component has no directed return path')
}

/** Counts distinct internal endpoints across relation types. Self-imports
 * count once on each side and cannot cross a directory boundary. */
export function analyzeStructure(index: GraphIndex) {
  const ids = [...index.nodeById.keys()].sort(byId)
  const directories = new Map(ids.map(id => [id, directory(index.nodeById.get(id)!.path)]))
  const pairs = new Map<string, Map<string, { count: number; from: string; to: string }>>()
  let total = 0
  let crossing = 0
  const modules = ids.map(id => {
    const source = directories.get(id)!
    const counts = degreeCounts(index, id)
    total += counts.outDegree
    for (const next of dependencies(index, id)) {
      const target = directories.get(next)!
      if (target === source) continue
      crossing++
      let destinations = pairs.get(source)
      if (!destinations) pairs.set(source, destinations = new Map())
      const pair = destinations.get(target)
      if (pair) pair.count++
      else destinations.set(target, { count: 1, from: id, to: next })
    }
    return { id, ...counts }
  })
  const boundaries = [...pairs].flatMap(([source, targets]) =>
    [...targets].map(([target, pair]) => ({ source, target, ...pair })),
  ).sort((a, b) => b.count - a.count || byId(a.source, b.source) || byId(a.target, b.target))
  const cycles = cycleComponents(index).map(members => ({ members, path: witness(index, members) }))
    .sort((a, b) => b.members.length - a.members.length || byId(a.members[0], b.members[0]))
  return {
    modules, total, crossing, boundaries, cycles,
    incoming: [...modules].sort((a, b) => b.inDegree - a.inDegree || byId(a.id, b.id)),
    outgoing: [...modules].sort((a, b) => b.outDegree - a.outDegree || byId(a.id, b.id)),
    zero: modules.filter(row => row.inDegree === 0),
  }
}
