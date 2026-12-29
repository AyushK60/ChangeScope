/**
 * M8 CSV serializer — one RFC 4180 CSV per report table.
 *
 * Rules (see docs/SECURITY.md "Export threat model"):
 *  - RFC 4180 quoting: a field is quoted when it contains a comma, a double
 *    quote, CR or LF; embedded quotes are doubled.
 *  - Spreadsheet formula-injection defence: any cell whose value begins with
 *    `=`, `+`, `-`, `@`, tab or CR is prefixed with a single quote before
 *    quoting, so spreadsheet applications treat it as text.
 *  - CRLF record separators; the final record carries no trailing CRLF.
 *  - Optional UTF-8 BOM (`{ bom: true }`) for spreadsheet applications that
 *    misread BOM-less UTF-8; the default is no BOM.
 *  - File and package names are untrusted data: they are neutralised and
 *    quoted exactly like every other cell, never interpreted.
 */

import type { ReportDocument, RehearsalReportBody, CompareReportBody, CompareEvidenceRow, CoverageReportBody } from './model'

export type ReportTableCell = string | number | null

export interface ReportTable {
  /** Stable machine name, used for download file names. */
  name: string
  /** Human-readable table heading. */
  title: string
  header: string[]
  rows: ReportTableCell[][]
}

