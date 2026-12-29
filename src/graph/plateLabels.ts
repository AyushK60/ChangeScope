/** CSS pixel bounds, independent of device pixel ratio and graph coordinates. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

export function intersects(a: Box, b: Box) {
  return a.x0 < b.x1 + 4 && a.x1 > b.x0 - 4 && a.y0 < b.y1 + 3 && a.y1 > b.y0 - 3
}

export function labelBudget(width: number, height: number) {
  return Math.max(4, Math.min(48, Math.floor(width * height / 15500)))
}

/** Try both sides before moving above/below. A missing label remains available on hover. */
export function placeLabel(x: number, y: number, radius: number, w: number, h: number,
  frame: Box, occupied: Box[]): Box | undefined {
  const gap = radius + 3
  for (const [x0, y0] of [
    [x + gap, y - h / 2], [x - gap - w, y - h / 2],
    [x - w / 2, y - gap - h], [x - w / 2, y + gap],
  ]) {
    const box = { x0, y0, x1: x0 + w, y1: y0 + h }
    if (x0 >= frame.x0 && y0 >= frame.y0 && box.x1 <= frame.x1 && box.y1 <= frame.y1 &&
      !occupied.some(other => intersects(box, other))) return box
  }
}
