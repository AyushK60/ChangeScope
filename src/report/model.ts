/**
 * M8 report model — pure, DOM-free report documents built ONLY from results
 * the app already holds.
 *
 * Contracts:
 *  - Builders never recompute analysis: every number is lifted from an
 *    existing RehearsalPlan, ComparisonInfo (diff + guardrails) or the
 *    graph's own coverage record. Nothing is derived a second way.
 *  - Every report carries a provenance header: tool name and version (typed
 *    import from package.json — no drift), an injectable generated-at clock,
 *    source identity/ref/pinned revision, data origin using the session
 *    chip's exact wording, and the coverage statement (files analyzed,
 *    skipped, capped, unresolved imports).
 *  - Every report carries the honesty caveats the UI shows: static imports
 *    only, capped/skipped files, unresolved imports; rehearsal reports add
 *    the mandatory naming-only test-match caveat (verbatim from
 *    rehearsalCopy so the wording cannot drift).
 *  - A reproduce block states the exact inputs (module ids, path budget,
 *    ref SHAs, boundary rules) needed to regenerate every number.
 *  - A missing structured coverage record (pre-M4 snapshot) is carried as
 *    null — never a fabricated zero.
 *  - Demo graphs are always labelled SYNTHETIC DEMO.
 */

import packageJson from '../../package.json'
import type { CoverageStats, ModuleKind, ModuleLanguage, RelationType, RepositoryGraph, UnresolvedRelation } from '../graph/types'
import type { RehearsalCandidate, RehearsalPlan } from '../graph/rehearsal'
import type { EdgeDiffEntry, DiffResult } from '../graph/diff'
import type { EvidenceChange, GuardrailEvidence, GuardrailResult, GuardrailStatus } from '../graph/guardrails'
import { compareCounts } from '../graph/compare'
import type { CompareCounts } from '../graph/compare'
import { coverageModel } from '../graph/coverage'
import type { CoverageRow } from '../graph/coverage'
import type { ComparisonInfo } from '../state/analysisStore'
import { REHEARSAL_ALL_PATHS_BUDGET_NOTE, REHEARSAL_TESTS_EXCLUDED_NOTE } from '../graph/rehearsalCopy'

// ---- identity and shared strings -----------------------------------------------------------

/** Report document schema version (independent of the graph's '0.1'). */
export const REPORT_SCHEMA_VERSION = '1'

export const REPORT_TOOL_NAME = 'ChangeScope'
/** From package.json via a typed import — a single source of truth. */
export const REPORT_TOOL_VERSION: string = packageJson.version

export const REPORT_TITLE_REHEARSAL = 'Change rehearsal report'
export const REPORT_TITLE_COMPARE = 'Revision comparison report'
export const REPORT_TITLE_COVERAGE = 'Coverage report'

/** Data-origin labels — exactly the session chip's wording. */
export const REPORT_DATA_ORIGIN_DEMO = 'SYNTHETIC DEMO'
export const REPORT_DATA_ORIGIN_SNAPSHOT = 'snapshot cached locally'
export const REPORT_DATA_ORIGIN_LIVE = 'not cached locally'

export const REPORT_DEMO_NOTICE =
  'SYNTHETIC DEMO — this report describes a hand-built illustrative fixture, not a real repository.'
export const REPORT_STATIC_CAVEAT =
  'Static import analysis only: dynamic imports, runtime wiring, framework conventions and files the analysis capped or skipped are invisible to this report.'
export const REPORT_NO_PREDICTION =
  'Every row is a structural fact about the analyzed graph — candidates, counts and rule outcomes. Nothing here predicts what a change does at runtime.'
export const REPORT_EVIDENCE_NOTE =
  'Evidence rows cover the shown shortest paths only; each candidate’s total path count is capped at 100,000 before computing omissions.'

export const REPORT_REPRODUCE_REHEARSAL =
  'Re-run the rehearsal on the graph identified below for exactly the listed changed module ids with the same path budget: every number in this report is then recomputed from that graph.'
export const REPORT_REPRODUCE_COMPARE =
  'Re-run the comparison of the two pinned revisions listed below with the same boundary rules: every number in this report is then recomputed from the two graphs and their diff.'
export const REPORT_REPRODUCE_COVERAGE =
  'Re-analyze the repository at the pinned revision listed below: the coverage record is measured during ingest and every number in this report comes from that record.'

