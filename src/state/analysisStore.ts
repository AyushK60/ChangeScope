import { runLocal, type LocalRequest } from '../ingest/local/run'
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
 *
 * M6 COMPARISON CONTRACT:
 *   - A comparison loads the AFTER graph as the session and carries a
 *     `comparison` payload (diff + guardrails + pinned SHAs + coverage facts).
 *   - Loading any other session (demo, cached graph, fresh analyze) drops the
 *     comparison, so compare state cannot leak across sessions.
 *   - `compare(..., { cacheOnly: true })` never touches the network. It either
 *     builds the comparison from two cached pinned snapshots (zero API calls)
 *     or returns to the 'compare-prompt' state with a Run button.
 *   - A repeat comparison of two pinned SHAs whose snapshots are cached makes
 *     zero API calls.
 */

import type { Quota } from '../ingest/quota'
import type { RepositoryGraph } from '../graph/types'
import { buildGraphIndex, validateRepositoryGraph, type GraphIndex } from '../graph/graphUtils'
import { ingestPublicRepo, type IngestProgress, type IngestResult } from '../ingest/ingest'
import {
  listRecentSnapshots,
  loadGraphSnapshot,
  saveGraphSnapshot,
  clearGraphSnapshot,
  cacheKeyFor,
  type Snapshot,
  type StorageLike,
} from '../ingest/cache'
import {
  ingestRevisionPair,
  parseRevisionPairInput,
  type RevisionPairResult,
} from '../ingest/revisionPair'
import { diffGraphs, type DiffResult } from '../graph/diff'
import {
  evaluateGuardrails,
  validateRuleSet,
  type GuardrailResult,
  type GuardrailRuleSet,
} from '../graph/guardrails'
import type { CompareCoverageFacts, CompareRunCounts } from '../graph/compare'
import { readSnapshotFor, resolveFromCache, writeRefCache } from './compareCache'
import { loadBoundaryRules, saveBoundaryRules } from './boundaryRules'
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

/** A requested revision pair, exactly as typed (refs are validated by the parser). */
export interface CompareRequest {
  repo: string
  before: string
  after: string
}

export interface CompareMeta {
  /** Selection facts from the live revision-pair ingest; null when built from cached snapshots. */
  facts: CompareCoverageFacts | null
  /** Per-run counts; null when built from cached snapshots. */
  counts: CompareRunCounts | null
  notes: string[]
  reusedFromCache: boolean
  identical: boolean
}

export interface ComparisonInfo {
  fullName: string
  beforeRef: string
  afterRef: string
  beforeSha: string
  afterSha: string
  /** The before revision graph; the session graph is always the after revision. */
  beforeGraph: RepositoryGraph
  diff: DiffResult
  guardrails: GuardrailResult[]
  boundaries: GuardrailRuleSet
  meta: CompareMeta
  rulesNote: string | null
}

export interface LoadedSession {
  key: string
  graph: RepositoryGraph
  index: GraphIndex
  groupColors: Map<string, string>
  provenance: GraphProvenance
  /** Present only for an M6 revision comparison; the graph is the AFTER revision. */
  comparison?: ComparisonInfo
}

export type AnalysisState =
  | { kind: 'idle' }
  | { kind: 'demo' }
  | {
      kind: 'loading'
      stage: string
      message: string
      done: number
      total: number | null
      mode?: 'local' | 'analyze' | 'compare'
      apiCalls?: number
      downloads?: number
    }
  | { kind: 'ready'; session: LoadedSession }
  | { kind: 'error'; title: string; message: string }
  /** A compare route restored its inputs but no cached snapshots exist: no auto-spend. */
  | { kind: 'compare-prompt'; request: CompareRequest; detail: string }

export interface AnalysisSnapshot {
  analysis: AnalysisState
  recents: Snapshot[]
}

export interface AnalysisStore {
  getSnapshot(): AnalysisSnapshot
  subscribe(listener: () => void): () => void
  local(request:LocalRequest, exclusions:string): void
  loadDemo(): void
  analyze(url: string, token?: string, onQuota?: (value: Quota) => void): void
  loadCached(key: string): void
  clearRecent(key: string): void
  exit(): void
  /** Compare two revisions of one repository. cacheOnly never spends API calls. */
  compare(request: CompareRequest, options?: { token?: string | null; cacheOnly?: boolean }): void
  /** Apply (and persist) user-defined boundary rules to the current comparison. */
  setBoundaries(rules: GuardrailRuleSet): void
}

