/**
 * M7 token-handling tests.
 *
 * The optional visitor token may only travel to api.github.com as an
 * Authorization header. It must never appear in a URL, a cache entry, a
 * storage key/value, a console call or an error message — including on the
 * failure paths (rate limit, network error, malformed body).
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ingestPublicRepo } from '../ingest/ingest'
import { ingestRevisionPair } from '../ingest/revisionPair'
import { saveGraphSnapshot } from '../ingest/cache'
import { API_ORIGIN, fakeFetch, fakeStorage } from './helpers/hostile'

const TOKEN = 'ghp_M7TESTTOKEN_donotleak_9f3a'
const SHA = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)

function b64(text: string): string {
  return btoa(text)
}

function singleRoutes() {
  return {
    '/repos/acme/widget': { body: { full_name: 'acme/widget', default_branch: 'main', private: false } },
    '/repos/acme/widget/commits/main': { body: { sha: SHA } },
    [`/repos/acme/widget/git/trees/${SHA}`]: { body: { tree: [{ path: 'src/a.ts', type: 'blob', sha: 'blob-a', size: 20 }] } },
    '/repos/acme/widget/git/blobs/blob-a': { body: { encoding: 'base64', content: b64('export const a = 1\n') } },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

function expectNoToken(text: string, label: string): void {
  expect(text.includes(TOKEN), `${label} leaked the token`).toBe(false)
}

describe('visitor token never leaves the Authorization header', () => {
  it('sends it only as a header on every request, never in a URL', async () => {
    const fetchLike = fakeFetch(singleRoutes())
    await ingestPublicRepo('acme/widget', { fetchLike, token: TOKEN })
    expect(fetchLike.log.urls.length).toBeGreaterThan(0)
    for (const url of fetchLike.log.urls) expectNoToken(url, 'request URL')
    for (const headers of fetchLike.log.headers) {
      expect(headers?.Authorization).toBe(`Bearer ${TOKEN}`)
    }
    expect(fetchLike.log.urls.every((url) => url.startsWith(API_ORIGIN))).toBe(true)
  })

  it('keeps it out of console output on success and failure', async () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map((level) =>
      vi.spyOn(console, level as 'log').mockImplementation(() => undefined),
    )
    await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(singleRoutes()), token: TOKEN })
    const limited = { '/repos/acme/widget': { status: 403, headers: { 'x-ratelimit-remaining': '0' } } }
    const error = await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch(limited), token: TOKEN }).catch((e: unknown) => e)
    expect(error).toBeTruthy()
    const failed = await ingestPublicRepo('acme/widget', { fetchLike: fakeFetch({ '/repos/acme/widget': { fail: true } }), token: TOKEN }).catch((e: unknown) => e)
    expect((failed as Error).message).toBeTruthy()
    for (const spy of spies) {
      for (const call of spy.mock.calls) expectNoToken(JSON.stringify(call), 'console call')
    }
    expectNoToken((error as Error).message, 'rate-limit error message')
    expectNoToken((failed as Error).message, 'network error message')
  })

  it('never writes it into a cached snapshot, key or index', async () => {
    const fetchLike = fakeFetch(singleRoutes())
    const result = await ingestPublicRepo('acme/widget', { fetchLike, token: TOKEN })
    const storage = fakeStorage()
    const saved = saveGraphSnapshot(result.graph, result.notes, storage)
    expect(saved.saved).toBe(true)
    for (const [key, value] of storage.data.entries()) {
      expectNoToken(key, 'storage key')
      expectNoToken(value, 'storage value')
    }
    expect(storage.data.size).toBeGreaterThan(0)
  })

  it('does not leak on the revision-pair path either', async () => {
    const routes = {
      '/repos/acme/widget': { body: { private: false, visibility: 'public' } },
      '/repos/acme/widget/commits/v1': { body: { sha: SHA } },
      '/repos/acme/widget/commits/v2': { body: { sha: SHA2 } },
      [`/repos/acme/widget/git/trees/${SHA}`]: { body: { tree: [{ path: 'src/a.ts', type: 'blob', sha: 'b1', size: 20 }] } },
      [`/repos/acme/widget/git/trees/${SHA2}`]: { body: { tree: [{ path: 'src/a.ts', type: 'blob', sha: 'b2', size: 21 }] } },
      '/repos/acme/widget/git/blobs/b1': { body: { encoding: 'base64', content: b64('export const a = 1\n') } },
      '/repos/acme/widget/git/blobs/b2': { body: { encoding: 'base64', content: b64('export const a = 2\n') } },
    }
    const fetchLike = fakeFetch(routes)
    const result = await ingestRevisionPair({ repo: 'acme/widget', before: 'v1', after: 'v2' }, { fetchLike, token: TOKEN })
    expect(result.comparison.selectedFiles).toBe(1)
    for (const url of fetchLike.log.urls) expectNoToken(url, 'revision-pair URL')
    for (const headers of fetchLike.log.headers) expect(headers?.Authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('uses no token header when none is supplied', async () => {
    const fetchLike = fakeFetch(singleRoutes())
    await ingestPublicRepo('acme/widget', { fetchLike })
    for (const headers of fetchLike.log.headers) expect(headers?.Authorization).toBeUndefined()
  })
})

it('checks visibility before any authenticated survey or comparison reads source', async () => {
  for (const body of [{ private: true }, { private: false, visibility: 'internal' }, {}]) {
    const fetchLike = fakeFetch({ '/repos/acme/widget': { body } })
    const options = { fetchLike, token: TOKEN }
    await expect(ingestPublicRepo('acme/widget', options)).rejects.toThrow(/Only public/)
    await expect(ingestRevisionPair({ repo: 'acme/widget', before: 'v1', after: 'v2' }, options))
      .rejects.toThrow(/Only public/)
    expect(fetchLike.log.urls.map(url => new URL(url).pathname)).toEqual(['/repos/acme/widget', '/repos/acme/widget'])
  }
})