// ---- document shape ------------------------------------------------------------------------

export type ReportKind = 'rehearsal' | 'compare' | 'coverage'

export type ReportDataOrigin = 'demo' | 'snapshot' | 'live' | 'local'

export interface ReportTool {
  name: string
  version: string
}

export interface ReportSource {
  /** owner/name for a GitHub session, or the fixture label for demo data. */
  identity: string
  /** Ref text when the session recorded it; compare reports carry refs in body and reproduce block. */
  ref: string | null
  /** Pinned full 40-hex commit SHA when pinned; null when not. */
  revision: string | null
}

export interface ReportCoverageStatement {
  /** All code files seen in the repository tree (null when not recorded). */
  repositoryCodeFiles: number | null
  /** Files actually analyzed (the same figure the Coverage panel shows). */
  filesAnalyzed: number | null
  /** Skipped code files by stable reason id (null when not recorded). */
  filesSkippedByReason: Array<{ reason: string; count: number }> | null
  /** True when a bounded-analysis cap truncated the survey (null when not recorded). */
  capped: boolean | null
  unresolvedImports: number | null
  dynamicImports: number | null
  /** Verbatim note lines from the graph's own coverage record. */
  graphNotes: string[]
}

export interface ReportProvenance {
  tool: ReportTool
  /** ISO 8601; from the injectable clock. */
  generatedAt: string
  source: ReportSource
  dataOrigin: ReportDataOrigin
  /** The session chip's wording for the same state. */
  dataOriginLabel: string
  coverage: ReportCoverageStatement
}

export interface ReportBoundaryRule {
  id: string
  kind: string
  from: string
  notImport: string
}

export interface ReportReproduce {
  howTo: string
  graphSchemaVersion: string
  identity: string
  revision: string | null
  /** When the graph itself was analyzed (distinct from the report's generatedAt). */
  analyzedAt: string
  /** Rehearsal: the exact changed module ids. */
  moduleIds?: string[]
  /** Rehearsal: the path budget in force. */
  budget?: { maxPaths: number; maxDepth: number }
  /** Compare: both refs with their pinned SHAs. */
  refs?: { before: string; beforeSha: string; after: string; afterSha: string }
  /** Compare: the user boundary rules that were in force. */
  boundaryRules?: ReportBoundaryRule[]
}

// ---- rehearsal body ------------------------------------------------------------------------

export interface RehearsalCandidateSummary {
  id: string
  path: string
  kind: ModuleKind
  language: ModuleLanguage
  hopDistance: number
  inCycle: boolean
  totalShortestPaths: number
  pathsShown: number
  omittedShortestPaths: number
}

export interface RehearsalEvidenceRow {
  candidateId: string
  /** 0-based index of the shown path this hop came from. */
  pathIndex: number
  /** 1-based hop position within that path. */
  hop: number
  /** Importer (edge source). */
  from: string
  /** Imported (edge target). */
  to: string
  relationType: RelationType
  /** Importing file, exactly as the stored edge evidence records it. */
  file: string
  /** Real recorded line, or null when the parser recorded none — never invented. */
  line: number | null
  origin: string
  note: string | null
}

export interface RehearsalTestRow {
  id: string
  path: string
  viaImportChain: boolean
  /** Length of the import chain for reachable tests; null otherwise. */
  hops: number | null
}

export interface RehearsalUnresolvedRow {
  file: string
  specifier: string
  reason: string
}

export interface RehearsalReportBody {
  readonly kind: 'rehearsal'
  changed: Array<{ id: string; path: string; kind: ModuleKind; language: ModuleLanguage; onCycle: boolean; cyclePeers: string[] }>
  hopBuckets: { hop1: RehearsalCandidateSummary[]; hop2: RehearsalCandidateSummary[]; hop3Plus: RehearsalCandidateSummary[] }
  candidates: RehearsalCandidateSummary[]
  evidence: RehearsalEvidenceRow[]
  evidenceNote: string
  testsReachableThroughImports: RehearsalTestRow[]
  testsMatchedByName: RehearsalTestRow[]
  coverageFacts: { unresolvedFromChanged: RehearsalUnresolvedRow[]; facts: string[] }
  budget: { maxPaths: number; maxDepth: number }
  anyPathsTruncated: boolean
  truncationNote: string | null
}

// ---- compare body --------------------------------------------------------------------------

