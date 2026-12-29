/**
 * End-to-end public repository intake:
 *   parse valid URL → repo meta → PINNED head SHA → file tree (guarded) →
 *   blob download (concurrency-limited, size-capped) → static JS/TS and
 *   Python parse → RepositoryGraph + honest coverage.
 *
 * No step executes repository content. Every step aborts loudly on anomaly —
 * partial/quiet degradation never fabricates a graph.
 */

import type { RepositoryGraph } from '../graph/types'
import { buildRepositoryGraphFromFiles, type BuildResult } from './buildGraph'
import { isCodePath } from './resolver'
import {
  createGitHubClientOptions,
  GitHubError,
  parseCommitSha,
  parseBlobBase64,
  parseRepoMeta,
  parseTree,
  parseGitHubUrl,
  type FetchLike,
} from './github'

export const DEFAULT_MAX_FILES = 160
export const DEFAULT_MAX_FILE_BYTES = 256 * 1024
export const DEFAULT_MAX_TOTAL_BYTES = 6 * 1024 * 1024
const CONCURRENCY = 6

export interface IngestProgress {
  stage: 'meta' | 'tree' | 'blobs' | 'parse' | 'done'
  done: number
  total: number | null
  message: string
  /** GitHub API calls spent so far by this run (M6 revision pairs report it). */
  apiCalls?: number
  /** Distinct files downloaded so far by this run. */
  downloads?: number
}

export interface IngestOptions {
  /** Optional user-supplied token (kept in memory only, never logged). */
  token?: string | null
  maxFiles?: number
  maxFileBytes?: number
  maxTotalBytes?: number
  fetchLike?: FetchLike
  onProgress?: (progress: IngestProgress) => void
}

export type IngestResult = BuildResult & { headSha: string; fullName: string; defaultBranch: string }

