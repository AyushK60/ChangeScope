/**
 * M7 engine benchmark (on demand, never part of `npm test`).
 *
 *   npx vite-node scripts/bench-engine.ts
 *   npx vite-node scripts/bench-engine.ts --sizes=100,1000 --runs=3
 *
 * Builds deterministic synthetic repositories (seeded, realistic shape: a
 * directory tree, hubs, cycles, ~3 imports per module, some external and
 * unresolved specifiers) and measures every pure engine step. Node built-ins
 * only; no dependency is added.
 *
 * Numbers are printed as median (max) over the runs. They are measurements on
 * this machine, not guarantees; see docs/BENCHMARKS.md for the reading.
 */

import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { buildRepositoryGraphFromFiles } from '../src/ingest/buildGraph'
import { buildGraphIndex, validateRepositoryGraph } from '../src/graph/graphUtils'
import { stronglyConnectedComponents } from '../src/graph/traversal'
import { groupStats, repositoryMetrics } from '../src/graph/metrics'
import { buildUniverse, presentUniverse } from '../src/graph/universe'
import { planRehearsal } from '../src/graph/rehearsal'
import { diffGraphs } from '../src/graph/diff'
import { evaluateGuardrails } from '../src/graph/guardrails'
import type { RepositoryGraph } from '../src/graph/types'

type Files = Map<string, string>

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value = ''] = arg.replace(/^--/, '').split('=')
  return [key, value] as const
}))
const RUNS = Number(args.get('runs') ?? 5)
const SIZES = (args.get('sizes') ?? '100,300,1000,3000,10000')
  .split(',')
  .map((text) => Number(text.trim()))
  .filter((n) => Number.isFinite(n) && n > 0)

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface SyntheticRepo {
  files: Files
  hub: string
  paths: string[]
}

/** Deterministic repository: tree layout, hubs, cycles, external + unresolved. */
function synthRepo(count: number, seed = 0x5eed, mutate = false): SyntheticRepo {
  const rand = mulberry32(seed)
  const dirs = Math.max(1, Math.ceil(count / 10))
  const paths: string[] = []
  for (let i = 0; i < count; i += 1) {
    const dir = `src/area${String(Math.floor(i / 10) % dirs).padStart(2, '0')}`
    paths.push(`${dir}/mod${String(i).padStart(5, '0')}.ts`)
  }
  const hub = paths[0] as string
  const files: Files = new Map()
  for (let i = 0; i < count; i += 1) {
    const path = paths[i] as string
    const lines: string[] = []
    // Sibling import (~45% of edges): same directory, forward by 1-3 modules.
    const sibling = i + 1 + Math.floor(rand() * 3)
    if (sibling < count && paths[sibling]) lines.push(`import { v as s${i} } from './${fileName(paths[sibling] as string)}'`)
    // Cross-area import (~30%): the next area, one module.
    const cross = i + 12 + Math.floor(rand() * 20)
    if (cross < count && paths[cross]) lines.push(`import { v as c${i} } from '../${areaOf(paths[cross] as string)}/${fileName(paths[cross] as string)}'`)
    // Hub fan-in (~15%): a few high fan-in modules.
    if (i % 7 === 3) lines.push(`import { v as h${i} } from '../../${hub.replace(/\.ts$/, '')}'`)
    // Cycles: every 37th module imports its predecessor, which imports it back.
    if (i % 37 === 1 && i > 0) lines.push(`import { v as p${i} } from './${fileName(paths[i - 1] as string)}'`)
    // External + unresolved (~10%).
    if (i % 11 === 0) lines.push("import lodash from 'lodash'")
    if (i % 23 === 0) lines.push(`import ghost from './missing_${i}'`)
    lines.push(`export const v = ${i}`)
    if (mutate && i === 0) lines.push(`export const changed = 'benchmark-mutation'`)
    files.set(path, `${lines.join('\n')}\n`)
  }
  if (mutate) {
    files.set('src/area00/added.ts', `import { v as hub } from '../${hub.replace(/^src\//, '').replace(/\.ts$/, '')}'\nexport const added = hub\n`)
  }
  return { files, hub, paths }
}

