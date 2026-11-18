/**
 * Framework-free analysis session store — the single source of truth for WHICH
 * graph is loaded, WHERE it came from (provenance) and WHAT happened during
 * loading. Extracted from the React hook so the no-silent-demo-substitution
 * rules can be tested headlessly with a fake ingest (no DOM, no new deps).
 *
 * Every loaded graph carries honest provenance so the UI can always answer:
 * "is this data real? which revision? what did the analyzer skip?"
 *
 * HONESTY CONTRACTS (M4):
 *   - A failed/invalid/404/rate-limited/too-large analysis leaves the store in
 *     the 'error' state with NO session — it never falls back to demo data.
 *   - A run token discards any in-flight GitHub analysis the moment the user
 *     picks the demo or a cached snapshot, so a late result can never replace
 *     the user's current choice.
 *   - An unsaved real graph keeps the honest key `live:<fullName>@<sha>`; the
 *     word "synthetic" never appears in a real session's identity.
 *   - A quota-blocked save still opens the graph, provenance marked not cached.
 */

import type { RepositoryGraph } from '../graph/types'
import { buildGraphIndex, validateRepositoryGraph, type GraphIndex } from '../graph/graphUtils'
import { ingestPublicRepo, type IngestProgress, type IngestResult } from '../ingest/ingest'
import {
  listSnapshotMeta,
  loadGraphSnapshot,
  saveGraphSnapshot,
  clearGraphSnapshot,
  type Snapshot,
  type StorageLike,
} from '../ingest/cache'
import { buildGroupColorMap } from '../graph/groupColors'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'

export const DEFAULT_ERROR_TITLE = 'Analysis failed'

/** Key carried by the clearly-labelled synthetic fixture session. */
export const DEMO_SESSION_KEY = 'synthetic-fixture'

export interface GraphProvenance {
  source: RepositoryGraph['repository']['source']
  sourceLabel: string
  identity: string
  revision: string | null
  /** Short display of the analyzed revision (first 10 chars of the SHA or label). */
  revisionShort: string | null
  analyzedAt: string
  notes: string[]
  cached: boolean
}

export interface LoadedSession {
  key: string
  graph: RepositoryGraph
  index: GraphIndex
  groupColors: Map<string, string>
  provenance: GraphProvenance
}

export type AnalysisState =
  | { kind: 'idle' }
  | { kind: 'demo' }
  | { kind: 'loading'; stage: string; message: string; done: number; total: number | null }
  | { kind: 'ready'; session: LoadedSession }
  | { kind: 'error'; title: string; message: string }

export interface AnalysisSnapshot {
  analysis: AnalysisState
  recents: Snapshot[]
}

export interface AnalysisStore {
  getSnapshot(): AnalysisSnapshot
  subscribe(listener: () => void): () => void
  loadDemo(): void
  analyze(url: string, token?: string): void
  loadCached(key: string): void
  clearRecent(key: string): void
  exit(): void
}

export interface AnalysisStoreDeps {
  storage: StorageLike
  /** Injectable for tests; defaults to the real bounded GitHub ingest. */
  ingest?: (url: string, token: string | null, onProgress: (p: IngestProgress) => void) => Promise<IngestResult>
}

function provenanceOf(graph: RepositoryGraph, notes: string[], cached: boolean): GraphProvenance {
  const revision = graph.repository.revision
  return {
    source: graph.repository.source,
    sourceLabel:
      graph.repository.source === 'synthetic'
        ? 'synthetic demo'
        : graph.repository.source === 'github'
          ? 'public GitHub repository'
          : 'local analysis',
    identity: graph.repository.identity,
    revision,
    revisionShort: revision ? revision.slice(0, 10) : null,
    analyzedAt: graph.repository.analyzedAt,
    notes,
    cached,
  }
}

function sessionFor(key: string, graph: RepositoryGraph, notes: string[], cached: boolean): LoadedSession {
  return {
    key,
    graph,
    index: buildGraphIndex(graph),
    groupColors: buildGroupColorMap(graph.groups.map((g) => g.id)),
    provenance: provenanceOf(graph, notes, cached),
  }
}

