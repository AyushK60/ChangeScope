/**
 * Coverage panel view-model — pure, headlessly testable.
 *
 * Every number comes from the graph's own coverage record or ingest stats.
 * A graph analyzed before M4 carries no structured `stats` record; the panel
 * must then say "not recorded" instead of displaying a fabricated zero.
 */

import type { RepositoryGraph } from './types'

export const NOT_RECORDED = 'not recorded'

export interface CoverageRow {
  label: string
  value: string
  /** null value rows render as "not recorded" (pre-M4 cached snapshot). */
  recorded: boolean
}

function recorded(label: string, value: string | number | undefined): CoverageRow {
  return { label, value: String(value), recorded: true }
}

function notRecorded(label: string): CoverageRow {
  return { label, value: NOT_RECORDED, recorded: false }
}

function countSummary(record: Record<string, number> | undefined): string | null {
  if (!record) return null
  const entries = Object.entries(record)
  if (entries.length === 0) return '0'
  return entries.sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => `${key}: ${count}`).join(', ')
}

export interface CoverageModel {
  rows: CoverageRow[]
  /** Plain sentence when a cap truncated the survey, e.g. "160 of 412 code files". */
  truncation: string | null
  /** true when the analyzed files span more than one language. */
  mixedLanguages: boolean
  languages: string[]
}

/** Build the coverage panel model from a graph's coverage record. */
export function coverageModel(graph: RepositoryGraph): CoverageModel {
  const stats = graph.coverage.stats
  const languages = [...new Set(graph.nodes.map((node) => node.language))].sort()

  const rows: CoverageRow[] = []
  rows.push(recorded('Files analyzed', graph.coverage.supportedFiles))
  rows.push(recorded('Files skipped (non-code reaching the parser)', graph.coverage.skippedFiles))

  if (stats) {
    const byLanguage = countSummary(stats.filesAnalyzedByLanguage)
    rows.push(byLanguage ? recorded('Files analyzed per language', byLanguage) : notRecorded('Files analyzed per language'))
    const skips = countSummary(stats.filesSkippedByReason)
    rows.push(skips && skips !== '0' ? recorded('Files skipped by reason', skips) : recorded('Files skipped by reason', 'none'))
    rows.push(recorded('Code files in the repository tree', stats.repositoryCodeFiles))
    rows.push(recorded('Import statements analyzed', stats.importsAnalyzed))
    rows.push(recorded('External imports (never graph nodes)', stats.externalImports))
    const reasons = countSummary(stats.externalImportsByReason)
    rows.push(reasons ? recorded('External imports by reason', reasons) : recorded('External imports by reason', 'none'))
    rows.push(recorded('Unresolved relations', stats.unresolved))
    rows.push(recorded('Dynamic import() / importlib calls', stats.dynamicImports))
    rows.push(recorded('CommonJS require() syntax', stats.requireSyntaxImports))
    if (languages.includes('python') || stats.pythonStarImports !== undefined) {
      rows.push(stats.pythonStarImports !== undefined
        ? recorded('Python star imports (names untracked)', stats.pythonStarImports)
        : notRecorded('Python star imports (names untracked)'))
      rows.push(stats.pythonDynamicNonLiteral !== undefined
        ? recorded('Python non-literal dynamic imports (counted, unresolved)', stats.pythonDynamicNonLiteral)
        : notRecorded('Python non-literal dynamic imports (counted, unresolved)'))
    }
  } else {
    for (const label of [
      'Files analyzed per language',
      'Files skipped by reason',
      'Code files in the repository tree',
      'Import statements analyzed',
      'External imports (never graph nodes)',
      'External imports by reason',
      'Unresolved relations',
      'Dynamic import() / importlib calls',
      'CommonJS require() syntax',
    ]) {
      rows.push(notRecorded(label))
    }
  }

  const analyzed = graph.coverage.supportedFiles
  const total = stats?.repositoryCodeFiles
  const truncation = stats && total !== undefined && total > analyzed
    ? `This graph covers only part of the repository: ${analyzed} of ${total} code files were analyzed ${graph.repository.source==='local' ? '(see skipped reasons)' : '(a bounded-analysis cap applied)'}.`
    : null

  return { rows, truncation, mixedLanguages: languages.length > 1, languages }
}
