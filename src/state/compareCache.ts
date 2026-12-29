/**
 * M6 compare caching helpers (localStorage, injectable for tests).
 *
 * Two jobs, both quota-safe (every storage access in try/catch) and both
 * best-effort — the comparison works without them, it only spends API calls:
 *
 *   1. REVISION-PAIR CACHE: both pinned graphs are saved in the existing graph
 *      snapshot cache under `changescope:graph:v1:github:<identity>@<sha>`.
 *      A later comparison of the same two SHAs loads them and makes zero calls.
 *   2. REF CACHE: remembers which SHA a typed ref (tag/branch) resolved to, so
 *      repeating the same comparison from a tag spends zero calls too. It is
 *      only trusted while a snapshot for the resolved SHA exists.
 */

import { cacheKeyFor, loadGraphSnapshot, type Snapshot, type StorageLike } from '../ingest/cache'

export const REF_CACHE_PREFIX = 'changescope:refs:v1:'
const FULL_SHA = /^[0-9a-f]{40}$/i

export interface RefCacheRecord {
  resolvedAt: string
  refs: Record<string, string>
}

function safeGet(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(storage: StorageLike, key: string, value: string): void {
  try {
    storage.setItem(key, value)
  } catch {
    // Quota/private mode: ignoring only costs API calls on the next visit.
  }
}

export function refCacheKey(identity: string): string {
  return `${REF_CACHE_PREFIX}${identity}`
}

export function readRefCache(storage: StorageLike, identity: string): RefCacheRecord {
  const raw = safeGet(storage, refCacheKey(identity))
  if (!raw) return { resolvedAt: '', refs: {} }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return { resolvedAt: '', refs: {} }
    const record = parsed as { resolvedAt?: unknown; refs?: unknown }
    if (typeof record.refs !== 'object' || record.refs === null || Array.isArray(record.refs)) {
      return { resolvedAt: '', refs: {} }
    }
    const refs: Record<string, string> = {}
    for (const [ref, sha] of Object.entries(record.refs as Record<string, unknown>)) {
      if (typeof sha === 'string' && FULL_SHA.test(sha)) refs[ref] = sha.toLowerCase()
    }
    return { resolvedAt: typeof record.resolvedAt === 'string' ? record.resolvedAt : '', refs }
  } catch {
    return { resolvedAt: '', refs: {} }
  }
}

export function writeRefCache(storage: StorageLike, identity: string, ref: string, sha: string): void {
  if (!FULL_SHA.test(sha)) return
  const current = readRefCache(storage, identity)
  const refs = { ...current.refs, [ref]: sha.toLowerCase() }
  // Keep the record bounded: newest 24 refs, values are small.
  const entries = Object.entries(refs).slice(-24)
  safeSet(storage, refCacheKey(identity), JSON.stringify({ resolvedAt: new Date().toISOString(), refs: Object.fromEntries(entries) }))
}

export function readSnapshotFor(storage: StorageLike, identity: string, sha: string): Snapshot | null {
  if (!FULL_SHA.test(sha)) return null
  const hit = loadGraphSnapshot(cacheKeyFor({ source: 'github', identity, revision: sha }), storage)
  if (!hit) return null
  const { repository, coverage } = hit.graph
  if (repository.source !== 'github' || repository.identity !== identity || repository.revision !== sha ||
      coverage.stats?.filesSkippedByReason['download failed'] ||
      hit.notes.some(note => note.startsWith('Repository configuration download incomplete'))) return null
  return hit
}

/**
 * Resolve both refs without the network: a full SHA resolves to itself; any
 * other ref is taken from the ref cache only when a snapshot exists for it.
 */
export function resolveFromCache(
  storage: StorageLike,
  identity: string,
  beforeRef: string,
  afterRef: string,
): { beforeSha: string; afterSha: string; cache: { before: Snapshot; after: Snapshot } } | null {
  const refs = readRefCache(storage, identity).refs
  const shaFor = (ref: string): string | null => (FULL_SHA.test(ref) ? ref.toLowerCase() : refs[ref] ?? null)
  const beforeSha = shaFor(beforeRef)
  const afterSha = shaFor(afterRef)
  if (!beforeSha || !afterSha) return null
  const before = readSnapshotFor(storage, identity, beforeSha)
  const after = readSnapshotFor(storage, identity, afterSha)
  if (!before || !after) return null
  return { beforeSha, afterSha, cache: { before, after } }
}
