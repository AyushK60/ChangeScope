/**
 * M8 HTML serializer — one self-contained, script-free HTML document.
 *
 * Contract (see docs/SECURITY.md "Export threat model"):
 *  - Every dynamic string is escaped with the one shared `escapeHtml`; no
 *    dynamic attribute values are ever emitted (all attributes are static).
 *  - No <script>, no event-handler attributes, no links, no external URLs,
 *    no images — the file makes zero network requests under the app CSP.
 *  - Drafting Table styling via one small inline stylesheet that reuses the
 *    app's existing token values (same colors, no new ones).
 *  - Semantic headings and tables, lang="en", a visible provenance block,
 *    and a print stylesheet (@page margins, no-break table rows).
 */

import type { ReportDocument, ReportProvenance } from './model'
import type { ReportTableCell } from './csv'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function text(value: string | number | null): string {
  return value === null ? '' : escapeHtml(String(value))
}

function cell(value: string | number | null): string {
  return `<td>${text(value)}</td>`
}

function table(headers: string[], rows: ReportTableCell[][]): string {
  const head = headers.map((header) => `<th scope="col">${escapeHtml(header)}</th>`).join('')
  const body = rows.map((row) => `<tr>${row.map((value) => cell(value)).join('')}</tr>`).join('')
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

function paragraph(value: string): string {
  return `<p>${escapeHtml(value)}</p>`
}

function list(items: string[]): string {
  if (items.length === 0) return '<p class="fineprint">None.</p>'
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
}

function keyValueTable(rows: Array<[string, string]>): string {
  return `<table class="kv"><tbody>${rows
    .map(([key, value]) => `<tr><th scope="row">${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join('')}</tbody></table>`
}

// ---- provenance ----------------------------------------------------------------------------

function coverageStatementLines(provenance: ReportProvenance): Array<[string, string]> {
  const statement = provenance.coverage
  const analyzed =
    statement.repositoryCodeFiles === null
      ? String(statement.filesAnalyzed)
      : `${statement.filesAnalyzed} of ${statement.repositoryCodeFiles} code files${statement.capped ? ' (a bounded-analysis cap applied)' : ''}`
  const skipped =
    statement.filesSkippedByReason === null
      ? 'not recorded'
      : statement.filesSkippedByReason.length === 0
        ? 'none'
        : statement.filesSkippedByReason.map((entry) => `${entry.count} ${entry.reason}`).join(', ')
  const lines: Array<[string, string]> = [
    ['Files analyzed', analyzed],
    ['Files skipped', skipped],
    ['Unresolved imports', statement.unresolvedImports === null ? 'not recorded' : String(statement.unresolvedImports)],
    ['Dynamic imports (never resolved statically)', statement.dynamicImports === null ? 'not recorded' : String(statement.dynamicImports)],
  ]
  for (const note of statement.graphNotes) lines.push(['Coverage note', note])
  return lines
}

function provenanceSection(provenance: ReportProvenance): string {
  const source = [
    provenance.source.identity,
    provenance.source.ref ? `ref ${provenance.source.ref}` : null,
    provenance.source.revision ? `pinned ${provenance.source.revision}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')
  const rows: Array<[string, string]> = [
    ['Tool', `${provenance.tool.name} ${provenance.tool.version}`],
    ['Generated at', provenance.generatedAt],
    ['Source', source],
    ['Data origin', provenance.dataOriginLabel],
    ...coverageStatementLines(provenance),
  ]
  return `<section class="provenance" id="provenance"><h2>Provenance</h2>${keyValueTable(rows)}</section>`
}

function reproduceSection(doc: ReportDocument): string {
  const reproduce = doc.reproduce
  const rows: Array<[string, string]> = [
    ['How to reproduce', reproduce.howTo],
    ['Graph schema version', reproduce.graphSchemaVersion],
    ['Repository', reproduce.identity],
    ['Pinned revision', reproduce.revision ?? 'unpinned'],
    ['Graph analyzed at', reproduce.analyzedAt],
  ]
  if (reproduce.moduleIds) rows.push(['Changed module ids', reproduce.moduleIds.join(', ')])
  if (reproduce.budget) rows.push(['Path budget', `maxPaths ${reproduce.budget.maxPaths}, maxDepth ${reproduce.budget.maxDepth}`])
  if (reproduce.refs) {
    rows.push(['Before ref', `${reproduce.refs.before} @ ${reproduce.refs.beforeSha}`])
    rows.push(['After ref', `${reproduce.refs.after} @ ${reproduce.refs.afterSha}`])
  }
  if (reproduce.boundaryRules) {
    rows.push([
      'Boundary rules',
      reproduce.boundaryRules.length === 0
        ? 'none'
        : reproduce.boundaryRules.map((rule) => `${rule.id} (${rule.kind}: ${rule.from} must not import ${rule.notImport})`).join(', '),
    ])
  }
  return `<section class="reproduce" id="reproduce"><h2>Reproduce</h2>${keyValueTable(rows)}</section>`
}

// ---- rehearsal body ------------------------------------------------------------------------

function rehearsalSections(doc: ReportDocument): string {
  const body = doc.body.kind === 'rehearsal' ? doc.body : null
  if (!body) return ''
  const changed = table(
    ['id', 'path', 'kind', 'language', 'onCycle', 'cyclePeers'],
    body.changed.map((changed) => [
      changed.id,
      changed.path,
      changed.kind,
      changed.language,
      changed.onCycle ? 'yes' : 'no',
      changed.cyclePeers.join(', ') || null,
    ]),
  )
  const dependents = table(
    ['hop', 'id', 'path', 'kind', 'language', 'inCycle', 'totalShortestPaths', 'pathsShown', 'omittedShortestPaths'],
    body.candidates.map((candidate) => [
      candidate.hopDistance,
      candidate.id,
      candidate.path,
      candidate.kind,
      candidate.language,
      candidate.inCycle ? 'yes' : 'no',
      candidate.totalShortestPaths,
      candidate.pathsShown,
      candidate.omittedShortestPaths,
    ]),
  )
  const evidence = table(
    ['candidateId', 'pathIndex', 'hop', 'from', 'to', 'relationType', 'file', 'line', 'origin', 'note'],
    body.evidence.map((row) => [row.candidateId, row.pathIndex, row.hop, row.from, row.to, row.relationType, row.file, row.line, row.origin, row.note]),
  )
  const reachable = table(['id', 'path', 'hops'], body.testsReachableThroughImports.map((test) => [test.id, test.path, test.hops]))
  const naming = table(['id', 'path'], body.testsMatchedByName.map((test) => [test.id, test.path, null]))
  return `
<section id="changed"><h2>Changed modules</h2>${changed}</section>
<section id="candidates"><h2>Candidate dependents</h2>
${paragraph(body.evidenceNote)}
${body.truncationNote ? paragraph(body.truncationNote) : ''}
${dependents}
</section>
<section id="evidence"><h2>Import evidence (shown paths)</h2>${evidence}</section>
<section id="tests"><h2>Tests connected to this change</h2>
<h3>Tests reachable through imports</h3>${reachable}
<h3>Tests matched by file naming</h3>${naming}
</section>
<section id="coverage-facts"><h2>Coverage facts for the changed modules</h2>
${list(body.coverageFacts.facts)}
${body.coverageFacts.unresolvedFromChanged.length > 0 ? table(['file', 'specifier', 'reason'], body.coverageFacts.unresolvedFromChanged.map((row) => [row.file, row.specifier, row.reason])) : ''}
</section>`
}

// ---- compare body --------------------------------------------------------------------------

function statusLabel(status: 'pass' | 'fail' | 'not-applicable', informational: boolean): string {
  const label = status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : 'NOT-APPLICABLE'
  return informational ? `${label} (informational)` : label
}

function compareSections(doc: ReportDocument): string {
  const body = doc.body.kind === 'compare' ? doc.body : null
  if (!body) return ''
  const counts = table(
    ['count', 'value'],
    Object.entries(body.counts).map(([key, value]) => [key, value]),
  )
  const modules = table(
    ['change', 'id', 'path', 'kind', 'language'],
    [
      ...body.modules.added.map((node): ReportTableCell[] => ['added', node.id, node.path, node.kind, node.language]),
      ...body.modules.removed.map((node): ReportTableCell[] => ['removed', node.id, node.path, node.kind, node.language]),
      ...body.modules.modified.map((node): ReportTableCell[] => ['modified', node.id, node.path, null, null]),
    ],
  )
  const edges = table(
    ['change', 'from (importer)', 'to (imported)', 'relationType'],
    [
      ...body.edges.added.map((edge): ReportTableCell[] => ['added', edge.source, edge.target, edge.relationType]),
      ...body.edges.removed.map((edge): ReportTableCell[] => ['removed', edge.source, edge.target, edge.relationType]),
    ],
  )
  const unresolved = table(
    ['change', 'file', 'specifier', 'reason'],
    [
      ...body.unresolved.added.map((row): ReportTableCell[] => ['added', row.file, row.specifier, row.reason]),
      ...body.unresolved.removed.map((row): ReportTableCell[] => ['removed', row.file, row.specifier, row.reason]),
    ],
  )
  const cycles = table(
    ['change', 'members'],
    [
      ...body.cycles.introduced.map((cycle): ReportTableCell[] => ['introduced', cycle.members.join(', ')]),
      ...body.cycles.broken.map((cycle): ReportTableCell[] => ['broken', cycle.members.join(', ')]),
    ],
  )
  const guardrails = body.guardrails
    .map((rule) => {
      const evidence =
        rule.evidence.length === 0
          ? '<p class="fineprint">No evidence rows.</p>'
          : table(
              ['source', 'target', 'file', 'line', 'relationType', 'origin', 'change', 'specifier', 'reason'],
              rule.evidence.map((entry) => [entry.source, entry.target, entry.file, entry.line, entry.relationType, entry.origin, entry.change, entry.specifier, entry.reason]),
            )
      return `<section class="rule"><h3><span class="status status-${rule.status}">${escapeHtml(statusLabel(rule.status, rule.informational))}</span> ${escapeHtml(rule.title)}</h3>
<p class="fineprint mono">${escapeHtml(rule.ruleId)} — ${escapeHtml(rule.description)}</p>
${rule.notes.length > 0 ? list(rule.notes) : ''}${evidence}</section>`
    })
    .join('')
  const boundaries =
    body.boundaries.length === 0
      ? '<p class="fineprint">No user boundary rules were applied.</p>'
      : table(['id', 'kind', 'from', 'must not import'], body.boundaries.map((rule) => [rule.id, rule.kind, rule.from, rule.notImport]))
  return `
<section id="revisions"><h2>Revisions</h2>
${keyValueTable([
  ['Repository', body.repository.fullName],
  ['Before', `${body.refs.before} @ ${body.refs.beforeSha}`],
  ['After', `${body.refs.after} @ ${body.refs.afterSha}`],
  ['Identical graphs', body.identical ? 'yes' : 'no'],
  ['Per-run selection and download figures', body.runFactsRecorded && body.runCountsRecorded ? 'recorded' : 'not recorded (comparison assembled from cached snapshots)'],
])}
${body.runNotes.length > 0 ? list(body.runNotes) : ''}
${body.rulesNote ? paragraph(body.rulesNote) : ''}
</section>
<section id="summary"><h2>Summary</h2>${counts}</section>
<section id="modules"><h2>Modules</h2>${modules}
<p class="fineprint">Unchanged modules: ${body.modules.unchangedCount}. Content comparison: ${body.modules.contentComparison.comparable} comparable, ${body.modules.contentComparison.notComparable} not comparable (a node without blob SHAs on both sides is never reported as modified).</p>
</section>
<section id="imports"><h2>Imports (edge A -&gt; B means A imports B)</h2>${edges}
<p class="fineprint">Unchanged import edges: ${body.edges.unchangedCount}. A moved evidence line alone does not change an edge.</p>
</section>
<section id="unresolved"><h2>Unresolved imports</h2>${unresolved}
<p class="fineprint">Unchanged unresolved relations: ${body.unresolved.unchangedCount}.</p>
</section>
<section id="cycles"><h2>Import cycles</h2>${cycles}
<p class="fineprint">Cycles present on both sides: ${body.cycles.unchangedCount}.</p>
</section>
<section id="guardrails"><h2>Guardrail rules</h2>
<p class="fineprint">FAIL means only that the rule's condition is met in the after-graph; counts are plain counts and results are never combined.</p>
${guardrails}
</section>
<section id="boundaries"><h2>Boundary rules used</h2>${boundaries}</section>
<section id="areas"><h2>Areas</h2>${paragraph(body.groups.note)}</section>`
}

// ---- coverage body -------------------------------------------------------------------------

function coverageSections(doc: ReportDocument): string {
  const body = doc.body.kind === 'coverage' ? doc.body : null
  if (!body) return ''
  const rows = table(['label', 'value', 'recorded'], body.rows.map((row) => [row.label, row.value, row.recorded ? 'yes' : 'no']))
  return `
<section id="coverage-record"><h2>Coverage record</h2>
${body.truncation ? paragraph(body.truncation) : ''}
${rows}
<p class="fineprint">Languages present (from node data): ${escapeHtml(body.languages.join(', ') || '—')}</p>
</section>
<section id="coverage-notes"><h2>Notes recorded with the graph</h2>${list(body.notes)}</section>`
}

// ---- document ------------------------------------------------------------------------------

const STYLES = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px; background: #f4efe4; color: #1d1a15; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", sans-serif; font-size: 15px; line-height: 1.55; }
.sheet { max-width: 920px; margin: 0 auto; background: #fbf7ee; border: 1px solid rgba(29, 26, 21, 0.14); box-shadow: 8px 8px 0 rgba(29, 26, 21, 0.07); padding: 32px 36px 40px; }
.kicker { margin: 0 0 4px; font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #5c5345; }
h1 { margin: 0 0 2px; font-family: "Iowan Old Style", "Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif; font-weight: 600; font-size: 30px; line-height: 1.2; }
.subject { margin: 0 0 20px; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 13px; color: #5c5345; overflow-wrap: anywhere; }
h2 { margin: 28px 0 8px; font-family: "Iowan Old Style", "Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif; font-size: 20px; border-bottom: 1px solid rgba(29, 26, 21, 0.14); padding-bottom: 4px; }
h3 { margin: 16px 0 6px; font-size: 15px; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 12px; font-size: 13.5px; }
th, td { border: 1px solid rgba(29, 26, 21, 0.14); padding: 4px 8px; text-align: left; vertical-align: top; overflow-wrap: anywhere; unicode-bidi: plaintext; }
th { background: #ece4d4; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12px; }
table.kv th { width: 220px; }
.mono, td.mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12.5px; }
.fineprint { font-size: 12.5px; color: #5c5345; }
.provenance, .reproduce { border-left: 3px solid rgba(29, 26, 21, 0.4); padding-left: 12px; margin-bottom: 8px; }
.status { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12px; }
.status-pass { color: #3f6b46; }
.status-fail { color: #c8451d; }
.status-not-applicable { color: #5c5345; }
footer { margin-top: 28px; border-top: 1px solid rgba(29, 26, 21, 0.14); padding-top: 10px; }
@page { margin: 18mm; }
@media print {
  body { background: #fffdf8; padding: 0; }
  .sheet { box-shadow: none; border: none; max-width: none; padding: 0; }
  table, tr { break-inside: avoid; page-break-inside: avoid; }
  h2 { break-after: avoid; page-break-after: avoid; }
}
`

export function serializeReportHtml(doc: ReportDocument): string {
  const identity = doc.provenance.source.identity
  const ref = doc.provenance.source.ref
  const revision = doc.provenance.source.revision
  const subject = [identity, ref ? `ref ${ref}` : null, revision ? `pinned ${revision}` : null]
    .filter((part): part is string => part !== null)
    .join(' · ')
  const bodySections =
    doc.body.kind === 'rehearsal' ? rehearsalSections(doc) : doc.body.kind === 'compare' ? compareSections(doc) : coverageSections(doc)
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.title)} — ${escapeHtml(identity)}</title>
<style>${STYLES}</style>
</head>
<body>
<main class="sheet">
<header>
<p class="kicker">${escapeHtml(doc.provenance.tool.name)} ${escapeHtml(doc.provenance.tool.version)} · report schema ${escapeHtml(doc.schemaVersion)}</p>
<h1>${escapeHtml(doc.title)}</h1>
<p class="subject">${escapeHtml(subject)}</p>
</header>
${provenanceSection(doc.provenance)}
<section id="caveats"><h2>How to read this report</h2>${list(doc.caveats)}</section>
${reproduceSection(doc)}
${bodySections}
<footer><p class="fineprint">Generated locally in the browser on ${escapeHtml(doc.provenance.generatedAt)}; this file was not uploaded anywhere. ${escapeHtml(doc.provenance.dataOriginLabel)}.</p></footer>
</main>
</body>
</html>
`
}