export interface CompareModuleRow {
  id: string
  path: string
  language: ModuleLanguage
  kind: ModuleKind
}

export interface CompareModifiedRow {
  id: string
  path: string
  beforeBlobSha: string
  afterBlobSha: string
}

export interface CompareEvidenceRow {
  file: string
  line: number | null
  origin: string
  note: string | null
}

export interface CompareEdgeRow {
  id: string
  source: string
  target: string
  relationType: RelationType
  evidence: CompareEvidenceRow[]
}

export interface CompareUnresolvedRow {
  file: string
  specifier: string
  reason: string
}

export interface CompareCycleRow {
  members: string[]
  changedEdges: Array<{ source: string; target: string }>
}

export interface CompareGuardrailEvidenceRow {
  source: string | null
  target: string | null
  file: string
  line: number | null
  relationType: RelationType | null
  origin: string
  change: EvidenceChange | null
  specifier: string | null
  reason: string | null
}

export interface CompareGuardrailRow {
  ruleId: string
  title: string
  description: string
  status: GuardrailStatus
  informational: boolean
  notes: string[]
  evidence: CompareGuardrailEvidenceRow[]
}

export interface CompareReportBody {
  readonly kind: 'compare'
  repository: { fullName: string }
  refs: { before: string; beforeSha: string; after: string; afterSha: string }
  identical: boolean
  counts: CompareCounts
  modules: {
    added: CompareModuleRow[]
    removed: CompareModuleRow[]
    modified: CompareModifiedRow[]
    unchangedCount: number
    contentComparison: { comparable: number; notComparable: number }
  }
  edges: { added: CompareEdgeRow[]; removed: CompareEdgeRow[]; unchangedCount: number }
  unresolved: { added: CompareUnresolvedRow[]; removed: CompareUnresolvedRow[]; unchangedCount: number }
  cycles: { introduced: CompareCycleRow[]; broken: CompareCycleRow[]; unchangedCount: number }
  languages: { before: string[]; after: string[]; added: string[]; removed: string[] }
  groups: { groupingDiffers: boolean; note: string }
  guardrails: CompareGuardrailRow[]
  boundaries: ReportBoundaryRule[]
  /** Set when stored rules were ignored (e.g. areas absent from the graph). */
  rulesNote: string | null
  runNotes: string[]
  /** False when the comparison was assembled from cached snapshots: the UI's "not recorded". */
  runFactsRecorded: boolean
  runCountsRecorded: boolean
}

// ---- coverage body -------------------------------------------------------------------------

export interface CoverageReportBody {
  readonly kind: 'coverage'
  /** The exact rows the Coverage panel renders (labels + values). */
  rows: CoverageRow[]
  truncation: string | null
  languages: string[]
  /** The graph's structured coverage record, verbatim (null for pre-M4 snapshots). */
  stats: CoverageStats | null
  notes: string[]
}

export type ReportBody = RehearsalReportBody | CompareReportBody | CoverageReportBody

/** Maps a report kind to its body shape. */
export interface ReportBodyByKind {
  rehearsal: RehearsalReportBody
  compare: CompareReportBody
  coverage: CoverageReportBody
}

export interface ReportDocument<K extends ReportKind = ReportKind> {
  schemaVersion: typeof REPORT_SCHEMA_VERSION
  kind: K
  title: string
  provenance: ReportProvenance
  caveats: string[]
  reproduce: ReportReproduce
  body: ReportBodyByKind[K]
}

// ---- build options -------------------------------------------------------------------------

export interface ReportBuildOptions {
  /** Injectable clock for deterministic tests; defaults to the real clock. */
  now?: () => Date
  /** True when the session graph came from a locally cached snapshot. */
  cached?: boolean
  /** Ref text for a single-revision session, when the UI recorded it. */
  ref?: string | null
}

// ---- helpers -------------------------------------------------------------------------------

function copyStats(stats: CoverageStats): CoverageStats {
  return {
    filesAnalyzedByLanguage: { ...stats.filesAnalyzedByLanguage },
    filesSkippedByReason: { ...stats.filesSkippedByReason },
    repositoryCodeFiles: stats.repositoryCodeFiles,
    importsAnalyzed: stats.importsAnalyzed,
    externalImports: stats.externalImports,
    externalImportsByReason: { ...stats.externalImportsByReason },
    unresolved: stats.unresolved,
    dynamicImports: stats.dynamicImports,
    requireSyntaxImports: stats.requireSyntaxImports,
    ...(stats.pythonStarImports !== undefined ? { pythonStarImports: stats.pythonStarImports } : {}),
    ...(stats.pythonDynamicNonLiteral !== undefined ? { pythonDynamicNonLiteral: stats.pythonDynamicNonLiteral } : {}),
  }
}

