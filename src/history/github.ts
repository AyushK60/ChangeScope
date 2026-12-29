import { MAX_HISTORY_BYTES, type HistoryFrame } from '../exchange/history'
import { cacheKeyFor } from '../ingest/cache'
import { createGitHubClientOptions, parseCommitSha, type FetchLike } from '../ingest/github'
import { RepoTooLargeError } from '../ingest/ingest'
import { ingestRevisionPair, parseRevisionPairInput } from '../ingest/revisionPair'
import { HistoryError, HistoryLimitError, utc, validateSnapshot } from '../exchange/validateHistory'

export type Slot = (HistoryFrame & { requested?: string; cached?: boolean }) |
  { status: 'unresolved'; requested: string; reason: 'unavailable' | 'limit' | 'duplicate' }
export interface Sequence {
  origin: 'github' | 'git' | 'synthetic'
  identity: string
  frames: Slot[]
}
type Ready = Extract<HistoryFrame, {status:'ready'}>
export type HistoryCache = Map<string, Ready>

export function parseRequest(repo: string, input: string) {
  const refs = input.trim().split(/[\s,]+/).map(ref => /^[a-f0-9]{40}$/i.test(ref) ? ref.toLowerCase() : ref)
  if (!/^(?:https:\/\/github\.com\/)?[\w-]+\/[\w.-]+$/.test(repo) || repo.endsWith('/.') || repo.endsWith('/..') ||
    refs.length > 6 || new Set(refs).size !== refs.length || /github_pat_|gh[pousr]_/i.test(input+repo))
    throw new HistoryError('Use a public owner/repository and 1–6 distinct refs.')
  try {
    const [{owner,repo: name}] = refs.map(ref => parseRevisionPairInput({repo, before:ref, after:ref}))
    return {identity: owner + '/' + name, refs}
  } catch {
    throw new HistoryError('Check the repository and each branch, tag or full SHA.')
  }
}

// Scope the pin cache to this screen. Moving names always resolve afresh.
// Each frame gets its own selection budget so it is independent of adjacent gaps.
export async function githubHistory(request: ReturnType<typeof parseRequest>, cache: HistoryCache,
  signal: AbortSignal, progress: (message: string) => void, transport: FetchLike = fetch): Promise<Sequence> {
  const {identity, refs} = request
  const frames: Slot[] = []
  const pins = new Set<string>()
  let calls = 0
  let limited = false
  let bytes = 0
  const key = (revision: string) => cacheKeyFor({source:'github', identity, revision})
  for (const requested of refs) {
    signal.throwIfAborted()
    const report = () => progress('Revision ' + (frames.length + 1) + ' of ' + refs.length + ' · ' + calls + ' API calls')
    report()
    let revision = /^[a-f0-9]{40}$/.test(requested) ? requested : null
    let committedAt: string | null = null
    const network: FetchLike = async (url, init) => {
      signal.throwIfAborted()
      if (limited) throw new Error()
      calls++
      report()
      const options = { ...init, credentials:'omit', redirect:'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) } satisfies RequestInit
      const response = await transport(url, options)
      if ([403,429].includes(response.status) || response.headers.get('x-ratelimit-remaining') === '0') limited = true
      return response
    }
    try {
      if (!revision || !cache.has(key(revision))) {
        const {data} = await createGitHubClientOptions(null, network).fetchJson('/repos/' + identity + '/commits/' + encodeURIComponent(requested))
        const pin = parseCommitSha(data)
        if (!pin || (revision && revision !== pin.sha)) throw new Error()
        revision = pin.sha
        // The shared parser returns author time. Only committer time belongs on this axis.
        const date = (data as {commit?: {committer?: {date?:unknown}}})?.commit?.committer?.date
        committedAt = utc(date) ? date : null
      }
      if (pins.has(revision)) {
        frames.push({status:'unresolved', requested, reason:'duplicate'})
        continue
      }
      pins.add(revision)
      const cached = cache.get(key(revision))
      let ready = cached
      let retryable = false
      if (!ready) {
        // Reuse the validated pin for both identical sides of the M6 reader.
        const sha = revision
        const fetchLike: FetchLike = (url, init) => url.endsWith('/commits/' + sha)
          ? Promise.resolve(Response.json({sha})) : network(url, init)
        const result = await ingestRevisionPair({repo:identity, before:sha, after:sha}, {signal,fetchLike})
        const graph = result.after.graph
        retryable = result.comparison.droppedForDownloadCount > 0
        if (limited && retryable) throw new Error()
        validateSnapshot(graph,'github',identity,sha)
        ready = {status:'ready', revision:sha, committedAt, graph}
      }
      signal.throwIfAborted()
      const size = new TextEncoder().encode(JSON.stringify(ready)).length
      if (bytes + size > MAX_HISTORY_BYTES) throw new RepoTooLargeError('History budget')
      bytes += size
      if (!cached && !retryable) {
        if (cache.size >= 6) cache.delete(cache.keys().next().value!)
        cache.set(key(revision), ready)
      }
      frames.push({...ready, requested, cached:!!cached})
    } catch (error) {
      signal.throwIfAborted()
      const reason = limited || error instanceof RepoTooLargeError || error instanceof HistoryLimitError ? 'limit' : 'unavailable'
      if (revision) pins.add(revision)
      frames.push(revision ? {status:'missing', requested, reason, revision, committedAt}
        : {status:'unresolved', requested, reason})
    }
  }
  return {identity, origin:'github', frames}
}
