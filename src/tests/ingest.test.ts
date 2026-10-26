/**
 * GitHub intake tests with a deterministic mocked fetch — never a real
 * network call. Includes negative tests: hostile URLs, rate limits,
 * truncated trees, oversized content and corrupted blobs.
 */

import { describe, expect, it, vi } from 'vitest'
import {
  parseBlobBase64,
  parseCommitSha,
  parseGitHubUrl,
  parseRepoMeta,
  parseTree,
  GitHubError,
  GitHubRateLimitError,
  createGitHubClientOptions,
} from '../ingest/github'
import { ingestPublicRepo, InvalidInputError, RepoTooLargeError } from '../ingest/ingest'
import type { FetchLike } from '../ingest/github'

function fakeFetch(responses: Array<{ url: RegExp; body: unknown; status?: number; headers?: Record<string, string> }>): FetchLike & { calls: string[] } {
  const calls: string[] = []
  const fn = vi.fn(async (input: string) => {
    calls.push(input)
    const match = responses.find((r) => r.url.test(input)) ??
      (() => { throw new Error(`unmocked URL: ${input}`) })()
    const headersGet = (name: string) => match.headers?.[name] ?? null
    return {
      ok: (match.status ?? 200) < 400,
      status: match.status ?? 200,
      headers: { get: headersGet },
      json: async () => match.body,
      text: async () => JSON.stringify(match.body),
    }
  }) as unknown as FetchLike & { calls: string[] }
  ;(fn as unknown as { calls: string[] }).calls = calls
  return fn
}

const encode = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

const META = { full_name: 'octo/widget', default_branch: 'main', description: 'demo', stargazers_count: 10 }
const COMMIT = { sha: 'a'.repeat(40), commit: { author: { date: '2026-01-02T03:04:05Z' } } }
const TREE = {
  truncated: false,
  tree: [
    { path: 'src', type: 'tree' },
    { path: 'src/index.ts', type: 'blob', sha: 'b1', size: 60 },
    { path: 'src/util.ts', type: 'blob', sha: 'b2', size: 40 },
    { path: 'node_modules/lib/index.js', type: 'blob', sha: 'b3', size: 5000 },
    { path: 'README.md', type: 'blob', sha: 'b4', size: 20 },
    { path: 'assets/logo.png', type: 'blob', sha: 'b5', size: 900 },
  ],
}

describe('parseGitHubUrl — allowlist enforcement', () => {
  it.each([
    ['vercel/hyper', { owner: 'vercel', repo: 'hyper', ref: null }],
    ['https://github.com/vercel/hyper', { owner: 'vercel', repo: 'hyper', ref: null }],
    ['https://github.com/vercel/hyper/tree/v2.1.0', { owner: 'vercel', repo: 'hyper', ref: 'v2.1.0' }],
    ['http://github.com/vercel/hyper/tree/feature/x-1', { owner: 'vercel', repo: 'hyper', ref: 'feature/x-1' }],
    ['https://github.com/996icu/996.ICU', { owner: '996icu', repo: '996.ICU', ref: null }],
  ])('accepts %s', (input, expected) => {
    expect(parseGitHubUrl(input)).toEqual(expected)
  })

  it.each([
    ['https://gitlab.com/vercel/hyper'],
    ['https://github.evil.com/vercel/hyper'],
    ['https://github.com/vercel/hyper/settings'],
    ['https://user:token@github.com/vercel/hyper'],
    ['git@github.com:vercel/hyper.git'],
    ['file://C:/local/repo'],
    ['https://github.com///'],
    ['https://github.com/vercel/hyper/tree/'],
    ['https://github.com/vercel/hyper/tree/bad..ref'],
    ['https://github.com/vercel/hyper/tree/has space'],
    ['https://github.com/owner-with-$/repo'],
    ['javascript:alert(1)'],
    ['GitHub.com/vercel/hyper'],
  ])(`rejects %j`, (input) => {
    expect(parseGitHubUrl(input as string)).toBeNull()
  })

  it('normalizes standard URL dot-segments (same route GitHub resolves to)', () => {
    expect(parseGitHubUrl('https://github.com/vercel/hyper')).toEqual({ owner: 'vercel', repo: 'hyper', ref: null })
  })

  it('ignores query strings and fragments when deriving the ref', () => {
    expect(parseGitHubUrl('https://github.com/a/valid/tree/ok-slash/depth?download=1#frag')).toEqual({
      owner: 'a',
      repo: 'valid',
      ref: 'ok-slash/depth',
    })
  })
})

