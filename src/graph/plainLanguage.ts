/**
 * Plain-language explanations alongside precise terminology.
 *
 * Two audiences: managers who need to understand what connects to what, and
 * developers who want exact graph vocabulary. Friendly phrasing never claims
 * that counts or cycles imply quality, importance, vulnerability or certain
 * failure — impact is always framed as "potential" and "candidates".
 */

export interface Term {
  friendly: string
  technical: string
}

export const TERMS = {
  module: {
    friendly: 'part of the application',
    technical: 'module (source file)',
  },
  group: {
    friendly: 'area of the application',
    technical: 'module group',
  },
  connection: {
    friendly: 'connection',
    technical: 'import edge',
  },
  dependencies: {
    friendly: 'parts it uses',
    technical: 'dependencies (outgoing imports)',
  },
  dependents: {
    friendly: 'parts that rely on it',
    technical: 'dependents (incoming importers)',
  },
  impact: {
    friendly: 'parts that may need checking if this changes',
    technical: 'candidate impact (reverse-reachable dependents)',
  },
  cycle: {
    friendly: 'parts that depend on one another in a loop',
    technical: 'dependency cycle (strongly connected)',
  },  fanIn: {
    friendly: 'most relied-upon parts',
    technical: 'highest fan-in (most direct importers)',
  },
  unresolved: {
    friendly: 'connections we could not trace',
    technical: 'unresolved imports',
  },
} as const satisfies Record<string, Term>

export type TermKey = keyof typeof TERMS

/** Grammatically correct module count: "1 part of the application" / "6 parts of the application". */
export function moduleCount(n: number): string {
  return `${n} ${n === 1 ? 'part' : 'parts'} of the application`
}

/** Guidance shown to first-time viewers; kept truthful and non-technical. */
export const NAVIGATION_HINT =
  'Click any colored area to explore it. Click a part to see what it uses and what relies on it. Press / to search, Esc to go back.'

/** Disclaimers that must stay visible wherever sizes or impact are shown. */
export const SIZE_DISCLAIMER =
  'Bigger dots simply mean more connections. This is a size measure — it says nothing about quality, importance or risk.'
export const IMPACT_DISCLAIMER =
  'Impact lists potential parts to check, not proven breakage.'
