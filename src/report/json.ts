/**
 * M8 JSON serializer — plain JSON.stringify of a ReportDocument.
 *
 * The document is built deterministically (fixed key insertion order, sorted
 * arrays), so plain stringify already gives a stable key order without a
 * re-ordering pass. schemaVersion travels inside the document. The output is
 * exactly `JSON.stringify(doc, null, 2)` plus a trailing newline — hostile
 * strings stay JSON-escaped, nothing is HTML-escaped here.
 */

import type { ReportDocument } from './model'

export function serializeReportJson(doc: ReportDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}
