/**
 * GitHub public-repository intake:
 *   - ONLY public GitHub URLs with an allowlisted shape are accepted;
 *     arbitrary hosts, credentials, private paths and exotic refs are rejected.
 *   - The analyzed commit SHA is pinned at the start; tree+blobs must match it.
 *   - Downloaded code is NEVER executed — text goes to the static parser only.
 *   - Hard size caps: tree size, file count, per-file bytes; every reduction
 *     is reported honestly in coverage notes.
 *   - Rate limiting is surfaced to the user, never hidden.
 *
 * All requests go to `api.github.com` REST endpoints that send CORS headers,
 * so this works from a static host as well as from local development.
 */

import { quotaHeaders, type Quota } from './quota'

const API_ORIGIN = 'https://api.github.com'

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
/** GitHub repo names: letters, digits, `.`, `-`, `_`. No `/`. Bounded length. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/
/** Conservative ref grammar: no `..`, no whitespace, no backslashes, no leading `-`. */
export const REF_PATTERN = /^(?!-)[A-Za-z0-9](?![A-Za-z0-9]*\.\.)[A-Za-z0-9._\-/]{0,198}$/

export interface GitHubRepoRef {
  owner: string
  repo: string
  /** null = repository default branch. */
  ref: string | null
}

/**
 * Parse and VALIDATE a user-supplied URL or `owner/repo` shorthand.
 * Returns null for anything that is not a plain public GitHub reference —
 * including but not limited to: non-github hosts, credentials in URLs,
 * `git@`/SSH forms, paths into settings/blob views with exotic refs.
 */
export function parseGitHubUrl(input: string): GitHubRepoRef | null {
  const trimmed = input.trim()
  if (trimmed === '' || trimmed.length > 500) return null
  const ref: GitHubRepoRef | null = trimmed.startsWith('https://github.com/')
    ? parseWebUrl(trimmed)
    : trimmed.startsWith('http://github.com/')
      ? parseWebUrl(trimmed.replace(/^http:/, 'https:'))
      : /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(trimmed)
        ? parseShorthand(trimmed)
        : null
  return ref
}

function parseShorthand(shorthand: string): GitHubRepoRef | null {
  const [owner, repo] = shorthand.split('/')
  return validRef({ owner, repo, ref: null })
}

function parseWebUrl(url: string): GitHubRepoRef | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com') return null
  if (parsed.username !== '' || parsed.password !== '') return null // credentials — reject
  const segments = decodedSegments(parsed)
  if (segments.length < 2) return null
  const [owner, repo, kind, ...rest] = segments
  if (kind === undefined) return validRef({ owner, repo, ref: null })
  if (kind !== 'tree') return null // blobs/settings/internal views are out of scope
  const ref = rest.join('/')
  if (ref === '' || !REF_PATTERN.test(ref)) return null
  return validRef({ owner, repo, ref })
}

function decodedSegments(url: URL): string[] {
  try {
    return url.pathname.split('/').filter((s) => s !== '').map((s) => decodeURIComponent(s))
  } catch {
    return []
  }
}

function validRef(candidate: GitHubRepoRef): GitHubRepoRef | null {
  if (!OWNER_PATTERN.test(candidate.owner)) return null
  if (!REPO_PATTERN.test(candidate.repo)) return null
  if (candidate.ref != null && !REF_PATTERN.test(candidate.ref)) return null
  return candidate
}

// ---- HTTP layer ---------------------------------------------------------------------------

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'GitHubError'
  }
}

export class GitHubRateLimitError extends Error {
  constructor(message: string, readonly resetAt: string | null) {
    super(message)
    this.name = 'GitHubRateLimitError'
  }
}

export interface FetchLike {
  (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal; cache?: RequestCache; redirect?: RequestRedirect; credentials?: RequestCredentials }): Promise<{
    ok: boolean
    status: number
    headers: { get(name: string): string | null }
    json(): Promise<unknown>
    text(): Promise<string>
  }>
}

export interface FetchJsonResult {
  data: unknown
  remaining: number | null
}

