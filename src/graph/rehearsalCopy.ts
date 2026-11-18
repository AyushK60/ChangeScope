/**
 * Rehearsal UI copy — every user-visible rehearsal string lives here so the
 * banned-phrase audit (src/tests/copyAudit.test.ts) can scan one place.
 *
 * Language contract (M5): rehearsals describe STRUCTURAL CANDIDATES, never
 * predictions. The words "will break", "breakage", "risk", "safe", "unsafe"
 * and "score" must never appear in any of these strings.
 */

export const REHEARSAL_TITLE = 'Rehearse a change'
export const REHEARSAL_INTRO =
  'This marks the selected part as a hypothetical change and lists the parts whose imports reach it. It is a structural map of candidates — not a prediction of what a change will do.'
export const REHEARSAL_CHANGED_LABEL = 'Changed'
export const REHEARSAL_ADD_LABEL = 'Add a module to this change'
export const REHEARSAL_ADD_SEARCH_LABEL = 'Search for a module to add to the change'
export const REHEARSAL_REMOVE_LABEL = 'Remove from the change'
export const REHEARSAL_CLEAR_LABEL = 'Clear rehearsal'
export const REHEARSAL_CLEAR_HINT = 'Press Escape to clear the rehearsal'
export const REHEARSAL_FOCUS_ROW = 'Focus on the graph'

export const REHEARSAL_LIMITS_HEADING = 'What this rehearsal can and cannot see'
export const REHEARSAL_LIMITS_NOTE =
  'This rehearsal reads static import structure only. Dynamic imports, runtime wiring, framework conventions, unsupported languages and capped or skipped files can all hide dependents that are not shown here. Open the Coverage panel to see exactly what this graph covers.'
export const REHEARSAL_COVERAGE_LINK = 'Open Coverage'

export const REHEARSAL_NO_DEPENDENTS =
  'No static dependents found: nothing in the analyzed graph imports this part, directly or through other imports. This describes the analyzed graph only — it is never a guarantee about a change. See the limits note below.'

export const REHEARSAL_SUMMARY_ZERO = 'No candidate dependents in this graph.'
export function rehearsalSummary(total: number, hop1: number, hop2: number, hop3Plus: number): string {
  if (total === 0) return REHEARSAL_SUMMARY_ZERO
  return `Up to ${total} part${total === 1 ? ' is' : 's are'} candidates for checking: ${hop1} directly, ${hop2} at 2 hops, ${hop3Plus} at 3 or more hops.`
}

export const REHEARSAL_HOP1_HEADING = 'Import it directly'
export const REHEARSAL_HOP2_HEADING = 'Reach it through one other import'
export const REHEARSAL_HOP3_HEADING = 'Farther import chains'
export const REHEARSAL_HOP1_TECH = 'direct dependents (1 hop)'
export const REHEARSAL_HOP2_TECH = 'dependents at 2 hops'
export const REHEARSAL_HOP3_TECH = 'dependents at 3 or more hops'

export function candidatePathCount(total: number, shown: number): string {
  return total === shown
    ? `${total} shortest path${total === 1 ? '' : 's'} through imports`
    : `showing ${shown} of ${total} shortest paths`
}
export function pathsOmittedNote(total: number, shown: number): string {
  return `The path budget cut the list: ${total - shown} shortest path${total - shown === 1 ? ' was' : 's were'} omitted to keep the response bounded. Every shown path is complete and evidence-backed.`
}
export const REHEARSAL_ALL_PATHS_BUDGET_NOTE =
  'Some path lists were shortened by the path budget. Each shown path is still a complete, evidence-backed chain of real import edges.'

export const REHEARSAL_HOP_EVIDENCE_SUMMARY = 'evidence for this hop'
export const REHEARSAL_PATH_START_LABEL = 'candidate'
export const REHEARSAL_PATH_END_LABEL = 'changed part'

export const REHEARSAL_TESTS_HEADING = 'Tests connected to this change'
export const REHEARSAL_TESTS_REACHABLE_LABEL = 'Tests reachable through imports'
export const REHEARSAL_TESTS_REACHABLE_EVIDENCE = 'evidence: import edges stored in the graph'
export const REHEARSAL_TESTS_NAMING_LABEL = 'Tests matched by file naming'
export const REHEARSAL_TESTS_NAMING_EVIDENCE =
  'evidence: naming convention only (foo.test.ts / foo.spec.ts / __tests__/foo.ts / test_foo.py / foo_test.py) — no import edge backs this list'
export const REHEARSAL_TESTS_EMPTY_REACHABLE = 'No test files reach the changed part through imports in this graph.'
export const REHEARSAL_TESTS_EMPTY_NAMING = 'No test files match the changed part by naming convention in this graph.'
export const REHEARSAL_TESTS_NAMING_EXCLUSION =
  'Tests already traced through imports are not repeated in the naming list.'
export const REHEARSAL_TESTS_EXCLUDED_NOTE =
  'This mapping is static: it does not know which tests actually exercise the code at runtime, no coverage data is read, and fixtures, mocks, dynamic imports, conftest files and snapshot tests are invisible to it. Absence from these lists does not mean a change is untested.'

export function rehearsalCycleNote(peers: string[], selfLoop: boolean): string {
  if (selfLoop) return 'This part imports itself in a loop. Review the import before changing it.'
  return `This part sits in a circular import with ${peers.join(', ')}: changes can travel around the loop, so consider them together.`
}

export const REHEARSAL_TEST_CHIP = 'test file'
export const REHEARSAL_START_BUTTON = 'Rehearse a change to this part'
export const REHEARSAL_NAV_BUTTON = 'Rehearse'
export const REHEARSAL_NAV_HINT = 'Mark the focused part as a hypothetical change and list its candidate dependents'
export const REHEARSAL_CONTEXT_BUTTON = 'Rehearse a change…'
