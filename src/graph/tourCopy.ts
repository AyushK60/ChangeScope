/**
 * Guided tour copy — every user-visible tour string lives here so the
 * banned-phrase audit (src/tests/copyAudit.test.ts) can scan one place.
 * Sentences are templates filled with real graph numbers only.
 */

export const TOUR_TITLE = 'Guided tour'

/** localStorage key for the one-time hint dismissal (quota-safe, try/catch). */
export const TOUR_HINT_STORAGE_KEY = 'changescope:tour-hint:v1'
export const TOUR_HINT_TEXT = 'First time here? Take a short tour of this graph — six steps, built from the data on screen.'
export const TOUR_HINT_START = 'Take the tour'
export const TOUR_HINT_DISMISS = 'Dismiss the tour hint'
export const TOUR_START_BUTTON = 'Take the tour'
export const TOUR_BACK = 'Back'
export const TOUR_NEXT = 'Next'
export const TOUR_FINISH = 'Finish'
export const TOUR_SKIP = 'Skip tour'
export const TOUR_CLOSE = 'Close tour'
export const TOUR_STEP_OF = (step: number, total: number): string => `Step ${step} of ${total}`
export const TOUR_NUMBERS_NOTE = 'Every number in this tour is computed from the analyzed graph on screen.'
export const TOUR_SYNTHETIC_NOTE = 'This tour walks the SYNTHETIC DEMO graph — a hand-built fixture, not a real repository.'

export const TOUR_GLANCE_TITLE = 'The repository at a glance'
export function tourGlanceBody(identity: string, modules: number, imports: number, groups: number, languages: string[]): string[] {
  return [
    `${identity}: ${modules} part${modules === 1 ? '' : 's'} of the application, ${imports} import connection${imports === 1 ? '' : 's'} across ${groups} area${groups === 1 ? '' : 's'}.`,
    `Languages in this graph: ${languages.join(', ')}.`,
  ]
}
export function tourCoverageCaveat(truncated: boolean, analyzed: number | null, total: number | null, unrecorded: boolean, synthetic: boolean): string[] {
  if (synthetic) return ['This is the SYNTHETIC DEMO: a hand-built fixture. Its Coverage panel labels the data instead of measuring it.']
  if (unrecorded) return ['Coverage figures were not recorded for this analysis (an older snapshot); the Coverage panel states this rather than inventing numbers.']
  if (truncated && analyzed !== null && total !== null) {
    return [`Only ${analyzed} of ${total} repository code files were analyzed — modules beyond the analysis cap are not in this graph, and their connections are invisible.`]
  }
  return ['The whole repository fit inside the analysis caps; the Coverage panel records what was analyzed and what was skipped.']
}

export const TOUR_HUB_TITLE = 'The most imported part'
export function tourHubBody(label: string, inDegree: number): string[] {
  return [
    `${label} is imported directly by ${inDegree} other part${inDegree === 1 ? '' : 's'} — the most imported module in this graph.`,
    'A high import count is a structural observation. It says nothing about quality or importance.',
  ]
}

export const TOUR_IMPORTER_TITLE = 'The widest importer'
export function tourImporterBody(label: string, outDegree: number): string[] {
  return [
    `${label} imports ${outDegree} other part${outDegree === 1 ? '' : 's'} directly — more than anything else in this graph.`,
    'Click any part to see exactly what it uses and what relies on it, with the import statements as evidence.',
  ]
}

export const TOUR_CYCLE_TITLE = 'Circular imports'
export function tourCycleBody(labels: string[], members: number): string[] {
  return [
    `${members} part${members === 1 ? '' : 's'} import one another in a loop: ${labels.join(' → ')} and back.`,
    'Circular imports are a structural pattern, not a defect — but changes inside the loop can reach every member.',
  ]
}

export const TOUR_REHEARSAL_TITLE = 'Rehearse a change'
export function tourRehearsalBody(label: string, candidates: number): string[] {
  return [
    `Rehearsal preview: if ${label} changed, up to ${candidates} part${candidates === 1 ? '' : 's'} would be candidates for checking — they import it directly or through other imports.`,
    'Candidates are a structural map, not a prediction. Dynamic imports, runtime wiring and capped files can hide more of them.',
  ]
}

export const TOUR_NEXT_TITLE = 'Where to look next'
export const TOUR_NEXT_BODY = [
  'Search with the box above (press /), click any area or part to explore it, open a part and press “Rehearse a change to this part”, and open Coverage for the honest analysis limits.',
  'The Escape key always steps back; the details section below the graph carries the full statistics.',
] as const
