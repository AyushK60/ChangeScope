/**
 * M8 serializer tests: JSON round trip and determinism, CSV round trip
 * through a parser written in this test plus formula-injection defence, and
 * HTML that is script-free, link-free and fully escaped under hostile names.
 * A reproducibility section re-derives the reports' numbers directly from
 * the graph fixtures (not from the engines) and asserts equality.
 */

import { describe, expect, it } from 'vitest'
import { serializeReportJson } from '../report/json'
import { reportTables, tableToCsv } from '../report/csv'
import { serializeReportHtml } from '../report/html'
import { buildRehearsalReport, buildCompareReport, buildCoverageReport } from '../report/model'
import { planRehearsal } from '../graph/rehearsal'
import { buildGraphIndex } from '../graph/graphUtils'
import { diffGraphs } from '../graph/diff'
import { countStatuses, evaluateGuardrails } from '../graph/guardrails'
import { graphOf } from './fixtures/rehearsalFixture'
import type { ComparisonInfo } from '../state/analysisStore'
import type { CoverageStats, RepositoryGraph } from '../graph/types'

const FIXED_NOW = () => new Date('2026-11-21T12:34:56.000Z')

// ---- fixtures ------------------------------------------------------------------------------

const rehearsalGraph = graphOf([
  ['a.ts', 'b.ts'],
  ['b.ts', 'c.ts'],
  ['t_c.test.ts', 'c.ts'],
])
const rehearsalDoc = buildRehearsalReport(
  { graph: rehearsalGraph, plan: planRehearsal(rehearsalGraph, buildGraphIndex(rehearsalGraph), ['c.ts']) },
  { now: FIXED_NOW },
)

const HOSTILE = {
  img: '<img src=x onerror=alert(1)>.ts',
  hyperlink: '=HYPERLINK("http://x","y").ts',
  rtl: 'art\u202Ecode.ts',
  zeroWidth: 'zero\u200Bwidth.ts',
  long: `${'x'.repeat(200)}.ts`,
  emoji: 'emoji \u{1F600}.ts',
}
const hostileGraph = graphOf([
  [HOSTILE.img, 'real.ts'],
  [HOSTILE.hyperlink, 'real.ts'],
  [HOSTILE.rtl, 'real.ts'],
  [HOSTILE.zeroWidth, 'real.ts'],
  [HOSTILE.long, 'real.ts'],
  [HOSTILE.emoji, 'real.ts'],
])
const hostileDoc = buildRehearsalReport(
  { graph: hostileGraph, plan: planRehearsal(hostileGraph, buildGraphIndex(hostileGraph), ['real.ts']) },
  { now: FIXED_NOW },
)

const STATS: CoverageStats = {
  filesAnalyzedByLanguage: { typescript: 2 },
  filesSkippedByReason: { 'beyond max-files cap': 250 },
  repositoryCodeFiles: 252,
  importsAnalyzed: 5,
  externalImports: 1,
  externalImportsByReason: { 'third-party / not in repository': 1 },
  unresolved: 1,
  dynamicImports: 2,
  requireSyntaxImports: 0,
}
const statsGraph: RepositoryGraph = {
  ...graphOf([['a.ts', 'b.ts']]),
  repository: {
    source: 'github',
    identity: 'octo/demo',
    revision: '1'.repeat(40),
    analyzedAt: '2026-11-01T00:00:00.000Z',
    languages: ['typescript'],
  },
  coverage: { supportedFiles: 2, skippedFiles: 0, notes: ['cap note'], stats: STATS },
}
const coverageDoc = buildCoverageReport({ graph: statsGraph }, { now: FIXED_NOW })

const R1 = '1'.repeat(40)
const R2 = '2'.repeat(40)