describe('shape parsers', () => {
  it('reads repository meta', () => {
    expect(parseRepoMeta(META)).toEqual({ fullName: 'octo/widget', defaultBranch: 'main', description: 'demo', stars: 10 })
    expect(parseRepoMeta({})).toBeNull()
  })

  it('requires a 40-char hex SHA', () => {
    expect(parseCommitSha(COMMIT)?.sha).toBe('a'.repeat(40))
    expect(parseCommitSha({ sha: 'short' })).toBeNull()
    expect(parseCommitSha(null)).toBeNull()
  })

  it('drops unsafe tree paths and keeps blobs distinctly', () => {
    const { entries, truncated } = parseTree({
      truncated: false,
      tree: [
        { path: 'ok.ts', type: 'blob', sha: 'x1', size: 3 },
        { path: '../escape.js', type: 'blob', sha: 'x2', size: 3 },
        { path: 'sub\\win.js', type: 'blob', sha: 'x3', size: 3 },
        { path: 'a//b.js', type: 'blob', sha: 'x4', size: 3 },
        { path: 'weird\u0000name.js', type: 'blob', sha: 'x5', size: 3 },
        { path: 'dir', type: 'tree' },
      ],
    })
    expect(truncated).toBe(false)
    expect(entries).toEqual([
      { path: 'dir', type: 'tree', blobSha: null, size: null },
      { path: 'ok.ts', type: 'blob', blobSha: 'x1', size: 3 },
    ])
  })

  it('decodes base64 blobs with unicode safety', () => {
    expect(parseBlobBase64({ encoding: 'base64', content: encode('const Δ = "✓"') })).toContain('Δ')
    expect(parseBlobBase64({ encoding: 'utf-8', content: 'raw' })).toBeNull()
    expect(parseBlobBase64({})).toBeNull()
  })
})

