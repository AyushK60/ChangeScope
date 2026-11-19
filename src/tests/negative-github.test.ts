/**
 * M7 independent negative tests — hostile GitHub API responses.
 *
 * Contract: the client talks only to https://api.github.com, treats every
 * response body as untrusted, surfaces typed errors, never lets a tree entry
 * name a path outside the repository root, and keeps every declared cap.
 */

import { describe, expect, it } from 'vitest'
import { ingestPublicRepo, RepoTooLargeError } from '../ingest/ingest'
import { ingestRevisionPair, RevisionNotFoundError, RevisionPinError } from '../ingest/revisionPair'
import { GitHubError, GitHubRateLimitError, parseBlobBase64, parseTree } from '../ingest/github'
import { API_ORIGIN, fakeFetch, type FakeResponseInit } from './helpers/hostile'

const SHA_A = 'a'.repeat(40)
const SHA_C = 'c'.repeat(40)

/** Base64 of ASCII text (Node's global btoa; the fixtures are all ASCII). */
function b64(text: string): string {
  return btoa(text)
}

const HOSTILE_TREE_ENTRIES = [
  { path: 'src/a.ts', type: 'blob', sha: 'blob-a', size: 40 },
  { path: 'src/b.ts', type: 'blob', sha: 'blob-b', size: 40 },
  { path: '../escape.ts', type: 'blob', sha: 'blob-escape', size: 10 },
  { path: '/absolute.ts', type: 'blob', sha: 'blob-abs', size: 10 },
  { path: 'C:\\windows\\x.ts', type: 'blob', sha: 'blob-win', size: 10 },
  { path: 'bad\u0000name.ts', type: 'blob', sha: 'blob-nul', size: 10 },
  { path: 'double//slash.ts', type: 'blob', sha: 'blob-double', size: 10 },
  { path: 'src/a.ts', type: 'blob', sha: 'blob-duplicate', size: 5 },
  { path: 'link.ts', type: 'symlink', sha: 'blob-link', size: 10 },
  { path: 'vendor', type: 'commit', sha: 'tree-sub', size: 0 },
  { path: 'negative.ts', type: 'blob', sha: 'blob-negative', size: -5 },
  { path: 'nonnumeric.ts', type: 'blob', sha: 'blob-nonnum', size: 'huge' },
  { path: 'missing-sha.ts', type: 'blob', size: 10 },
  { path: 'huge.ts', type: 'blob', sha: 'blob-huge', size: 1e308 },
]

type Routes = Record<string, FakeResponseInit | ((url: string) => FakeResponseInit)>

function baseRoutes(entries: unknown[], blobs: Record<string, { content: string; encoding?: string }>): Routes {
  const routes: Routes = {
    '/repos/acme/widget': { body: { full_name: 'acme/widget', default_branch: 'main' } },
    '/repos/acme/widget/commits/main': { body: { sha: SHA_A } },
    [`/repos/acme/widget/git/trees/${SHA_A}`]: { body: { tree: entries, truncated: false } },
  }
  for (const [sha, blob] of Object.entries(blobs)) {
    routes[`/repos/acme/widget/git/blobs/${sha}`] = { body: { encoding: blob.encoding ?? 'base64', content: blob.content } }
  }
  return routes
}

function expectApiOnly(urls: string[]): void {
  for (const url of urls) expect(url.startsWith(API_ORIGIN)).toBe(true)
}

