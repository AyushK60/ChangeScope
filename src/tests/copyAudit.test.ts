/**
 * Copy audit (M5) — the rehearsal and tour surfaces must never claim
 * prediction, probability or safety. Scans every user-visible string of the
 * rehearsal/tour copy modules and components (comments stripped: they document
 * the contract itself), plus the plain-language dictionary. Negating existing
 * disclaimers (SIZE_DISCLAIMER: "says nothing about … risk", IMPACT_DISCLAIMER:
 * "not proven breakage") are pre-M5 product copy; the audit asserts their
 * banned words occur ONLY inside their negating context.
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as rehearsalCopy from '../graph/rehearsalCopy'
import * as tourCopy from '../graph/tourCopy'
import { IMPACT_DISCLAIMER, NAVIGATION_HINT, SIZE_DISCLAIMER, TERMS } from '../graph/plainLanguage'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = join(HERE, '..')

const BANNED: RegExp[] = [
  /\bwill\s+break\b/i,
  /\bbreakage\b/i,
  /\bbreakage\s+probability\b/i,
  /\brisk(?:y|ier|iest)?\b/i,
  /\bsafe(?:ty)?\b/i,
  /\bunsafe\b/i,
  /\bscore\b/i,
]

/** Words that render to the user, collected from an ES module's exports. */
function exportedStrings(module_: Record<string, unknown>): string[] {
  const strings: string[] = []
  for (const value of Object.values(module_)) {
    if (typeof value === 'string') strings.push(value)
    else if (typeof value === 'function') strings.push(value.toString())
  }
  return strings
}

/** Component source with comments removed — only rendered string material remains. */
function sourceWithoutComments(relativePath: string): string {
  const source = readFileSync(join(SRC, relativePath), 'utf8')
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
}

function bannedHits(text: string): string[] {
  return BANNED.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source)
}

describe('banned-phrase audit: rehearsal copy', () => {
  it('no rehearsal copy string promises breakage, risk, safety or a score', () => {
    const hits = exportedStrings(rehearsalCopy)
      .flatMap((text) => bannedHits(text).map((hit) => ({ hit, text: text.slice(0, 120) })))
    expect(hits).toEqual([])
  })
})

describe('banned-phrase audit: tour copy', () => {
  it('no tour copy string promises breakage, risk, safety or a score', () => {
    const hits = exportedStrings(tourCopy)
      .flatMap((text) => bannedHits(text).map((hit) => ({ hit, text: text.slice(0, 120) })))
    expect(hits).toEqual([])
  })
})

describe('banned-phrase audit: rehearsal + tour components', () => {
  it('RehearsalPanel renders none of the banned phrases', () => {
    const hits = bannedHits(sourceWithoutComments('components/RehearsalPanel.tsx'))
    expect(hits).toEqual([])
  })

  it('TourOverlay renders none of the banned phrases', () => {
    const hits = bannedHits(sourceWithoutComments('components/TourOverlay.tsx'))
    expect(hits).toEqual([])
  })

  it('the engine view-models never fabricate prediction language', () => {
    expect(bannedHits(sourceWithoutComments('graph/rehearsal.ts'))).toEqual([])
    expect(bannedHits(sourceWithoutComments('graph/tour.ts'))).toEqual([])
  })
})

describe('banned-phrase audit: plain-language dictionary', () => {
  it('every dual-audience term is free of prediction/safety vocabulary', () => {
    for (const [key, term] of Object.entries(TERMS)) {
      expect(bannedHits(`${term.friendly} ${term.technical}`), `TERMS.${key}`).toEqual([])
    }
    expect(bannedHits(NAVIGATION_HINT)).toEqual([])
  })

  it('the disclaimers may use banned words ONLY inside their negating context', () => {
    // These are pre-M5 product sentences whose whole point is DENYING the
    // claim; assert the banned word never escapes the negation.
    expect(bannedHits(SIZE_DISCLAIMER.replace(/says nothing about quality, importance or risk/i, ''))).toEqual([])
    expect(SIZE_DISCLAIMER).toContain('says nothing about quality, importance or risk')
    expect(bannedHits(IMPACT_DISCLAIMER.replace(/not proven breakage/i, ''))).toEqual([])
    expect(IMPACT_DISCLAIMER).toContain('not proven breakage')
  })
})
