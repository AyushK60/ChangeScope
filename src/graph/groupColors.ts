/**
 * Deterministic, data-derived group palette.
 *
 * Colors are NOT hardcoded per repository group: hues are distributed with the
 * golden angle over whatever groups exist in the current graph, in stable group
 * order. The same group keeps the same color in every view and at every zoom
 * level because the map is derived once per graph.
 *
 * Colors are emitted as hex — Sigma's WebGL color parser does not accept hsl().
 */

const GOLDEN_ANGLE = 137.508

/** Stable hue for a group's position in the graph's group order. */
export function hueForIndex(index: number): number {
  return (index * GOLDEN_ANGLE) % 360
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100
  const light = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const channel = (n: number) => {
    const value = light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
    return Math.round(255 * value)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

/** Build a stable groupId -> hex color map from the graph's group list.
 *  Saturation/lightness tuned "Mission Control Atlas": clearly differentiated,
 *  vivid enough to feel alive on the deep-ink canvas, never neon. */
export function buildGroupColorMap(groupIds: string[]): Map<string, string> {
  const map = new Map<string, string>()
  groupIds.forEach((id, index) => {
    map.set(id, hslToHex(hueForIndex(index), 58, 63))
  })
  return map
}

export const FALLBACK_GROUP_COLOR = '#7d93a9'

export function colorOf(map: Map<string, string>, groupId: string): string {
  return map.get(groupId) ?? FALLBACK_GROUP_COLOR
}
