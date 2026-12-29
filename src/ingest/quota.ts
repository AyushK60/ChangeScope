export interface Quota {
  remaining: number | null
  limit: number | null
  reset: number | null
  retry: number | null
}

type HeadersLike = { get(name: string): string | null }
function count(value: unknown): number | null {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function epoch(value: unknown) {
  const seconds = count(value)
  return seconds !== null && seconds > 0 && seconds <= 253402300799 ? seconds * 1000 : null
}

export function quotaHeaders(headers: HeadersLike, now = Date.now()): Quota {
  const after = headers.get('retry-after')?.trim()
  const seconds = count(after)
  const date = seconds !== null ? now + seconds * 1000 : Date.parse(after ?? '')
  return {
    remaining: count(headers.get('x-ratelimit-remaining')),
    limit: count(headers.get('x-ratelimit-limit')),
    reset: epoch(headers.get('x-ratelimit-reset')),
    retry: date > now && date < 253402300800000 ? date : null,
  }
}

export function coreQuota(data: unknown): Quota {
  const core = (data as { resources?: {core?: Partial<Quota>} } | null)?.resources?.core
  const remaining = count(core?.remaining)
  if (remaining === null) throw new Error('Missing GitHub quota')
  return { remaining, limit: count(core?.limit), reset: epoch(core?.reset), retry: null }
}