function fileName(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.ts$/, '')
}
function areaOf(path: string): string {
  const parts = path.split('/')
  return parts[parts.length - 2] ?? 'src'
}

interface Sample {
  build: number
  validate: number
  index: number
  scc: number
  metrics: number
  layout: number
  rehearsal: number
  diff: number
  guardrails: number
  jsonBytes: number
  snapshotBytes: number
  heapMb: number
  nodes: number
  edges: number
  unresolved: number
  cycles: number
}

function runOnce(repo: SyntheticRepo, mutated: SyntheticRepo): Sample {
  const measured: Partial<Sample> = {}
  let t = performance.now()
  const build = buildRepositoryGraphFromFiles(
    { source: 'github', identity: 'bench/synthetic', revision: 'a'.repeat(40), analyzedAt: '2026-01-01T00:00:00.000Z', languages: [] },
    repo.files,
    { packageJsonText: null, tsconfigText: null },
  )
  measured.build = performance.now() - t
  const graph: RepositoryGraph = build.graph
  const mutatedGraph = buildRepositoryGraphFromFiles(
    { source: 'github', identity: 'bench/synthetic', revision: 'b'.repeat(40), analyzedAt: '2026-01-01T00:00:00.000Z', languages: [] },
    mutated.files,
    { packageJsonText: null, tsconfigText: null },
  ).graph

  t = performance.now()
  validateRepositoryGraph(graph)
  measured.validate = performance.now() - t

  t = performance.now()
  const index = buildGraphIndex(graph)
  measured.index = performance.now() - t

  t = performance.now()
  const cycles = stronglyConnectedComponents(index)
  measured.scc = performance.now() - t

  t = performance.now()
  groupStats(graph, index)
  repositoryMetrics(graph, index)
  measured.metrics = performance.now() - t

  t = performance.now()
  const universe = buildUniverse(graph, index)
  presentUniverse({ kind: 'overview' }, 1, universe, index)
  presentUniverse({ kind: 'group', groupId: graph.groups[0]?.id ?? '' }, 1, universe, index)
  measured.layout = performance.now() - t

  // Rehearse the highest fan-in module (the hub) — the realistic worst case.
  const fanIn = [...graph.nodes].sort((a, b) => (index.edgesIn.get(b.id)?.length ?? 0) - (index.edgesIn.get(a.id)?.length ?? 0))[0]
  t = performance.now()
  planRehearsal(graph, index, [fanIn?.id ?? repo.hub])
  measured.rehearsal = performance.now() - t

  t = performance.now()
  const diff = diffGraphs(graph, mutatedGraph)
  measured.diff = performance.now() - t

  t = performance.now()
  evaluateGuardrails(diff, mutatedGraph)
  measured.guardrails = performance.now() - t

  const json = JSON.stringify(graph)
  const snapshot = JSON.stringify({
    key: `changescope:graph:v1:github:bench/synthetic@${'a'.repeat(40)}`,
    savedAt: '2026-01-01T00:00:00.000Z',
    source: 'github',
    identity: 'bench/synthetic',
    revision: 'a'.repeat(40),
    graph,
    notes: build.notes,
  })
  return {
    ...(measured as Omit<Sample, 'jsonBytes' | 'snapshotBytes' | 'heapMb' | 'nodes' | 'edges' | 'unresolved' | 'cycles'>),
    jsonBytes: json.length,
    snapshotBytes: snapshot.length,
    heapMb: process.memoryUsage().heapUsed / 1024 / 1024,
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    unresolved: graph.unresolved.length,
    cycles: cycles.filter((c) => c.length > 1).length,
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

function ms(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`
  return `${value.toFixed(value >= 100 ? 0 : 1)} ms`
}

const STEP_KEYS: Array<[keyof Sample, string]> = [
  ['build', 'scan+resolve+build'],
  ['validate', 'validate'],
  ['index', 'index'],
  ['scc', 'SCC'],
  ['metrics', 'metrics'],
  ['layout', 'layout+universe'],
  ['rehearsal', 'rehearsal'],
  ['diff', 'diff'],
  ['guardrails', 'guardrails'],
]

function main(): void {
  const cpu = os.cpus()[0]
  console.log('# ChangeScope engine benchmark')
  console.log('')
  console.log(`- Date: ${new Date().toISOString().slice(0, 10)}`)
  console.log(`- Machine: ${os.platform()} ${os.release()} (${os.arch()}), ${cpu?.model ?? 'unknown CPU'}, ${os.cpus().length} logical cores, ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB RAM`)
  console.log(`- Node: ${process.version} · Vite-node runner · runs per size: ${RUNS}`)
  console.log(`- Command: npx vite-node scripts/bench-engine.ts --sizes=${SIZES.join(',')} --runs=${RUNS}`)
  console.log('- Synthetic repositories are seeded and deterministic (mulberry32); numbers are median (max).')
  console.log('')
  console.log(`| modules | ${STEP_KEYS.map(([, label]) => label).join(' | ')} | graph JSON | snapshot | heap |`)
  console.log(`|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`)

  for (const size of SIZES) {
    const repo = synthRepo(size)
    const mutated = synthRepo(size, 0x5eed, true)
    const samples: Sample[] = []
    for (let run = 0; run < RUNS; run += 1) samples.push(runOnce(repo, mutated))
    const cells = STEP_KEYS.map(([key]) => `${ms(median(samples.map((s) => s[key] as number)))} (${ms(Math.max(...samples.map((s) => s[key] as number)))})`)
    const jsonKb = median(samples.map((s) => s.jsonBytes)) / 1024
    const snapshotKb = median(samples.map((s) => s.snapshotBytes)) / 1024
    const heapMb = median(samples.map((s) => s.heapMb))
    const last = samples[samples.length - 1] as Sample
    console.log(`| ${size} | ${cells.join(' | ')} | ${jsonKb.toFixed(0)} KB | ${snapshotKb.toFixed(0)} KB | ${heapMb.toFixed(1)} MB |`)
    console.log(`|  ↳ shape | ${last.nodes} nodes · ${last.edges} edges · ${last.unresolved} unresolved · ${last.cycles} cycles | | | | | | | | | | | | | |`)
  }

  // Existing 160-file ingest cap: the selection a real ingest makes in memory.
  const capped = synthRepo(1000)
  const selection: Files = new Map([...capped.files.entries()].slice(0, 160))
  const samples: Sample[] = []
  for (let run = 0; run < RUNS; run += 1) {
    const started = performance.now()
    const build = buildRepositoryGraphFromFiles(
      { source: 'github', identity: 'bench/capped', revision: 'c'.repeat(40), analyzedAt: '2026-01-01T00:00:00.000Z', languages: [] },
      selection,
      { packageJsonText: null, tsconfigText: null },
    )
    const buildMs = performance.now() - started
    samples.push({
      ...({} as Sample),
      build: buildMs,
      jsonBytes: JSON.stringify(build.graph).length,
      snapshotBytes: JSON.stringify(build.graph).length,
      heapMb: process.memoryUsage().heapUsed / 1024 / 1024,
      nodes: build.graph.nodes.length,
      edges: build.graph.edges.length,
      unresolved: build.graph.unresolved.length,
      cycles: 0,
    })
  }
  console.log('')
  console.log(`**160-file ingest cap path (in memory):** scan+resolve+build ${ms(median(samples.map((s) => s.build)))} (${ms(Math.max(...samples.map((s) => s.build)))}) for ${samples[0]?.nodes ?? 0} nodes / ${samples[0]?.edges ?? 0} edges; graph JSON ${(median(samples.map((s) => s.jsonBytes)) / 1024).toFixed(0)} KB.`)
  console.log('')
  console.log('Snapshot column = characters of the localStorage payload the app would write (browsers usually store UTF-16; compare with a ~5 MB quota).')
}

main()
