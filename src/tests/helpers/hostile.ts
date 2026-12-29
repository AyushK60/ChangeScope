/**
 * Helpers shared by the M7 hostile-input tests.
 *
 * Everything here is deterministic: the PRNG is a seeded mulberry32, fixtures
 * are built from explicit values, and nothing touches the network, the DOM or
 * the system clock. A failing fuzz case reports its seed and index so the exact
 * input can be reproduced.
 */

import type { StorageLike } from '../../ingest/cache'
import type { DependencyEdge, ModuleGroup, ModuleNode, RepositoryGraph, RelationType } from '../../graph/types'

/** mulberry32: 32-bit seeded PRNG, uniform enough for input generation. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] as T
}

/** A random JS-ish source-shaped string built from hostile fragments. */
export function fuzzJsSource(seed: number, index: number): string {
  const rand = mulberry32((seed ^ (index * 0x9e3779b1)) >>> 0)
  const tokens = [
    'import ', 'from ', 'export ', 'require(', 'import(', "from 'a'", 'from "b"',
    "'", '"', '`', '${', '}', '/', '\\', '//', '/*', '*/', '#',
    'return ', 'const x = ', '(', ')', '{', '}', '[', ']', ';', '\n', '\r\n', '\r',
    '\u0000', '\u0001', '\u007f', '\ufeff', '😀', '\ud800', '<div>', '</div>',
    'type ', 'as ', 'default ', '@scope/pkg', './rel', '../up', '/abs',
    'x'.repeat(60), 'import "./evil"', 'from a import b',
  ]
  let text = ''
  const count = 3 + Math.floor(rand() * 38)
  for (let i = 0; i < count; i += 1) text += pick(rand, tokens)
  return text
}

/** A random Python-ish source-shaped string built from hostile fragments. */
export function fuzzPySource(seed: number, index: number): string {
  const rand = mulberry32((seed ^ (index * 0x85ebca6b)) >>> 0)
  const tokens = [
    'import ', 'from ', ' import ', 'as ', '.', '..', '...', '(', ')', '\\\n',
    '"', "'", '"""', "'''", 'f"', "f'", 'r"', '#', '# from a import b\n',
    'def f():\n', 'class C:', '    ', '\n', '\r\n', '\r', '\t',
    '\u0000', '\u0001', '\u007f', '\ufeff', '😀', '\udc00',
    '__import__(', 'importlib.import_module(', 'os', 'src.pkg.mod',
    'x'.repeat(60), 'from a import b',
  ]
  let text = ''
  const count = 3 + Math.floor(rand() * 38)
  for (let i = 0; i < count; i += 1) text += pick(rand, tokens)
  return text
}

/** Run `check` for `count` generated inputs, naming the seed and index on failure. */
export function fuzzEach(
  seed: number,
  count: number,
  generate: (seed: number, index: number) => string,
  check: (text: string, label: string) => void,
): void {
  for (let index = 0; index < count; index += 1) {
    const text = generate(seed, index)
    const label = `seed=0x${seed.toString(16)} index=${index}`
    try {
      check(text, label)
    } catch (error) {
      throw new Error(`fuzz failure (${label}, length=${text.length}): ${(error as Error).message}`, { cause: error })
    }
  }
}

// ---- graph fixtures ---------------------------------------------------------------

export function makeNode(id: string, groupId = 'src', overrides: Partial<ModuleNode> = {}): ModuleNode {
  return { id, path: id, language: 'typescript', groupId, kind: 'module', ...overrides }
}

export function makeEdge(
  source: string,
  target: string,
  overrides: Partial<DependencyEdge> = {},
  relationType: RelationType = 'import',
): DependencyEdge {
  return {
    id: `${source}->${target}:${relationType}`,
    source,
    target,
    relationType,
    evidence: [{ file: source, line: 1, origin: 'test-fixture' }],
    ...overrides,
  }
}

export function makeGroup(id: string, nodeIds: string[], parentId: string | null = null): ModuleGroup {
  return { id, label: id, parentId, nodeIds, method: 'directory' }
}

