/**
 * M6 revision-pair ingest tests: fake fetch only (never a real network call).
 * Every expected count below is derived BY HAND from the two-revision
 * "octo/widget" world defined here, before the engine was run.
 */

import { describe, expect, it } from 'vitest'
import { GitHubError, GitHubRateLimitError } from '../ingest/github'
import type { FetchLike } from '../ingest/github'
import { InvalidInputError, RepoTooLargeError } from '../ingest/ingest'
import {
  IngestAbortedError,
  ingestRevisionPair,
  parseRevisionPairInput,
  RevisionNotFoundError,
  RevisionPinError,
} from '../ingest/revisionPair'
import { validateRepositoryGraph } from '../graph/graphUtils'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

const encode = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

interface World {
  /** ref text -> commit sha (a missing ref is a 404). */
  refs: Record<string, string>
  /** commit sha -> { path: blobSha } */
  trees: Record<string, Record<string, string>>
  /** blobSha -> file text */
  blobs: Record<string, string>
  truncated?: Record<string, boolean>
}

type Hook = (url: string, callNumber: number) => { status: number; headers?: Record<string, string>; body?: unknown } | undefined
type CountingFetch = FetchLike & { calls: string[] }

function worldFetch(world: World, hook?: Hook): CountingFetch {
  const calls: string[] = []
  const fn = (async (input: string) => {
    calls.push(input)
    const forced = hook?.(input, calls.length)
    const respond = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
      ok: status < 400,
      status,
      headers: { get: (name: string) => headers[name] ?? null },
      json: async () => body,
      text: async () => JSON.stringify(body),
    })
    if (forced) return respond(forced.status, forced.body ?? {}, forced.headers)
    const commit = /\/commits\/([^/?]+)$/.exec(input)
    if (commit) {
      const sha = world.refs[decodeURIComponent(commit[1] as string)]
      return sha ? respond(200, { sha, commit: { author: { date: '2026-01-01T00:00:00Z' } } }) : respond(404, {})
    }
    const tree = /\/git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(input)
    if (tree) {
      const files = world.trees[tree[1] as string]
      if (!files) return respond(404, {})
      return respond(200, {
        truncated: world.truncated?.[tree[1] as string] === true,
        tree: Object.entries(files).map(([path, sha]) => ({ path, type: 'blob', sha, size: (world.blobs[sha] ?? '').length })),
      })
    }
    const blob = /\/git\/blobs\/([^/]+)$/.exec(input)
    if (blob) {
      const text = world.blobs[blob[1] as string]
      return text === undefined ? respond(404, {}) : respond(200, { encoding: 'base64', content: encode(text) })
    }
    throw new Error(`unmocked URL: ${input}`)
  }) as unknown as CountingFetch
  fn.calls = calls
  return fn
}

// ---- the hand-written two-revision repository ----------------------------------------------------
//
// v1 (A): package.json, app, legacy, shared/a, shared/b, store, util, util.test     (7 code files)
// v2 (B): package.json, tsconfig.json, added, app, shared/a, shared/b, store, util, util.test (7 code files)
// Union of code paths = 8: added, app, legacy, shared/a, shared/b, store, util, util.test.
const WIDGET: World = {
  refs: { v1: A, v2: B, 'also-v1': A, [A]: A, [B]: B },
  trees: {
    [A]: {
      'package.json': 'pkgA',
      'README.md': 'readme',
      'src/app.ts': 'app1',
      'src/legacy.ts': 'legacy1',
      'src/shared/a.ts': 'a1',
      'src/shared/b.ts': 'b1',
      'src/store.ts': 'store1',
      'src/util.ts': 'util1',
      'src/util.test.ts': 'ut1',
    },
    [B]: {
      'package.json': 'pkgA', // same blob on both sides
      'tsconfig.json': 'tsB', // only after
      'README.md': 'readme',
      'src/added.ts': 'added1',
      'src/app.ts': 'app2', // modified
      'src/shared/a.ts': 'a2', // modified
      'src/shared/b.ts': 'b1', // unchanged
      'src/store.ts': 'store1', // unchanged
      'src/util.ts': 'util1', // unchanged
      'src/util.test.ts': 'ut1', // unchanged
    },
  },
  blobs: {
    pkgA: JSON.stringify({ name: 'octo-widget' }),
    tsB: JSON.stringify({ compilerOptions: {} }),
    readme: '# widget\n',
    app1: "import { store } from './store'\nimport { util } from './util'\nexport const app = [store, util]\n",
    // app2 adds an import of a test file from a production file.
    app2: "import { store } from './store'\nimport { util } from './util'\nimport { fixture } from './util.test'\nexport const app = [store, util, fixture]\n",
    legacy1: "import { util } from './util'\nexport const legacy = util\n",
    a1: 'export const a = 1\n',
    // a2 imports b, which already imports a: a new cycle a <-> b.
    a2: "import { b } from './b'\nexport const a = b\n",
    b1: "import { a } from './a'\nexport const b = a\n",
    store1: "import { util } from './util'\nexport const store = util\n",
    util1: 'export const util = 1\n',
    ut1: "import { util } from './util'\nexport const fixture = util\n",
    // added1 has one unresolved relative import.
    added1: "import { util } from './util'\nimport { gone } from './missing'\nexport const added = [util, gone]\n",
  },
}

