import { buildGraphIndex } from '../graph/graphUtils'
import { buildUniverse, type UniverseBuild } from '../graph/universe'
import type { RepositoryGraph } from '../graph/types'
import type { Sequence } from './github'

// Only geometry comes from the union. A frame keeps its own metrics, edges and index.
export function referenceLayout({frames}: Sequence) {
  const graphs = frames.flatMap(f => f.status === 'ready' ? [f.graph] : [])
  const groups = new Map(graphs.flatMap(g => g.groups.map(group => [group.id, {...group, nodeIds: [] as string[]}] as const)))
  const nodes = new Map<string, RepositoryGraph['nodes'][number]>()
  for (const graph of graphs) for (const node of graph.nodes) {
    if (groups.has(node.id) || (nodes.has(node.id) && nodes.get(node.id)?.groupId !== node.groupId)) return null
    nodes.set(node.id, node)
  }
  if (!nodes.size || groups.size > 100 || nodes.size > 4000) return null
  for (const node of nodes.values()) groups.get(node.groupId)!.nodeIds.push(node.id)
  const union = {...graphs[0], nodes:[...nodes.values()], groups:[...groups.values()], edges:graphs.flatMap(g => g.edges)}
  const layout = buildUniverse(union, buildGraphIndex(union))
  return {...layout, positions:new Map(layout.nodes.map(n => [n.id,n]))}
}

export function align(frame: UniverseBuild, reference: ReturnType<typeof referenceLayout>) {
  if (!reference) return frame
  for (const node of frame.nodes) {
    const {x,y,nx,ny} = reference.positions.get(node.id)!
    Object.assign(node,{x,y,nx,ny})
  }
  for (const id of frame.anchors.keys()) {
    frame.anchors.set(id,reference.anchors.get(id)!)
    frame.territory.set(id,reference.territory.get(id)!)
  }
  frame.frame = reference.frame
  return frame
}
