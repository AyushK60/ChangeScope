/**
 * Builds a validated RepositoryGraph (docs/GRAPH_SCHEMA.md v0.1) from the
 * factual output of intake: a map of code file contents keyed by
 * project-relative POSIX path, plus optional package/tsconfig context.
 *
 * Guarantees:
 *   - Edge `source -> target` ALWAYS means `source imports target`.
 *   - Evidence lines come directly from the scan of the importer's own text.
 *   - Unresolved relations are explicit; coverage notes are honest.
 *   - Graph data (nodes/edges/groups) is independent of any layout/positions.
 */

import type {
  CoverageInfo,
  DependencyEdge,
  ModuleGroup,
  ModuleKind,
  ModuleLanguage,
  ModuleNode,
  RelationEvidence,
  RelationType,
  RepositoryGraph,
  UnresolvedRelation,
} from '../graph/types'
import { scanJsTsImports } from './jsImports'
import {
  isCodePath,
  parseTsconfigAliases,
  resolveSpecifier,
  RESOLVE_EXTENSIONS,
  type FileExists,
  type Resolution,
} from './resolver'

export const SCHEMA_VERSION: RepositoryGraph['schemaVersion'] = '0.1'
const PARSER_ORIGIN = 'js-ts-importer@0.1'

export interface IntakeContext {
  /** imported package.json text, when present. */
  packageJsonText: string | null
  /** root tsconfig.json text, when present. */
  tsconfigText: string | null
  /** true when the requesting client asked to include type-only edges. */
  includeTypeImports?: boolean
}

export interface BuildResult {
  graph: RepositoryGraph
  notes: string[]
}

function languageOf(path: string): ModuleLanguage | null {
  if (path.endsWith('.ts') || path.endsWith('.tsx')) return 'typescript'
  if (path.endsWith('.js') || path.endsWith('.jsx') || path.endsWith('.mjs') || path.endsWith('.cjs')) return 'javascript'
  return null
}

export function moduleKindOf(path: string, packageMainFiles: readonly string[]): ModuleKind {
  const normalized = path.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  if (/^(vite|next|webpack|rollup|jest|eslint|babel|vitest|playwright|prettier|tailwind|postcss|astro|remix|snowpack|esbuild|storybook|nuxt|stylelint|nx)\.config\./i.test(base)) return 'config'
  if (base === 'tsconfig.json' || base === 'package.json') return 'config'
  if (/\.test\.|\.spec\.|(^|\/)__tests__(\/|$)|(^|\/)tests?(\/|$)|(^|\/)specs?(\/|$)/i.test(normalized)) return 'test'
  if (/(^|\/)scripts?(\/|$)/.test(normalized) && /\.(mjs|cjs|js)$/.test(normalized)) return 'script'
  const isRootish = !normalized.includes('/') || normalized.startsWith('src/')
  if (isRootish && /^index\.(tsx?|jsx?|mjs|cjs)$/.test(base)) return 'entrypoint'
  if (packageMainFiles.includes(normalized)) return 'entrypoint'
  return 'module'
}

/** Directory of a project-relative path; '' for root files. */
export function directoryOfFile(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const cut = normalized.lastIndexOf('/')
  return cut === -1 ? '' : normalized.slice(0, cut)
}

const ROOT_GROUP_ID = '(root)'

interface PendingEvidence {
  line?: number
  note?: string
}

export interface GraphBuildStats {
  analyzedImports: number
  externalImports: number
  dynamicImports: number
  requireSyntaxImports: number
  unresolved: number
}

/**
 * Build the graph. `files` may contain exactly ONE entry per path; entries
 * whose path is not a code extension are skipped and counted as skippedFiles.
 */