export interface AnalysisStoreDeps {
  storage: StorageLike
  localReader?: typeof runLocal
  /** Injectable for tests; defaults to the real bounded GitHub ingest. */
  ingest?: (url: string, token: string | null, onProgress: (p: IngestProgress) => void) => Promise<IngestResult>
  /** Injectable for tests; defaults to the real revision-pair ingest. */
  ingestPair?: (request: CompareRequest, options: {
    token?: string | null
    signal?: AbortSignal
    onProgress?: (p: IngestProgress) => void
  }) => Promise<RevisionPairResult>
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
          : graph.repository.identity,
    identity: graph.repository.identity,
    revision,
    revisionShort: revision ? revision.slice(0, 10) : null,
    analyzedAt: graph.repository.analyzedAt,
    notes,
    cached,
  }
}

function sessionFor(
  key: string,
  graph: RepositoryGraph,
  notes: string[],
  cached: boolean,
  comparison?: ComparisonInfo,
): LoadedSession {
  return {
    key,
    graph,
    index: buildGraphIndex(graph),
    groupColors: buildGroupColorMap(graph.groups.map((g) => g.id)),
    provenance: provenanceOf(graph, notes, cached),
    ...(comparison ? { comparison } : {}),
  }
}

/**
 * Map a thrown ingest error to the honest card title/message. Never invents a
 * cause. Single-repository analysis and revision comparison keep their own
 * titles: the same error class names a different operation.
 */
function describeError(error: unknown, mode: 'analyze' | 'compare'): { title: string; message: string } {
  const known = error as { name?: string; message?: string; resetAt?: string | null }
  let title = DEFAULT_ERROR_TITLE
  let message = known.message === undefined ? String(error) : known.message
  if (mode === 'analyze') {
    if (known.name === 'InvalidInputError') title = 'Not a public GitHub URL'
    if (known.name === 'RepoTooLargeError') title = 'Repository too large for bounded analysis'
  } else {
    if (known.name === 'InvalidInputError') title = 'Not a valid comparison'
    if (known.name === 'RevisionNotFoundError') title = 'Revision not found'
    if (known.name === 'RevisionPinError') title = 'Revision moved during the comparison'
    if (known.name === 'DiffIdentityError') title = 'Different repositories'
    if (known.name === 'RepoTooLargeError') title = 'Comparison too large for bounded analysis'
  }
  if (known.name === 'GitHubBudgetError') title = 'Not enough GitHub requests'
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
  return { title, message }
}

function fullNameOf(parsed: { owner: string; repo: string }): string {
  return `${parsed.owner}/${parsed.repo}`
}