function makeGraph(revision: string, blobs: Record<string, string>, edges: Array<[string, string]>): RepositoryGraph {
  const nodes = Object.entries(blobs).map(([id, blob]) => ({
    id,
    path: id,
    language: 'typescript' as const,
    groupId: 'src',
    kind: 'module' as const,
    blobSha: blob,
  }))
  const edgeRows = edges.map(([from, to]) => ({
    id: `dep:${from}=>${to}:import`,
    source: from,
    target: to,
    relationType: 'import' as const,
    evidence: [{ file: from, line: 1, origin: 'test-fixture' }],
  }))
  return {
    schemaVersion: '0.1',
    repository: { source: 'github', identity: 'octo/demo', revision, analyzedAt: '2026-11-01T00:00:00.000Z', languages: ['typescript'] },
    nodes,
    edges: edgeRows,
    groups: [{ id: 'src', label: 'src', parentId: null, method: 'directory', nodeIds: nodes.map((n) => n.id) }],
    unresolved: [],
    coverage: { supportedFiles: nodes.length, skippedFiles: 0, notes: [] },
  }
}

const beforeGraph = makeGraph(R1, { 'src/a.ts': 'A1', 'src/b.ts': 'B1', 'src/keep.ts': 'K1' }, [
  ['src/a.ts', 'src/b.ts'],
  ['src/keep.ts', 'src/a.ts'],
])
const afterGraph = makeGraph(R2, { 'src/a.ts': 'A2', 'src/c.ts': 'C2', 'src/keep.ts': 'K1' }, [
  ['src/a.ts', 'src/c.ts'],
  ['src/keep.ts', 'src/a.ts'],
])
const RULES = { version: 1 as const, boundaries: [{ id: 'no-test-imports', kind: 'path' as const, from: 'src', notImport: 'tests' }] }
const diff = diffGraphs(beforeGraph, afterGraph)
const comparison: ComparisonInfo = {
  fullName: 'octo/demo',
  beforeRef: 'v1.0.0',
  afterRef: 'v2.0.0',
  beforeSha: R1,
  afterSha: R2,
  beforeGraph,
  diff,
  guardrails: evaluateGuardrails(diff, afterGraph, RULES),
  boundaries: RULES,
  meta: { facts: null, counts: null, notes: [], reusedFromCache: true, identical: false },
  rulesNote: null,
}
const compareDoc = buildCompareReport({ comparison, graph: afterGraph }, { now: FIXED_NOW, cached: true })

// ---- CSV helpers ---------------------------------------------------------------------------

/** Minimal RFC 4180 parser (quotes, doubled quotes, CRLF) for round-trip checks. */
function parseCsv(text: string): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
    } else if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      record.push(field)
      field = ''
    } else if (char === '\r') {
      if (text[i + 1] === '\n') i += 1
      record.push(field)
      records.push(record)
      record = []
      field = ''
    } else {
      field += char
    }
  }
  if (field !== '' || record.length > 0) {
    record.push(field)
    records.push(record)
  }
  return records
}

