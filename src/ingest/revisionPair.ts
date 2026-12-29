/**
 * M6 revision-pair ingest: two PINNED revisions of one public repository,
 * analyzed over exactly the same file selection so the comparison cannot
 * invent adds or removes.
 *
 * Rules (see docs/GRAPH_SCHEMA.md, "M6 pure layer"):
 *   - Both sides resolve to full 40-hex commit SHAs through the existing
 *     commit endpoint; a floating ref is never kept. Same owner/repo only.
 *   - FILE SELECTION: the candidate code-path set is the UNION of paths in
 *     both trees (code extension, not vendored). The existing deterministic
 *     alphabetical caps are applied ONCE to that union; each side then
 *     analyzes exactly the selected paths. A selected path missing on one side
 *     is a real add/remove; a path outside the selection is on neither side.
 *   - BLOB REUSE: a blob SHA is downloaded once and its text (and per-text
 *     scan) is reused wherever the same SHA appears.
 *   - Read-only GitHub REST; downloaded code is parsed, never executed.
 *
 * Edge direction is unchanged: `A -> B` means A imports B.
 */

import type { ModuleNode, RepositoryGraph } from '../graph/types'
import { buildRepositoryGraphFromFiles, createScanMemo } from './buildGraph'
import {
  createGitHubClientOptions,
  GitHubError,
  GitHubRateLimitError,
  parseBlobBase64,
  parseCommitSha,
  parseGitHubUrl,
  parseTree,
  requirePublicRepository,
  REF_PATTERN,
  type FetchLike,
  type TreeEntry,
} from './github'
import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_TOTAL_BYTES,
  InvalidInputError,
  isLikelyVendored,
  RepoTooLargeError,
  type IngestProgress,
} from './ingest'
import { isCodePath } from './resolver'

const CONCURRENCY = 6
const MAX_INPUT_LENGTH = 600
const FULL_SHA = /^[0-9a-f]{40}$/

// ---- typed errors -----------------------------------------------------------------------

/** A ref did not resolve to a commit (HTTP 404/422 from the commit endpoint). */
export class RevisionNotFoundError extends Error {
  constructor(readonly side: 'before' | 'after', readonly ref: string, readonly status: number) {
    super(`The ${side} revision "${ref}" was not found in this repository (HTTP ${status}).`)
    this.name = 'RevisionNotFoundError'
  }
}

/** A ref resolved to a different commit than an earlier answer implied. */
export class RevisionPinError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RevisionPinError'
  }
}

/** The caller cancelled the run (abort signal or superseded run token). */
export class IngestAbortedError extends Error {
  constructor() {
    super('Comparison cancelled.')
    this.name = 'IngestAbortedError'
  }
}

// ---- input parsing ------------------------------------------------------------------------

export type RevisionPairInput =
  | string
  | { repo: string; before: string; after: string }
  | { before: { repo: string; ref: string }; after: { repo: string; ref: string } }

export interface ParsedRevisionPair {
  owner: string
  repo: string
  beforeRef: string
  afterRef: string
}

/** Same grammar as REF_PATTERN, plus the git-level rules REF_PATTERN's lookahead does not cover. */
function isValidRefText(ref: unknown): ref is string {
  return typeof ref === 'string'
    && REF_PATTERN.test(ref)
    && !ref.includes('..')
    && !ref.includes('//')
    && !/[./]$/.test(ref)
}

function requireRef(side: 'before' | 'after', ref: unknown): string {
  if (typeof ref !== 'string' || ref === '') throw new InvalidInputError(`The ${side} revision is empty.`)
  if (!isValidRefText(ref)) {
    throw new InvalidInputError(
      `The ${side} revision is not an accepted ref (letters, digits, ".", "_", "-", "/"; no "..", no spaces, no leading "-").`,
    )
  }
  return ref
}

function requireRepo(side: 'before' | 'after' | 'repository', text: unknown): { owner: string; repo: string } {
  if (typeof text !== 'string' || text.length > MAX_INPUT_LENGTH) {
    throw new InvalidInputError(`The ${side} repository is not an accepted public GitHub repository.`)
  }
  const parsed = parseGitHubUrl(text)
  // A bare owner/repo only: no tree/blob/branch suffix, so a ref is never smuggled in through the repo field.
  if (!parsed || parsed.ref !== null) {
    throw new InvalidInputError(`The ${side} repository must be a plain owner/repo or https://github.com/owner/repo.`)
  }
  return { owner: parsed.owner, repo: parsed.repo }
}