export function buildRepositoryGraphFromFiles(
  repository: RepositoryGraph['repository'],
  files: ReadonlyMap<string, string>,
  intake: IntakeContext,
): BuildResult {
  const notes: string[] = []
  const nodePaths = [...files.keys()].filter(isCodePath).sort()
  const skippedFiles = files.size - nodePaths.length

  // ---- intake context ---------------------------------------------------------
  const packageName = readPackageName(intake.packageJsonText)
  const mainFiles = readMainFiles(intake.packageJsonText)
  const tsconfig = intake.tsconfigText ? parseTsconfigAliases(intake.tsconfigText, '') : { aliases: [], baseUrl: null, notes: [] }
  notes.push(...tsconfig.notes)

  const exists: FileExists = (path) => files.has(path)
  const resolveCtx = {
    hasFile: exists,
    packageName,
    aliases: tsconfig.aliases,
    extensions: RESOLVE_EXTENSIONS,
  }

  // ---- nodes -------------------------------------------------------------------
  const nodes: ModuleNode[] = nodePaths.map((path) => ({
    id: path,
    path,
    language: languageOf(path) ?? 'javascript',
    groupId: directoryOfFile(path) || ROOT_GROUP_ID,
    kind: moduleKindOf(path, mainFiles),
  }))

  // ---- relations ----------------------------------------------------------------
  const edges = new Map<string, DependencyEdge>()
  const unresolved: UnresolvedRelation[] = []
  const stats: GraphBuildStats = {
    analyzedImports: 0, externalImports: 0, dynamicImports: 0, requireSyntaxImports: 0, unresolved: 0,
  }
  const externalReasons = new Map<string, number>()

  for (const sourcePath of nodePaths) {
    const source = files.get(sourcePath)
    if (source == null) continue
    const relations = scanJsTsImports(source)
    for (const relation of relations) {
      if (relation.relationType === 'type-import' && intake.includeTypeImports === false) continue
      stats.analyzedImports += 1
      if (relation.requireSyntax) stats.requireSyntaxImports += 1
      if (relation.relationType === 'dynamic-import') stats.dynamicImports += 1

      const resolution: Resolution = resolveSpecifier(relation.specifier, sourcePath, resolveCtx)
      if (resolution.target != null) {
        attachEdge(edges, sourcePath, resolution.target, relation.relationType, {
          line: relation.line,
          note: nodeEvidenceNote(relation.specifier, resolution, relation.requireSyntax),
        })
      } else if (resolution.kind === 'external-package') {
        stats.externalImports += 1
        const counted = externalReasons.get(resolution.reason ?? 'external') ?? 0
        externalReasons.set(resolution.reason ?? 'external package', counted + 1)
      } else {
        // unresolved relative/alias/self-package/asset — always surfaced honestly
        stats.unresolved += 1
        unresolved.push({
          file: sourcePath,
          specifier: relation.specifier,
          reason: resolution.reason ?? 'specifying resolution failed',
          evidence: [{ file: sourcePath, line: relation.line, origin: PARSER_ORIGIN, note: nodeEvidenceNote(relation.specifier, resolution, relation.requireSyntax) }],
        })
      }
    }
  }

  const edgeList = [...edges.values()].sort(byEdgeSortKey)

  // ---- groups (directory semantics, explicit provenance) --------------------------
  const dirSet = new Set<string>()
  for (const node of nodePaths) {
    let dir = directoryOfFile(node)
    dirSet.add(dir)
    while (dir.includes('/')) {
      dir = directoryOfFile(dir)
      dirSet.add(dir)
    }
  }
  const groups: ModuleGroup[] = []
  for (const dir of [...dirSet].sort()) {
    if (dir === '') {
      groups.push({
        id: ROOT_GROUP_ID,
        label: 'repository root',
        parentId: null,
        nodeIds: nodePaths.filter((p) => directoryOfFile(p) === ''),
        method: 'directory',
        note: 'directory grouping (structural containers, not runtime architecture)',
      })
      continue
    }
    groups.push({
      id: dir,
      label: dir.split('/').pop() ?? dir,
      parentId: dir.includes('/') ? directoryOfFile(dir) : null,
      nodeIds: nodePaths.filter((p) => directoryOfFile(p) === dir),
      method: 'directory',
      note: 'directory grouping (structural containers, not runtime architecture)',
    })
  }

  const coverage: CoverageInfo = {
    supportedFiles: nodes.length,
    skippedFiles,
    notes: buildCoverageNotes(notes, stats, externalReasons),
  }

  const graph: RepositoryGraph = {
    schemaVersion: SCHEMA_VERSION,
    repository,
    nodes,
    edges: edgeList,
    groups: groups.filter((g) => g.id !== ''),
    unresolved,
    coverage,
  }
  return { graph, notes }
}

