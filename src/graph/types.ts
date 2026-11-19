/**
 * ChangeScope graph schema types — implementation of docs/GRAPH_SCHEMA.md v0.1.
 *
 * CRITICAL DIRECTION CONVENTION:
 *   A directed edge `source -> target` means **source imports / depends on target**.
 *   - dependencies(A)  = direct targets of edges starting at A (what A imports)
 *   - dependents(B)    = direct sources of edges ending at B (what imports B)
 *   - affectedByChanging(B) = reverse-reachable dependents of B (candidates, never proven breakage)
 */

export type GraphSource = 'synthetic' | 'github' | 'local'

export type ModuleLanguage = 'javascript' | 'typescript' | 'python'

export type ModuleKind = 'entrypoint' | 'module' | 'test' | 'script' | 'config'

export type RelationType = 'import' | 'type-import' | 're-export' | 'dynamic-import'

export type GroupingMethod = 'directory' | 'explicit' | 'detected'

export interface RepositoryMeta {
  source: GraphSource
  identity: string
  revision: string | null
  /** ISO 8601 timestamp of analysis. */
  analyzedAt: string
  languages: ModuleLanguage[]
}

/**
 * Where a relation came from. `file` is the importing file (the edge source).
 * `line`/`column` are 1-based and MUST be omitted when unknown — never fabricated.
 */
export interface RelationEvidence {
  file: string
  line?: number
  column?: number
  /** Parser/resolver that produced this evidence (e.g. 'synthetic-fixture', 'ts-resolver@M2'). */
  origin: string
  note?: string
}

export interface ModuleNode {
  /** Stable, project-relative; never derived from array indices or layout coordinates. */
  id: string
  path: string
  language: ModuleLanguage
  groupId: string
  kind: ModuleKind
  /**
   * Git blob SHA of this file's content at the analyzed revision. Optional and
   * only set by the M6 revision-pair ingest (older cached snapshots and
   * single-revision graphs omit it). Used by the diff engine to report a
   * content-level "modified" state; it says nothing about import changes.
   */
  blobSha?: string
}

export interface DependencyEdge {
  id: string
  /** Importer. */
  source: string
  /** Imported. */
  target: string
  relationType: RelationType
  /** At least one evidence entry per production edge; empty evidence is a contract violation. */
  evidence: RelationEvidence[]
}

export interface ModuleGroup {
  id: string
  label: string
  parentId: string | null
  nodeIds: string[]
  method: GroupingMethod
  note?: string
}

export interface UnresolvedRelation {
  file: string
  specifier: string
  reason: string
  evidence?: RelationEvidence[]
}

/**
 * Structured coverage statistics (M4). Every number is measured during ingest
 * or graph build — never estimated. Optional so older cached snapshots (which
 * predate M4) still validate and load; the UI renders "not recorded" for a
 * missing record rather than pretending it was zero.
 */
export interface CoverageStats {
  /** Code files actually analyzed, keyed by node language. */
  filesAnalyzedByLanguage: Record<string, number>
  /** Skipped code files keyed by a stable reason id (see skipReasons). */
  filesSkippedByReason: Record<string, number>
  /** All code files seen in the repository tree (before any cap or skip). */
  repositoryCodeFiles: number
  /** Import statements scanned across analyzed files (including unresolved). */
  importsAnalyzed: number
  externalImports: number
  /** External references grouped by the resolver's stated reason. */
  externalImportsByReason: Record<string, number>
  unresolved: number
  dynamicImports: number
  requireSyntaxImports: number
  /** Python star imports (their spread names are never tracked). */
  pythonStarImports?: number
  /** Python dynamic calls with non-literal arguments: counted, never resolved. */
  pythonDynamicNonLiteral?: number
}

export interface CoverageInfo {
  supportedFiles: number
  skippedFiles: number
  notes: string[]
  /** Present on M4+ graphs; absent on older cached snapshots. */
  stats?: CoverageStats
}

export interface RepositoryGraph {
  schemaVersion: '0.1'
  repository: RepositoryMeta
  nodes: ModuleNode[]
  edges: DependencyEdge[]
  groups: ModuleGroup[]
  unresolved: UnresolvedRelation[]
  coverage: CoverageInfo
}