describe('single-revision ingest against hostile trees and blobs', () => {
  it('drops unsafe and malformed entries and keeps only real in-repo files', async () => {
    const fetchLike = fakeFetch(
      baseRoutes(HOSTILE_TREE_ENTRIES, {
        'blob-a': { content: b64("import './b'\n") },
        'blob-b': { content: b64('export const b = 1\n') },
      }),
    )
    const result = await ingestPublicRepo('acme/widget', { fetchLike })
    expect(result.graph.nodes.map((n) => n.path).sort()).toEqual(['src/a.ts', 'src/b.ts'])
    expect(result.graph.nodes.every((n) => !n.path.includes('..') && !n.path.includes('\\'))).toBe(true)
    expect(result.graph.edges.map((e) => [e.source, e.target])).toEqual([['src/a.ts', 'src/b.ts']])
    expectApiOnly(fetchLike.log.urls)
    expect(fetchLike.log.urls.some((url) => url.includes('escape') || url.includes('duplicate'))).toBe(false)
  })

  it('refuses a truncated tree with a typed too-large error', async () => {
    const routes = baseRoutes([{ path: 'a.ts', type: 'blob', sha: 'x', size: 1 }], {})
    routes[`/repos/acme/widget/git/trees/${SHA_A}`] = { body: { tree: [{ path: 'a.ts', type: 'blob', sha: 'x', size: 1 }], truncated: true } }
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(routes) })).rejects.toBeInstanceOf(RepoTooLargeError)
  })

  it('handles a 100k-entry tree without blowing up', async () => {
    const entries: Array<Record<string, unknown>> = Array.from({ length: 100_000 }, (_, i) => ({ path: `dir${i % 500}/file${i}.txt`, type: 'tree', sha: `t${i}` }))
    entries.push({ path: 'src/a.ts', type: 'blob', sha: 'blob-a', size: 20 })
    const routes = baseRoutes(entries, { 'blob-a': { content: b64('export const a = 1\n') } })
    const started = performance.now()
    const result = await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(routes) })
    expect(result.graph.nodes.map((n) => n.path)).toEqual(['src/a.ts'])
    expect(performance.now() - started).toBeLessThan(5000)
  })

  it('turns invalid base64 into a failed download, not an exception', async () => {
    const routes = baseRoutes([{ path: 'src/a.ts', type: 'blob', sha: 'blob-bad', size: 10 }], {
      'blob-bad': { content: '!!! not base64 !!!' },
    })
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(routes) })).rejects.toBeInstanceOf(GitHubError)
    expect(() => parseBlobBase64({ encoding: 'base64', content: '!!!' })).not.toThrow()
    expect(parseBlobBase64({ encoding: 'base64', content: '!!!' })).toBeNull()
    expect(parseBlobBase64({ encoding: 'utf-8', content: 'x' })).toBeNull()
  })

  it('decodes non-UTF8 bytes with replacement characters instead of failing', async () => {
    // Base64 of [0xFF, 0xFE, 0x41, 0x0A]: invalid UTF-8 by construction.
    const routes = baseRoutes([{ path: 'src/x.ts', type: 'blob', sha: 'blob-utf', size: 4 }], {
      'blob-utf': { content: '//5BCg==' },
    })
    const result = await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(routes) })
    expect(result.graph.nodes.map((n) => n.path)).toEqual(['src/x.ts'])
  })

  it('enforces the total budget on decoded bytes, not on declared sizes', async () => {
    const large = 'export const x = 1\n'.repeat(200) // ~3.8 KB decoded, declared as 5 bytes
    const routes = baseRoutes(
      [
        { path: 'src/a.ts', type: 'blob', sha: 'blob-1', size: 5 },
        { path: 'src/b.ts', type: 'blob', sha: 'blob-2', size: 5 },
      ],
      { 'blob-1': { content: b64(large) }, 'blob-2': { content: b64(large) } },
    )
    const result = await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(routes), maxTotalBytes: large.length + 100 })
    expect(result.graph.nodes.length).toBe(1)
    expect(result.notes.join(' ')).toMatch(/after decode|budget/)
  })

  it('classifies unreadable 200 bodies, empty bodies, redirects and network failures', async () => {
    const html = { '/repos/acme/widget': { status: 200, text: '<html>proxy error</html>' } }
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(html) })).rejects.toBeInstanceOf(GitHubError)
    const empty = { '/repos/acme/widget': { status: 200, text: '' } }
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(empty) })).rejects.toBeInstanceOf(GitHubError)
    const redirect = { '/repos/acme/widget': { status: 301, headers: { location: 'https://evil.example/steal' } } }
    const redirectFetch = fakeFetch(redirect)
    await expect(ingestPublicRepo('acme/widget', { fetchLike: redirectFetch })).rejects.toBeInstanceOf(GitHubError)
    expectApiOnly(redirectFetch.log.urls)
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch({ '/repos/acme/widget': { fail: true } }) })).rejects.toBeInstanceOf(GitHubError)
  })

  it('distinguishes a real rate limit from a malformed rate-limit header', async () => {
    const limited = { '/repos/acme/widget': { status: 403, headers: { 'x-ratelimit-remaining': '0' } } }
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(limited) })).rejects.toBeInstanceOf(GitHubRateLimitError)
    const malformed = { '/repos/acme/widget': { status: 403, headers: { 'x-ratelimit-remaining': 'lots', 'x-ratelimit-reset': 'soon' } } }
    const error = await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(malformed) }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GitHubError)
    expect(error).not.toBeInstanceOf(GitHubRateLimitError)
    expect((error as GitHubError).status).toBe(403)
    const tooMany = { '/repos/acme/widget': { status: 429, headers: { 'x-ratelimit-remaining': '0' } } }
    await expect(ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(tooMany) })).rejects.toBeInstanceOf(GitHubRateLimitError)
  })

  it('ignores foreign hosts offered in response fields', async () => {
    const routes = baseRoutes([{ path: 'src/a.ts', type: 'blob', sha: 'blob-a', size: 20, url: 'https://evil.example/blob' }], {
      'blob-a': { content: b64('export const a = 1\n') },
    })
    routes['/repos/acme/widget'] = {
      body: { full_name: 'acme/widget', default_branch: 'main', html_url: 'https://evil.example/repo', clone_url: 'https://evil.example/x.git' },
    }
    const fetchLike = fakeFetch(routes)
    await ingestPublicRepo('acme/widget', { fetchLike })
    expectApiOnly(fetchLike.log.urls)
  })
})

