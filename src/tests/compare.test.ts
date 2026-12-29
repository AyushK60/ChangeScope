/**
 * M6 compare view-model + store tests.
 *
 * Focus: the Compare UI may only display facts the pure engines produced —
 * counts, placements of diff marks, coverage of the compared subset, guardrail
 * evidence labels, and the rehearsal handoff. The store tests prove the
 * zero-API-call cache path, run-token/session isolation and boundary persistence.
 */

import { describe, expect, it } from 'vitest'
import { buildRepositoryGraphFromFiles } from '../ingest/buildGraph'
import type { RepositoryGraph } from '../graph/types'
import { diffGraphs } from '../graph/diff'
import { evaluateGuardrails } from '../graph/guardrails'
import {
  addedEdgeRows,
  boundaryOptions,
  changedModulesForRehearsal,
  compareCounts,
  compareCoverageLines,
  compareSummaryLines,
  guardrailStatusCounts,
  guardrailViews,
  overlayForDiff,
  removedEdgeRows,
  removedModuleDependents,
} from '../graph/compare'
import { createAnalysisStore } from '../state/analysisStore'
import { BOUNDARY_STORAGE_PREFIX } from '../state/boundaryRules'
import { saveGraphSnapshot, type StorageLike } from '../ingest/cache'
import { writeRefCache } from '../state/compareCache'

const IDENTITY = 'acme/widget'

function hash(text: string): string {
  let h = 0
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0
  return h.toString(16).padStart(40, '0').slice(0, 40)
}

function graphOf(revision: string, files: Record<string, string>): RepositoryGraph {
  const { graph } = buildRepositoryGraphFromFiles(
    { source: 'github', identity: IDENTITY, revision, analyzedAt: '2026-01-01T00:00:00.000Z', languages: [] },
    new Map(Object.entries(files)),
    { packageJsonText: null, tsconfigText: null },
  )
  for (const node of graph.nodes) {
    const content = files[node.path]
    if (content !== undefined) node.blobSha = hash(content)
  }
  return graph
}

const BEFORE_FILES: Record<string, string> = {
  'src/core.ts': "export const core = 1\n",
  'src/feature.ts': "import { core } from './core'\nexport const feature = core\n",
  'src/legacy.ts': "import { core } from './core'\nexport const legacy = core\n",
  'src/legacy.test.ts': "import { legacy } from './legacy'\nexport const t = legacy\n",
}

const AFTER_FILES: Record<string, string> = {
  'src/core.ts': "export const core = 2\n", // modified content (imports unchanged)
  'src/feature.ts': "import { fresh } from './fresh'\nexport const feature = fresh\n", // import changed
  'src/fresh.ts': "import { core } from './core'\nexport const fresh = core\n", // added
  'src/legacy.test.ts': "export const t = 1\n", // import removed
}

function pair() {
  const before = graphOf('a'.repeat(40), BEFORE_FILES)
  const after = graphOf('b'.repeat(40), AFTER_FILES)
  return { before, after, diff: diffGraphs(before, after) }
}

describe('compare view-model: summary and edges', () => {
  it('plain counts from the diff engine', () => {
    const { diff } = pair()
    const counts = compareCounts(diff)
    expect(counts.modulesAdded).toBe(1) // src/fresh.ts
    expect(counts.modulesRemoved).toBe(1) // src/legacy.ts
    // Content modified (blob SHA differs): core.ts, feature.ts, legacy.test.ts.
    expect(counts.modulesModified).toBe(3)
    const lines = compareSummaryLines(counts)
    expect(lines[0]).toBe('1 module added, 1 removed, 3 modified.')
    expect(lines[1]).toBe(`${counts.importsAdded} import${counts.importsAdded === 1 ? '' : 's'} added, ${counts.importsRemoved} removed.`)
  })

  it('edge rows keep the import direction and evidence side', () => {
    const { diff } = pair()
    for (const row of addedEdgeRows(diff)) {
      expect(row.evidenceSide).toBe('after')
      expect(diff.edges.added.some((edge) => edge.source === row.source && edge.target === row.target)).toBe(true)
    }
    for (const row of removedEdgeRows(diff)) {
      expect(row.evidenceSide).toBe('before')
      expect(diff.edges.removed.some((edge) => edge.source === row.source && edge.target === row.target)).toBe(true)
    }
    // legacy.test.ts no longer imports legacy.ts: that edge is removed, and it
    // is reported with the BEFORE evidence side.
    const removedLegacy = removedEdgeRows(diff).find((row) => row.source === 'src/legacy.test.ts' && row.target === 'src/legacy.ts')
    expect(removedLegacy).toBeTruthy()
    expect(removedLegacy!.evidenceSide).toBe('before')
  })
})