const edgeLines = (graph: { edges: Array<{ source: string; target: string }> }) =>
  graph.edges.map((e) => `${e.source} => ${e.target}`).sort()

describe('ingestRevisionPair — hand-derived two-revision repository', () => {
  async function run() {
    const fetchLike = worldFetch(WIDGET)
    const result = await ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike })
    return { fetchLike, result }
  }

  it('pins both refs to full SHAs and builds one valid graph per side', async () => {
    const { result } = await run()
    expect(result.before.sha).toBe(A)
    expect(result.after.sha).toBe(B)
    expect(result.before.requestedRef).toBe('v1')
    expect(result.identical).toBe(false)
    expect(result.identity.fullName).toBe('octo/widget')
    expect(result.before.graph.repository).toMatchObject({ source: 'github', identity: 'octo/widget', revision: A })
    expect(result.after.graph.repository.revision).toBe(B)
    expect(validateRepositoryGraph(result.before.graph)).toEqual([])
    expect(validateRepositoryGraph(result.after.graph)).toEqual([])
  })

  it('analyzes exactly the selected paths per side: added, removed, modified and unchanged files', async () => {
    const { result } = await run()
    expect(result.before.graph.nodes.map((n) => n.path).sort()).toEqual([
      'src/app.ts', 'src/legacy.ts', 'src/shared/a.ts', 'src/shared/b.ts', 'src/store.ts', 'src/util.test.ts', 'src/util.ts',
    ])
    expect(result.after.graph.nodes.map((n) => n.path).sort()).toEqual([
      'src/added.ts', 'src/app.ts', 'src/shared/a.ts', 'src/shared/b.ts', 'src/store.ts', 'src/util.test.ts', 'src/util.ts',
    ])
    // legacy.ts exists only before (a real remove); added.ts only after (a real add).
    expect(result.after.graph.nodes.some((n) => n.path === 'src/legacy.ts')).toBe(false)
    expect(result.before.graph.nodes.some((n) => n.path === 'src/added.ts')).toBe(false)
  })

  it('carries the blob SHA on every node (modified differs, unchanged is shared)', async () => {
    const { result } = await run()
    const blob = (graph: typeof result.before.graph, path: string) => graph.nodes.find((n) => n.path === path)?.blobSha
    expect(blob(result.before.graph, 'src/app.ts')).toBe('app1')
    expect(blob(result.after.graph, 'src/app.ts')).toBe('app2')
    expect(blob(result.before.graph, 'src/util.ts')).toBe('util1')
    expect(blob(result.after.graph, 'src/util.ts')).toBe('util1')
    expect(blob(result.after.graph, 'src/added.ts')).toBe('added1')
  })

  it('derives the exact import edges on each side (A -> B means A imports B)', async () => {
    const { result } = await run()
    expect(edgeLines(result.before.graph)).toEqual([
      'src/app.ts => src/store.ts',
      'src/app.ts => src/util.ts',
      'src/legacy.ts => src/util.ts',
      'src/shared/b.ts => src/shared/a.ts',
      'src/store.ts => src/util.ts',
      'src/util.test.ts => src/util.ts',
    ])
    expect(edgeLines(result.after.graph)).toEqual([
      'src/added.ts => src/util.ts',
      'src/app.ts => src/store.ts',
      'src/app.ts => src/util.test.ts', // production -> test
      'src/app.ts => src/util.ts',
      'src/shared/a.ts => src/shared/b.ts', // closes the new cycle a <-> b
      'src/shared/b.ts => src/shared/a.ts',
      'src/store.ts => src/util.ts',
      'src/util.test.ts => src/util.ts',
    ])
  })

  it('records the unresolved import on the after side only', async () => {
    const { result } = await run()
    expect(result.before.graph.unresolved).toEqual([])
    expect(result.after.graph.unresolved.map((u) => `${u.file}|${u.specifier}`)).toEqual(['src/added.ts|./missing'])
  })

  it('classifies the test file by its filename heuristic', async () => {
    const { result } = await run()
    expect(result.after.graph.nodes.find((n) => n.path === 'src/util.test.ts')?.kind).toBe('test')
    expect(result.after.graph.nodes.find((n) => n.path === 'src/app.ts')?.kind).not.toBe('test')
  })

  it('reports exact API-call and blob counts', async () => {
    const { fetchLike, result } = await run()
    // Calls: 2 commit lookups + 2 trees + 12 distinct blobs = 16.
    //   distinct blobs: before app1 legacy1 a1 b1 store1 util1 ut1 (7); after adds added1 app2 a2 (3);
    //   config pkgA (shared) and tsB (2)  => 12.
    // Assignments (blob uses): 7 + 7 code + 1 + 2 config = 17  => reused = 17 - 12 = 5
    //   (b1, store1, util1, ut1 and pkgA each reused once).
    expect(result.counts.apiCalls).toBe(16)
    expect(fetchLike.calls.length).toBe(16)
    expect(result.counts.blobsDownloaded).toBe(12)
    expect(result.counts.blobsReused).toBe(5)
    expect(result.counts.cappedCount).toBe(0)
    // Shared texts scanned once: b1, store1, util1, ut1 are scanned for the first side and reused by the second.
    expect(result.counts.scansReused).toBe(4)
    expect(fetchLike.calls.filter((c) => c.includes('/git/blobs/util1')).length).toBe(1)
  })

  it('reports the selection facts and the config difference', async () => {
    const { result } = await run()
    expect(result.comparison).toEqual({
      unionCodeFiles: 8,
      selectedFiles: 8,
      cappedCount: 0,
      oversizedCount: 0,
      droppedForDownloadCount: 0,
      vendoredCount: 0,
      coverageLabel: null,
    })
    expect(result.configDiffered).toEqual({ packageJson: false, tsconfig: true })
    expect(result.notes.join(' ')).toContain('tsconfig.json differs')
    expect(result.notes.join(' ')).not.toContain('package.json differs')
  })

  it('emits progress through the existing stages', async () => {
    const stages: string[] = []
    await ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, {
      fetchLike: worldFetch(WIDGET),
      onProgress: (p) => { if (stages[stages.length - 1] !== p.stage) stages.push(p.stage) },
    })
    expect(stages).toEqual(['meta', 'tree', 'blobs', 'parse', 'done'])
  })

  it('accepts the compare-URL form and reaches the same result', async () => {
    const result = await ingestRevisionPair('https://github.com/octo/widget/compare/v1...v2', { fetchLike: worldFetch(WIDGET) })
    expect(result.before.sha).toBe(A)
    expect(result.after.sha).toBe(B)
    expect(result.counts.apiCalls).toBe(16)
  })
})