function sameRepo(a: { owner: string; repo: string }, b: { owner: string; repo: string }): boolean {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.repo.toLowerCase() === b.repo.toLowerCase()
}

function parseCompareUrl(input: string): ParsedRevisionPair {
  const trimmed = input.trim()
  if (trimmed === '' || trimmed.length > MAX_INPUT_LENGTH) throw new InvalidInputError('Comparison URL is empty or too long.')
  // `\` is rewritten to `/` by URL parsing and dot segments are normalized away,
  // so both are rejected on the raw text, before any URL parsing happens.
  // eslint-disable-next-line no-control-regex -- deliberate scan for control characters
  if (/[\s\\\u0000-\u001f\u007f]/.test(trimmed)) throw new InvalidInputError('Comparison URL contains whitespace, a backslash or a control character.')
  if (/\/\.\.?(\/|$)/.test(trimmed)) throw new InvalidInputError('Comparison URL contains a dot segment.')
  // Empty path segments would be silently dropped by the segment split below and rewrite the ref.
  if (trimmed.replace(/^https?:\/\//, '').includes('//')) throw new InvalidInputError('Comparison URL contains an empty path segment.')
  if (!trimmed.startsWith('https://github.com/') && !trimmed.startsWith('http://github.com/')) {
    throw new InvalidInputError('Only https://github.com/owner/repo/compare/<before>...<after> comparison URLs are accepted.')
  }
  let url: URL
  try {
    url = new URL(trimmed.replace(/^http:/, 'https:'))
  } catch {
    throw new InvalidInputError('Comparison URL could not be parsed.')
  }
  if (url.hostname !== 'github.com' || url.username !== '' || url.password !== '') {
    throw new InvalidInputError('Only plain github.com comparison URLs without credentials are accepted.')
  }
  let segments: string[]
  try {
    segments = url.pathname.split('/').filter((s) => s !== '').map((s) => decodeURIComponent(s))
  } catch {
    throw new InvalidInputError('Comparison URL has an invalid percent-encoding.')
  }
  const [owner, repoName, kind, ...rest] = segments
  if (owner === undefined || repoName === undefined || kind !== 'compare' || rest.length === 0) {
    throw new InvalidInputError('Expected https://github.com/owner/repo/compare/<before>...<after>.')
  }
  const repo = requireRepo('repository', `${owner}/${repoName}`)
  const spec = rest.join('/')
  const parts = spec.split('...')
  if (parts.length !== 2) throw new InvalidInputError('Expected exactly one "<before>...<after>" pair in the comparison URL.')
  return {
    owner: repo.owner,
    repo: repo.repo,
    beforeRef: requireRef('before', parts[0]),
    afterRef: requireRef('after', parts[1]),
  }
}

/** Parse and validate a revision-pair request. Throws InvalidInputError; never touches the network. */
export function parseRevisionPairInput(input: RevisionPairInput): ParsedRevisionPair {
  if (typeof input === 'string') return parseCompareUrl(input)
  if (typeof input !== 'object' || input === null) throw new InvalidInputError('Expected a comparison URL or a repository with two revisions.')
  if ('repo' in input) {
    const repo = requireRepo('repository', input.repo)
    return { ...repo, beforeRef: requireRef('before', input.before), afterRef: requireRef('after', input.after) }
  }
  const before = requireRepo('before', input.before?.repo)
  const after = requireRepo('after', input.after?.repo)
  if (!sameRepo(before, after)) {
    throw new InvalidInputError('Both revisions must belong to the same repository; cross-repository comparison is not supported.')
  }
  return { ...before, beforeRef: requireRef('before', input.before.ref), afterRef: requireRef('after', input.after.ref) }
}

// ---- result shape -------------------------------------------------------------------------

export interface RevisionPairOptions {
  token?: string | null
  maxFiles?: number
  maxFileBytes?: number
  maxTotalBytes?: number
  fetchLike?: FetchLike
  onProgress?: (progress: IngestProgress) => void
  /** Cooperative cancellation, checked before every API call. */
  signal?: AbortSignal
  /** Run-token style guard: return false once this run has been superseded. */
  isCurrent?: () => boolean
}

export interface RevisionSideResult {
  /** The ref text the caller typed (display only; the SHA is the identity). */
  requestedRef: string
  /** Full 40-hex commit SHA this side is pinned to. */
  sha: string
  graph: RepositoryGraph
}

export interface RevisionPairResult {
  identity: { owner: string; repo: string; fullName: string }
  before: RevisionSideResult
  after: RevisionSideResult
  /** True when both refs resolved to the same commit (a valid, empty comparison). */
  identical: boolean
  comparison: {
    /** Code files in the union of both trees (not vendored). */
    unionCodeFiles: number
    /** Paths analyzed on each side (after size caps, the file cap and dropped downloads). */
    selectedFiles: number
    /** Paths beyond the file cap: on neither side's graph. */
    cappedCount: number
    /** Paths over the per-file size cap on either side: on neither side's graph. */
    oversizedCount: number
    /** Selected paths dropped from BOTH sides because a download failed or was oversized after decode. */
    droppedForDownloadCount: number
    vendoredCount: number
    /** "N of M code files" when selectedFiles < unionCodeFiles, otherwise null. */
    coverageLabel: string | null
  }
  configDiffered: { packageJson: boolean; tsconfig: boolean }
  counts: {
    apiCalls: number
    blobsDownloaded: number
    blobsReused: number
    /** Per-file import scans served from the shared memo instead of re-running. */
    scansReused: number
    cappedCount: number
  }
  notes: string[]
}

// ---- implementation -----------------------------------------------------------------------

function sideEntries(entries: readonly TreeEntry[]): Map<string, TreeEntry> {
  const byPath = new Map<string, TreeEntry>()
  for (const entry of entries) {
    if (entry.type === 'blob' && entry.blobSha != null && !byPath.has(entry.path)) byPath.set(entry.path, entry)
  }
  return byPath
}

export async function ingestRevisionPair(input: RevisionPairInput, options: RevisionPairOptions = {}): Promise<RevisionPairResult> {
  const parsed = parseRevisionPairInput(input)
  const { owner, repo } = parsed
  const fullName = `${owner}/${repo}`
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  const onProgress = options.onProgress ?? (() => undefined)
  let remaining: number | null = null
  const client = createGitHubClientOptions(options.token, options.fetchLike, quota => {
    remaining = quota.remaining
  }, options.signal)

  let apiCalls = 0
  const checkpoint = (): void => {
    if (options.signal?.aborted || (options.isCurrent && !options.isCurrent())) throw new IngestAbortedError()
  }
  const call = async (path: string) => {
    checkpoint()
    apiCalls += 1
    return client.fetchJson(path)
  }

  // ---- 1. pin both refs ------------------------------------------------------------------
  onProgress({ stage: 'meta', done: 0, total: 4, message: 'Pinning both revisions to commit SHAs…', apiCalls, downloads: 0 })
  const resolve = async (side: 'before' | 'after', ref: string): Promise<string> => {
    let data: unknown
    try {
      data = (await call(`/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`)).data
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 404 || error.status === 422)) {
        throw new RevisionNotFoundError(side, ref, error.status)
      }
      throw error
    }
    const commit = parseCommitSha(data)
    if (!commit) throw new GitHubError(`Could not pin an exact commit SHA for the ${side} revision.`, 0)
    // An immutable ref must resolve to itself.
    if (FULL_SHA.test(ref) && commit.sha !== ref) {
      throw new RevisionPinError(`The ${side} revision ${ref.slice(0, 12)} resolved to a different commit (${commit.sha.slice(0, 12)}); refusing to compare.`)
    }
    return commit.sha
  }
  if (options.token?.trim()) requirePublicRepository((await call(`/repos/${fullName}`)).data)
  const beforeSha = await resolve('before', parsed.beforeRef)
  const afterSha = await resolve('after', parsed.afterRef)
  // The same ref text answered with two different commits means the ref moved mid-run.
  if (parsed.beforeRef === parsed.afterRef && beforeSha !== afterSha) {
    throw new RevisionPinError(`The ref "${parsed.beforeRef}" resolved to two different commits during this comparison; refusing to compare a moving target.`)
  }
  const identical = beforeSha === afterSha

  // ---- 2. trees (one fetch when both sides are the same commit) -----------------------------
  onProgress({ stage: 'tree', done: 1, total: 4, message: 'Fetching both file trees…', apiCalls, downloads: 0 })
  const fetchTree = async (side: 'before' | 'after', sha: string): Promise<TreeEntry[]> => {
    const { data } = await call(`/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`)
    let tree
    try {
      tree = parseTree(data)
    } catch {
      throw new GitHubError(`GitHub tree response for the ${side} revision was malformed.`, 0)
    }
    if (tree.truncated) {
      throw new RepoTooLargeError(
        `The ${side} revision's tree is too large for bounded analysis (GitHub truncated the listing). ` +
        'This excludes very large monorepos on purpose; try a sub-repository.',
      )
    }
    return tree.entries
  }
  const beforeTree = await fetchTree('before', beforeSha)
  const afterTree = identical ? beforeTree : await fetchTree('after', afterSha)

  // ---- 3. union file selection (applied ONCE) ------------------------------------------------
  const sides = {
    before: { sha: beforeSha, tree: beforeTree, files: sideEntries(beforeTree) },
    after: { sha: afterSha, tree: afterTree, files: sideEntries(afterTree) },
  }
  const isCandidate = (path: string) => isCodePath(path) && !isLikelyVendored(path)
  const unionPaths = [...new Set([...sides.before.files.keys(), ...sides.after.files.keys()].filter(isCandidate))]
    .sort((a, b) => a.localeCompare(b))
  const vendoredPaths = new Set(
    [...sides.before.files.keys(), ...sides.after.files.keys()].filter((p) => isCodePath(p) && isLikelyVendored(p)),
  )

  const withinFileCap = (path: string): boolean =>
    (['before', 'after'] as const).every((side) => (sides[side].files.get(path)?.size ?? 0) <= maxFileBytes)
  const eligible = unionPaths.filter(withinFileCap)
  const oversizedPaths = new Set(unionPaths.filter((p) => !withinFileCap(p)))

  // Total download budget: every distinct blob the eligible paths need, counted once.
  const budgetBlobs = new Map<string, number>()
  for (const path of eligible) {
    for (const side of ['before', 'after'] as const) {
      const entry = sides[side].files.get(path)
      if (entry?.blobSha) budgetBlobs.set(entry.blobSha, entry.size ?? 0)
    }
  }
  const totalBytes = [...budgetBlobs.values()].reduce((sum, size) => sum + size, 0)
  if (totalBytes > maxTotalBytes) {
    throw new RepoTooLargeError(
      `Selected code total ${Math.round(totalBytes / 1024)}KB exceeds the ${Math.round(maxTotalBytes / 1024)}KB analysis budget. ` +
      'Raise the limits explicitly or compare a smaller repository.',
    )
  }
  const selected = eligible.slice(0, maxFiles)
  const cappedPaths = new Set(eligible.slice(maxFiles))

  // ---- 4. blobs: each distinct SHA once ------------------------------------------------------
  const rootConfig = (side: 'before' | 'after', name: 'package.json' | 'tsconfig.json'): string | null => {
    const entry = sides[side].files.get(name)
    if ((entry?.size ?? 0) > maxFileBytes) throw new RepoTooLargeError(`${name} exceeds the per-file limit.`)
    return entry?.blobSha ?? null
  }
  const configBlobs = {
    before: { packageJson: rootConfig('before', 'package.json'), tsconfig: rootConfig('before', 'tsconfig.json') },
    after: { packageJson: rootConfig('after', 'package.json'), tsconfig: rootConfig('after', 'tsconfig.json') },
  }

  const wanted = new Set<string>()
  let assignments = 0
  const want = (sha: string | null | undefined): void => {
    if (!sha) return
    assignments += 1
    wanted.add(sha)
  }
  for (const path of selected) {
    want(sides.before.files.get(path)?.blobSha)
    want(sides.after.files.get(path)?.blobSha)
  }
  for (const side of ['before', 'after'] as const) {
    want(configBlobs[side].packageJson)
    want(configBlobs[side].tsconfig)
  }

  if (remaining !== null && wanted.size > remaining) {
    const error = new Error(`This comparison needs ${wanted.size} more GitHub requests. Only ${remaining} remain. No source downloads started.`)
    error.name = 'GitHubBudgetError'
    throw error
  }
  onProgress({ stage: 'blobs', done: 1, total: 4, message: `Downloading ${wanted.size} distinct files…`, apiCalls, downloads: 0 })
  const texts = new Map<string, string | null>() // null = download failed or oversized after decode
  let decodedTotal = 0
  let halted = false
  const queue = [...wanted]
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (!halted && cursor < queue.length) {
      const sha = queue[cursor] as string
      cursor += 1
      try {
        const { data } = await call(`/repos/${owner}/${repo}/git/blobs/${sha}`)
        const text = parseBlobBase64(data)
        // Declared tree sizes are untrusted; the running decoded budget is the
        // authoritative total, so a lying `size` cannot blow past maxTotalBytes.
        const bytes = text == null ? 0 : new TextEncoder().encode(text).length
        const overBudget = bytes > maxFileBytes || decodedTotal + bytes > maxTotalBytes
        if (!overBudget) decodedTotal += bytes
        texts.set(sha, overBudget ? null : text)
      } catch (error) {
        // Rate limits and cancellation end the whole run; any other failed
        // download only omits that file (it is then dropped from BOTH sides, see below).
        if (error instanceof GitHubRateLimitError || error instanceof IngestAbortedError) {
          halted = true
          throw error
        }
        texts.set(sha, null)
      }
      onProgress({ stage: 'blobs', done: texts.size, total: wanted.size, message: 'Downloading sources…', apiCalls, downloads: texts.size })
    }
  }))

  checkpoint()
  // Missing resolver inputs can manufacture changes across otherwise identical files.
  for (const config of Object.values(configBlobs)) {
    if (Object.values(config).some(sha => sha && texts.get(sha) == null)) {
      throw new GitHubError('Repository configuration download incomplete. Retry the comparison.', 0)
    }
  }

  // A selected path whose text is unavailable on either side leaves the comparison entirely,
  // so a failed download can never show up as an add or a remove.
  const droppedPaths = new Set<string>()
  for (const path of selected) {
    for (const side of ['before', 'after'] as const) {
      const sha = sides[side].files.get(path)?.blobSha
      if (sha && texts.get(sha) == null) droppedPaths.add(path)
    }
  }
  const compared = selected.filter((p) => !droppedPaths.has(p))
  if (selected.length > 0 && compared.length === 0) {
    throw new GitHubError('Every source download failed; refusing to build an empty comparison.', 0)
  }

  // ---- 5. one graph per side ---------------------------------------------------------------
  onProgress({ stage: 'parse', done: 3, total: 4, message: 'Parsing imports and building both graphs…', apiCalls, downloads: texts.size })
  const scanMemo = createScanMemo()
  const analyzedAt = new Date().toISOString()
  const comparedSet = new Set(compared)

  const buildSide = (side: 'before' | 'after', requestedRef: string): RevisionSideResult => {
    const info = sides[side]
    const files = new Map<string, string>()
    const blobByPath = new Map<string, string>()
    for (const path of compared) {
      const entry = info.files.get(path)
      const text = entry?.blobSha ? texts.get(entry.blobSha) : null
      if (entry?.blobSha && text != null) {
        files.set(path, text)
        blobByPath.set(path, entry.blobSha)
      }
    }
    const config = configBlobs[side]
    const { graph } = buildRepositoryGraphFromFiles(
      { source: 'github', identity: fullName, revision: info.sha, analyzedAt, languages: [] },
      files,
      {
        packageJsonText: config.packageJson ? texts.get(config.packageJson) ?? null : null,
        tsconfigText: config.tsconfig ? texts.get(config.tsconfig) ?? null : null,
        scanMemo,
      },
    )
    const nodes: ModuleNode[] = graph.nodes
    for (const node of nodes) {
      const blobSha = blobByPath.get(node.path)
      if (blobSha) node.blobSha = blobSha
    }

    // Per-side skip record, so the coverage panel's numbers stay true for this side.
    const onSide = (paths: ReadonlySet<string>): number => [...paths].filter((p) => info.files.has(p)).length
    const sideCodePaths = [...info.files.keys()].filter(isCodePath)
    const vendoredOnSide = sideCodePaths.filter(isLikelyVendored).length
    const droppedOnSide = [...droppedPaths].filter((p) => info.files.has(p)).length
    const cappedOnSide = onSide(cappedPaths)
    const oversizedOnSide = onSide(oversizedPaths)
    if (graph.coverage.stats) {
      const stats = graph.coverage.stats
      stats.repositoryCodeFiles = sideCodePaths.length
      if (vendoredOnSide > 0) stats.filesSkippedByReason.vendored = vendoredOnSide
      if (oversizedOnSide > 0) stats.filesSkippedByReason['oversized (per-file cap)'] = oversizedOnSide
      if (cappedOnSide > 0) stats.filesSkippedByReason['beyond max-files cap'] = cappedOnSide
      if (droppedOnSide > 0) stats.filesSkippedByReason['download failed'] = droppedOnSide
    }
    graph.coverage.notes.push(
      `Revision comparison: this side analyzed the shared selection of ${compared.length} of ${unionPaths.length} code files.`,
      `Analyzed pinned revision ${info.sha.slice(0, 12)} (ref: ${requestedRef}).`,
    )
    return { requestedRef, sha: info.sha, graph }
  }
  const beforeResult = buildSide('before', parsed.beforeRef)
  const afterResult = buildSide('after', parsed.afterRef)

  // ---- 6. facts -----------------------------------------------------------------------------
  const configDiffered = {
    packageJson: configBlobs.before.packageJson !== configBlobs.after.packageJson,
    tsconfig: configBlobs.before.tsconfig !== configBlobs.after.tsconfig,
  }
  const notes: string[] = []
  if (configDiffered.packageJson) notes.push('package.json differs between the revisions; each side was resolved with its own package.json.')
  if (configDiffered.tsconfig) notes.push('tsconfig.json differs between the revisions; each side was resolved with its own tsconfig.json.')
  if (identical) notes.push('Both references resolve to the same commit; the comparison is identical by construction.')
  const coverageLabel = compared.length < unionPaths.length ? `${compared.length} of ${unionPaths.length} code files` : null
  if (coverageLabel) {
    notes.push(`Comparison covers ${coverageLabel}; the rest are on neither side's graph.`)
  }
  if (cappedPaths.size > 0) notes.push(`${cappedPaths.size} code files are beyond the ${maxFiles}-file analysis cap and are not part of the comparison.`)
  if (oversizedPaths.size > 0) notes.push(`${oversizedPaths.size} code files exceed the per-file size limit on at least one side and are not part of the comparison.`)
  if (droppedPaths.size > 0) notes.push(`${droppedPaths.size} code files were left out of both sides because a download failed or was oversized after decoding.`)
  if (vendoredPaths.size > 0) notes.push(`${vendoredPaths.size} vendored/built code files were skipped by policy.`)

  onProgress({ stage: 'done', done: 4, total: 4, message: 'Comparison inputs ready.', apiCalls, downloads: texts.size })
  return {
    identity: { owner, repo, fullName },
    before: beforeResult,
    after: afterResult,
    identical,
    comparison: {
      unionCodeFiles: unionPaths.length,
      selectedFiles: comparedSet.size,
      cappedCount: cappedPaths.size,
      oversizedCount: oversizedPaths.size,
      droppedForDownloadCount: droppedPaths.size,
      vendoredCount: vendoredPaths.size,
      coverageLabel,
    },
    configDiffered,
    counts: {
      apiCalls,
      blobsDownloaded: texts.size,
      blobsReused: assignments - wanted.size,
      scansReused: scanMemo.hits,
      cappedCount: cappedPaths.size,
    },
    notes,
  }
}
