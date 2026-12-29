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
import { scanJsTsImports, type RawImportRelation } from './jsImports'
import { scanPythonImports, type RawPythonImport } from './pyImports'
import { detectPythonRoots, makePyContext, resolvePythonImport, type PyResolvedRelation } from './pyResolver'
import {
  isCodePath,
  parseTsconfigAliases,
  resolveSpecifier,
  RESOLVE_EXTENSIONS,
  type FileExists,
  type Resolution,
} from './resolver'

export const SCHEMA_VERSION: RepositoryGraph['schemaVersion'] = '0.1'
const JS_PARSER_ORIGIN = 'js-ts-importer@0.1'
const PY_PARSER_ORIGIN = 'py-importer@0.1'

/**
 * Optional memo of per-file scan results keyed by the exact source text. Two
 * revisions that share a file's text share one scan (scans are pure functions
 * of the text; resolution still runs per revision against that revision's own
 * file set). `hits` counts scans served from the memo.
 */
export interface ScanMemo {
  js: Map<string, RawImportRelation[]>
  py: Map<string, RawPythonImport[]>
  hits: number
}

export function createScanMemo(): ScanMemo {
  return { js: new Map(), py: new Map(), hits: 0 }
}

function memoScanJs(memo: ScanMemo | undefined, source: string): RawImportRelation[] {
  if (!memo) return scanJsTsImports(source)
  const cached = memo.js.get(source)
  if (cached) { memo.hits += 1; return cached }
  const scanned = scanJsTsImports(source)
  memo.js.set(source, scanned)
  return scanned
}

function memoScanPy(memo: ScanMemo | undefined, source: string): RawPythonImport[] {
  if (!memo) return scanPythonImports(source)
  const cached = memo.py.get(source)
  if (cached) { memo.hits += 1; return cached }
  const scanned = scanPythonImports(source)
  memo.py.set(source, scanned)
  return scanned
}

export interface IntakeContext {
  /** imported package.json text, when present. */
  packageJsonText: string | null
  /** root tsconfig.json text, when present. */
  tsconfigText: string | null
  /** true when the requesting client asked to include type-only edges. */
  includeTypeImports?: boolean
  /** Optional shared scan memo (see ScanMemo); omit for ordinary single-revision builds. */
  scanMemo?: ScanMemo
  /** Local worker only. Leave GitHub and comparison limits unchanged. */
  localWork?: {
    progress: (done:number, total:number)=>void
    maxRelations: number
  }
}

export interface BuildResult {
  graph: RepositoryGraph
  notes: string[]
}

/**
 * Language of an analyzable code path. `.pyi` stub files are deliberately
 * NOT Python here (they never reach this function: isCodePath excludes them);
 * type stubs describe types, not the runtime import graph this tool models.
 */
function languageOf(path: string): ModuleLanguage | null {
  if (path.endsWith('.ts') || path.endsWith('.tsx')) return 'typescript'
  if (path.endsWith('.js') || path.endsWith('.jsx') || path.endsWith('.mjs') || path.endsWith('.cjs')) return 'javascript'
  if (path.endsWith('.py')) return 'python'
  return null
}

