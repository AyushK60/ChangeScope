/**
 * Local graph snapshot cache (localStorage-backed, injectable for tests).
 * Purpose: revisits of the SAME pinned revision cost zero GitHub API calls
 * and stay available offline. Cached graphs are validated on load; anything
 * that fails validation is dropped rather than rendered.
 */

import type { RepositoryGraph } from '../graph/types'
import { validateRepositoryGraph } from '../graph/graphUtils'

export const INDEX_KEY = 'changescope:index:v1'
export const ENTRY_PREFIX = 'changescope:graph:v1:'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key(index: number): string | null
  readonly length: number
}

export interface CacheEntryMeta {
  key: string
  source: string
  identity: string
  revision: string
  savedAt: string
  nodeCount: number
  edgeCount: number
}

export interface Snapshot extends CacheEntryMeta {
  graph: RepositoryGraph
  notes: string[]
}

export function cacheKeyFor(meta: { source: string; identity: string; revision: string }): string {
  return `${ENTRY_PREFIX}${meta.source}:${meta.identity}@${meta.revision}`
}

export interface SnapshotSaver {
  graph: RepositoryGraph
  notes: string[]
}

/**
 * Thrown by a guarded storage whose backend is unusable (privacy mode, blocked
 * storage, sandboxed embed). Callers handle it and degrade honestly: the
 * analysis runs, the UI says the result was not cached.
 */
export class StorageUnavailableError extends Error {
  constructor() {
    super('local storage is unavailable in this browser; the analysis was not cached')
    this.name = 'StorageUnavailableError'
  }
}

/**
 * localStorage behind a guard. Some browsers/embeds throw on the PROPERTY
 * ACCESS itself (privacy mode, blocked storage, sandboxed iframe), so the
 * failure happens before any getItem/setItem call could be wrapped.
 *
 * Contract: with a usable backend, a refused read (policy, private mode)
 * returns null/0 instead of throwing, and a refused write surfaces its real
 * error (quota) so callers degrade honestly. With no usable backend, reads
 * return null, removals are no-ops, and writes fail with a typed
 * StorageUnavailableError. Nothing here can crash the app: an analysis that
 * cannot be cached is still fully usable in-session and is labelled
 * "not cached locally" in the provenance line.
 */
export function safeLocalStorage(): StorageLike {
  let backend: Storage | null
  try {
    const candidate = window.localStorage
    const probe = '__changescope:probe__'
    candidate.setItem(probe, '1')
    candidate.removeItem(probe)
    backend = candidate
  } catch {
    backend = null
  }
  if (!backend) {
    return {
      getItem: () => null,
      setItem: () => { throw new StorageUnavailableError() },
      removeItem: () => undefined,
      key: () => null,
      get length() { return 0 },
    }
  }
  const store = backend
  return {
    getItem: (key) => { try { return store.getItem(key) } catch { return null } },
    setItem: (key, value) => store.setItem(key, value),
    removeItem: (key) => { try { store.removeItem(key) } catch { /* ignore */ } },
    key: (index) => { try { return store.key(index) } catch { return null } },
    get length() { try { return store.length } catch { return 0 } },
  }
}

/** Serialize a snapshot fully; executable content is never stored — graph+notes only. */
function serialize(graph: RepositoryGraph, notes: string[], meta: { key: string; savedAt: string }): string {
  return JSON.stringify({
    key: meta.key,
    savedAt: meta.savedAt,
    source: graph.repository.source,
    identity: graph.repository.identity,
    revision: graph.repository.revision ?? '',
    graph,
    notes,
  })
}

export function saveGraphSnapshot(
  graph: RepositoryGraph,
  notes: string[],
  storage: StorageLike,
  now: () => Date = () => new Date(),
): { saved: boolean; reason?: string } {
  const errors = validateRepositoryGraph(graph)
  if (errors.length > 0) {
    return { saved: false, reason: `snapshot rejected by graph validation: ${errors[0]}` }
  }
  const key = cacheKeyFor({ source: graph.repository.source, identity: graph.repository.identity, revision: graph.repository.revision ?? 'unpinned' })
  const savedAt = now().toISOString()
  let payload: string
  try {
    payload = serialize(graph, notes, { key, savedAt })
  } catch {
    return { saved: false, reason: 'snapshot serialization failed' }
  }
  try {
    storage.setItem(key, payload)
  } catch {
    return { saved: false, reason: 'local storage refused the snapshot (quota or private mode); analysis still usable in-session' }
  }
  updateIndex(storage, graph, savedAt, key)
  return { saved: true }
}