export async function ingestPublicRepo(input: string, options: IngestOptions = {}): Promise<IngestResult> {
  const refInput = parseGitHubUrl(input)
  if (!refInput) throw new InvalidInputError('Not a recognized public GitHub URL (owner/repo, or https://github.com/owner/repo[/tree/ref]).')
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  const { fetchJson } = createGitHubClientOptions(options.token, options.fetchLike)
  const onProgress = options.onProgress ?? (() => undefined)

  onProgress({ stage: 'meta', done: 0, total: 4, message: 'Looking up repository metadata…' })
  const metaResult = await fetchJson(`/repos/${refInput.owner}/${refInput.repo}`)
  const meta = parseRepoMeta(metaResult.data)
  if (!meta) throw new GitHubError('GitHub repository metadata was malformed.', 0)

  // Pin the exact revision before touching any tree or blob.
  const commitPath = refInput.ref
    ? `/repos/${refInput.owner}/${refInput.repo}/commits/${encodeURIComponent(refInput.ref)}`
    : `/repos/${refInput.owner}/${refInput.repo}/commits/${encodeURIComponent(meta.defaultBranch)}`
  const commitResult = await fetchJson(commitPath)
  const commit = parseCommitSha(commitResult.data)
  if (!commit) throw new GitHubError('Could not pin an exact commit SHA for analysis.', 0)

  onProgress({ stage: 'tree', done: 1, total: 4, message: 'Fetching repository file tree…' })
  const treeResult = await fetchJson(`/repos/${refInput.owner}/${refInput.repo}/git/trees/${commit.sha}?recursive=1`)
  let tree
  try {
    tree = parseTree(treeResult.data)
  } catch {
    throw new GitHubError('GitHub master tree response was malformed.', 0)
  }
  if (tree.truncated) {
    throw new RepoTooLargeError(
      'Repository tree is too large for bounded analysis (GitHub truncated the listing). ' +
      'This excludes very large monorepos on purpose; try a sub-repository.',
    )
  }

  // The tree is untrusted: two entries may claim the same path. Keep the first
  // (sorted) entry so a duplicate can neither be downloaded twice nor overwrite
  // the real file's content through a race in the blob loop.
  const seenPath = new Set<string>()
  const candidates = tree.entries.filter((entry) => {
    if (entry.type !== 'blob' || entry.blobSha == null || !isCodePath(entry.path) || isLikelyVendored(entry.path)) return false
    if (seenPath.has(entry.path)) return false
    seenPath.add(entry.path)
    return true
  })
  const skippedVendored = tree.entries.filter((entry) => entry.type === 'blob' && isCodePath(entry.path) && isLikelyVendored(entry.path)).length

  // Deterministic selection: alphabetical, so limits cut a stable suffix.
  const selected = candidates.filter((entry) => (entry.size ?? 0) <= maxFileBytes)
  const oversized = candidates.length - selected.length
  const totalBytes = selected.reduce((sum, entry) => sum + (entry.size ?? 0), 0)
  if (totalBytes > maxTotalBytes) {
    throw new RepoTooLargeError(
      `Selected code total ${Math.round(totalBytes / 1024)}KB exceeds the ${Math.round(maxTotalBytes / 1024)}KB analysis budget. ` +
      'Raise the limits explicitly or analyze a smaller repository.',
    )
  }
  const finalSelection = selected.slice(0, maxFiles)
  const skippedByLimit = selected.length - finalSelection.length

  onProgress({ stage: 'blobs', done: 1, total: 4, message: `Downloading ${finalSelection.length} files…` })
  const files = new Map<string, string>()
  let failures = 0
  let contentOversized = 0
  let decodedTotal = 0
  await runWithConcurrency(finalSelection, CONCURRENCY, async (entry) => {
    try {
      const blobResult = await fetchJson(`/repos/${refInput.owner}/${refInput.repo}/git/blobs/${entry.blobSha}`)
      const text = parseBlobBase64(blobResult.data)
      if (text == null) failures += 1
      else if (text.length > maxFileBytes) contentOversized += 1 // enforce budget on the real decoded bytes
      else if (decodedTotal + text.length > maxTotalBytes) contentOversized += 1 // declared sizes are untrusted; the running decoded budget is authoritative
      else {
        decodedTotal += text.length
        files.set(entry.path, text)
      }
    } catch {
      failures += 1 // a failed blob fetch omits that file; coverage reflects it
    }
    onProgress({ stage: 'blobs', done: files.size + failures, total: finalSelection.length, message: 'Downloading sources…' })
  })
  if (failures === finalSelection.length && finalSelection.length > 0) {
    throw new GitHubError('Every source download failed; refusing to build an empty graph.', 0)
  }

  onProgress({ stage: 'parse', done: 3, total: 4, message: 'Parsing imports and building the dependency graph…' })
  const repository: RepositoryGraph['repository'] = {
    source: 'github',
    identity: meta.fullName,
    revision: commit.sha,
    analyzedAt: new Date().toISOString(),
    // Derived from the languages actually present in the built nodes during
    // graph build (buildRepositoryGraphFromFiles) — never hardcoded here.
    languages: [],
  }
  let packageJsonText: string | null = null
  const rootPkg = tree.entries.find((entry) => entry.path === 'package.json' && entry.blobSha)
  if (rootPkg?.blobSha) {
    try {
      const blob = await fetchJson(`/repos/${refInput.owner}/${refInput.repo}/git/blobs/${rootPkg.blobSha}`)
      packageJsonText = parseBlobBase64(blob.data)
    } catch {
      packageJsonText = null // analyzed without package context; noted in coverage
    }
  }
  let tsconfigText: string | null = null
  const rootTs = tree.entries.find((entry) => entry.path === 'tsconfig.json' && entry.blobSha)
  if (rootTs?.blobSha) {
    try {
      const blob = await fetchJson(`/repos/${refInput.owner}/${refInput.repo}/git/blobs/${rootTs.blobSha}`)
      tsconfigText = parseBlobBase64(blob.data)
    } catch {
      tsconfigText = null
    }
  }

  const build = buildRepositoryGraphFromFiles(repository, files, { packageJsonText, tsconfigText })
  // Additional provenance notes gather bounded-analysis honesty (appended to
  // the graph's OWN coverage so the record travels with the artifact).
  const additionalNotes = [
    ...(skippedVendored > 0 ? [`${skippedVendored} vendored/built code files were skipped by policy.`] : []),
    ...(oversized > 0 ? [`${oversized} files exceeded the per-file size limit and were skipped.`] : []),
    ...(contentOversized > 0 ? [`${contentOversized} files were larger than the per-file budget after decode and were skipped.`] : []),
    ...(skippedByLimit > 0 ? [`${skippedByLimit} files were beyond the ${maxFiles}-file analysis cap and are NOT part of the graph.`] : []),
    ...(failures > 0 ? [`${failures} file downloads failed and are missing from the graph.`] : []),
    `Analyzed pinned revision ${commit.sha.slice(0, 12)}${refInput.ref ? ` (ref: ${refInput.ref})` : ' (default branch)'}.`,
  ]
  const notes = [...additionalNotes]
  build.graph.coverage.notes.push(...additionalNotes)

  // M4 structured skip record: extend the build-side stats with the reasons
  // only ingest can know (repository-level caps, vendored policy, downloads).
  // repositoryCodeFiles counts EVERY code file the tree listed, so the panel
  // can say plainly "160 of 412 code files analyzed" when a cap applied.
  if (build.graph.coverage.stats) {
    const stats = build.graph.coverage.stats
    stats.repositoryCodeFiles = candidates.length + skippedVendored
    if (skippedVendored > 0) stats.filesSkippedByReason.vendored = skippedVendored
    if (oversized > 0) stats.filesSkippedByReason['oversized (per-file cap)'] = oversized
    if (contentOversized > 0) stats.filesSkippedByReason['oversized after decode'] = contentOversized
    if (skippedByLimit > 0) stats.filesSkippedByReason['beyond max-files cap'] = skippedByLimit
    if (failures > 0) stats.filesSkippedByReason['download failed'] = failures
  }

  onProgress({ stage: 'done', done: 4, total: 4, message: 'Analysis complete.' })
  return { graph: build.graph, notes, headSha: commit.sha, fullName: meta.fullName, defaultBranch: meta.defaultBranch }
}

export class InvalidInputError extends Error {
  constructor(message: string) { super(message); this.name = 'InvalidInputError' }
}

export class RepoTooLargeError extends Error {
  constructor(message: string) { super(message); this.name = 'RepoTooLargeError' }
}

/**
 * Vendor/built paths are structurally noise for this analysis. Includes the
 * Python equivalents (virtualenvs, site-packages, caches, tox, egg-info) so
 * Python repositories get the same bounded, honest treatment as JS ones.
 */
export function isLikelyVendored(path: string): boolean {
  return /(^|\/)(node_modules|dist|build|out|coverage|vendor|\.next|assets|bundles|venv|\.venv|env|site-packages|__pycache__|\.tox)(\/|$)/.test(path)
    || /(^|\/)[^/]*\.egg-info\//.test(path)
}

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await worker(items[index] as T)
    }
  })
  await Promise.all(runners)
}