/** Read the coverage statement straight off the graph's stored record. */
function coverageStatementOf(graph: RepositoryGraph): ReportCoverageStatement {
  const stats = graph.coverage.stats ?? null
  const analyzed = graph.coverage.supportedFiles
  return {
    repositoryCodeFiles: stats ? stats.repositoryCodeFiles : null,
    filesAnalyzed: analyzed,
    filesSkippedByReason: stats
      ? Object.entries(stats.filesSkippedByReason)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([reason, count]) => ({ reason, count }))
      : null,
    capped: stats ? graph.repository.source==='local' ? Object.keys(stats.filesSkippedByReason).some(key=>key.endsWith(' cap')) : stats.repositoryCodeFiles > analyzed : null,
    unresolvedImports: stats ? stats.unresolved : null,
    dynamicImports: stats ? stats.dynamicImports : null,
    graphNotes: [...graph.coverage.notes],
  }
}

function provenanceOf(graph: RepositoryGraph, options: ReportBuildOptions): ReportProvenance {
  const synthetic = graph.repository.source === 'synthetic'
  return {
    tool: { name: REPORT_TOOL_NAME, version: REPORT_TOOL_VERSION },
    generatedAt: (options.now ?? (() => new Date()))().toISOString(),
    source: {
      identity: graph.repository.identity,
      ref: synthetic ? null : (options.ref ?? null),
      revision: graph.repository.revision,
    },
    dataOrigin: graph.repository.source==='local' ? 'local' : synthetic ? 'demo' : options.cached ? 'snapshot' : 'live',
    dataOriginLabel: graph.repository.source==='local' ? graph.repository.identity : synthetic
      ? REPORT_DATA_ORIGIN_DEMO
      : options.cached
        ? REPORT_DATA_ORIGIN_SNAPSHOT
        : REPORT_DATA_ORIGIN_LIVE,
    coverage: coverageStatementOf(graph),
  }
}

function caveatsOf(kind: ReportKind, graph: RepositoryGraph): string[] {
  const caveats: string[] = []
  if (graph.repository.source === 'synthetic') caveats.push(REPORT_DEMO_NOTICE)
  caveats.push(REPORT_STATIC_CAVEAT, REPORT_NO_PREDICTION)
  if (kind === 'rehearsal') caveats.push(REHEARSAL_TESTS_EXCLUDED_NOTE)
  return caveats
}

interface ReproduceCore {
  howTo: string
  moduleIds?: string[]
  budget?: { maxPaths: number; maxDepth: number }
  refs?: { before: string; beforeSha: string; after: string; afterSha: string }
  boundaryRules?: ReportBoundaryRule[]
}

function assemble<K extends ReportKind>(
  kind: K,
  title: string,
  graph: RepositoryGraph,
  options: ReportBuildOptions,
  body: ReportBodyByKind[K],
  reproduce: ReproduceCore,
): ReportDocument<K> {
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    kind,
    title,
    provenance: provenanceOf(graph, options),
    caveats: caveatsOf(kind, graph),
    reproduce: {
      ...reproduce,
      ...(graph.repository.source==='local' ? {howTo:'Select the same local files and exclusions again. No revision or file contents were saved. Repeat the listed inputs.'} : {}),
      graphSchemaVersion: graph.schemaVersion,
      identity: graph.repository.identity,
      revision: graph.repository.revision,
      analyzedAt: graph.repository.analyzedAt,
    },
    body,
  }
}

function candidateSummary(candidate: RehearsalCandidate): RehearsalCandidateSummary {
  return {
    id: candidate.id,
    path: candidate.path,
    kind: candidate.kind,
    language: candidate.language,
    hopDistance: candidate.hopDistance,
    inCycle: candidate.inCycle,
    totalShortestPaths: candidate.totalShortestPaths,
    pathsShown: candidate.paths.length,
    omittedShortestPaths: candidate.omittedShortestPaths,
  }
}