function nodeEvidenceNote(specifier: string, resolution: Resolution, requireSyntax: boolean): string {
  const bits: string[] = []
  if (resolution.kind === 'alias') bits.push(`resolved via tsconfig paths ("${specifier}")`)
  if (resolution.kind === 'self-package') bits.push(`resolved via the package's own name ("${specifier}")`)
  if (requireSyntax) bits.push('CommonJS require syntax')
  if (resolution.kind === 'relative' && /\.(tsx|ts|jsx|js|mjs|cjs)$/.test(specifier)) bits.push('explicit extension specifier')
  return bits.join('; ')
}

function attachEdge(
  edges: Map<string, DependencyEdge>,
  source: string,
  target: string,
  relationType: RelationType,
  evidence: PendingEvidence,
): void {
  const id = `dep:${source}=>${target}:${relationType}`
  const item: RelationEvidence = {
    file: source,
    ...(evidence.line === undefined ? {} : { line: evidence.line }),
    origin: PARSER_ORIGIN,
    ...(evidence.note === undefined ? {} : { note: evidence.note }),
  }
  const existing = edges.get(id)
  if (existing) {
    // Merge evidence for the same (source,target,relationType) from distinct statements.
    existing.evidence.push(item)
    existing.evidence.sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.note ?? '').localeCompare(b.note ?? ''))
    return
  }
  edges.set(id, { id, source, target, relationType, evidence: [item] })
}

function byEdgeSortKey(a: DependencyEdge, b: DependencyEdge): number {
  return a.id.localeCompare(b.id)
}

function readPackageName(packageJsonText: string | null): string | null {
  if (!packageJsonText) return null
  try {
    const parsed = JSON.parse(packageJsonText) as { name?: unknown }
    return typeof parsed.name === 'string' && parsed.name !== '' ? parsed.name : null
  } catch {
    return null
  }
}

function readMainFiles(packageJsonText: string | null): string[] {
  if (!packageJsonText) return []
  try {
    const parsed = JSON.parse(packageJsonText) as { main?: unknown; module?: unknown; browser?: unknown }
    const out: string[] = []
    for (const key of ['main', 'module', 'browser'] as const) {
      const value = parsed[key]
      if (typeof value === 'string') out.push(normalizePackageEntry(value))
    }
    return out.filter((v) => v !== '')
  } catch {
    return []
  }
}

function normalizePackageEntry(entry: string): string {
  return entry.replace(/^\.\//, '').replace(/\\/g, '/')
}

function buildCoverageNotes(
  notes: string[],
  stats: GraphBuildStats,
  externalReasons: Map<string, number>,
): string[] {
  const out = [...notes]
  out.push(`${stats.analyzedImports} import statements scanned across all analyzed files.`)
  out.push(`${stats.externalImports} references to external npm packages (never graph nodes).`)
  if (stats.requireSyntaxImports > 0) out.push(`${stats.requireSyntaxImports} CommonJS require() syntax occurrences translated as import edges.`)
  if (stats.dynamicImports > 0) out.push(`${stats.dynamicImports} dynamic import() expressions resolved statically where possible; templated specifiers appear in unresolved.`)
  if (stats.unresolved > 0) out.push(`${stats.unresolved} relations did not resolve to an analyzed file (see unresolved list).`)
  const topExternal = [...externalReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  if (topExternal.length > 0) {
    out.push(`Most referenced externals: ${topExternal.map(([reason, count]) => `${reason} (${count})`).join(', ')}.`)
  }
  return out
}