describe('revision-pair ingest against hostile responses', () => {
  function pairRoutes(options: { beforeTree?: unknown[]; afterTree?: unknown[]; blobs?: Record<string, string>; truncated?: 'before' | 'after' | null } = {}): Routes {
    const routes: Routes = {}
    const safeBefore = options.beforeTree ?? [{ path: 'src/a.ts', type: 'blob', sha: 'before-a', size: 30 }]
    const safeAfter = options.afterTree ?? [{ path: 'src/a.ts', type: 'blob', sha: 'after-a', size: 30 }]
    routes['/repos/acme/widget/commits/v1'] = { body: { sha: SHA_A } }
    routes['/repos/acme/widget/commits/v2'] = { body: { sha: SHA_C } }
    routes[`/repos/acme/widget/git/trees/${SHA_A}`] = { body: { tree: safeBefore, truncated: options.truncated === 'before' } }
    routes[`/repos/acme/widget/git/trees/${SHA_C}`] = { body: { tree: safeAfter, truncated: options.truncated === 'after' } }
    for (const [sha, text] of Object.entries(options.blobs ?? {
      'before-a': 'export const a = 1\n',
      'after-a': "import './b'\nexport const a = 2\n",
    })) {
      routes[`/repos/acme/widget/git/blobs/${sha}`] = { body: { encoding: 'base64', content: b64(text) } }
    }
    return routes
  }

  it('keeps both sides inside the repository and reports typed comparison facts', async () => {
    const fetchLike = fakeFetch(pairRoutes({ afterTree: [
      { path: 'src/a.ts', type: 'blob', sha: 'after-a', size: 30 },
      { path: '../evil.ts', type: 'blob', sha: 'evil', size: 10 },
      { path: 'C:\\x.ts', type: 'blob', sha: 'win', size: 10 },
      { path: 'src/a.ts', type: 'blob', sha: 'dup', size: 10 },
    ] }))
    const result = await ingestRevisionPair({ repo: 'acme/widget', before: 'v1', after: 'v2' }, { fetchLike })
    expect(result.before.sha).toBe(SHA_A)
    expect(result.after.sha).toBe(SHA_C)
    expect(new Set([...result.before.graph.nodes, ...result.after.graph.nodes].map((n) => n.path))).toEqual(new Set(['src/a.ts']))
    expectApiOnly(fetchLike.log.urls)
  })

  it('holds the file cap and never invents an add from a dropped download', async () => {
    const files = Array.from({ length: 5 }, (_, i) => ({ path: `src/f${i}.ts`, type: 'blob', sha: `b${i}`, size: 20 }))
    const routes = pairRoutes({
      afterTree: files,
      beforeTree: files,
      blobs: { b0: 'export const x = 0\n', b1: 'placeholder', b2: 'export const x = 2\n', b3: 'export const x = 3\n', b4: 'export const x = 4\n' },
    })
    // Raw invalid base64 (not encoded text): the download must be dropped.
    routes['/repos/acme/widget/git/blobs/b1'] = { body: { encoding: 'base64', content: '!!!not base64!!!' } }
    const fetchLike = fakeFetch(routes)
    const result = await ingestRevisionPair({ repo: 'acme/widget', before: 'v1', after: 'v2' }, { fetchLike, maxFiles: 3 })
    expect(result.comparison.cappedCount).toBe(2)
    expect(result.comparison.selectedFiles).toBe(2)
    expect(result.comparison.droppedForDownloadCount).toBe(1)
    expect(result.before.graph.nodes.length).toBe(result.after.graph.nodes.length)
  })

  it('maps missing refs and moving refs to typed errors', async () => {
    const routes = pairRoutes()
    routes['/repos/acme/widget/commits/v1'] = { status: 404, body: { message: 'Not Found' } }
    await expect(ingestRevisionPair({ repo: 'acme/widget', before: 'v1', after: 'v2' }, { fetchLike: fakeFetch(routes) }))
      .rejects.toBeInstanceOf(RevisionNotFoundError)

    let call = 0
    const moving = fakeFetch({
      '/repos/acme/widget/commits/main': () => {
        call += 1
        return { body: { sha: call === 1 ? SHA_A : SHA_C } }
      },
    })
    await expect(ingestRevisionPair({ repo: 'acme/widget', before: 'main', after: 'main' }, { fetchLike: moving }))
      .rejects.toBeInstanceOf(RevisionPinError)
  })

  it('refuses a truncated side tree', async () => {
    await expect(ingestRevisionPair({ repo: 'acme/widget', before: 'v1', after: 'v2' }, { fetchLike: fakeFetch(pairRoutes({ truncated: 'after' })) }))
      .rejects.toBeInstanceOf(RepoTooLargeError)
  })

  it('rejects cross-repository and ref-smuggling inputs before any request', async () => {
    const fetchLike = fakeFetch(pairRoutes())
    await expect(ingestRevisionPair({ before: { repo: 'acme/a', ref: 'v1' }, after: { repo: 'acme/b', ref: 'v2' } }, { fetchLike }))
      .rejects.toThrow(/same repository/i)
    await expect(ingestRevisionPair({ repo: 'https://github.com/acme/widget/tree/main', before: 'v1', after: 'v2' }, { fetchLike }))
      .rejects.toThrow(/plain owner\/repo/i)
    expect(fetchLike.log.urls).toEqual([])
  })
})

describe('tree parser keeps hostile entries out of the file set', () => {
  it('accepts only blob entries with safe paths', () => {
    const { entries, truncated } = parseTree({ tree: HOSTILE_TREE_ENTRIES, truncated: false })
    expect(truncated).toBe(false)
    const paths = entries.map((e) => e.path)
    expect(paths).toContain('src/a.ts')
    expect(paths.some((p) => p.includes('..') || p.includes('\\') || p.includes('\u0000') || p.includes('//'))).toBe(false)
    expect(entries.filter((e) => e.type === 'tree').map((e) => e.path)).toEqual([])
    expect(() => parseTree({ tree: 'nope' })).not.toThrow()
    expect(parseTree({ tree: 'nope' }).entries).toEqual([])
  })
})