export function createGitHubClientOptions(
  token: string | null | undefined,
  fetchLike: FetchLike = globalThis.fetch.bind(globalThis) as unknown as FetchLike,
  onQuota?: (quota: Quota) => void,
  signal?: AbortSignal,
): { fetchJson: (path: string) => Promise<FetchJsonResult> } {
  let stopped: GitHubRateLimitError | undefined
  let latest: Quota | undefined
  const fetchJson = async (path: string): Promise<FetchJsonResult> => {
    signal?.throwIfAborted()
    if (stopped) throw stopped
    const url = `${API_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
    if (token && token.trim() !== '') headers.Authorization = `Bearer ${token.trim()}`
    let response
    try {
      response = await fetchLike(url, { headers, signal, credentials: 'omit', redirect: 'error', cache: 'no-store' })
    } catch {
      signal?.throwIfAborted()
      // Transport exceptions can contain request details, including headers.
      throw new GitHubError('Network request to api.github.com failed. Check the connection and retry.', 0)
    }
    signal?.throwIfAborted()
    const quota = quotaHeaders(response.headers)
    const { remaining, reset, retry } = quota
    let limited = response.status === 429 || (response.status === 403 && (remaining === 0 || retry !== null))
    if (!limited && response.status === 403) {
      // Permission failures are distinct. Never echo an untrusted API response.
      try {
        const body = await response.json() as { message?: unknown }
        limited = typeof body?.message === 'string' && /rate limit|abuse detection/i.test(body.message)
      } catch { /* keep the original permission error */ }
    }
    // A successful last request stops new work. Earlier requests may still
    // have valid responses in flight and must be allowed to finish.
    if (limited || (remaining === 0 && !stopped)) {
      const until = remaining === 0 ? Math.max(retry ?? 0, reset ?? 0) : retry ?? (remaining === null ? reset : null)
      quota.retry = until && until > Date.now() ? until : Date.now() + 60_000
      stopped = new GitHubRateLimitError(
        remaining === 0 ? 'GitHub has no requests left for this connection.' : 'GitHub is temporarily limiting requests.',
        until && until > Date.now() ? String(Math.ceil(until / 1000)) : null)
    }
    // Concurrent downloads may return out of order within one reset window.
    if (limited || (remaining !== null && (!latest || latest.reset !== reset || remaining <= (latest.remaining ?? Infinity)))) {
      latest = quota
      onQuota?.(quota)
    }
    if (limited) throw stopped
    if (!response.ok) throw new GitHubError(`GitHub API returned ${response.status} for ${new URL(url).pathname}`, response.status)
    let data: unknown
    try {
      data = await response.json()
    } catch {
      // A 200 with an HTML error page (proxy, captive portal) or an empty body
      // is a malformed API response, not a JSON parser crash leaking upward.
      throw new GitHubError(`GitHub API returned an unreadable body for ${new URL(url).pathname}`, response.status)
    }
    return { data, remaining }
  }
  return { fetchJson }
}


// ---- shape parsers -------------------------------------------------------------------------

export interface RepoMeta {
  fullName: string
  defaultBranch: string
  description: string | null
  stars: number | null
}

// A token can see repositories outside the public scope. Fail closed when
// visibility cannot be established, before reading any source or caching it.
export function requirePublicRepository(data: unknown): void {
  const meta = data as { private?: unknown; visibility?: unknown } | null
  if (meta?.private !== false || (meta.visibility !== undefined && meta.visibility !== 'public')) {
    throw new GitHubError('Only public GitHub repositories can be analyzed. Check the repository visibility.', 0)
  }
}

export function parseRepoMeta(data: unknown): RepoMeta | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as Record<string, unknown>
  if (typeof record.full_name !== 'string' || typeof record.default_branch !== 'string') return null
  return {
    fullName: record.full_name,
    defaultBranch: record.default_branch,
    description: typeof record.description === 'string' ? record.description : null,
    stars: typeof record.stargazers_count === 'number' ? record.stargazers_count : null,
  }
}

export interface CommitRef {
  sha: string
  committedAt: string | null
}

export function parseCommitSha(data: unknown): CommitRef | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as Record<string, unknown>
  if (typeof record.sha !== 'string' || !/^[0-9a-f]{40}$/.test(record.sha)) return null
  const commit = typeof record.commit === 'object' && record.commit !== null ? record.commit as Record<string, unknown> : null
  const author = commit && typeof commit.author === 'object' && commit.author !== null ? commit.author as Record<string, unknown> : null
  return { sha: record.sha, committedAt: author && typeof author.date === 'string' ? author.date : null }
}

export type TreeEntryType = 'blob' | 'tree'

export interface TreeEntry {
  path: string
  type: TreeEntryType
  /** blob SHA used for contents fetch. */
  blobSha: string | null
  size: number | null
}

export function parseTree(data: unknown): { entries: TreeEntry[]; truncated: boolean } {
  if (typeof data !== 'object' || data === null) throw new GitHubError('malformed tree response', 0)
  const record = data as Record<string, unknown>
  const tree = Array.isArray(record.tree) ? record.tree : []
  const entries: TreeEntry[] = []
  for (const item of tree) {
    if (typeof item !== 'object' || item === null) continue
    const node = item as Record<string, unknown>
    const path = typeof node.path === 'string' ? node.path : null
    const type = node.type === 'blob' ? 'blob' : node.type === 'tree' ? 'tree' : null
    if (!path || !type || isUnsafePath(path)) continue // path traversal / weird entries dropped hard
    entries.push({
      path,
      type,
      blobSha: type === 'blob' && typeof node.sha === 'string' ? node.sha : null,
      size: typeof node.size === 'number' ? node.size : null,
    })
  }
  const order = new Map(entries.map((entry, i) => [entry.path, i]))
  entries.sort((a, b) => a.path.localeCompare(b.path) || (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0))
  return { entries, truncated: record.truncated === true }
}

/** Reject path traversal, Windows separators and any control characters. */
function isUnsafePath(path: string): boolean {
  if (path.includes('..') || path.includes('\\') || path.includes('\u0000')) return true
  const segments = path.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return true
  // eslint-disable-next-line no-control-regex -- we deliberately scan for control characters
  if (/[\u0000-\u001f\u007f]/.test(path)) return true
  return false
}

export function parseBlobBase64(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as Record<string, unknown>
  if (record.encoding !== 'base64' || typeof record.content !== 'string') return null
  try {
    return decodeBase64Text(record.content)
  } catch {
    // Invalid base64 is a malformed blob, not an exception: callers count it as
    // a failed download so the file is omitted from both sides honestly.
    return null
  }
}

function decodeBase64Text(base64: string): string {
  const compact = base64.replace(/\s/g, '')
  if (typeof atob === 'function') {
    const binary = atob(compact)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  }
  // Node availability (headless tests / SSR): decode via Buffer when present.
  const nodeBuffer = (globalThis as unknown as {
    Buffer?: { from(input: string, encoding: string): { toString(encoding: string): string } }
  }).Buffer
  if (nodeBuffer) return nodeBuffer.from(compact, 'base64').toString('utf-8')
  return ''
}
