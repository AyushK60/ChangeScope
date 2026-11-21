/**
 * M8 report model tests. The builders are pure, so fixtures reuse the shared
 * graph builders and a fixed clock makes every document deterministic. Each
 * expected number was written from the fixture edges BEFORE running the
 * builders. Also re-checks the banned-phrase contract for every generated
 * string (the milestone adds "health", "grade" and "impact guarantee" to the
 * M5/M6 audit vocabulary).
 */

import { describe, expect, it } from 'vitest'
import modelSource from '../report/model.ts?raw'
import jsonSource from '../report/json.ts?raw'
import csvSource from '../report/csv.ts?raw'
import htmlSource from '../report/html.ts?raw'
import fileNameSource from '../report/fileName.ts?raw'
import exportMenuSource from '../components/ExportMenu.tsx?raw'
import packageJson from '../../package.json'
import {
  buildCompareReport,
  buildCoverageReport,
  buildRehearsalReport,
  REPORT_TOOL_VERSION,
} from '../report/model'
import { planRehearsal } from '../graph/rehearsal'
import { REHEARSAL_TESTS_EXCLUDED_NOTE } from '../graph/rehearsalCopy'
import { buildGraphIndex } from '../graph/graphUtils'
import { diffGraphs } from '../graph/diff'
import { evaluateGuardrails } from '../graph/guardrails'
import { coverageModel } from '../graph/coverage'
import { graphOf } from './fixtures/rehearsalFixture'
import type { ComparisonInfo } from '../state/analysisStore'
import type { GuardrailRuleSet, GuardrailStatus } from '../graph/guardrails'
import type { CoverageStats, RepositoryGraph, UnresolvedRelation } from '../graph/types'

const BANNED: RegExp[] = [
  /\bwill\s+break\b/i,
  /\bbreakage\b/i,
  /\bbreakage\s+probability\b/i,
  /\brisk(?:y|ier|iest)?\b/i,
  /\bsafe(?:ty)?\b/i,
  /\bunsafe\b/i,
  /\bscore\b/i,
  // Milestone M8 additions to the audit vocabulary:
  /\bhealth\b/i,
  /\bgrade\b/i,
  /impact guarantee/i,
]

function bannedHits(text: string): string[] {
  return BANNED.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source)
}

function sourceWithoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ')
}

const FIXED_NOW = () => new Date('2026-11-21T12:34:56.000Z')
const FIXED_AT = FIXED_NOW().toISOString()

// ---- fixtures ------------------------------------------------------------------------------

