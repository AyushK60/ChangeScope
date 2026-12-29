import type { LocalRequest } from '../ingest/local/run'
/**
 * React binding for the analysis session store (src/state/analysisStore.ts).
 * All session logic — provenance, run tokens, error mapping, honest keys,
 * comparison caching — lives in the store so it is testable headlessly; this
 * hook only subscribes.
 */

import { useMemo, useSyncExternalStore } from 'react'
import {
  createAnalysisStore,
  isDemoSession,
  type AnalysisState,
  type CompareRequest,
  type ComparisonInfo,
  type GraphProvenance,
  type LoadedSession,
} from './analysisStore'
import type { GuardrailRuleSet } from '../graph/guardrails'
import { safeLocalStorage, type Snapshot } from '../ingest/cache'

export { DEFAULT_ERROR_TITLE, isComparisonCached } from './analysisStore'
export type { AnalysisState, CompareRequest, ComparisonInfo, GraphProvenance, LoadedSession }

export interface AnalysisApi {
  analysis: AnalysisState
  session: LoadedSession | null
  isDemo: boolean
  /** Load the clearly-labeled synthetic fixture (no network). */
  local: (request:LocalRequest, exclusions:string)=>void
  loadDemo: () => void
  /** Analyze a public GitHub repository URL. */
  analyze: import('./analysisStore').AnalysisStore['analyze']
  /** Open one of the cached recent analyses. */
  loadCached: (key: string) => void
  clearRecent: (key: string) => void
  /** Recent analyses metadata for the landing page. */
  recents: Snapshot[]
  /** Detach the current graph (explorer back to landing). */
  exit: () => void
  /** Compare two pinned revisions; cacheOnly never spends API calls. */
  compare: (request: CompareRequest, options?: { token?: string | null; cacheOnly?: boolean }) => void
  /** Apply and persist boundary rules to the active comparison. */
  setBoundaries: (rules: GuardrailRuleSet) => void
}

export function useAnalysisSession(): AnalysisApi {
  const store = useMemo(() => createAnalysisStore({ storage: safeLocalStorage() }), [])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const analysis = snapshot.analysis
  const session = analysis.kind === 'ready' ? analysis.session : null
  return useMemo(() => ({
    analysis,
    session,
    // Derived from the graph's own data, never from a session-key string
    // comparison — a real session can never be mistaken for the demo.
    isDemo: isDemoSession(session),
    local: store.local,
    loadDemo: store.loadDemo,
    analyze: store.analyze,
    loadCached: store.loadCached,
    clearRecent: store.clearRecent,
    recents: snapshot.recents,
    exit: store.exit,
    compare: store.compare,
    setBoundaries: store.setBoundaries,
  }), [analysis, session, snapshot.recents, store])
}