describe('ingestRevisionPair — union selection under a cap', () => {
  // before: a b c d       after: c d e f      (c and d share blobs; union = a b c d e f)
  const CAPPED: World = {
    refs: { old: A, new: B },
    trees: {
      [A]: { 'a.ts': 'a1', 'b.ts': 'b1', 'c.ts': 'c1', 'd.ts': 'd1' },
      [B]: { 'c.ts': 'c1', 'd.ts': 'd1', 'e.ts': 'e1', 'f.ts': 'f1' },
    },
    blobs: {
      a1: 'export const a = 1\n', b1: 'export const b = 2\n', c1: 'export const c = 3\n',
      d1: 'export const d = 4\n', e1: 'export const e = 5\n', f1: 'export const f = 6\n',
    },
  }

  it('a cap smaller than the file count creates NO phantom adds or removes', async () => {
    const fetchLike = worldFetch(CAPPED)
    const result = await ingestRevisionPair({ repo: 'o/r', before: 'old', after: 'new' }, { fetchLike, maxFiles: 3 })
    // Union sorted: a b c d e f -> selected a b c; d e f are outside the selection on BOTH sides.
    expect(result.before.graph.nodes.map((n) => n.path)).toEqual(['a.ts', 'b.ts', 'c.ts'])
    // a and b are real removes (absent after). A per-side cap of 3 would have put d and e in the after graph
    // as phantom adds even though both exist before; the union rule keeps them out of both graphs.
    expect(result.after.graph.nodes.map((n) => n.path)).toEqual(['c.ts'])
    expect(result.comparison.cappedCount).toBe(3)
    expect(result.comparison.selectedFiles).toBe(3)
    expect(result.comparison.unionCodeFiles).toBe(6)
    expect(result.comparison.coverageLabel).toBe('3 of 6 code files')
    // Counts: 2 + 2 + 3 distinct blobs (a1 b1 c1) = 7 calls; assignments 4, reused 1 (c1 after).
    expect(result.counts.apiCalls).toBe(7)
    expect(result.counts.blobsDownloaded).toBe(3)
    expect(result.counts.blobsReused).toBe(1)
    expect(result.counts.cappedCount).toBe(3)
  })

  it('an uncapped run sees the true adds and removes instead', async () => {
    const result = await ingestRevisionPair({ repo: 'o/r', before: 'old', after: 'new' }, { fetchLike: worldFetch(CAPPED) })
    expect(result.before.graph.nodes.map((n) => n.path)).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts'])
    expect(result.after.graph.nodes.map((n) => n.path)).toEqual(['c.ts', 'd.ts', 'e.ts', 'f.ts'])
    expect(result.comparison.coverageLabel).toBeNull()
  })

  it('a file over the per-file cap on either side is on neither graph', async () => {
    const world: World = {
      ...CAPPED,
      blobs: { ...CAPPED.blobs, e1: `export const e = '${'x'.repeat(500)}'\n` },
    }
    const result = await ingestRevisionPair({ repo: 'o/r', before: 'old', after: 'new' }, { fetchLike: worldFetch(world), maxFileBytes: 100 })
    expect(result.comparison.oversizedCount).toBe(1)
    expect(result.after.graph.nodes.map((n) => n.path)).toEqual(['c.ts', 'd.ts', 'f.ts'])
    expect(result.before.graph.nodes.map((n) => n.path)).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts'])
    expect(result.comparison.coverageLabel).toBe('5 of 6 code files')
  })

  it('a failed blob download drops the path from BOTH sides (never a phantom remove)', async () => {
    // c1 is shared by both sides; its download fails with a 500.
    const fetchLike = worldFetch(CAPPED, (url) => (url.endsWith('/git/blobs/c1') ? { status: 500 } : undefined))
    const result = await ingestRevisionPair({ repo: 'o/r', before: 'old', after: 'new' }, { fetchLike })
    expect(result.comparison.droppedForDownloadCount).toBe(1)
    expect(result.before.graph.nodes.some((n) => n.path === 'c.ts')).toBe(false)
    expect(result.after.graph.nodes.some((n) => n.path === 'c.ts')).toBe(false)
    expect(result.comparison.coverageLabel).toBe('5 of 6 code files')
  })

  it('the total byte budget is checked over distinct blobs of the union', async () => {
    await expect(
      ingestRevisionPair({ repo: 'o/r', before: 'old', after: 'new' }, { fetchLike: worldFetch(CAPPED), maxTotalBytes: 50 }),
    ).rejects.toBeInstanceOf(RepoTooLargeError)
  })

  it('vendored code is skipped and counted, not compared', async () => {
    const world: World = {
      refs: { old: A, new: B },
      trees: {
        [A]: { 'a.ts': 'a1', 'node_modules/x/index.js': 'v1' },
        [B]: { 'a.ts': 'a1', 'node_modules/x/index.js': 'v2' },
      },
      blobs: { a1: 'export const a = 1\n', v1: 'module.exports = 1\n', v2: 'module.exports = 2\n' },
    }
    const result = await ingestRevisionPair({ repo: 'o/r', before: 'old', after: 'new' }, { fetchLike: worldFetch(world) })
    expect(result.comparison.vendoredCount).toBe(1)
    expect(result.before.graph.nodes.map((n) => n.path)).toEqual(['a.ts'])
    expect(result.comparison.unionCodeFiles).toBe(1)
  })
})