export function moduleKindOf(path: string, packageMainFiles: readonly string[]): ModuleKind {
  const normalized = path.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  // ---- Python classification (M3; decisions documented in docs/GRAPH_SCHEMA.md) ----
  if (base.endsWith('.py')) {
    // conftest.py inside a test directory drives tests → 'test'; elsewhere it
    // is pytest configuration → 'config' (it is listed in both roles).
    if (base === 'conftest.py') {
      return /(^|\/)tests?(\/|$)/.test(normalized) ? 'test' : 'config'
    }
    if (/^test_.*\.py$/.test(base) || /_test\.py$/.test(base) || /(^|\/)tests?(\/|$)/.test(normalized)) return 'test'
    if (base === '__main__.py' || base === 'manage.py' || base === 'wsgi.py' || base === 'asgi.py') return 'entrypoint'
    if (base === 'setup.py' || base === 'noxfile.py') return 'config'
    if (!normalized.includes('/') && (base === 'app.py' || base === 'main.py')) return 'entrypoint'
    if (/(^|\/)scripts?(\/|$)/.test(normalized)) return 'script'
    return 'module'
  }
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

// ---- overview ring grouping ----------------------------------------------------------
// The explorer's overview places every group as a cluster on one ring. For real
// repositories the grouping depth must therefore be bounded: enough clusters to
// be informative, never so many that the ring dissolves, and clusters small
// enough to lay out legibly. The rule is deterministic:
//   pick the smallest depth (1..4) with max cluster ≤ MAX_CLUSTER and ring
//   groups ≤ MAX_RING; if no depth qualifies, minimize max cluster size.
export const MAX_RING_GROUPS = 24
export const MAX_CLUSTER_SIZE = 96

export interface RingGrouping {
  depth: number
  ringKeys: string[]
  prefixOf: (path: string) => string
  note: string
}

function directorySegments(path: string): string[] {
  const dir = directoryOfFile(path)
  return dir === '' ? [] : dir.split('/')
}

/** Cluster key for a file at a given grouping depth (root files → ROOT_GROUP_ID). */
function clusterKey(path: string, depth: number): string {
  const dirs = directorySegments(path)
  if (dirs.length === 0) return ROOT_GROUP_ID
  return dirs.slice(0, Math.min(depth, dirs.length)).join('/')
}

export function deriveRingGrouping(nodePaths: readonly string[]): RingGrouping {
  const candidates = [1, 2, 3, 4].map((depth) => {
    const counts = new Map<string, number>()
    for (const path of nodePaths) {
      const key = clusterKey(path, depth)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const ringCount = counts.size
    const maxCluster = Math.max(0, ...counts.values())
    return { depth, ringCount, maxCluster }
  })
  const qualified = candidates.find((c) => c.maxCluster <= MAX_CLUSTER_SIZE && c.ringCount <= MAX_RING_GROUPS)
  const chosen =
    qualified ??
    [...candidates].sort((a, b) => a.maxCluster - b.maxCluster || a.ringCount - b.ringCount)[0]!
  const depth = chosen.depth
  const ringKeys = [...new Set(nodePaths.map((path) => clusterKey(path, depth)))].filter((k) => k !== ROOT_GROUP_ID).sort()
  const note = ringKeys.length > 0
    ? `overview groups use the first ${depth} directory level${depth > 1 ? 's' : ''} (${ringKeys.length} code clusters)`
    : 'overview groups use the first directory level'
  return {
    depth,
    ringKeys,
    prefixOf: (path) => clusterKey(path, depth),
    note,
  }
}

interface PendingEvidence {
  line?: number
  note?: string
  origin: string
}

export interface GraphBuildStats {
  analyzedImports: number
  externalImports: number
  dynamicImports: number
  requireSyntaxImports: number
  unresolved: number
  /** Python star imports scanned (their names are never tracked). */
  starImports: number
  /** Dynamic calls with non-literal arguments: counted, never guessed. */
  dynamicNonLiteral: number
}

/**
 * Build the graph. `files` may contain exactly ONE entry per path; entries
 * whose path is not a code extension are skipped and counted as skippedFiles.
 * Mixed JS/TS + Python repositories are supported: each language is scanned
 * with its own scanner/resolver and edges NEVER cross languages.
 */
export function buildRepositoryGraphFromFiles(
  repository: RepositoryGraph['repository'],
  files: ReadonlyMap<string, string>,
  intake: IntakeContext,
): BuildResult {
  const notes: string[] = []
  const nodePaths = [...files.keys()].filter(isCodePath).sort()
  const skippedFiles = files.size - nodePaths.length
  const pyPaths = nodePaths.filter((p) => languageOf(p) === 'python')

  // ---- intake context ---------------------------------------------------------
  const packageName = readPackageName(intake.packageJsonText)
  const mainFiles = readMainFiles(intake.packageJsonText)
  const tsconfig = intake.tsconfigText ? parseTsconfigAliases(intake.tsconfigText, '') : { aliases: [], baseUrl: null, notes: [] }
  notes.push(...tsconfig.notes)

  // JS/TS resolution sees JS/TS files only — a cross-language edge is a
  // contract violation, so a `.py` path can never satisfy a JS specifier.
  const jsExists: FileExists = (path) => files.has(path) && languageOf(path) !== 'python'
  const resolveCtx = {
    hasFile: jsExists,
    packageName,
    aliases: tsconfig.aliases,
    extensions: RESOLVE_EXTENSIONS,
  }

  // ---- python context (roots need the first segments of all absolute imports) --
  const work = intake.localWork
  let relationCount = 0
  function account(count:number) {
    relationCount += count
    if (work && relationCount > work.maxRelations) {
      throw Error('More than '+work.maxRelations+' local import records. Exclude large or generated folders and retry.')
    }
  }
  let processed = 0
  function reportFile() {
    if (work && processed++ % 32 === 0) work.progress(processed-1,nodePaths.length)
  }
  const pyScans = new Map<string, RawPythonImport[]>()
  const pyFirstSegments = new Set<string>()
  for (const path of pyPaths) {
    const source = files.get(path)
    if (source == null) continue
    reportFile()
    const raws = memoScanPy(intake.scanMemo, source)
    account(raws.length)
    pyScans.set(path, raws)
    for (const rel of raws) {
      if (rel.level === 0 && rel.module !== '') pyFirstSegments.add(rel.module.split('.')[0] ?? rel.module)
    }
  }
  const pyCtx = makePyContext(pyPaths)
  const pyRoots = detectPythonRoots(pyPaths, pyFirstSegments)

  // ---- nodes -------------------------------------------------------------------
  const grouping = deriveRingGrouping(nodePaths)
  const ringPrefix = (path: string): string => grouping.prefixOf(path)
  const nodes: ModuleNode[] = nodePaths.map((path) => ({
    id: path,
    path,
    language: languageOf(path) ?? 'javascript',
    groupId: ringPrefix(path),
    kind: moduleKindOf(path, mainFiles),
  }))

  // ---- relations ----------------------------------------------------------------
  const edges = new Map<string, DependencyEdge>()
  const unresolved: UnresolvedRelation[] = []
  const stats: GraphBuildStats = {
    analyzedImports: 0, externalImports: 0, dynamicImports: 0, requireSyntaxImports: 0, unresolved: 0,
    starImports: 0, dynamicNonLiteral: 0,
  }
  const externalReasons = new Map<string, number>()

  for (const sourcePath of nodePaths) {
    const source = files.get(sourcePath)
    if (source == null) continue
    if (languageOf(sourcePath) === 'python') continue // scanned/resolved below
    reportFile()
    const relations = memoScanJs(intake.scanMemo, source)
    account(relations.length)
    for (const relation of relations) {
      if (relation.relationType === 'type-import' && intake.includeTypeImports === false) continue
      stats.analyzedImports += 1
      if (relation.requireSyntax) stats.requireSyntaxImports += 1
      if (relation.relationType === 'dynamic-import') stats.dynamicImports += 1

      const resolution: Resolution = resolveSpecifier(relation.specifier, sourcePath, resolveCtx)
      if (resolution.target != null) {
        attachEdge(edges, sourcePath, resolution.target, relation.relationType, {
          line: relation.line,
          origin: JS_PARSER_ORIGIN,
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
          evidence: [{ file: sourcePath, line: relation.line, origin: JS_PARSER_ORIGIN, note: nodeEvidenceNote(relation.specifier, resolution, relation.requireSyntax) }],
        })
      }
    }
  }

  // ---- python relations ----------------------------------------------------------
  for (const sourcePath of pyPaths) {
    const raws = pyScans.get(sourcePath)
    if (raws == null) continue
    for (const relation of raws) {
      // Non-literal dynamic calls are counted but never guessed: no edge, no
      // unresolved entry, only an honest coverage note.
      if (relation.nonLiteral) {
        stats.analyzedImports += 1
        stats.dynamicImports += 1
        stats.dynamicNonLiteral += 1
        continue
      }
      if (relation.relationType === 'type-import' && intake.includeTypeImports === false) continue
      stats.analyzedImports += 1
      if (relation.relationType === 'dynamic-import') stats.dynamicImports += 1
      if (relation.star) stats.starImports += 1

      const resolutions: PyResolvedRelation[] = resolvePythonImport(relation, sourcePath, pyCtx, pyRoots)
      account(Math.max(0,resolutions.length-1))
      for (const resolution of resolutions) {
        account(resolution.extraTargets.length)
        if (resolution.target != null) {
          attachEdge(edges, sourcePath, resolution.target, relation.relationType, {
            line: relation.line,
            origin: PY_PARSER_ORIGIN,
            note: pyEvidenceNote(relation, resolution),
          })
          for (const extra of resolution.extraTargets) {
            attachEdge(edges, sourcePath, extra, relation.relationType, {
              line: relation.line,
              origin: PY_PARSER_ORIGIN,
              note: `parent package __init__.py executed by import "${relation.module}"`,
            })
          }
        } else if (resolution.kind === 'external-package') {
          stats.externalImports += 1
          const counted = externalReasons.get(resolution.reason ?? 'external') ?? 0
          externalReasons.set(resolution.reason ?? 'external package', counted + 1)
        } else {
          stats.unresolved += 1
          unresolved.push({
            file: sourcePath,
            specifier: pythonSpecifierText(relation),
            reason: resolution.reason ?? 'python resolution failed',
            evidence: [{ file: sourcePath, line: relation.line, origin: PY_PARSER_ORIGIN, note: relation.form }],
          })
        }
      }
    }
  }

  const edgeList = [...edges.values()].sort(byEdgeSortKey)
  for (const edge of edgeList) {
    if (edge.evidence.length>1) edge.evidence.sort((a,b)=>(a.line??0)-(b.line??0)||(a.note??'').localeCompare(b.note??''))
  }

  // ---- groups (directory semantics at the derived ring depth; explicit provenance)
  const members = new Map<string,string[]>()
  for (const node of nodes) {
    const list = members.get(node.groupId)
    if (list) list.push(node.id)
    else members.set(node.groupId,[node.id])
  }
  const keySet = new Set<string>(grouping.ringKeys)
  const groups: ModuleGroup[] = [ROOT_GROUP_ID, ...grouping.ringKeys].sort().map((key) => {
    const nodeIds = members.get(key) ?? []
    // Parent = the nearest ancestor directory that also forms a ring group.
    let parent: string | null = null
    if (key !== ROOT_GROUP_ID) {
      let probe = directoryOfFile(key)
      while (probe !== '') {
        if (keySet.has(probe)) { parent = probe; probe = '' } else { probe = directoryOfFile(probe) }
      }
    }
    return {
      id: key,
      label: key === ROOT_GROUP_ID ? 'repository root' : key.split('/').pop() ?? key,
      parentId: parent,
      nodeIds,
      method: 'directory' as const,
      note: 'directory grouping (structural containers, not runtime architecture)',
    }
  })

  const coverage: CoverageInfo = {
    supportedFiles: nodes.length,
    skippedFiles,
    notes: buildCoverageNotes([grouping.note, ...notes], stats, externalReasons, pyPaths.length > 0),
    // M4 structured record: same numbers the notes state, machine-readable so
    // the coverage panel never has to parse prose. Ingest extends it with the
    // repository-level skip reasons (vendored, caps, failed downloads).
    stats: {
      filesAnalyzedByLanguage: countByLanguage(nodes),
      filesSkippedByReason: skippedFiles > 0 ? { 'non-code': skippedFiles } : {},
      repositoryCodeFiles: nodes.length,
      importsAnalyzed: stats.analyzedImports,
      externalImports: stats.externalImports,
      externalImportsByReason: Object.fromEntries([...externalReasons.entries()].sort(([a], [b]) => a.localeCompare(b))),
      unresolved: stats.unresolved,
      dynamicImports: stats.dynamicImports,
      requireSyntaxImports: stats.requireSyntaxImports,
      ...(pyPaths.length > 0 ? { pythonStarImports: stats.starImports, pythonDynamicNonLiteral: stats.dynamicNonLiteral } : {}),
    },
  }

  // Languages are derived from the nodes actually present — never hardcoded.
  const derivedLanguages = [...new Set(nodes.map((n) => n.language))].sort() as ModuleLanguage[]
  const graph: RepositoryGraph = {
    schemaVersion: SCHEMA_VERSION,
    repository: { ...repository, languages: derivedLanguages },
    nodes,
    edges: edgeList,
    groups: groups.filter((g) => g.id !== ''),
    unresolved,
    coverage,
  }
  return { graph, notes }
}

function countByLanguage(nodes: readonly ModuleNode[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const node of nodes) counts[node.language] = (counts[node.language] ?? 0) + 1
  return counts
}

function nodeEvidenceNote(specifier: string, resolution: Resolution, requireSyntax: boolean): string {
  const bits: string[] = []
  if (resolution.kind === 'alias') bits.push(`resolved via tsconfig paths ("${specifier}")`)
  if (resolution.kind === 'self-package') bits.push(`resolved via the package's own name ("${specifier}")`)
  if (requireSyntax) bits.push('CommonJS require syntax')
  if (resolution.kind === 'relative' && /\.(tsx|ts|jsx|js|mjs|cjs)$/.test(specifier)) bits.push('explicit extension specifier')
  return bits.join('; ')
}

/** Python evidence note: the real statement form plus the resolver's decision. */
function pyEvidenceNote(relation: RawPythonImport, resolution: PyResolvedRelation): string {
  const bits: string[] = [relation.form]
  if (relation.level > 0) bits.push(`relative level ${relation.level}`)
  if (resolution.note) bits.push(resolution.note)
  return bits.join('; ')
}

/** Human-readable specifier for the unresolved list, faithful to the source. */
function pythonSpecifierText(relation: RawPythonImport): string {
  const dots = '.'.repeat(relation.level)
  if (relation.form === 'from-import') {
    const names = relation.star ? '*' : relation.names.join(', ')
    return `from ${dots}${relation.module} import ${names}`
  }
  if (relation.form === 'dynamic-importlib') return `importlib.import_module(${relation.nonLiteral ? '<non-literal>' : `"${relation.module}"`})`
  if (relation.form === 'dynamic-builtin') return `__import__(${relation.nonLiteral ? '<non-literal>' : `"${relation.module}"`})`
  return `import ${dots}${relation.module}`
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
    origin: evidence.origin,
    ...(evidence.note === undefined ? {} : { note: evidence.note }),
  }
  const existing = edges.get(id)
  if (existing) {
    // Merge evidence for the same (source,target,relationType) from distinct statements.
    existing.evidence.push(item)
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
  hasPython: boolean,
): string[] {
  const out = [...notes]
  out.push(`${stats.analyzedImports} import statements scanned across all analyzed files.`)
  out.push(`${stats.externalImports} references to external packages (never graph nodes).`)
  if (stats.requireSyntaxImports > 0) out.push(`${stats.requireSyntaxImports} CommonJS require() syntax occurrences translated as import edges.`)
  if (stats.dynamicImports > 0) out.push(`${stats.dynamicImports} dynamic import() expressions resolved statically where possible; templated specifiers appear in unresolved.`)
  if (stats.unresolved > 0) out.push(`${stats.unresolved} relations did not resolve to an analyzed file (see unresolved list).`)
  const topExternal = [...externalReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  if (topExternal.length > 0) {
    out.push(`Most referenced externals: ${topExternal.map(([reason, count]) => `${reason} (${count})`).join(', ')}.`)
  }
  if (hasPython) {
    // Honest Python limits (M3) — stated on every graph that contains Python.
    out.push(
      'Python limits: conditional imports (try/except and if) are treated as real dependencies; ' +
      'dynamic imports with non-literal arguments are counted but never resolved; ' +
      'star-imported names are not tracked; sys.path manipulation and namespace-package edge cases are not modelled.',
    )
    if (stats.dynamicNonLiteral > 0) out.push(`${stats.dynamicNonLiteral} Python dynamic import calls had non-literal arguments and were counted without resolution.`)
    if (stats.starImports > 0) out.push(`${stats.starImports} Python star imports resolved to their package/module only; the names they spread are not tracked.`)
  }
  return out
}