function evidenceRowsOf(plan: RehearsalPlan): RehearsalEvidenceRow[] {
  const rows: RehearsalEvidenceRow[] = []
  for (const candidate of plan.candidates) {
    candidate.paths.forEach((path, pathIndex) => {
      path.hops.forEach((hop, hopIndex) => {
        for (const entry of hop.evidence) {
          rows.push({
            candidateId: candidate.id,
            pathIndex,
            hop: hopIndex + 1,
            from: hop.from,
            to: hop.to,
            relationType: hop.relationType,
            file: entry.file,
            line: entry.line ?? null,
            origin: entry.origin,
            note: entry.note ?? null,
          })
        }
      })
    })
  }
  return rows
}

function unresolvedRowOf(relation: UnresolvedRelation): RehearsalUnresolvedRow & CompareUnresolvedRow {
  return { file: relation.file, specifier: relation.specifier, reason: relation.reason }
}

function moduleRowOf(node: { id: string; path: string; language: ModuleLanguage; kind: ModuleKind }): CompareModuleRow {
  return { id: node.id, path: node.path, language: node.language, kind: node.kind }
}

function edgeRowsOf(entries: readonly EdgeDiffEntry[]): CompareEdgeRow[] {
  return entries.map((entry) => ({
    id: entry.id,
    source: entry.source,
    target: entry.target,
    relationType: entry.relationType,
    evidence: entry.evidence.map((entryEvidence): CompareEvidenceRow => ({
      file: entryEvidence.file,
      line: entryEvidence.line ?? null,
      origin: entryEvidence.origin,
      note: entryEvidence.note ?? null,
    })),
  }))
}

function cycleRowsOf(cycles: DiffResult['cycles']['introduced']): CompareCycleRow[] {
  return cycles.map((cycle) => ({
    members: [...cycle.members],
    changedEdges: cycle.changedEdges.map((edge) => ({ source: edge.source, target: edge.target })),
  }))
}

function guardrailEvidenceRowOf(entry: GuardrailEvidence): CompareGuardrailEvidenceRow {
  return {
    source: entry.source ?? null,
    target: entry.target ?? null,
    file: entry.file,
    line: entry.line ?? null,
    relationType: entry.relationType ?? null,
    origin: entry.origin,
    change: entry.change ?? null,
    specifier: entry.specifier ?? null,
    reason: entry.reason ?? null,
  }
}

function guardrailRowsOf(results: readonly GuardrailResult[]): CompareGuardrailRow[] {
  return results.map((result) => ({
    ruleId: result.ruleId,
    title: result.title,
    description: result.description,
    status: result.status,
    informational: result.informational ?? false,
    notes: [...result.notes],
    evidence: result.evidence.map(guardrailEvidenceRowOf),
  }))
}

// ---- builders ------------------------------------------------------------------------------

/** Build a rehearsal report from an existing RehearsalPlan — nothing is recomputed. */
export function buildRehearsalReport(
  input: { graph: RepositoryGraph; plan: RehearsalPlan },
  options: ReportBuildOptions = {},
): ReportDocument<'rehearsal'> {
  const { graph, plan } = input
  const body: RehearsalReportBody = {
    kind: 'rehearsal',
    changed: plan.changed.map((changed) => ({
      id: changed.id,
      path: changed.path,
      kind: changed.kind,
      language: changed.language,
      onCycle: changed.onCycle,
      cyclePeers: [...changed.cyclePeers],
    })),
    candidates: plan.candidates.map(candidateSummary),
    hopBuckets: {
      hop1: plan.candidatesByHop.hop1.map(candidateSummary),
      hop2: plan.candidatesByHop.hop2.map(candidateSummary),
      hop3Plus: plan.candidatesByHop.hop3Plus.map(candidateSummary),
    },
    evidence: evidenceRowsOf(plan),
    evidenceNote: REPORT_EVIDENCE_NOTE,
    testsReachableThroughImports: plan.testsReachableThroughImports.map((test) => ({
      id: test.id,
      path: test.path,
      viaImportChain: true,
      hops: test.via ? test.via.hops.length : null,
    })),
    testsMatchedByName: plan.testsMatchedByName.map((test) => ({
      id: test.id,
      path: test.path,
      viaImportChain: false,
      hops: null,
    })),
    coverageFacts: {
      unresolvedFromChanged: plan.coverageFacts.unresolvedFromChanged.map(unresolvedRowOf),
      facts: [...plan.coverageFacts.facts],
    },
    budget: { ...plan.budget },
    anyPathsTruncated: plan.anyPathsTruncated,
    truncationNote: plan.anyPathsTruncated ? REHEARSAL_ALL_PATHS_BUDGET_NOTE : null,
  }
  return assemble('rehearsal', REPORT_TITLE_REHEARSAL, graph, options, body, {
    howTo: REPORT_REPRODUCE_REHEARSAL,
    moduleIds: plan.changed.map((changed) => changed.id),
    budget: { ...plan.budget },
  })
}