/** The same defence the serializer applies, for building expectations. */
function neutralise(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

// ---- JSON ----------------------------------------------------------------------------------

describe('M8 JSON serializer', () => {
  it('round trips to a deep-equal document and carries schemaVersion', () => {
    for (const doc of [rehearsalDoc, compareDoc, coverageDoc]) {
      const parsed = JSON.parse(serializeReportJson(doc))
      expect(parsed).toEqual(doc)
      expect(parsed.schemaVersion).toBe('1')
    }
  })

  it('is deterministic and keeps hostile strings as plain JSON text', () => {
    expect(serializeReportJson(hostileDoc)).toBe(serializeReportJson(hostileDoc))
    expect(serializeReportJson(hostileDoc)).toContain(HOSTILE.img)
  })
})

// ---- CSV -----------------------------------------------------------------------------------

describe('M8 CSV serializer', () => {
  it('emits the documented tables per report kind', () => {
    expect(reportTables(rehearsalDoc).map((table) => table.name)).toEqual(['dependents', 'evidence', 'tests'])
    expect(reportTables(compareDoc).map((table) => table.name)).toEqual(['changes', 'guardrails'])
    expect(reportTables(coverageDoc).map((table) => table.name)).toEqual(['coverage'])
  })

  it('round trips through an RFC 4180 parser (quoting, commas, quotes, newlines)', () => {
    const messy: string[][] = [
      ['plain', 'with,comma', 'with"quote', 'with\nnewline', ''],
      [HOSTILE.img, HOSTILE.hyperlink, HOSTILE.rtl, HOSTILE.emoji, 'ok.ts'],
    ]
    const table = { name: 't', title: 'T', header: ['a', 'b', 'c', 'd', 'e'], rows: messy }
    const parsed = parseCsv(tableToCsv(table))
    expect(parsed[0]).toEqual(table.header)
    expect(parsed.slice(1)).toEqual(messy.map((row) => row.map(neutralise)))
  })

  it('neutralises cells beginning with = + - @ tab or CR', () => {
    const table = { name: 't', title: 'T', header: ['a'], rows: [['=x'], ['+y'], ['@z'], ['\tw'], ['\rv'], ['ok.ts']] }
    const parsed = parseCsv(tableToCsv(table))
    expect(parsed.slice(1).map((row) => row[0])).toEqual(["'=x", "'+y", "'@z", "'\tw", "'\rv", 'ok.ts'])
  })

  it('uses CRLF separators without a trailing one, and the BOM stays optional', () => {
    const csv = tableToCsv(reportTables(rehearsalDoc)[0])
    expect(csv).toContain('\r\n')
    expect(csv).not.toMatch(/[^\r]\n/)
    expect(csv.endsWith('\r\n')).toBe(false)
    expect(tableToCsv(reportTables(rehearsalDoc)[0]).startsWith('\uFEFF')).toBe(false)
    expect(tableToCsv(reportTables(rehearsalDoc)[0], { bom: true }).startsWith('\uFEFF')).toBe(true)
  })

  it('neutralises hostile file names inside evidence and dependents tables', () => {
    const tables = reportTables(hostileDoc).filter((table) => table.name === 'dependents' || table.name === 'evidence')
    for (const table of tables) {
      const parsed = parseCsv(tableToCsv(table))
      const flat = parsed.flat()
      expect(flat).toContain(`'${HOSTILE.hyperlink}`)
      expect(flat).toContain(HOSTILE.img)
    }
  })
})

// ---- HTML ----------------------------------------------------------------------------------

describe('M8 HTML serializer', () => {
  it('is a self-contained, script-free, link-free document', () => {
    const html = serializeReportHtml(rehearsalDoc)
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<title>Change rehearsal report — test/rehearsal-fixture</title>')
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i)
    expect(html).not.toMatch(/<(a|img|link|iframe|source|video|audio|object|embed)\b/i)
    expect(html).not.toContain('href=')
    expect(html).toContain('id="provenance"')
    expect(html).toContain('@page')
    expect(html).toContain('break-inside: avoid')
    expect(html).toContain('Generated locally in the browser')
  })

  it('renders semantic sections per report kind', () => {
    const rehearsal = serializeReportHtml(rehearsalDoc)
    expect(rehearsal).toContain('Candidate dependents')
    expect(rehearsal).toContain('Import evidence (shown paths)')
    expect(rehearsal).toContain('Tests matched by file naming')
    const compare = serializeReportHtml(compareDoc)
    expect(compare).toContain('Revisions')
    expect(compare).toContain('Guardrail rules')
    expect(compare).toMatch(/PASS|FAIL/)
    expect(compare).toContain('A imports B')
    const coverage = serializeReportHtml(coverageDoc)
    expect(coverage).toContain('Coverage record')
    expect(coverage).toContain('2 of 252 code files')
  })

  it('escapes every hostile name and never emits it as markup', () => {
    const html = serializeReportHtml(hostileDoc)
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.ts')
    expect(html).toContain('=HYPERLINK(&quot;http://x&quot;,&quot;y&quot;).ts')
    expect(html).toContain(HOSTILE.rtl)
    expect(html).toContain(HOSTILE.long)
    expect(html).toContain(HOSTILE.emoji)
  })
})

// ---- reproducibility -----------------------------------------------------------------------