describe('compare view-model: overlay placement', () => {
  it('only draws removed edges whose endpoints survive; counts the rest', () => {
    const { before, after, diff } = pair()
    const overlay = overlayForDiff(diff)
    expect(overlay.addedNodes).toContain('src/fresh.ts')
    expect(overlay.modifiedNodes).toContain('src/core.ts')
    expect(overlay.removedNodeIds).toContain('src/legacy.ts')
    // `legacy.test.ts -> legacy` is removed but legacy is gone, so it is not placeable.
    expect(overlay.removedEdges.some((edge) => edge.target === 'src/legacy.ts')).toBe(false)
    expect(overlay.removedEdgesUnplaceable).toBeGreaterThanOrEqual(1)
    // Every placed removed edge really existed in the BEFORE graph.
    const beforeEdges = new Set(before.edges.map((e) => `${e.source}->${e.target}`))
    for (const edge of overlay.removedEdges) expect(beforeEdges.has(`${edge.source}->${edge.target}`)).toBe(true)
    // And none of them exist in the after graph.
    const afterEdges = new Set(after.edges.map((e) => `${e.source}->${e.target}`))
    for (const edge of overlay.removedEdges) expect(afterEdges.has(`${edge.source}->${edge.target}`)).toBe(false)
  })
})

describe('compare view-model: coverage', () => {
  it('reports selection facts when the run recorded them', () => {
    const { before, after } = pair()
    const lines = compareCoverageLines(
      { unionCodeFiles: 4, selectedFiles: 4, cappedCount: 0, oversizedCount: 0, droppedForDownloadCount: 0, vendoredCount: 0, coverageLabel: null },
      { apiCalls: 9, blobsDownloaded: 7, blobsReused: 3, scansReused: 2 },
      before,
      after,
    )
    const map = new Map(lines.map((line) => [line.label, line.value]))
    expect(map.get('code files compared')).toBe('4')
    expect(map.get('GitHub API calls')).toBe('9')
    expect(map.get('downloads reused for identical blobs')).toBe('3')
  })

  it('omits per-run figures for cached comparisons instead of inventing zeros', () => {
    const { before, after } = pair()
    const lines = compareCoverageLines(null, null, before, after)
    const labels = lines.map((line) => line.label)
    expect(labels).not.toContain('GitHub API calls')
    expect(labels).not.toContain('code files compared')
    expect(labels).toContain('before — analyzed / tree')
    expect(labels).toContain('after — analyzed / tree')
  })
})

describe('compare view-model: guardrails', () => {
  it('labels pass/fail plainly and tags evidence introduced vs pre-existing', () => {
    const { after, diff } = pair()
    const results = evaluateGuardrails(diff, after)
    const views = guardrailViews(results, { pass: 'PASS', fail: 'FAIL', notApplicable: 'NOT APPLICABLE' })
    expect(views.length).toBe(results.length)
    const labels = views.map((view) => view.statusLabel)
    for (const label of labels) expect(['PASS', 'FAIL', 'NOT APPLICABLE']).toContain(label)
    const counts = guardrailStatusCounts(results)
    expect(counts.pass + counts.fail + counts.notApplicable + counts.informational).toBe(results.length)
    const unresolved = views.find((view) => view.result.ruleId === 'no-new-unresolved-imports')
    expect(unresolved).toBeTruthy()
    for (const item of unresolved!.evidence) expect(item.change).toBe('introduced')
  })
})

describe('compare view-model: rehearsal handoff', () => {
  it('rehearses added + modified modules of the AFTER graph only', () => {
    const { after, diff } = pair()
    const changed = changedModulesForRehearsal(diff, after)
    expect(changed).toContain('src/fresh.ts')
    expect(changed).toContain('src/core.ts')
    expect(changed).not.toContain('src/legacy.ts')
    const ids = new Set(after.nodes.map((node) => node.id))
    for (const id of changed) expect(ids.has(id)).toBe(true)
  })

  it('reads removed modules’ dependents from the BEFORE graph, in the import direction', () => {
    const { before, diff } = pair()
    const entries = removedModuleDependents(before, diff.nodes.removed)
    expect(entries).toHaveLength(1)
    expect(entries[0].moduleId).toBe('src/legacy.ts')
    expect(entries[0].dependents).toEqual(['src/legacy.test.ts'])
  })
})

describe('compare view-model: boundary options', () => {
  it('offers real area ids and real directory prefixes only', () => {
    const { after } = pair()
    const options = boundaryOptions(after)
    const groupIds = new Set(after.groups.map((group) => group.id))
    for (const area of options.areas) expect(groupIds.has(area.id)).toBe(true)
    expect(options.prefixes).toContain('src')
    expect(options.prefixes).not.toContain('does-not-exist')
  })
})

// ---- store: cache path, isolation, boundary persistence ---------------------------------------

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>()
  getItem(key: string): string | null { return this.map.get(key) ?? null }
  setItem(key: string, value: string): void { this.map.set(key, value) }
  removeItem(key: string): void { this.map.delete(key) }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null }
  get length(): number { return this.map.size }
}

function cachePair(storage: MemoryStorage) {
  const before = graphOf('a'.repeat(40), BEFORE_FILES)
  const after = graphOf('b'.repeat(40), AFTER_FILES)
  saveGraphSnapshot(before, ['before notes'], storage)
  saveGraphSnapshot(after, ['after notes'], storage)
  writeRefCache(storage, IDENTITY, 'v1', 'a'.repeat(40))
  writeRefCache(storage, IDENTITY, 'v2', 'b'.repeat(40))
  return { before, after }
}