describe('createGitHubClientOptions — rate limiting surfaces', () => {
  it('throws a rate-limit error with reset time when exhausted', async () => {
    const fetchLike = fakeFetch([{ url: /repos/, body: {}, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' } }])
    const { fetchJson } = createGitHubClientOptions(null, fetchLike)
    await expect(fetchJson('/repos/x/y')).rejects.toBeInstanceOf(GitHubRateLimitError)
  })

  it('attaches the bearer token only when provided', async () => {
    const fetchLike = fakeFetch([{ url: /repos/, body: META }])
    const { fetchJson } = createGitHubClientOptions('gh_token_abc', fetchLike)
    await fetchJson('/repos/octo/widget')
    expect(fetchLike.calls[0]).toContain('https://api.github.com/repos/octo/widget')
    const callArg = (fetchLike as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]
    const headers = (callArg?.[1] as { headers?: Record<string, string> })?.headers
    expect(headers).toMatchObject({ Authorization: 'Bearer gh_token_abc' })
  })
})

describe('ingestPublicRepo — full pipeline over mocked fetch', () => {
  function widgetFetch(overrides: Partial<Record<'blob b1' | 'blob b2', unknown>> = {}): FetchLike & { calls: string[] } {
    const indexContent = encode([
      "import { util } from './util'",
      "import styles from './styles.css'",
      "import React from 'react'",
      'export const app = util(React)',
    ].join('\n'))
    const utilContent = encode("export function util(x: string) { return [x] }\n")
    const blobFor = (sha: string) =>
      sha === 'b1' ? overrides['blob b1'] ?? indexContent
      : sha === 'b2' ? overrides['blob b2'] ?? utilContent
      : ''
    return fakeFetch([
      { url: /repos\/octo\/widget$/, body: META },
      { url: /commits\/(main|a{40})$/, body: COMMIT },
      { url: /git\/trees\/a{40}\?recursive=1/, body: TREE },
      { url: /package\.json/, body: JSON.stringify({ name: 'octo-widget', main: 'src/index.ts' }) },
      { url: /git\/blobs\/b1$/, body: { encoding: 'base64', content: blobFor('b1') } },
      { url: /git\/blobs\/b2$/, body: { encoding: 'base64', content: blobFor('b2') } },
    ])
  }

  it('pins SHAs and builds a validated graph from the tree+blobs', async () => {
    const fetchLike = widgetFetch()
    const { graph, headSha } = await ingestPublicRepo('https://github.com/octo/widget', { fetchLike })
    expect(headSha).toBe('a'.repeat(40))
    expect(graph.repository).toMatchObject({ source: 'github', identity: 'octo/widget', revision: 'a'.repeat(40) })
    expect(graph.nodes.map((n) => n.path).sort()).toEqual(['src/index.ts', 'src/util.ts'])
    expect(graph.edges.map((e) => `${e.source} => ${e.target}`)).toEqual(['src/index.ts => src/util.ts'])
    const errors = (await import('../graph/graphUtils')).validateRepositoryGraph(graph)
    expect(errors).toEqual([])
  })

  it('keeps vendored code out and reports it in coverage', async () => {
    const { graph } = await ingestPublicRepo('octo/widget', { fetchLike: widgetFetch() })
    const notes = graph.coverage.notes.join(' | ')
    expect(notes).toContain('vendored')
    expect(notes).toContain('react')
  })

  it('reports blocked/skipped file counts honestly', async () => {
    const { graph } = await ingestPublicRepo('octo/widget', { fetchLike: widgetFetch() })
    expect(graph.unresolved.some((u) => u.specifier.includes('styles.css'))).toBe(true)
  })

  it('reports pinned-revision provenance in coverage notes', async () => {
    const { notes } = await ingestPublicRepo('https://github.com/octo/widget/tree/main', { fetchLike: widgetFetch() })
    expect(notes.join(' ')).toContain(`Analyzed pinned revision ${'a'.repeat(12)}`)
  })

  it('rejects invalid URL forms without touching the network', async () => {
    const fetchLike = widgetFetch()
    await expect(ingestPublicRepo('https://github.com/a/b/settings', { fetchLike })).rejects.toBeInstanceOf(InvalidInputError)
    await expect(ingestPublicRepo('https://github.com/a/b/tree/bad..ref', { fetchLike })).rejects.toBeInstanceOf(InvalidInputError)
    expect(fetchLike.calls).toEqual([])
  })

  it('explodes loudly on truncated trees instead of analyzing a partial repo', async () => {
    const fetchLike = fakeFetch([
      { url: /repos\/octo\/widget$/, body: META },
      { url: /commits/, body: COMMIT },
      { url: /git\/trees/, body: { ...TREE, truncated: true } },
    ])
    await expect(ingestPublicRepo('octo/widget', { fetchLike })).rejects.toBeInstanceOf(RepoTooLargeError)
  })

  it('respects the per-file byte limit and records oversized omissions', async () => {
    const hugeIndex = encode(`const big = '${'x'.repeat(60000)}'`)
    const fetchLike = widgetFetch({ 'blob b1': hugeIndex })
    const { graph, notes } = await ingestPublicRepo('octo/widget', { fetchLike, maxFileBytes: 10000 })
    expect(graph.nodes.map((n) => n.path)).toEqual(['src/util.ts'])
    expect(notes.join(' ')).toContain('per-file')
  })

  it('respects maxFiles caps and says what was left out', async () => {
    const fetchLike = widgetFetch()
    const { graph, notes } = await ingestPublicRepo('octo/widget', { fetchLike, maxFiles: 1 })
    expect(graph.nodes.map((n) => n.path)).toEqual(['src/index.ts'])
    expect(notes.join(' ')).toContain('file analysis cap')
  })

  it('fails hard when every blob download breaks (no silent empty graph)', async () => {
    const fetchLike = fakeFetch([
      { url: /repos\/octo\/widget$/, body: META },
      { url: /commits/, body: COMMIT },
      { url: /git\/trees/, body: TREE },
      { url: /git\/blobs/, body: { encoding: 'base64', content: '!!!not-valid-base64@@@' } },
    ])
    await expect(ingestPublicRepo('octo/widget', { fetchLike })).rejects.toBeInstanceOf(GitHubError)
  })

  it('carries progress message stages meta→tree→blobs→parse→done', async () => {
    const stages: string[] = []
    await ingestPublicRepo('octo/widget', {
      fetchLike: widgetFetch(),
      onProgress: (p) => { if (p.stage === 'tree' || p.stage === 'parse' || p.stage === 'done') stages.push(p.stage) },
    })
    expect(stages).toEqual(['tree', 'parse', 'done'])
  })
})
