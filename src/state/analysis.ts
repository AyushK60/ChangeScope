/**
 * Analysis session — the single source of truth for WHICH graph is loaded,
 * WHERE it came from (provenance) and WHAT happened during loading.
 *
 * Every loaded graph carries honest provenance so the UI can always answer:
 * "is this data real? which revision? what did the analyzer skip?"
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import type { GraphSource, RepositoryGraph } from '../graph/types'
import { buildGraphIndex, validateRepositoryGraph, type GraphIndex } from '../graph/graphUtils'
import { ingestPublicRepo, type IngestProgress } from '../ingest/ingest'
import {
  listSnapshotMeta,
  loadGraphSnapshot,
  saveGraphSnapshot,
  clearGraphSnapshot,
  type Snapshot,
} from '../ingest/cache'
import { buildGroupColorMap } from '../graph/groupColors'
import { SYNTHETIC_GRAPH } from '../fixtures/syntheticRepo'

export const DEFAULT_ERROR_TITLE = 'Analysis failed'

export interface GraphProvenance {
  source: GraphSource
  sourceLabel: string
  identity: string
  revision: string | null
  /** Short display of the analyzed revision (first 10 chars of the SHA or label). */
  revisionShort: string | null
  analyzedAt: string
  notes: string[]
  cached: boolean
}

export type SessionKey = string

export interface LoadedSession {
  key: SessionKey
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

export interface AnalysisApi {
  analysis: AnalysisState
  session: LoadedSession | null
  isDemo: boolean
  /** Load the clearly-labeled synthetic fixture (no network). */
  loadDemo: () => void
  /** Analyze a public GitHub repository URL. */
  analyze: (url: string, token?: string) => void
  /** Open one of the cached recent analyses. */
  loadCached: (key: string) => void
  clearRecent: (key: string) => void
  /** Recent analyses metadata for the landing page. */
  recents: Snapshot[]
  /** Detach the current graph (explorer back to landing). */
  exit: () => void
}

export function useAnalysisSession(): AnalysisApi {
  const [analysis, setAnalysis] = useState<AnalysisState>({ kind: 'idle' })
  const [recents, setRecents] = useState<Snapshot[]>(() => listSnapshotMeta(localStorage) as Snapshot[])
  // Monotonic token: demo/cached loads bump it so an in-flight GitHub analysis
  // cannot overwrite the user's current choice when it finishes.
  const runRef = useRef(0)

  const refreshRecents = useCallback(() => {
    setRecents(listSnapshotMeta(localStorage) as Snapshot[])
  }, [])

  const loadDemo = useCallback(() => {
    // Any pending GitHub analysis becomes irrelevant the moment the user picks
    // another graph; bumping the run token discards its eventual result.
    runRef.current += 1
    const index = buildGraphIndex(SYNTHETIC_GRAPH)
    const groupColors = buildGroupColorMap(SYNTHETIC_GRAPH.groups.map((g) => g.id))
    setAnalysis({
      kind: 'ready',
      session: {
        key: 'synthetic-fixture',
        graph: SYNTHETIC_GRAPH,
        index,
        groupColors,
        provenance: provenanceOf(SYNTHETIC_GRAPH, [...SYNTHETIC_GRAPH.coverage.notes], false),
      },
    })
  }, [])

  const loadCached = useCallback((key: string) => {
    runRef.current += 1
    const snapshot = loadGraphSnapshot(key, localStorage)
    if (!snapshot) {
      setAnalysis({ kind: 'error', title: 'Snapshot unavailable', message: 'The stored analysis could not be loaded or has expired. Analyze the repository again.' })
      refreshRecents()
      return
    }
    const index = buildGraphIndex(snapshot.graph)
    setAnalysis({
      kind: 'ready',
      session: {
        key,
        graph: snapshot.graph,
        index,
        groupColors: buildGroupColorMap(snapshot.graph.groups.map((g) => g.id)),
        provenance: provenanceOf(snapshot.graph, snapshot.notes, true),
      },
    })
  }, [refreshRecents])

  const analyze = useCallback((url: string, token?: string) => {
    const runId = runRef.current + 1
    runRef.current = runId
    setAnalysis({ kind: 'loading', stage: 'meta', message: 'Preparing analysis…', done: 0, total: null })
    const onProgress = (progress: IngestProgress) => {
      if (runRef.current !== runId) return
      setAnalysis({
        kind: 'loading',
        stage: progress.stage,
        message: progress.message,
        done: progress.done,
        total: progress.total,
      })
    }
    void (async () => {
      try {
        const result = await ingestPublicRepo(url, { token: token?.trim() ? token.trim() : null, onProgress })
        if (runRef.current !== runId) return
        const validationErrors = validateRepositoryGraph(result.graph)
        if (validationErrors.length > 0) {
          if (runRef.current !== runId) return
          setAnalysis({ kind: 'error', title: 'Graph contract violation', message: `Internal inconsistency: ${validationErrors[0]}` })
          return
        }
        const save = saveGraphSnapshot(result.graph, result.notes, localStorage)
        if (runRef.current !== runId) return
        const index = buildGraphIndex(result.graph)
        setAnalysis({
          kind: 'ready',
          session: {
            key: save.saved ? `snapshot:${result.fullName}@${result.headSha}` : 'synthetic-fixture:ephemeral',
            graph: result.graph,
            index,
            groupColors: buildGroupColorMap(result.graph.groups.map((g) => g.id)),
            provenance: provenanceOf(result.graph, result.notes, save.saved),
          },
        })
        if (save.saved) refreshRecents()
      } catch (error) {
        if (runRef.current !== runId) return
        const known = error as { name?: string; message?: string; resetAt?: string | null }
        let title = DEFAULT_ERROR_TITLE
        let message = known.message === undefined ? String(error) : known.message
        if (known.name === 'InvalidInputError') title = 'Not a public GitHub URL'
        if (known.name === 'RepoTooLargeError') title = 'Repository too large for bounded analysis'
        if (known.name === 'GitHubRateLimitError') {
          title = 'GitHub rate limit reached'
          message = known.resetAt
            ? `${message} (resets ${new Date(known.resetAt).toLocaleTimeString()})`
            : message
        }
        if (known.name === 'GitHubError' && known.message !== undefined && known.message.includes('404')) {
          title = 'Repository not found'
          message = 'That owner/repo (or its ref) does not exist as a viewable public repository on GitHub.'
        }
        setAnalysis({ kind: 'error', title, message })
      }
    })()
  }, [refreshRecents])

  const clearRecent = useCallback((key: string) => {
    clearGraphSnapshot(key, localStorage)
    refreshRecents()
  }, [refreshRecents])

  const exit = useCallback(() => {
    runRef.current += 1
    setAnalysis({ kind: 'idle' })
  }, [])

  const session = analysis.kind === 'ready' ? analysis.session : null
  return useMemo(() => ({
    analysis,
    session,
    isDemo: session?.key === 'synthetic-fixture',
    loadDemo,
    analyze,
    loadCached,
    clearRecent,
    recents,
    exit,
  }), [analysis, session, loadDemo, analyze, loadCached, clearRecent, recents, exit])
}
