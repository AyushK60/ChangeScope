import { describe, expect, it } from 'vitest'
import { hashForRoute, routeFromHash } from '../routes'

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
