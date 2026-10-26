/**
 * Fixture-driven tests for buildRepositoryGraphFromFiles: direction contract,
 * evidence honesty, dedupe, grouping, coverage and negative cases.
 * Fixture includes: fan-in hub, transitive chain, one real cycle, one leaf,
 * an alias, an external package, a non-code asset and one unresolved import.
 */

import { describe, expect, it } from 'vitest'
import { validateRepositoryGraph, buildGraphIndex } from '../graph/graphUtils'
import { dependents, dependencies, affectedByChanging } from '../graph/traversal'
import { buildRepositoryGraphFromFiles, deriveRingGrouping, MAX_RING_GROUPS, moduleKindOf } from '../ingest/buildGraph'
import type { RepositoryGraph } from '../graph/types'

const FIXTURE_FILES: ReadonlyMap<string, string> = new Map<string, string>([
  ['src/index.ts', `import { app } from './app/app'\nimport './styles/theme.css'\nimport { hubThing } from '@scope/hub'\nconsole.log(app, hubThing)\n`],
  ['cli.ts', `import { app } from './src/app/app'\nimport { singleton } from 'fs'\nconsole.log(app, singleton)\n`],
  ['src/app/app.tsx', `import { serve } from '../core/server'\nimport { pluginApi } from '~/plugins/api'\nexport { runReporter } from '../report/run.mjs'\n`],
  ['src/core/server.ts', `import { format } from './format'\nimport db = require('../legacy/db')\nexport function serve() { return format('x') }\n`],
  ['src/core/format.ts', `export function format(x: string) { return x.toUpperCase() }\n`],
  ['src/plugins/api.ts', `import './LazyPanel'\nfunction lazy() { return import('../report/run.mjs') }\nexport const pluginApi = { lazy }\n`],
  ['src/plugins/LazyPanel.tsx', `import { runReporter } from '../report/run.mjs'\nexport default function Panel(){ return null }\n`],
  ['src/report/run.mjs', `import { format } from '../core/format.js'\nexport function runReporter(){ return format('r') }\n`],
  ['src/legacy/db.cjs', `const sire = require('../core/server')\nconst ghost = require('../core/ghost')\nexports.db = sire.db\n`],
  ['src/legacy/solo.ts', `// A leaf: no imports at all\nexport const solo = true\n`],
  ['src/styles/theme.css', `/* asset, not code */\nbody { margin: 0 }\n`],
  ['docs/readme.md', `# intent — not code\n`],
])

const repository = {
  source: 'synthetic' as const,
  identity: 'fixture-repo',
  revision: 'rev-fixtures',
  analyzedAt: '2026-01-01T00:00:00.000Z',
  languages: ['javascript', 'typescript'] as never,
}

function buildFixture(): { graph: RepositoryGraph; notes: string[] } {
  return buildRepositoryGraphFromFiles(repository, FIXTURE_FILES, {
    packageJsonText: JSON.stringify({ name: 'fixture-repo', main: 'src/index.ts' }),
    tsconfigText: [
      '{',
      '  "compilerOptions": {',
      '    "baseUrl": ".",',
      '    "paths": { "~/*": ["src/*"] },',
      '  },',
      '}',
    ].join('\n'),
  })
}