/** A valid minimal graph. Pass overrides to build deliberately invalid ones. */
export function makeGraph(overrides: Partial<RepositoryGraph> = {}): RepositoryGraph {
  const nodes = overrides.nodes ?? [makeNode('src/a.ts'), makeNode('src/b.ts')]
  const groupIds = [...new Set(nodes.map((n) => n.groupId))]
  const groups = overrides.groups ?? groupIds.map((id) => makeGroup(id, nodes.filter((n) => n.groupId === id).map((n) => n.id)))
  return {
    schemaVersion: '0.1',
    repository: { source: 'github', identity: 'acme/widget', revision: 'a'.repeat(40), analyzedAt: '2026-01-01T00:00:00.000Z', languages: ['typescript'] },
    nodes,
    edges: overrides.edges ?? [makeEdge('src/a.ts', 'src/b.ts')],
    groups,
    unresolved: overrides.unresolved ?? [],
    coverage: overrides.coverage ?? { supportedFiles: nodes.length, skippedFiles: 0, notes: [] },
    ...overrides,
  }
}

// ---- storage ----------------------------------------------------------------------

export interface FakeStorage extends StorageLike {
  readonly data: Map<string, string>
  writes: number
}

/** In-memory StorageLike; `throwOnWrite` simulates quota exhaustion. */
export function fakeStorage(options: { throwOnWrite?: boolean; throwOnGet?: boolean } = {}): FakeStorage {
  const data = new Map<string, string>()
  return {
    data,
    writes: 0,
    getItem(key: string) {
      if (options.throwOnGet) throw new Error('storage read refused')
      return data.has(key) ? (data.get(key) as string) : null
    },
    setItem(key: string, value: string) {
      if (options.throwOnWrite) {
        const error = new Error('QuotaExceededError: storage full')
        error.name = 'QuotaExceededError'
        throw error
      }
      this.writes += 1
      data.set(key, value)
    },
    removeItem(key: string) {
      data.delete(key)
    },
    key(index: number) {
      return [...data.keys()][index] ?? null
    },
    get length() {
      return data.size
    },
  }
}

// ---- fake GitHub ------------------------------------------------------------------

export interface FakeResponseInit {
  status?: number
  body?: unknown
  text?: string
  headers?: Record<string, string>
  /** Throw instead of answering (network failure). */
  fail?: boolean
  /** Delay before answering, in milliseconds. */
  delayMs?: number
}

export interface FakeFetchLog {
  urls: string[]
  headers: Array<Record<string, string> | undefined>
}

export type FakeFetch = ((input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  json(): Promise<unknown>
  text(): Promise<string>
}>) & { log: FakeFetchLog }

function responseOf(init: FakeResponseInit) {
  const status = init.status ?? 200
  const headers = new Map(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
  const bodyText = init.text ?? (init.body === undefined ? '' : JSON.stringify(init.body))
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    async json() {
      if (bodyText === '') throw new SyntaxError('Unexpected end of JSON input')
      return JSON.parse(bodyText) as unknown
    },
    async text() {
      return bodyText
    },
  }
}

/** Route table: exact URL pathname (without query) → response. */
export function fakeFetch(routes: Record<string, FakeResponseInit | ((url: string) => FakeResponseInit)>): FakeFetch {
  const log: FakeFetchLog = { urls: [], headers: [] }
  const fn = async (input: string, init?: { headers?: Record<string, string> }) => {
    const url = new URL(input)
    log.urls.push(input)
    log.headers.push(init?.headers)
    const handler = routes[url.pathname]
    const chosen = typeof handler === 'function' ? handler(input) : handler
    const response = responseOf(chosen ?? { status: 404, body: { message: 'Not Found' } })
    if (chosen?.fail) throw new TypeError('fetch failed: simulated network error')
    if (chosen?.delayMs) await new Promise((resolve) => setTimeout(resolve, chosen.delayMs))
    return response
  }
  return Object.assign(fn, { log })
}

/** A GitHub API origin prefix every constructed URL must start with. */
export const API_ORIGIN = 'https://api.github.com'