describe('ingestRevisionPair — identical, not-found, pinning, truncation, rate limit, cancellation', () => {
  it('a same-SHA comparison is valid: identical flag, one tree fetch, full reuse', async () => {
    const fetchLike = worldFetch(WIDGET)
    const result = await ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'also-v1' }, { fetchLike })
    expect(result.identical).toBe(true)
    expect(result.before.sha).toBe(A)
    expect(result.after.sha).toBe(A)
    expect(result.before.graph.nodes).toEqual(result.after.graph.nodes)
    expect(result.before.graph.edges).toEqual(result.after.graph.edges)
    // 2 commit lookups + 1 tree + 8 distinct blobs (7 code + package.json) = 11.
    // Assignments: 8 per side = 16  => reused = 16 - 8 = 8.
    expect(result.counts.apiCalls).toBe(11)
    expect(result.counts.blobsDownloaded).toBe(8)
    expect(result.counts.blobsReused).toBe(8)
    expect(result.configDiffered).toEqual({ packageJson: false, tsconfig: false })
  })

  it('an unknown ref is a typed 404 error naming the side', async () => {
    const fetchLike = worldFetch(WIDGET)
    const error = await ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'no-such-tag' }, { fetchLike }).catch((e) => e)
    expect(error).toBeInstanceOf(RevisionNotFoundError)
    expect(error).toMatchObject({ side: 'after', ref: 'no-such-tag', status: 404 })
    // Only the two commit lookups were made; no tree or blob was fetched.
    expect(fetchLike.calls.length).toBe(2)
  })

  it('GitHub answering 422 for an unknown revision is also a typed not-found error', async () => {
    const fetchLike = worldFetch(WIDGET, (url) => (url.endsWith('/commits/v2') ? { status: 422 } : undefined))
    const error = await ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike }).catch((e) => e)
    expect(error).toBeInstanceOf(RevisionNotFoundError)
    expect((error as RevisionNotFoundError).status).toBe(422)
  })

  it('a ref that resolves differently between the two lookups is a typed pin error', async () => {
    let lookups = 0
    const fetchLike = worldFetch(WIDGET, (url) => {
      if (!url.endsWith('/commits/main')) return undefined
      lookups += 1
      return { status: 200, body: { sha: lookups === 1 ? A : B } }
    })
    await expect(ingestRevisionPair({ repo: 'octo/widget', before: 'main', after: 'main' }, { fetchLike })).rejects.toBeInstanceOf(RevisionPinError)
    expect(lookups).toBe(2)
  })

  it('a full-SHA ref that resolves to a different commit is a typed pin error', async () => {
    const fetchLike = worldFetch(WIDGET, (url) => (url.endsWith(`/commits/${A}`) ? { status: 200, body: { sha: 'd'.repeat(40) } } : undefined))
    await expect(ingestRevisionPair({ repo: 'octo/widget', before: A, after: B }, { fetchLike })).rejects.toBeInstanceOf(RevisionPinError)
  })

  it('a truncated tree on the before side is a typed error', async () => {
    const fetchLike = worldFetch({ ...WIDGET, truncated: { [A]: true } })
    await expect(ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike })).rejects.toBeInstanceOf(RepoTooLargeError)
  })

  it('a truncated tree on the after side is a typed error', async () => {
    const fetchLike = worldFetch({ ...WIDGET, truncated: { [B]: true } })
    const error = await ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike }).catch((e) => e)
    expect(error).toBeInstanceOf(RepoTooLargeError)
    expect((error as Error).message).toContain('after')
  })

  it('a rate limit midway through the blobs surfaces as GitHubRateLimitError (no partial result)', async () => {
    // Calls 1-4 are lookups and trees; the 7th call is a blob download.
    const fetchLike = worldFetch(WIDGET, (_url, n) => (n === 7
      ? { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' } }
      : undefined))
    await expect(ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike })).rejects.toBeInstanceOf(GitHubRateLimitError)
  })

  it('a rate limit on the very first lookup also surfaces honestly', async () => {
    const fetchLike = worldFetch(WIDGET, () => ({ status: 429, headers: { 'x-ratelimit-remaining': '0' } }))
    await expect(ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike })).rejects.toBeInstanceOf(GitHubRateLimitError)
  })

  it('when every blob fails there is no silent empty comparison', async () => {
    const fetchLike = worldFetch(WIDGET, (url) => (url.includes('/git/blobs/') ? { status: 500 } : undefined))
    await expect(ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike })).rejects.toBeInstanceOf(GitHubError)
  })

  it('a pre-aborted signal stops before any API call', async () => {
    const fetchLike = worldFetch(WIDGET)
    const controller = new AbortController()
    controller.abort()
    await expect(
      ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike, signal: controller.signal }),
    ).rejects.toBeInstanceOf(IngestAbortedError)
    expect(fetchLike.calls).toEqual([])
  })

  it('a superseded run token stops the run after the call in flight', async () => {
    const fetchLike = worldFetch(WIDGET)
    await expect(
      ingestRevisionPair({ repo: 'octo/widget', before: 'v1', after: 'v2' }, { fetchLike, isCurrent: () => fetchLike.calls.length < 1 }),
    ).rejects.toBeInstanceOf(IngestAbortedError)
    expect(fetchLike.calls.length).toBe(1)
  })
})

