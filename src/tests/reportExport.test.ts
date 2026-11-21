/**
 * M8 export-control unit tests: the file-name slug logic (pure, DOM-free).
 * Component behaviour (menu, focus, downloads) is verified in the browser by
 * scripts/e2e-m8.mjs; vitest runs in a Node environment without a DOM.
 */

import { describe, expect, it } from 'vitest'
import { MAX_FILE_SLUG_LENGTH, reportFileName, sanitizeSlug } from '../report/fileName'
import type { ReportDocument } from '../report/model'

function fakeDoc(identity: string, kind: ReportDocument['kind'], generatedAt: string): ReportDocument {
  return {
    schemaVersion: '1',
    kind,
    title: 't',
    provenance: {
      tool: { name: 'ChangeScope', version: '0.0.0' },
      generatedAt,
      source: { identity, ref: null, revision: null },
      dataOrigin: 'demo',
      dataOriginLabel: 'SYNTHETIC DEMO',
      coverage: {
        repositoryCodeFiles: null,
        filesAnalyzed: 1,
        filesSkippedByReason: null,
        capped: null,
        unresolvedImports: null,
        dynamicImports: null,
        graphNotes: [],
      },
    },
    caveats: [],
    reproduce: { howTo: 'h', graphSchemaVersion: '0.1', identity, revision: null, analyzedAt: '2026-01-01T00:00:00.000Z' },
    body: {
      kind: 'coverage',
      rows: [],
      truncation: null,
      languages: [],
      stats: null,
      notes: [],
    },
  }
}

describe('M8 file-name sanitising', () => {
  it('keeps safe characters and maps separators to dashes', () => {
    expect(sanitizeSlug('octo/demo')).toBe('octo-demo')
    expect(sanitizeSlug('v1.0.0-beta')).toBe('v1.0.0-beta')
    expect(sanitizeSlug('path\\sep')).toBe('path-sep')
  })

  it('strips control characters, RTL overrides and zero-width characters', () => {
    expect(sanitizeSlug('bad\u0000\u0001\u007fname')).toBe('badname')
    expect(sanitizeSlug('art\u202Ecode')).toBe('art-code')
    expect(sanitizeSlug('zero\u200Bwidth')).toBe('zero-width')
    // Tab and newline are control characters: removed outright, not dashed.
    expect(sanitizeSlug('tab\tname')).toBe('tabname')
    expect(sanitizeSlug('new\nline')).toBe('newline')
    expect(sanitizeSlug('')).toBe('')
  })

  it('reduces hostile markup, emoji and 200-char names to safe slugs', () => {
    expect(sanitizeSlug('<img src=x onerror=alert(1)>.ts')).toBe('img-src-x-onerror-alert-1-.ts')
    expect(sanitizeSlug('=HYPERLINK("http://x","y").ts')).toBe('HYPERLINK-http-x-y-.ts')
    expect(sanitizeSlug('emoji \u{1F600}.ts')).toBe('emoji-.ts')
    const long = `${'x'.repeat(200)}.ts`
    expect(sanitizeSlug(long)).toBe(`${'x'.repeat(200)}.ts`)
  })

  it('caps the full slug and never returns an empty stem', () => {
    const doc = fakeDoc(`${'y'.repeat(200)}`, 'coverage', '2026-11-21T12:34:56.000Z')
    const name = reportFileName(doc, 'json')
    expect(name.length).toBe(MAX_FILE_SLUG_LENGTH + '.json'.length)
    expect(name.endsWith('.json')).toBe(true)
    expect(name.startsWith('yyy')).toBe(true)
    // An identity that sanitises away entirely leaves kind + date.
    const blank = reportFileName(fakeDoc('<<<>>>', 'rehearsal', '2026-11-21T00:00:00.000Z'), 'csv')
    expect(blank).toBe('rehearsal-2026-11-21.csv')
  })

  it('derives identity-kind-date, leads with refs and trails with CSV table names', () => {
    const doc = fakeDoc('octo/demo', 'rehearsal', '2026-11-21T12:34:56.000Z')
    expect(reportFileName(doc, 'json')).toBe('octo-demo-rehearsal-2026-11-21.json')
    expect(reportFileName(doc, 'json', ['v1.0.0', 'v2.0.0'])).toBe('octo-demo-v1.0.0-v2.0.0-rehearsal-2026-11-21.json')
    expect(reportFileName(doc, 'csv', ['v1.0.0', 'v2.0.0'], ['guardrails'])).toBe(
      'octo-demo-v1.0.0-v2.0.0-rehearsal-2026-11-21-guardrails.csv',
    )
  })
})