function updateIndex(storage: StorageLike, graph: RepositoryGraph, savedAt: string, key: string): void {
  let previous: CacheEntryMeta[]
  try {
    previous = readIndex(storage).filter((entry) => entry.key !== key)
  } catch {
    previous = []
  }
  const entry: CacheEntryMeta = {
    key,
    source: graph.repository.source,
    identity: graph.repository.identity,
    revision: graph.repository.revision ?? 'unpinned',
    savedAt,
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
  }
  const next = [entry, ...previous].slice(0, 8) // keep the recent eight analyses
  try {
    storage.setItem(INDEX_KEY, JSON.stringify(next))
  } catch {
    // index write failing should not fail the save; legacy entries fall out naturally
  }
}

export function listSnapshotMeta(storage: StorageLike): CacheEntryMeta[] {
  return readIndex(storage)
}

function readIndex(storage: StorageLike): CacheEntryMeta[] {
  let raw: string | null
  try {
    raw = storage.getItem(INDEX_KEY)
  } catch {
    return []
  }
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // A damaged index is disposable metadata; never let it break the page.
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.filter((item): item is CacheEntryMeta =>
    typeof item === 'object' && item !== null &&
    typeof (item as CacheEntryMeta).key === 'string' &&
    typeof (item as CacheEntryMeta).identity === 'string')
}

// The index reader preserves legacy key/identity records. Only complete,
// correctly namespaced metadata is safe to render or forget from the UI.
export function listRecentSnapshots(storage: StorageLike): CacheEntryMeta[] {
  return readIndex(storage).filter(meta => {
    return typeof meta.revision === 'string' &&
      typeof meta.source === 'string' && typeof meta.savedAt === 'string' &&
      Number.isSafeInteger(meta.nodeCount) && Number.isSafeInteger(meta.edgeCount) &&
      meta.key === cacheKeyFor(meta)
  }).slice(0, 8)
}

function validCounts(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(count => Number.isSafeInteger(count) && count >= 0)
}

// Legacy snapshots omit stats entirely. A partial record cannot establish
// whether the survey completed, so never reuse it for a comparison.
function validCoverage(coverage: RepositoryGraph['coverage']): boolean {
  if (!Array.isArray(coverage?.notes) || !coverage.notes.every(note => typeof note === 'string')) return false
  const { stats } = coverage
  if (stats === undefined) return true
  return !!stats && validCounts(stats.filesSkippedByReason) &&
    validCounts(stats.filesAnalyzedByLanguage) && validCounts(stats.externalImportsByReason)
}

/** Load + full re-validation; a damaged snapshot is removed instead of trusted. */
export function loadGraphSnapshot(key: string, storage: StorageLike): Snapshot | null {
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch {
    // A storage that refuses reads (private mode, policy) has no snapshot.
    return null
  }
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    storage.removeItem(key)
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const graph = record.graph as RepositoryGraph | undefined
  // Graph validation checks topology. Check the metadata the UI also reads.
  if (!graph || !Array.isArray(record.notes) || !Array.isArray(graph.unresolved) ||
      !validCoverage(graph.coverage) || !Array.isArray(graph.repository?.languages) ||
      typeof graph.repository.identity !== 'string' || typeof graph.repository.source !== 'string' ||
      (graph.repository.revision !== null && typeof graph.repository.revision !== 'string') ||
      (key.startsWith(ENTRY_PREFIX) && key !== cacheKeyFor({
        ...graph.repository, revision: graph.repository.revision ?? 'unpinned',
      }))) {
    storage.removeItem(key)
    return null
  }
  const errors = validateRepositoryGraph(graph)
  if (errors.length > 0) {
    storage.removeItem(key)
    return null
  }
  return {
    key,
    source: typeof record.source === 'string' ? record.source : graph.repository.source,
    identity: typeof record.identity === 'string' ? record.identity : graph.repository.identity,
    revision: typeof record.revision === 'string' ? record.revision : graph.repository.revision ?? 'unpinned',
    savedAt: typeof record.savedAt === 'string' ? record.savedAt : graph.repository.analyzedAt,
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    graph,
    notes: (record.notes as unknown[]).filter((note): note is string => typeof note === 'string'),
  }
}

export function clearGraphSnapshot(key: string, storage: StorageLike): void {
  storage.removeItem(key)
  try {
    const remaining = readIndex(storage).filter((entry) => entry.key !== key)
    storage.setItem(INDEX_KEY, JSON.stringify(remaining))
  } catch {
    // non-critical listing cleanup
  }
}