describe('parseRevisionPairInput — input validation', () => {
  it('parses the compare URL form', () => {
    expect(parseRevisionPairInput('https://github.com/octo/widget/compare/v1.0...feature/x-2')).toEqual({
      owner: 'octo', repo: 'widget', beforeRef: 'v1.0', afterRef: 'feature/x-2',
    })
  })

  it('parses the owner/repo + two refs form and the per-side form', () => {
    expect(parseRevisionPairInput({ repo: 'octo/widget', before: A, after: 'main' })).toEqual({
      owner: 'octo', repo: 'widget', beforeRef: A, afterRef: 'main',
    })
    expect(parseRevisionPairInput({ before: { repo: 'Octo/Widget', ref: 'a' }, after: { repo: 'octo/widget', ref: 'b' } })).toMatchObject({
      owner: 'Octo', repo: 'Widget', beforeRef: 'a', afterRef: 'b',
    })
  })

  it.each([
    ['empty string', ''],
    ['blank', '   '],
    ['not a URL', 'octo/widget'],
    ['wrong host', 'https://gitlab.com/o/r/compare/a...b'],
    ['look-alike host', 'https://github.com.evil.io/o/r/compare/a...b'],
    ['credentials', 'https://user:pw@github.com/o/r/compare/a...b'],
    ['not a compare view', 'https://github.com/o/r/commits/a...b'],
    ['two-dot form', 'https://github.com/o/r/compare/a..b'],
    ['three sides', 'https://github.com/o/r/compare/a...b...c'],
    ['empty before', 'https://github.com/o/r/compare/...b'],
    ['empty after', 'https://github.com/o/r/compare/a...'],
    ['no separator', 'https://github.com/o/r/compare/a'],
    ['dot segment', 'https://github.com/o/r/compare/a...b/../c'],
    ['dot-dot in a ref', 'https://github.com/o/r/compare/a...b..c'],
    ['dot-dot after a hyphen in a ref', 'https://github.com/o/r/compare/a-b..c...d'],
    ['encoded dot-dot', 'https://github.com/o/r/compare/%2e%2e...b'],
    ['space', 'https://github.com/o/r/compare/a b...c'],
    ['newline', 'https://github.com/o/r/compare/a\n...b'],
    ['tab', 'https://github.com/o/r/compare/a\t...b'],
    ['backslash', 'https://github.com/o/r/compare/a\\b...c'],
    ['leading dash before', 'https://github.com/o/r/compare/-x...b'],
    ['leading dash after', 'https://github.com/o/r/compare/a...-b'],
    ['double slash in a ref', 'https://github.com/o/r/compare/a//b...c'],
    ['four dots in a row', 'https://github.com/o/r/compare/a....b'],
    ['colon (fork syntax)', 'https://github.com/o/r/compare/a...other:main'],
    ['extremely long ref', `https://github.com/o/r/compare/${'a'.repeat(300)}...b`],
    ['extremely long input', `https://github.com/o/r/compare/a...${'b'.repeat(700)}`],
    ['bad owner', 'https://github.com/owner-with-$/r/compare/a...b'],
  ])('rejects %s', (_label, input) => {
    expect(() => parseRevisionPairInput(input)).toThrow(InvalidInputError)
  })

  it.each([
    ['leading space', ' main'],
    ['trailing space', 'main '],
    ['inner space', 'ma in'],
    ['leading dash', '-main'],
    ['dot-dot', 'a..b'],
    ['dot-dot after a hyphen', 'a-b..c'],
    ['double slash', 'a//b'],
    ['trailing slash', 'main/'],
    ['backslash', 'a\\b'],
    ['empty', ''],
    ['extremely long', 'a'.repeat(300)],
    ['control character', 'a\u0000b'],
  ])('rejects the ref form with %s', (_label, ref) => {
    expect(() => parseRevisionPairInput({ repo: 'o/r', before: ref, after: 'main' })).toThrow(InvalidInputError)
    expect(() => parseRevisionPairInput({ repo: 'o/r', before: 'main', after: ref })).toThrow(InvalidInputError)
  })

  it('rejects different repositories on the two sides', () => {
    expect(() => parseRevisionPairInput({ before: { repo: 'o/r', ref: 'a' }, after: { repo: 'o/other', ref: 'b' } })).toThrow(InvalidInputError)
    expect(() => parseRevisionPairInput({ before: { repo: 'o/r', ref: 'a' }, after: { repo: 'p/r', ref: 'b' } })).toThrow(InvalidInputError)
  })

  it('rejects a ref smuggled through the repository field and hostile repositories', () => {
    expect(() => parseRevisionPairInput({ repo: 'o/r/tree/main', before: 'a', after: 'b' })).toThrow(InvalidInputError)
    expect(() => parseRevisionPairInput({ repo: 'https://github.com/o/r/tree/main', before: 'a', after: 'b' })).toThrow(InvalidInputError)
    expect(() => parseRevisionPairInput({ repo: 'https://evil.example/o/r', before: 'a', after: 'b' })).toThrow(InvalidInputError)
    expect(() => parseRevisionPairInput({ repo: '', before: 'a', after: 'b' })).toThrow(InvalidInputError)
  })

  it('rejects hostile input without making a single network call', async () => {
    const fetchLike = worldFetch(WIDGET)
    await expect(ingestRevisionPair('https://github.com/o/r/compare/a...b..c', { fetchLike })).rejects.toBeInstanceOf(InvalidInputError)
    await expect(
      ingestRevisionPair({ before: { repo: 'o/r', ref: 'a' }, after: { repo: 'x/y', ref: 'b' } }, { fetchLike }),
    ).rejects.toBeInstanceOf(InvalidInputError)
    expect(fetchLike.calls).toEqual([])
  })
})