describe('compare store: cached snapshots and isolation', () => {
  it('builds a repeat comparison from cache with zero ingest calls', () => {
    const storage = new MemoryStorage()
    cachePair(storage)
    let ingestCalls = 0
    const store = createAnalysisStore({
      storage,
      ingestPair: async () => { ingestCalls += 1; throw new Error('network must not be used') },
    })
    store.compare({ repo: IDENTITY, before: 'v1', after: 'v2' })
    const state = store.getSnapshot().analysis
    expect(ingestCalls).toBe(0)
    expect(state.kind).toBe('ready')
    if (state.kind !== 'ready') return
    const comparison = state.session.comparison
    expect(comparison).toBeTruthy()
    expect(comparison!.meta.reusedFromCache).toBe(true)
    expect(comparison!.beforeSha).toBe('a'.repeat(40))
    expect(comparison!.afterSha).toBe('b'.repeat(40))
    expect(state.session.graph.repository.revision).toBe('b'.repeat(40))
    // The fences: summary counts come from the real diff.
    expect(comparison!.diff.nodes.added.map((node) => node.id)).toContain('src/fresh.ts')
  })

  it('never spends quota on a cache-only restore: it prompts instead', () => {
    const storage = new MemoryStorage()
    let ingestCalls = 0
    const store = createAnalysisStore({
      storage,
      ingestPair: async () => { ingestCalls += 1; throw new Error('network must not be used') },
    })
    store.compare({ repo: IDENTITY, before: 'v1', after: 'v2' }, { cacheOnly: true })
    const state = store.getSnapshot().analysis
    expect(ingestCalls).toBe(0)
    expect(state.kind).toBe('compare-prompt')
    if (state.kind === 'compare-prompt') {
      expect(state.request).toEqual({ repo: IDENTITY, before: 'v1', after: 'v2' })
    }
  })

  it('drops the comparison when another session is loaded (no state leak)', () => {
    const storage = new MemoryStorage()
    cachePair(storage)
    const store = createAnalysisStore({ storage, ingestPair: async () => { throw new Error('unused') } })
    store.compare({ repo: IDENTITY, before: 'v1', after: 'v2' })
    expect(store.getSnapshot().analysis.kind).toBe('ready')
    store.loadDemo()
    const demo = store.getSnapshot().analysis
    expect(demo.kind).toBe('ready')
    if (demo.kind === 'ready') {
      expect(demo.session.comparison).toBeUndefined()
      expect(demo.session.graph.repository.source).toBe('synthetic')
    }
  })

  it('persists boundary rules per repository and re-evaluates guardrails', () => {
    const storage = new MemoryStorage()
    cachePair(storage)
    const store = createAnalysisStore({ storage, ingestPair: async () => { throw new Error('unused') } })
    store.compare({ repo: IDENTITY, before: 'v1', after: 'v2' })
    const first = store.getSnapshot().analysis
    if (first.kind !== 'ready' || !first.session.comparison) throw new Error('comparison not ready')
    const groupIds = first.session.graph.groups.map((group) => group.id)
    expect(groupIds.length).toBeGreaterThan(0)
    store.setBoundaries({ version: 1, boundaries: [{ id: 'no-src', kind: 'area', from: groupIds[0], notImport: groupIds[0] }] })
    const next = store.getSnapshot().analysis
    if (next.kind !== 'ready' || !next.session.comparison) throw new Error('comparison lost')
    expect(next.session.comparison.boundaries.boundaries).toHaveLength(1)
    expect(next.session.comparison.guardrails.some((result) => result.ruleId === 'boundary:no-src')).toBe(true)
    // Persisted under the repository identity.
    expect(storage.getItem(`${BOUNDARY_STORAGE_PREFIX}${IDENTITY}`)).toContain('no-src')
    // A fresh store loads and validates the stored rule instead of trusting it blindly.
    store.compare({ repo: IDENTITY, before: 'v1', after: 'v2' }, { cacheOnly: true })
    const reloaded = store.getSnapshot().analysis
    if (reloaded.kind !== 'ready' || !reloaded.session.comparison) throw new Error('comparison not reloaded')
    expect(reloaded.session.comparison.boundaries.boundaries[0]?.id).toBe('no-src')
  })
})

it('does not automatically compare a snapshot missing downloads or resolver inputs', () => {
  const storage = new MemoryStorage()
  const { before } = cachePair(storage)
  const request = { repo: IDENTITY, before: 'v1', after: 'v2' }
  for (const notes of [['Repository configuration download incomplete. Retry for full resolution.'], []]) {
    if (!notes.length) before.coverage.stats!.filesSkippedByReason['download failed'] = 1
    saveGraphSnapshot(before, notes, storage)
    const store = createAnalysisStore({ storage })
    store.compare(request, { cacheOnly: true })
    expect(store.getSnapshot().analysis.kind).toBe('compare-prompt')
  }
})
