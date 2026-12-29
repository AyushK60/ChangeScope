export function summarizeFlows(flows) {
  const counts = { pass: 0, fail: 0, partial: 0, skip: 0 }
  for (const { status } of flows) {
    const key = status.toLowerCase()
    if (!Object.hasOwn(counts, key)) throw Error('Unexpected flow status: ' + status)
    counts[key]++
  }
  return counts
}