export function createAnalysisStore(deps: AnalysisStoreDeps): AnalysisStore {
  const storage = deps.storage
  const ingest = deps.ingest ?? ((url, token, onProgress) => ingestPublicRepo(url, { token, onProgress }))
  let snapshot: AnalysisSnapshot = { analysis: { kind: 'idle' }, recents: listSnapshotMeta(storage) as Snapshot[] }
  const listeners = new Set<() => void>()
  // Monotonic token: demo/cached loads bump it so an in-flight GitHub analysis
  // cannot overwrite the user's current choice when it finishes.
  let runToken = 0

  const emit = () => { for (const listener of listeners) listener() }
  const setState = (analysis: AnalysisState) => {
    snapshot = { ...snapshot, analysis }
    emit()
  }
  const refreshRecents = () => {
    snapshot = { ...snapshot, recents: listSnapshotMeta(storage) as Snapshot[] }
  }

  const loadDemo = () => {
    // Any pending GitHub analysis becomes irrelevant the moment the user picks
    // another graph; bumping the run token discards its eventual result.
    runToken += 1
    setState({
      kind: 'ready',
      session: sessionFor(DEMO_SESSION_KEY, SYNTHETIC_GRAPH, [...SYNTHETIC_GRAPH.coverage.notes], false),
    })
  }

  const loadCached = (key: string) => {
    runToken += 1
    const loaded = loadGraphSnapshot(key, storage)
    if (!loaded) {
      setState({ kind: 'error', title: 'Snapshot unavailable', message: 'The stored analysis could not be loaded or has expired. Analyze the repository again.' })
      refreshRecents()
      emit()
      return
    }
    setState({ kind: 'ready', session: sessionFor(key, loaded.graph, loaded.notes, true) })
  }

  const analyze = (url: string, token?: string) => {
    const runId = runToken + 1
    runToken = runId
    setState({ kind: 'loading', stage: 'meta', message: 'Preparing analysis…', done: 0, total: null })
    const onProgress = (progress: IngestProgress) => {
      if (runToken !== runId) return
      setState({
        kind: 'loading',
        stage: progress.stage,
        message: progress.message,
        done: progress.done,
        total: progress.total,
      })
    }
    void (async () => {
      try {
        const result = await ingest(url, token?.trim() ? token.trim() : null, onProgress)
        if (runToken !== runId) return
        const validationErrors = validateRepositoryGraph(result.graph)
        if (validationErrors.length > 0) {
          if (runToken !== runId) return
          setState({ kind: 'error', title: 'Graph contract violation', message: `Internal inconsistency: ${validationErrors[0]}` })
          return
        }
        const save = saveGraphSnapshot(result.graph, result.notes, storage)
        if (runToken !== runId) return
        const session = sessionFor(
          // Honest key for an unsaved real graph — never a synthetic label.
          save.saved ? `snapshot:${result.fullName}@${result.headSha}` : `live:${result.fullName}@${result.headSha}`,
          result.graph,
          result.notes,
          save.saved,
        )
        setState({ kind: 'ready', session })
        if (save.saved) { refreshRecents(); emit() }
      } catch (error) {
        if (runToken !== runId) return
        const known = error as { name?: string; message?: string; resetAt?: string | null }
        let title = DEFAULT_ERROR_TITLE
        let message = known.message === undefined ? String(error) : known.message
        if (known.name === 'InvalidInputError') title = 'Not a public GitHub URL'
        if (known.name === 'RepoTooLargeError') title = 'Repository too large for bounded analysis'
        if (known.name === 'GitHubRateLimitError') {
          title = 'GitHub rate limit reached'
          // GitHub's x-ratelimit-reset is epoch SECONDS; a bare numeric string
          // is not a valid input to `new Date()` — scale it before formatting.
          const resetSeconds = known.resetAt != null && /^\d{9,12}$/.test(known.resetAt) ? Number(known.resetAt) * 1000 : null
          const resetMs = resetSeconds ?? (known.resetAt != null ? Date.parse(known.resetAt) : Number.NaN)
          message = Number.isFinite(resetMs) ? `${message} (resets ${new Date(resetMs).toLocaleTimeString()})` : message
        }
        if (known.name === 'GitHubError' && known.message !== undefined && known.message.includes('404')) {
          title = 'Repository not found'
          message = 'That owner/repo (or its ref) does not exist as a viewable public repository on GitHub.'
        }
        setState({ kind: 'error', title, message })
      }
    })()
  }

  const clearRecent = (key: string) => {
    clearGraphSnapshot(key, storage)
    refreshRecents()
    emit()
  }

  const exit = () => {
    runToken += 1
    setState({ kind: 'idle' })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    loadDemo,
    analyze,
    loadCached,
    clearRecent,
    exit,
  }
}

/** A session is the synthetic demo exactly when its graph data says so. */
export function isDemoSession(session: LoadedSession | null): boolean {
  return session?.graph.repository.source === 'synthetic'
}