/** Cells beginning with = + - @ tab or CR are prefixed with a single quote. */
function neutralise(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

function csvCell(value: ReportTableCell): string {
  const raw = neutralise(value === null ? '' : String(value))
  return /["',\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw
}

export function tableToCsv(table: ReportTable, options: { bom?: boolean } = {}): string {
  const body = [table.header, ...table.rows]
    .map((record) => record.map(csvCell).join(','))
    .join('\r\n')
  return (options.bom ? '\uFEFF' : '') + body
}

// ---- rehearsal tables ----------------------------------------------------------------------

function dependentsTable(body: RehearsalReportBody): ReportTable {
  return {
    name: 'dependents',
    title: 'Candidate dependents (reverse import reach)',
    header: ['candidateId', 'path', 'kind', 'language', 'hop', 'inCycle', 'totalShortestPaths', 'pathsShown', 'omittedShortestPaths'],
    rows: body.candidates.map((candidate) => [
      candidate.id,
      candidate.path,
      candidate.kind,
      candidate.language,
      candidate.hopDistance,
      candidate.inCycle ? 'yes' : 'no',
      candidate.totalShortestPaths,
      candidate.pathsShown,
      candidate.omittedShortestPaths,
    ]),
  }
}

function evidenceTable(body: RehearsalReportBody): ReportTable {
  return {
    name: 'evidence',
    title: 'Import evidence for the shown shortest paths',
    header: ['candidateId', 'pathIndex', 'hop', 'from', 'to', 'relationType', 'file', 'line', 'origin', 'note'],
    rows: body.evidence.map((row) => [
      row.candidateId,
      row.pathIndex,
      row.hop,
      row.from,
      row.to,
      row.relationType,
      row.file,
      row.line,
      row.origin,
      row.note,
    ]),
  }
}

function testsTable(body: RehearsalReportBody): ReportTable {
  return {
    name: 'tests',
    title: 'Tests connected to the change (evidence-labelled)',
    header: ['id', 'path', 'evidence', 'hops'],
    rows: [
      ...body.testsReachableThroughImports.map((test): ReportTableCell[] => [
        test.id,
        test.path,
        'import edges stored in the graph',
        test.hops,
      ]),
      ...body.testsMatchedByName.map((test): ReportTableCell[] => [
        test.id,
        test.path,
        'naming convention only',
        test.hops,
      ]),
    ],
  }
}

// ---- compare tables ------------------------------------------------------------------------

function evidenceSummary(evidence: CompareEvidenceRow[]): string {
  return evidence.map((entry) => (entry.line === null ? entry.file : `${entry.file}@${entry.line}`)).join('; ')
}

function changesTable(body: CompareReportBody): ReportTable {
  const rows: ReportTableCell[][] = []
  for (const node of body.modules.added) rows.push(['added', 'module', node.id, '', node.path, '', '', '', '', '', '', ''])
  for (const node of body.modules.removed) rows.push(['removed', 'module', node.id, '', node.path, '', '', '', '', '', '', ''])
  for (const node of body.modules.modified) {
    rows.push(['modified', 'module', node.id, '', node.path, '', '', node.beforeBlobSha, node.afterBlobSha, '', '', ''])
  }
  for (const edge of body.edges.added) {
    rows.push(['added', 'import', edge.source, edge.target, '', edge.relationType, evidenceSummary(edge.evidence), '', '', '', '', ''])
  }
  for (const edge of body.edges.removed) {
    rows.push(['removed', 'import', edge.source, edge.target, '', edge.relationType, evidenceSummary(edge.evidence), '', '', '', '', ''])
  }
  for (const relation of body.unresolved.added) rows.push(['added', 'unresolved', relation.file, '', '', '', '', '', '', relation.specifier, relation.reason, ''])
  for (const relation of body.unresolved.removed) rows.push(['removed', 'unresolved', relation.file, '', '', '', '', '', '', relation.specifier, relation.reason, ''])
  for (const cycle of body.cycles.introduced) rows.push(['introduced', 'cycle', '', '', '', '', '', '', '', '', '', cycle.members.join('; ')])
  for (const cycle of body.cycles.broken) rows.push(['broken', 'cycle', '', '', '', '', '', '', '', '', '', cycle.members.join('; ')])
  return {
    name: 'changes',
    title: 'Changed modules, imports, unresolved relations and cycles',
    header: ['change', 'kind', 'source', 'target', 'path', 'relationType', 'evidence', 'beforeBlobSha', 'afterBlobSha', 'specifier', 'reason', 'members'],
    rows,
  }
}

function guardrailsTable(body: CompareReportBody): ReportTable {
  const header = ['ruleId', 'title', 'status', 'informational', 'source', 'target', 'file', 'line', 'relationType', 'origin', 'change', 'specifier', 'reason', 'notes']
  const rows: ReportTableCell[][] = []
  for (const rule of body.guardrails) {
    const notes = rule.notes.join('; ')
    if (rule.evidence.length === 0) {
      rows.push([rule.ruleId, rule.title, rule.status, rule.informational ? 'yes' : 'no', '', '', '', '', '', '', '', '', '', notes])
      continue
    }
    for (const entry of rule.evidence) {
      rows.push([
        rule.ruleId,
        rule.title,
        rule.status,
        rule.informational ? 'yes' : 'no',
        entry.source,
        entry.target,
        entry.file,
        entry.line,
        entry.relationType,
        entry.origin,
        entry.change,
        entry.specifier,
        entry.reason,
        notes,
      ])
    }
  }
  return { name: 'guardrails', title: 'Guardrail rule outcomes with evidence', header, rows }
}

// ---- coverage table ------------------------------------------------------------------------

function coverageTable(body: CoverageReportBody, local:boolean): ReportTable {
  const rows: ReportTableCell[][] = body.rows.map((row) => [row.label, row.value, row.recorded ? 'yes' : 'no'])
  if (body.truncation) rows.push([local ? 'Partial coverage' : 'Cap truncation', body.truncation, 'yes'])
  return {
    name: 'coverage',
    title: 'Coverage record (measured during ingest)',
    header: ['label', 'value', 'recorded'],
    rows,
  }
}

// ---- dispatcher ----------------------------------------------------------------------------

/** The report's tables, one CSV per table. Order is stable per report kind. */
export function reportTables(doc: ReportDocument): ReportTable[] {
  if (doc.body.kind === 'rehearsal') return [dependentsTable(doc.body), evidenceTable(doc.body), testsTable(doc.body)].map(withOrigin)
  function withOrigin(table:ReportTable) {
    if (doc.provenance.dataOrigin==='local') {
      table.header.push('source ('+doc.provenance.dataOriginLabel+')')
      for (const row of table.rows) row.push(doc.provenance.dataOriginLabel)
    }
    return table
  }
  if (doc.body.kind === 'compare') return [changesTable(doc.body), guardrailsTable(doc.body)]
  return [withOrigin(coverageTable(doc.body,doc.provenance.dataOrigin==='local'))]
}
