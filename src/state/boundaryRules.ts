/**
 * User-defined boundary rules, stored per repository identity in localStorage.
 *
 * Persistence is a convenience, never a correctness requirement: stored rules
 * are re-validated against the loaded after-graph on every load, invalid data
 * is ignored with an honest note, and every storage access is quota-safe.
 */

import type { RepositoryGraph } from '../graph/types'
import {
  GuardrailRuleError,
  parseRuleSetJson,
  serializeRuleSet,
  type GuardrailRuleSet,
} from '../graph/guardrails'
import type { StorageLike } from '../ingest/cache'

export const BOUNDARY_STORAGE_PREFIX = 'changescope:boundaries:v1:'
export const EMPTY_RULESET: GuardrailRuleSet = { version: 1, boundaries: [] }

export function boundaryStorageKey(identity: string): string {
  return `${BOUNDARY_STORAGE_PREFIX}${identity}`
}

export interface LoadedBoundaries {
  rules: GuardrailRuleSet
  /** Honest note when stored data was present but unusable; null otherwise. */
  note: string | null
}

export function loadBoundaryRules(storage: StorageLike, identity: string, graph: RepositoryGraph): LoadedBoundaries {
  let raw: string | null
  try {
    raw = storage.getItem(boundaryStorageKey(identity))
  } catch {
    return { rules: EMPTY_RULESET, note: null }
  }
  if (raw == null || raw === '') return { rules: EMPTY_RULESET, note: null }
  try {
    return { rules: parseRuleSetJson(raw, graph), note: null }
  } catch (error) {
    const reason = error instanceof GuardrailRuleError ? error.message : 'stored rules could not be read'
    return { rules: EMPTY_RULESET, note: `Stored boundaries for this repository were ignored: ${reason}. The comparison itself is unaffected.` }
  }
}

/** Persist an already-validated rule set. Validation belongs to the caller. */
export function saveBoundaryRules(storage: StorageLike, identity: string, rules: GuardrailRuleSet): { saved: boolean; reason?: string } {
  try {
    storage.setItem(boundaryStorageKey(identity), serializeRuleSet(rules))
    return { saved: true }
  } catch {
    return { saved: false, reason: 'local storage refused the boundary rules; they still apply to this comparison' }
  }
}

export function clearBoundaryRules(storage: StorageLike, identity: string): void {
  try {
    storage.removeItem(boundaryStorageKey(identity))
  } catch {
    // non-critical
  }
}
