/** Deterministic module search over the synthetic graph. */

import type { RepositoryGraph } from './types'
import { moduleLabel } from './graphUtils'

export interface SearchHit {
  id: string
  label: string
  path: string
  score: number
}

const MAX_HITS = 8

export function searchModules(graph: RepositoryGraph, query: string, limit: number = MAX_HITS): SearchHit[] {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return []
  const hits: SearchHit[] = []
  for (const node of graph.nodes) {
    const label = moduleLabel(node.path)
    const labelLower = label.toLowerCase()
    const pathLower = node.path.toLowerCase()
    let score = 0
    if (node.path.toLowerCase() === q) score = 100
    else if (labelLower === q) score = 95
    else if (labelLower.startsWith(q)) score = 80
    else if (labelLower.includes(q)) score = 60
    else if (pathLower.includes(q)) score = 40
    if (score > 0) hits.push({ id: node.id, label, path: node.path, score })
  }
  hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return hits.slice(0, limit)
}