export function createAnalysisStore(deps: AnalysisStoreDeps): AnalysisStore {
  const storage = deps.storage
  const lookup = (identity: string, sha: string) => {
    try {
      const hit = loadGraphSnapshot(comparisonSnapshotKey(identity, sha), storage)
      if (!hit) return null
      const {repository, coverage} = hit.graph
      // Comparison snapshots may have different file selections. Retry transient omissions.
      if (repository.source !== 'github' || repository.identity !== identity || repository.revision !== sha ||
          !hit.notes.some(n => n.startsWith('Analyzed pinned revision ')) ||
          hit.notes.some(n => n.startsWith('Repository configuration download incomplete')) ||
          coverage.stats?.filesSkippedByReason['download failed']) return null
      return {graph:hit.graph, notes:hit.notes}
    } catch { return null }
  }
  const ingestPair = deps.ingestPair ?? ((request, options) =>
    ingestRevisionPair(request, options))
  let snapshot: AnalysisSnapshot = { analysis: { kind: 'idle' }, recents: listRecentSnapshots(storage) as Snapshot[] }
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
    snapshot = { ...snapshot, recents: listRecentSnapshots(storage) as Snapshot[] }
  }

  let controller:AbortController | undefined
  function supersede() {
    controller?.abort()
    controller = undefined
    return ++runToken
  }

  const local = (request:LocalRequest, exclusions:string) => {
    const id = supersede()
    controller = new AbortController()
    const progress = (message:string,done:number,total:number|null) => {
      if (id===runToken) setState({kind:'loading',mode:'local',stage:'local',message,done,total})
    }
    progress('Checking local files…',0,null)
    void (deps.localReader ?? runLocal)(request,exclusions,id,controller.signal,progress).then(({graph,notes})=>{
      if (id!==runToken) return
      if (validateRepositoryGraph(graph).length) throw Error('Local graph did not pass validation.')
      setState({kind:'ready',session:sessionFor('local:'+id,graph,notes,false)})
    }).catch(error=>{
      if (id===runToken) setState({kind:'error',title:'Local survey stopped',
        message:error instanceof Error && error.constructor===Error ? error.message : 'Cannot access local input. Retry with a folder or ZIP.'})
    })
  }

  const loadDemo = () => {
    // Any pending GitHub analysis becomes irrelevant the moment the user picks
    // another graph; bumping the run token discards its eventual result.
    supersede()
    setState({
      kind: 'ready',
      session: sessionFor(DEMO_SESSION_KEY, SYNTHETIC_GRAPH, [...SYNTHETIC_GRAPH.coverage.notes], false),
    })
  }

  const loadCached = (key: string) => {
    supersede()
    const loaded = loadGraphSnapshot(key, storage)
    if (!loaded) {
      setState({ kind: 'error', title: 'Snapshot unavailable', message: 'The stored analysis could not be loaded or has expired. Analyze the repository again.' })
      refreshRecents()
      emit()
      return
    }
    setState({ kind: 'ready', session: sessionFor(key, loaded.graph, loaded.notes, true) })
  }

  const analyze = (url: string, token?: string, onQuota?: (value: Quota) => void) => {
    const runId = supersede()
    controller = new AbortController()
    const { signal } = controller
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
        const credential = token?.trim() || null
        const result = deps.ingest
          ? await deps.ingest(url, credential, onProgress)
          : await ingestPublicRepo(url, {
              token: credential, onProgress, lookup, signal,
              onQuota: value => { if (runId === runToken) onQuota?.(value) },
            })
        if (runToken !== runId) return
        const validationErrors = validateRepositoryGraph(result.graph)
        if (validationErrors.length > 0) {
          if (runToken !== runId) return
          setState({ kind: 'error', title: 'Graph contract violation', message: `Internal inconsistency: ${validationErrors[0]}` })
          return
        }
        if (result.reused) {
          setState({kind:'ready',session:sessionFor(comparisonSnapshotKey(result.fullName,result.headSha),result.graph,result.notes,true)})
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
        const described = describeError(error, 'analyze')
        setState({ kind: 'error', title: described.title, message: described.message })
      }
    })()
  }

  /** Build the comparison payload from two graphs (network or cached). */
  const makeComparison = (
    identity: string,
    beforeRef: string,
    afterRef: string,
    beforeGraph: RepositoryGraph,
    afterGraph: RepositoryGraph,
    meta: CompareMeta,
  ): ComparisonInfo => {
    const diff = diffGraphs(beforeGraph, afterGraph)
    const loaded = loadBoundaryRules(storage, identity, afterGraph)
    const guardrails = evaluateGuardrails(diff, afterGraph, loaded.rules)
    return {
      fullName: identity,
      beforeRef,
      afterRef,
      beforeSha: beforeGraph.repository.revision ?? '',
      afterSha: afterGraph.repository.revision ?? '',
      beforeGraph,
      diff,
      guardrails,
      boundaries: loaded.rules,
      meta,
      rulesNote: loaded.note,
    }
  }

  const compare = (request: CompareRequest, options: { token?: string | null; cacheOnly?: boolean } = {}) => {
    const runId = supersede()
    controller = new AbortController()
    const { signal } = controller
    const cacheOnly = options.cacheOnly === true

    let parsed
    try {
      parsed = parseRevisionPairInput(request)
    } catch (error) {
      const described = describeError(error, 'compare')
      setState({ kind: 'error', title: described.title, message: described.message })
      return
    }
    const identity = fullNameOf(parsed)
    const token = options.token?.trim() ? options.token.trim() : null

    // Cache-first: two cached pinned snapshots mean zero API calls. This runs
    // for both explicit runs and cache-only restores.
    const cached = resolveFromCache(storage, identity, parsed.beforeRef, parsed.afterRef)
    if (cached) {
      const beforeGraph = cached.cache.before.graph
      const afterGraph = cached.cache.after.graph
      const comparison = makeComparison(identity, parsed.beforeRef, parsed.afterRef, beforeGraph, afterGraph, {
        facts: null,
        counts: null,
        notes: [
          'Both pinned snapshots were already cached locally; this comparison made zero API calls.',
          ...cached.cache.before.notes,
        ],
        reusedFromCache: true,
        identical: cached.beforeSha === cached.afterSha,
      })
      const session = sessionFor(
        `compare:${identity}@${cached.beforeSha.slice(0, 10)}..${cached.afterSha.slice(0, 10)}`,
        afterGraph,
        comparison.meta.notes,
        true,
        comparison,
      )
      setState({ kind: 'ready', session })
      return
    }

    if (cacheOnly) {
      setState({
        kind: 'compare-prompt',
        request: { repo: identity, before: parsed.beforeRef, after: parsed.afterRef },
        detail: 'Both pinned snapshots are not cached yet, so this comparison would spend GitHub API calls. Nothing was requested automatically.',
      })
      return
    }

    setState({
      kind: 'loading',
      stage: 'meta',
      mode: 'compare',
      message: 'Pinning both revisions…',
      done: 0,
      total: 4,
      apiCalls: 0,
      downloads: 0,
    })
    const onProgress = (progress: IngestProgress) => {
      if (runToken !== runId) return
      setState({
        kind: 'loading',
        stage: progress.stage,
        mode: 'compare',
        message: progress.message,
        done: progress.done,
        total: progress.total,
        apiCalls: progress.apiCalls,
        downloads: progress.downloads,
      })
    }

    void (async () => {
      try {
        const result = await ingestPair(
          { repo: identity, before: parsed.beforeRef, after: parsed.afterRef },
          { token, onProgress, signal },
        )
        if (runToken !== runId) return
        for (const side of [result.before, result.after]) {
          const errors = validateRepositoryGraph(side.graph)
          if (errors.length > 0) {
            setState({ kind: 'error', title: 'Graph contract violation', message: `Internal inconsistency: ${errors[0]}` })
            return
          }
        }
        // Cache both pinned snapshots (quota-safe) and remember the refs, so a
        // repeat comparison of the same pair makes zero API calls.
        const beforeSave = saveGraphSnapshot(result.before.graph, result.notes, storage)
        const afterSave = saveGraphSnapshot(result.after.graph, result.notes, storage)
        writeRefCache(storage, identity, parsed.beforeRef, result.before.sha)
        writeRefCache(storage, identity, parsed.afterRef, result.after.sha)
        const comparison = makeComparison(identity, parsed.beforeRef, parsed.afterRef, result.before.graph, result.after.graph, {
          facts: result.comparison,
          counts: result.counts,
          notes: result.notes,
          reusedFromCache: false,
          identical: result.identical,
        })
        const session = sessionFor(
          `compare:${identity}@${result.before.sha.slice(0, 10)}..${result.after.sha.slice(0, 10)}`,
          result.after.graph,
          result.notes,
          beforeSave.saved && afterSave.saved,
          comparison,
        )
        if (runToken !== runId) return
        setState({ kind: 'ready', session })
        if (beforeSave.saved || afterSave.saved) { refreshRecents(); emit() }
      } catch (error) {
        if (runToken !== runId) return
        const described = describeError(error, 'compare')
        setState({ kind: 'error', title: described.title, message: described.message })
      }
    })()
  }

  const setBoundaries = (rules: GuardrailRuleSet) => {
    const state = snapshot.analysis
    if (state.kind !== 'ready' || !state.session.comparison) return
    const validated = validateRuleSet(rules, state.session.graph)
    saveBoundaryRules(storage, state.session.comparison.fullName, validated)
    const comparison: ComparisonInfo = {
      ...state.session.comparison,
      boundaries: validated,
      guardrails: evaluateGuardrails(state.session.comparison.diff, state.session.graph, validated),
      rulesNote: null,
    }
    setState({ kind: 'ready', session: { ...state.session, comparison } })
  }

  const clearRecent = (key: string) => {
    clearGraphSnapshot(key, storage)
    refreshRecents()
    emit()
  }

  const exit = () => {
    supersede()
    setState({ kind: 'idle' })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    loadDemo,
    local,
    analyze,
    loadCached,
    clearRecent,
    exit,
    compare,
    setBoundaries,
  }
}

/** A session is the synthetic demo exactly when its graph data says so. */
export function isDemoSession(session: LoadedSession | null): boolean {
  return session?.graph.repository.source === 'synthetic'
}

/** True when the two requested revisions are already fully cached locally. */
export function isComparisonCached(
  storage: StorageLike,
  request: CompareRequest,
): boolean {
  try {
    const parsed = parseRevisionPairInput(request)
    return resolveFromCache(storage, fullNameOf(parsed), parsed.beforeRef, parsed.afterRef) !== null
  } catch {
    return false
  }
}

/** Exported for tests/UI: the cache key both sides are stored under. */
export function comparisonSnapshotKey(identity: string, sha: string): string {
  return cacheKeyFor({ source: 'github', identity, revision: sha })
}

export { readSnapshotFor }