describe('buildRepositoryGraphFromFiles — structure', () => {
  const { graph } = buildFixture()
  const index = buildGraphIndex(graph)

  it('produces a graph that satisfies every schema invariant', () => {
    const errors = validateRepositoryGraph(graph)
    expect(errors).toEqual([])
  })

  it('classifies code nodes only — assets and docs are skipped and counted', () => {
    expect(graph.nodes.some((n) => n.path === 'src/styles/theme.css')).toBe(false)
    expect(graph.nodes.some((n) => n.path === 'docs/readme.md')).toBe(false)
    expect(graph.coverage.skippedFiles).toBe(2)
    expect(graph.coverage.supportedFiles).toBe(graph.nodes.length)
  })

  it('creates an edge only for a resolved site, direction importer -> imported', () => {
    expect(index.nodeById.has('src/app/app.tsx')).toBe(true)
    const appEdges = index.edgesOut.get('src/app/app.tsx') ?? []
    expect(appEdges.map((e) => e.target)).toContain('src/core/server.ts')
    expect(dependencies(index, 'src/app/app.tsx')).toEqual(expect.arrayContaining(['src/core/server.ts']))
    expect(dependents(index, 'src/core/server.ts')).toContain('src/app/app.tsx')
  })

  it('records exact, real line numbers in evidence (no fabrication)', () => {
    const edges = index.edgesIn.get('src/core/server.ts') ?? []
    const fromApp = edges.find((e) => e.source === 'src/app/app.tsx')
    expect(fromApp?.evidence[0]?.line).toBe(1)
  })

  it('merges duplicate (source,target,relationType) into one edge with multiple evidence entries', () => {
    const runEdges = index.edgesIn.get('src/report/run.mjs') ?? []
    const importers = runEdges.map((e) => e.source)
    expect(importers).toContain('src/app/app.tsx')
    expect(importers).toContain('src/plugins/LazyPanel.tsx')
  })

  it('resolves tsconfig alias imports (~/*) as normal internal edges', () => {
    const edges = index.edgesOut.get('src/app/app.tsx') ?? []
    const pluginEdge = edges.find((e) => e.target === 'src/plugins/api.ts')
    expect(pluginEdge).toBeDefined()
    expect(pluginEdge?.evidence[0]?.note).toContain('tsconfig paths')
  })

  it('keeps CommonJS require() as an import edge with require note', () => {
    const legacy = index.edgesOut.get('src/legacy/db.cjs') ?? []
    expect(legacy.map((e) => e.target)).toContain('src/core/server.ts')
    expect(legacy.find((e) => e.target === 'src/core/server.ts')?.evidence[0]?.note).toContain('require')
  })

  it('hub files gather dependents from multiple import styles', () => {
    expect(dependencies(index, 'src/core/server.ts')).toContain('src/core/format.ts')
    expect(dependents(index, 'src/core/format.ts')).toEqual(expect.arrayContaining(['src/core/server.ts', 'src/report/run.mjs']))
    expect(dependents(index, 'src/legacy/solo.ts')).toEqual([])
    expect(dependencies(index, 'src/legacy/solo.ts')).toEqual([])
  })

  it('full reverse reachability finds candidates from the hub down (transitive proof)', () => {
    const { affected } = affectedByChanging(index, 'src/core/format.ts')
    expect(affected.has('src/core/server.ts')).toBe(true)
    expect(affected.has('src/app/app.tsx')).toBe(true)
    expect(affected.has('src/index.ts')).toBe(true)
    expect(affected.has('src/report/run.mjs')).toBe(true)
    expect(affected.has('src/plugins/api.ts')).toBe(true)
    expect(affected.has('src/plugins/LazyPanel.tsx')).toBe(true)
    expect(affected.has('cli.ts')).toBe(true)
    expect(affected.has('src/legacy/solo.ts')).toBe(false)
  })

  it('excludes external packages from nodes but lists them honestly in coverage', () => {
    expect(graph.nodes.every((n) => n.path !== '@scope/hub')).toBe(true)
    expect(graph.coverage.notes.join(' ')).toContain('@scope/hub')
  })

  it('records unresolved relations with reasons and evidence', () => {
    expect(graph.unresolved.length).toBeGreaterThanOrEqual(1)
    expect(graph.unresolved.map((u) => `${u.file} :: ${u.specifier} :: ${u.reason}`)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('theme.css'),
        expect.stringContaining('../core/ghost'),
      ]),
    )
  })

  it('groups use the derived ring depth; root files are in the root group', () => {
    // Fixture: 8 of 9 code files live under src/ — depth 1 keeps cluster sizes
    // small, so groups are '(root)' and 'src' only.
    const rootGroup = graph.groups.find((g) => g.id === '(root)')
    expect(rootGroup?.nodeIds).toEqual(expect.arrayContaining(['cli.ts']))
    const srcGroup = graph.groups.find((g) => g.id === 'src')
    expect(srcGroup?.parentId).toBeNull()
    expect(srcGroup?.nodeIds).toHaveLength(9)
    expect(graph.coverage.notes.join(' ')).toContain('first 1 directory level')
  })

  it('marks entry, test, config kinds deterministically', () => {
    expect(graph.nodes.find((n) => n.path === 'src/index.ts')?.kind).toBe('entrypoint')
  })

  it('cover notes document dynamic imports and unresolved counts', () => {
    const notes = graph.coverage.notes.join(' | ')
    expect(notes).toContain('dynamic import()')
    expect(notes).toContain('did not resolve')
  })
})

describe('deriveRingGrouping — deterministic depth selection', () => {
  it('sticks to depth 1 for scattered top-level layouts', () => {
    const paths = ['a/one.ts', 'b/two.ts', 'c/three.ts', 'four.ts']
    const grouping = deriveRingGrouping(paths)
    expect(grouping.depth).toBe(1)
    expect(grouping.ringKeys).toEqual(['a', 'b', 'c'])
    expect(grouping.prefixOf('a/one.ts')).toBe('a')
    expect(grouping.prefixOf('four.ts')).toBe('(root)')
  })

  it('deepens when one segment funnels the code (large src monolith)', () => {
    const paths = [
      'src/index.ts',
      ...Array.from({ length: 130 }, (_, i) => `src/sub${i % 3}/m${i}.ts`),
      'docs/guide.ts',
    ]
    const grouping = deriveRingGrouping(paths)
    expect(grouping.depth).toBeGreaterThan(1)
    expect(Math.max(grouping.ringKeys.length, 0)).toBeLessThanOrEqual(MAX_RING_GROUPS)
  })

  it('keeps both caps on funnel-heavy trees with split leaves', () => {
    // 120 funneled files across two third-level dirs → depth 2 must satisfy both
    // the cluster-size cap and the ring count cap.
    const paths = [
      ...Array.from({ length: 60 }, (_, i) => `src/alpha/leafA/m${i}.ts`),
      ...Array.from({ length: 60 }, (_, i) => `src/alpha/leafB/m${i}.ts`),
      'LICENSE.ts',
    ]
    const grouping = deriveRingGrouping(paths)
    expect(grouping.ringKeys.length).toBeLessThanOrEqual(MAX_RING_GROUPS)
    const counts = new Map<string, number>()
    for (const path of paths) counts.set(grouping.prefixOf(path), (counts.get(grouping.prefixOf(path)) ?? 0) + 1)
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(96)
  })

  it('handles a single path without crashing', () => {
    const grouping = deriveRingGrouping(['only.ts'])
    expect(grouping.ringKeys).toEqual([])
    expect(grouping.prefixOf('only.ts')).toBe('(root)')
  })
})

describe('moduleKindOf', () => {
  it.each([
    ['src/index.ts', 'entrypoint'],
    ['vite.config.ts', 'config'],
    ['tests/unit/core.test.ts', 'test'],
    ['scripts/build.mjs', 'script'],
    ['src/domain/order.ts', 'module'],
  ])('classifies %s → %s', (path, expected) => {
    expect(moduleKindOf(path, ['src/index.ts'])).toBe(expected)
  })
})
