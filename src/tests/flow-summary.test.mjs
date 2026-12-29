import { expect, it } from 'vitest'
import { summarizeFlows } from '../../scripts/flow-summary.mjs'

it('keeps skipped browser flows separate from successful and partial checks', () => {
  const flows = ['PASS', 'SKIP', 'FAIL', 'PARTIAL', 'SKIP'].map(status => ({ status }))
  expect(summarizeFlows(flows)).toEqual({ pass: 1, skip: 2, fail: 1, partial: 1 })
  expect(() => summarizeFlows([{ status: 'UNKNOWN' }])).toThrow()
})
