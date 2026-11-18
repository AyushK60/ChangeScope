import { describe, expect, it } from 'vitest'
import { hashForRoute, rehearseParamFromHash, routeFromHash } from '../routes'

describe('hash routing', () => {
  it('lands by default for empty, bare, and unknown hashes', () => {
    expect(routeFromHash('')).toEqual({ name: 'landing' })
    expect(routeFromHash('#')).toEqual({ name: 'landing' })
    expect(routeFromHash('#/')).toEqual({ name: 'landing' })
    expect(routeFromHash('#/unknown')).toEqual({ name: 'landing' })
  })

  it('opens the demo for #/demo (case-insensitive, query-tolerant)', () => {
    expect(routeFromHash('#/demo')).toEqual({ name: 'demo' })
    expect(routeFromHash('#demo')).toEqual({ name: 'demo' })
    expect(routeFromHash('#/Demo')).toEqual({ name: 'demo' })
    expect(routeFromHash('#/demo?x=1')).toEqual({ name: 'demo' })
  })

  it('round-trips route to hash', () => {
    expect(hashForRoute({ name: 'demo' })).toBe('#/demo')
    expect(hashForRoute({ name: 'landing' })).toBe('#/')
    expect(routeFromHash(hashForRoute({ name: 'demo' }))).toEqual({ name: 'demo' })
    expect(routeFromHash(hashForRoute({ name: 'landing' }))).toEqual({ name: 'landing' })
  })
})

describe('rehearsal deep-link parameter (M5, demo route only)', () => {
  it('parses a single encoded module id', () => {
    expect(rehearseParamFromHash('#/demo?rehearsal=ignored&rehearse=' + encodeURIComponent('apps/web/src/main.tsx'))).toEqual([
      'apps/web/src/main.tsx',
    ])
  })

  it('parses several comma-separated ids', () => {
    expect(rehearseParamFromHash('#/demo?rehearse=a.ts%2Cb.ts')).toEqual(['a.ts', 'b.ts'])
  })

  it('returns null for absent, empty, or id-less values', () => {
    expect(rehearseParamFromHash('#/demo')).toBeNull()
    expect(rehearseParamFromHash('#/demo?rehearse=')).toBeNull()
    expect(rehearseParamFromHash('#/')).toBeNull()
    expect(rehearseParamFromHash('#/demo?other=1')).toBeNull()
  })
})