/**
 * Build a comparison report from an existing ComparisonInfo. `graph` is the
 * session (AFTER-revision) graph, which the comparison rides on; it supplies
 * the provenance header and coverage statement.
 */
export function buildCompareReport(
  input: { comparison: ComparisonInfo; graph: RepositoryGraph },
  options: ReportBuildOptions = {},
): ReportDocument<'compare'> {
  const { comparison, graph } = input
  const diff = comparison.diff
  const body: CompareReportBody = {
    kind: 'compare',
    repository: { fullName: comparison.fullName },
    refs: {
      before: comparison.beforeRef,
      beforeSha: comparison.beforeSha,
      after: comparison.afterRef,
      afterSha: comparison.afterSha,
    },
    identical: comparison.meta.identical,
    counts: compareCounts(diff),
    modules: {
      added: diff.nodes.added.map(moduleRowOf),
      removed: diff.nodes.removed.map(moduleRowOf),
      modified: diff.nodes.modified.map((modified) => ({
        id: modified.id,
        path: modified.path,
        beforeBlobSha: modified.beforeBlobSha,
        afterBlobSha: modified.afterBlobSha,
      })),
      unchangedCount: diff.nodes.unchanged.length,
      contentComparison: { ...diff.nodes.contentComparison },
    },
    edges: {
      added: edgeRowsOf(diff.edges.added),
      removed: edgeRowsOf(diff.edges.removed),
      unchangedCount: diff.edges.unchanged.length,
    },
    unresolved: {
      added: diff.unresolved.added.map(unresolvedRowOf),
      removed: diff.unresolved.removed.map(unresolvedRowOf),
      unchangedCount: diff.unresolved.unchangedCount,
    },
    cycles: {
      introduced: cycleRowsOf(diff.cycles.introduced),
      broken: cycleRowsOf(diff.cycles.broken),
      unchangedCount: diff.cycles.unchanged.length,
    },
    languages: {
      before: [...diff.languages.before],
      after: [...diff.languages.after],
      added: [...diff.languages.added],
      removed: [...diff.languages.removed],
    },
    groups: { groupingDiffers: diff.groups.groupingDiffers, note: diff.groups.note },
    guardrails: guardrailRowsOf(comparison.guardrails),
    boundaries: comparison.boundaries.boundaries.map((rule) => ({
      id: rule.id,
      kind: rule.kind,
      from: rule.from,
      notImport: rule.notImport,
    })),
    rulesNote: comparison.rulesNote,
    runNotes: [...comparison.meta.notes],
    runFactsRecorded: comparison.meta.facts !== null,
    runCountsRecorded: comparison.meta.counts !== null,
  }
  return assemble('compare', REPORT_TITLE_COMPARE, graph, options, body, {
    howTo: REPORT_REPRODUCE_COMPARE,
    refs: {
      before: comparison.beforeRef,
      beforeSha: comparison.beforeSha,
      after: comparison.afterRef,
      afterSha: comparison.afterSha,
    },
    boundaryRules: body.boundaries,
  })
}

/** Build a coverage report from a graph's own coverage record and panel model. */
export function buildCoverageReport(
  input: { graph: RepositoryGraph },
  options: ReportBuildOptions = {},
): ReportDocument<'coverage'> {
  const { graph } = input
  const model = coverageModel(graph)
  const body: CoverageReportBody = {
    kind: 'coverage',
    rows: model.rows.map((row) => ({ ...row })),
    truncation: model.truncation,
    languages: [...model.languages],
    stats: graph.coverage.stats ? copyStats(graph.coverage.stats) : null,
    notes: [...graph.coverage.notes],
  }
  return assemble('coverage', REPORT_TITLE_COVERAGE, graph, options, body, {
    howTo: REPORT_REPRODUCE_COVERAGE,
  })
}