const rehearsalGraph = graphOf(
  [
    ['a.ts', 'b.ts'],
    ['b.ts', 'c.ts'],
    ['t_c.test.ts', 'c.ts'],
  ],
  { 't_c.test.ts': 'test', 'c.spec.ts': 'test' },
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

const R1 = '1'.repeat(40)
const R2 = '2'.repeat(40)

interface NodeSpec { id: string; blob?: string }

function makeCompareGraph(opts: {
  identity?: string
  revision?: string
  nodes: NodeSpec[]
  edges: Array<[string, string]>
  unresolved?: UnresolvedRelation[]
}): RepositoryGraph {
  const nodes = opts.nodes.map((node) => ({
    id: node.id,
    path: node.id,
    language: 'typescript' as const,
    groupId: 'src',
    kind: 'module' as const,
    ...(node.blob ? { blobSha: node.blob } : {}),
  }))
  const edges = opts.edges.map(([from, to]) => ({
    id: `dep:${from}=>${to}:import`,
    source: from,
    target: to,
    relationType: 'import' as const,
    evidence: [{ file: from, line: 1, origin: 'test-fixture' }],
  }))
  return {
    schemaVersion: '0.1',
    repository: {
      source: 'github',
      identity: opts.identity ?? 'octo/demo',
      revision: opts.revision ?? R1,
      analyzedAt: '2026-11-01T00:00:00.000Z',
      languages: ['typescript'],
    },
    nodes,
    edges,
    groups: [{ id: 'src', label: 'src', parentId: null, method: 'directory', nodeIds: nodes.map((n) => n.id) }],
    unresolved: opts.unresolved ?? [],
    coverage: { supportedFiles: nodes.length, skippedFiles: 0, notes: [] },
  }
}

const beforeGraph = makeCompareGraph({
  revision: R1,
  nodes: [{ id: 'src/a.ts', blob: 'blob-a1' }, { id: 'src/b.ts', blob: 'blob-b1' }, { id: 'src/keep.ts', blob: 'blob-k1' }],
  edges: [['src/a.ts', 'src/b.ts'], ['src/keep.ts', 'src/a.ts']],
})
const afterGraph = makeCompareGraph({
  revision: R2,
  nodes: [{ id: 'src/a.ts', blob: 'blob-a2' }, { id: 'src/c.ts', blob: 'blob-c2' }, { id: 'src/keep.ts', blob: 'blob-k1' }],
  edges: [['src/a.ts', 'src/c.ts'], ['src/keep.ts', 'src/a.ts']],
  unresolved: [{ file: 'src/a.ts', specifier: 'missing-pkg', reason: 'external-package' }],
})

const RULES: GuardrailRuleSet = {
  version: 1,
  boundaries: [{ id: 'no-test-imports', kind: 'path', from: 'src', notImport: 'tests' }],
}

const comparison: ComparisonInfo = {
  fullName: 'octo/demo',
  beforeRef: 'v1.0.0',
  afterRef: 'v2.0.0',
  beforeSha: R1,
  afterSha: R2,
  beforeGraph,
  diff: diffGraphs(beforeGraph, afterGraph),
  guardrails: evaluateGuardrails(diffGraphs(beforeGraph, afterGraph), afterGraph, RULES),
  boundaries: RULES,
  meta: {
    facts: null,
    counts: null,
    notes: ['Both pinned snapshots were already cached locally; this comparison made zero API calls.'],
    reusedFromCache: true,
    identical: false,
  },
  rulesNote: null,
}

const rehearsalDoc = buildRehearsalReport(
  { graph: rehearsalGraph, plan: planRehearsal(rehearsalGraph, buildGraphIndex(rehearsalGraph), ['c.ts']) },
  { now: FIXED_NOW },
)
const compareDoc = buildCompareReport({ comparison, graph: afterGraph }, { now: FIXED_NOW, cached: true })
const coverageDoc = buildCoverageReport({ graph: statsGraph }, { now: FIXED_NOW, ref: 'main' })

// ---- rehearsal report ----------------------------------------------------------------------

describe('M8 rehearsal report', () => {
  it('lifts candidates, hop buckets and evidence rows from the plan', () => {
    expect(rehearsalDoc.kind).toBe('rehearsal')
    expect(rehearsalDoc.body.kind).toBe('rehearsal')
    expect(rehearsalDoc.body.candidates).toHaveLength(3)
    expect(rehearsalDoc.body.hopBuckets.hop1.map((c) => c.id)).toEqual(['b.ts', 't_c.test.ts'])
    expect(rehearsalDoc.body.hopBuckets.hop2.map((c) => c.id)).toEqual(['a.ts'])
    expect(rehearsalDoc.body.hopBuckets.hop3Plus).toEqual([])
    // a.ts -> b.ts -> c.ts contributes 2 hops of evidence; b.ts and t_c.test.ts one each.
    expect(rehearsalDoc.body.evidence).toHaveLength(4)
    const aEvidence = rehearsalDoc.body.evidence.filter((row) => row.candidateId === 'a.ts')
    expect(aEvidence.map((row) => [row.hop, row.file, row.from, row.to])).toEqual([
      [1, 'a.ts', 'a.ts', 'b.ts'],
      [2, 'b.ts', 'b.ts', 'c.ts'],
    ])
    expect(aEvidence[0]?.line).toBe(3)
    expect(aEvidence[0]?.origin).toBe('test-fixture')
  })

  it('splits tests into import-reachable vs naming-only with the caveat carried', () => {
    expect(rehearsalDoc.body.testsReachableThroughImports).toEqual([
      { id: 't_c.test.ts', path: 't_c.test.ts', viaImportChain: true, hops: 1 },
    ])
    expect(rehearsalDoc.body.testsMatchedByName).toEqual([
      { id: 'c.spec.ts', path: 'c.spec.ts', viaImportChain: false, hops: null },
    ])
    expect(rehearsalDoc.caveats).toContain(REHEARSAL_TESTS_EXCLUDED_NOTE)
  })

  it('records the exact reproduce inputs and budget', () => {
    expect(rehearsalDoc.reproduce.moduleIds).toEqual(['c.ts'])
    expect(rehearsalDoc.reproduce.budget).toEqual({ maxPaths: 12, maxDepth: 8 })
    expect(rehearsalDoc.body.budget).toEqual({ maxPaths: 12, maxDepth: 8 })
    expect(rehearsalDoc.reproduce.identity).toBe('test/rehearsal-fixture')
    expect(rehearsalDoc.reproduce.analyzedAt).toBe('2026-11-19T00:00:00.000Z')
  })

  it('labels demo data synthetic and uses the chip wording for data origin', () => {
    expect(rehearsalDoc.provenance.dataOrigin).toBe('demo')
    expect(rehearsalDoc.provenance.dataOriginLabel).toBe('SYNTHETIC DEMO')
    expect(rehearsalDoc.caveats[0]).toMatch(/^SYNTHETIC DEMO —/)
  })
})

// ---- provenance ----------------------------------------------------------------------------

describe('M8 report provenance', () => {
  it('takes the tool version from package.json (no drift)', () => {
    expect(REPORT_TOOL_VERSION).toBe(packageJson.version)
    expect(rehearsalDoc.provenance.tool).toEqual({ name: 'ChangeScope', version: packageJson.version })
  })

  it('uses the fixed clock for generatedAt', () => {
    expect(rehearsalDoc.provenance.generatedAt).toBe(FIXED_AT)
    expect(compareDoc.provenance.generatedAt).toBe(FIXED_AT)
  })

  it('reads the coverage statement straight off the stored record', () => {
    const statement = coverageDoc.provenance.coverage
    expect(statement.repositoryCodeFiles).toBe(252)
    expect(statement.filesAnalyzed).toBe(2)
    expect(statement.filesSkippedByReason).toEqual([{ reason: 'beyond max-files cap', count: 250 }])
    expect(statement.capped).toBe(true)
    expect(statement.unresolvedImports).toBe(1)
    expect(statement.dynamicImports).toBe(2)
    expect(statement.graphNotes).toEqual(['cap note'])
  })

  it('carries nulls (never zeros) when the structured record is missing', () => {
    const doc = buildCoverageReport({ graph: graphOf([['a.ts', 'b.ts']]) }, { now: FIXED_NOW })
    expect(doc.provenance.coverage.repositoryCodeFiles).toBeNull()
    expect(doc.provenance.coverage.filesSkippedByReason).toBeNull()
    expect(doc.provenance.coverage.capped).toBeNull()
    expect(doc.provenance.coverage.unresolvedImports).toBeNull()
    expect(doc.provenance.coverage.dynamicImports).toBeNull()
  })

  it('uses snapshot/live wording for real sessions', () => {
    expect(compareDoc.provenance.dataOrigin).toBe('snapshot')
    expect(compareDoc.provenance.dataOriginLabel).toBe('snapshot cached locally')
    const liveDoc = buildCoverageReport({ graph: statsGraph }, { now: FIXED_NOW })
    expect(liveDoc.provenance.dataOrigin).toBe('live')
    expect(liveDoc.provenance.dataOriginLabel).toBe('not cached locally')
    expect(liveDoc.provenance.source.ref).toBe(null)
    expect(coverageDoc.provenance.source.ref).toBe('main')
    expect(coverageDoc.provenance.source.revision).toBe('1'.repeat(40))
  })
})

// ---- compare report ------------------------------------------------------------------------

describe('M8 compare report', () => {
  it('lifts diff counts, module rows and edge rows from the diff', () => {
    expect(compareDoc.kind).toBe('compare')
    expect(compareDoc.body.refs).toEqual({ before: 'v1.0.0', beforeSha: R1, after: 'v2.0.0', afterSha: R2 })
    expect(compareDoc.body.counts).toEqual({
      modulesAdded: 1,
      modulesRemoved: 1,
      modulesModified: 1,
      importsAdded: 1,
      importsRemoved: 1,
      unresolvedAdded: 1,
      unresolvedRemoved: 0,
      cyclesIntroduced: 0,
      cyclesBroken: 0,
    })
    expect(compareDoc.body.modules.added.map((n) => n.id)).toEqual(['src/c.ts'])
    expect(compareDoc.body.modules.removed.map((n) => n.id)).toEqual(['src/b.ts'])
    expect(compareDoc.body.modules.modified).toEqual([
      { id: 'src/a.ts', path: 'src/a.ts', beforeBlobSha: 'blob-a1', afterBlobSha: 'blob-a2' },
    ])
    expect(compareDoc.body.modules.unchangedCount).toBe(1)
    expect(compareDoc.body.edges.added.map((e) => [e.source, e.target])).toEqual([['src/a.ts', 'src/c.ts']])
    expect(compareDoc.body.edges.removed.map((e) => [e.source, e.target])).toEqual([['src/a.ts', 'src/b.ts']])
    expect(compareDoc.body.edges.unchangedCount).toBe(1)
    expect(compareDoc.body.unresolved.added).toEqual([
      { file: 'src/a.ts', specifier: 'missing-pkg', reason: 'external-package' },
    ])
  })

  it('carries guardrail rows with statuses and evidence, and the boundary rules used', () => {
    expect(compareDoc.body.guardrails).toHaveLength(comparison.guardrails.length)
    for (const row of compareDoc.body.guardrails) {
      expect(['pass', 'fail', 'not-applicable'] as GuardrailStatus[]).toContain(row.status)
      expect(row.ruleId).toBeTruthy()
    }
    expect(compareDoc.body.boundaries).toEqual([{ id: 'no-test-imports', kind: 'path', from: 'src', notImport: 'tests' }])
    expect(compareDoc.reproduce.boundaryRules).toEqual(compareDoc.body.boundaries)
    expect(compareDoc.reproduce.refs).toEqual(compareDoc.body.refs)
  })

  it('reports run notes and says when per-run figures were not recorded', () => {
    expect(compareDoc.body.runFactsRecorded).toBe(false)
    expect(compareDoc.body.runCountsRecorded).toBe(false)
    expect(compareDoc.body.runNotes).toEqual([
      'Both pinned snapshots were already cached locally; this comparison made zero API calls.',
    ])
    expect(compareDoc.provenance.source.revision).toBe(R2)
    expect(compareDoc.caveats.some((caveat) => caveat.startsWith('SYNTHETIC DEMO'))).toBe(false)
  })
})

// ---- coverage report -----------------------------------------------------------------------

describe('M8 coverage report', () => {
  it('reuses the coverage panel model rows verbatim', () => {
    const model = coverageModel(statsGraph)
    expect(coverageDoc.body.kind).toBe('coverage')
    expect(coverageDoc.body.rows).toEqual(model.rows)
    expect(coverageDoc.body.truncation).toBe(model.truncation)
    expect(coverageDoc.body.truncation).toContain('2 of 252')
    expect(coverageDoc.body.stats).toEqual(STATS)
    expect(coverageDoc.body.notes).toEqual(['cap note'])
  })

  it('keeps a pre-M4 snapshot honest in the body rows too', () => {
    const doc = buildCoverageReport({ graph: graphOf([['a.ts', 'b.ts']]) }, { now: FIXED_NOW })
    expect(doc.body.stats).toBeNull()
    expect(doc.body.rows.filter((row) => !row.recorded).length).toBeGreaterThan(0)
  })
})

// ---- determinism and banned vocabulary -----------------------------------------------------

describe('M8 report determinism and vocabulary', () => {
  it('builders are deterministic for a fixed clock', () => {
    const again = buildRehearsalReport(
      { graph: rehearsalGraph, plan: planRehearsal(rehearsalGraph, buildGraphIndex(rehearsalGraph), ['c.ts']) },
      { now: FIXED_NOW },
    )
    expect(again).toEqual(rehearsalDoc)
    expect(buildCompareReport({ comparison, graph: afterGraph }, { now: FIXED_NOW, cached: true })).toEqual(compareDoc)
    expect(buildCoverageReport({ graph: statsGraph }, { now: FIXED_NOW, ref: 'main' })).toEqual(coverageDoc)
  })

  it('the model source renders none of the banned phrases', () => {
    expect(bannedHits(sourceWithoutComments(modelSource))).toEqual([])
  })

  it('every report/export source file renders none of the banned phrases', () => {
    for (const source of [jsonSource, csvSource, htmlSource, fileNameSource, exportMenuSource]) {
      expect(bannedHits(sourceWithoutComments(source))).toEqual([])
    }
  })

  it('no generated string in any report uses prediction vocabulary', () => {
    for (const doc of [rehearsalDoc, compareDoc, coverageDoc]) {
      expect(bannedHits(JSON.stringify(doc)), doc.kind).toEqual([])
    }
  })
})