describe('M8 report numbers re-derive from the graph', () => {
  it('rehearsal hop counts and evidence row count re-derive from stored edges', () => {
    // Independent reverse BFS over the raw edge list: dependents of X are the
    // SOURCES of edges whose target is X (edge A -> B means A imports B).
    const changed = new Set(['c.ts'])
    const dist = new Map<string, number>()
    for (const id of changed) dist.set(id, 0)
    let frontier = ['c.ts']
    while (frontier.length > 0) {
      const next: string[] = []
      for (const current of frontier) {
        for (const edge of rehearsalGraph.edges) {
          if (edge.target === current && !dist.has(edge.source)) {
            dist.set(edge.source, (dist.get(current) as number) + 1)
            next.push(edge.source)
          }
        }
      }
      frontier = next
    }
    const hopCounts = { 1: 0, 2: 0 }
    for (const distance of dist.values()) {
      if (distance === 1) hopCounts[1] += 1
      if (distance === 2) hopCounts[2] += 1
    }
    expect(rehearsalDoc.body.hopBuckets.hop1).toHaveLength(hopCounts[1])
    expect(rehearsalDoc.body.hopBuckets.hop2).toHaveLength(hopCounts[2])

    // Every fixture edge carries exactly one evidence entry, so the evidence
    // row count must equal (shortest paths) x (hops per path), summed.
    for (const edge of rehearsalGraph.edges) expect(edge.evidence).toHaveLength(1)
    const shortestPaths = (id: string): number => {
      if (changed.has(id)) return 1
      let total = 0
      for (const edge of rehearsalGraph.edges) {
        if (edge.source === id && dist.get(edge.target) === (dist.get(id) as number) - 1) total += shortestPaths(edge.target)
      }
      return total
    }
    let expectedEvidence = 0
    for (const [id, distance] of dist) {
      if (changed.has(id)) continue
      expectedEvidence += shortestPaths(id) * distance
    }
    expect(rehearsalDoc.body.evidence).toHaveLength(expectedEvidence)
  })

  it('compare counts re-derive from the two graphs', () => {
    const beforeIds = new Set(beforeGraph.nodes.map((node) => node.id))
    const afterIds = new Set(afterGraph.nodes.map((node) => node.id))
    const added = [...afterIds].filter((id) => !beforeIds.has(id)).length
    const removed = [...beforeIds].filter((id) => !afterIds.has(id)).length
    const modified = [...afterIds].filter((id) => {
      const beforeNode = beforeGraph.nodes.find((node) => node.id === id)
      const afterNode = afterGraph.nodes.find((node) => node.id === id)
      return Boolean(beforeNode?.blobSha && afterNode?.blobSha && beforeNode.blobSha !== afterNode.blobSha)
    }).length
    const edgeKey = (edge: { source: string; target: string; relationType: string }): string => `${edge.source}\u0000${edge.target}\u0000${edge.relationType}`
    const beforeKeys = new Set(beforeGraph.edges.map(edgeKey))
    const afterKeys = new Set(afterGraph.edges.map(edgeKey))
    const importsAdded = [...afterKeys].filter((key) => !beforeKeys.has(key)).length
    const importsRemoved = [...beforeKeys].filter((key) => !afterKeys.has(key)).length
    expect(compareDoc.body.counts).toEqual({
      modulesAdded: added,
      modulesRemoved: removed,
      modulesModified: modified,
      importsAdded,
      importsRemoved,
      unresolvedAdded: afterGraph.unresolved.length,
      unresolvedRemoved: beforeGraph.unresolved.length,
      cyclesIntroduced: 0,
      cyclesBroken: 0,
    })
    // Guardrail tallies in the CSV match the engine's own status counter.
    const tally = { pass: 0, fail: 0, notApplicable: 0 }
    const [guardrailsTable] = reportTables(compareDoc).filter((table) => table.name === 'guardrails')
    const statusColumn = guardrailsTable.header.indexOf('status')
    for (const row of guardrailsTable.rows) {
      const status = row[statusColumn]
      if (status === 'pass') tally.pass += 1
      else if (status === 'fail') tally.fail += 1
      else tally.notApplicable += 1
    }
    expect(tally).toEqual(countStatuses(comparison.guardrails))
  })

  it('coverage rows re-derive from the stored coverage record', () => {
    const [table] = reportTables(coverageDoc)
    const rows = new Map(table.rows.map((row) => [row[0], row[1]]))
    expect(rows.get('Files analyzed')).toBe(String(statsGraph.coverage.supportedFiles))
    expect(rows.get('Code files in the repository tree')).toBe(String(STATS.repositoryCodeFiles))
    expect(rows.get('Unresolved relations')).toBe(String(STATS.unresolved))
    expect(rows.get('Dynamic import() / importlib calls')).toBe(String(STATS.dynamicImports))
  })
})
