/**
 * Geometry helpers for group-containment enclosures (pure).
 *
 * A group enclosure is the convex hull of its member modules (plus the group
 * anchor), expanded outward so nodes, labels and breathing room stay inside.
 * Containment is drawn as a translucent region — it is a *membership* visual,
 * entirely separate from import edges (docs/GRAPH_SCHEMA.md).
 */

export interface Point {
  x: number
  y: number
}

/** Convex hull (Andrew monotone chain). Deterministic; ≥3 points → closed ring. */
export function convexHull(points: Point[]): Point[] {
  if (points.length <= 2) return [...points]
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x))
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Point[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return [...lower, ...upper]
}

/** Push every hull vertex away from the centroid by `pad`. */
export function expandHull(hull: Point[], pad: number): Point[] {
  if (hull.length === 0) return []
  let cx = 0
  let cy = 0
  for (const p of hull) {
    cx += p.x
    cy += p.y
  }
  cx /= hull.length
  cy /= hull.length
  return hull.map((p) => {
    const dx = p.x - cx
    const dy = p.y - cy
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) return { x: p.x, y: p.y }
    return { x: p.x + (dx / len) * pad, y: p.y + (dy / len) * pad }
  })
}
