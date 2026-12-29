/**
 * M8 export file names — a sanitised owner-repo-ref-kind-date slug.
 *
 * File names are derived from untrusted data (repository identity, refs,
 * module paths in hostile cases): everything outside [A-Za-z0-9._-] becomes a
 * dash, control characters and path separators are removed first, the result
 * is collapsed, trimmed and length-capped. An empty slug falls back to
 * "report" so a download never gets an empty name.
 */

import type { ReportDocument } from './model'

/** Maximum slug length (before the extension). */
export const MAX_FILE_SLUG_LENGTH = 80
const SLUG_FALLBACK = 'report'

export function sanitizeSlug(value: string): string {
  return value
    // Control characters (incl. tab/CR/NUL) never survive.
    // eslint-disable-next-line no-control-regex -- matching control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    // Path separators become dashes before the general strip.
    .replace(/[\\/]+/g, '-')
    // Everything outside the allowed set (incl. RTL overrides, zero-width
    // characters, emoji, HTML) becomes a dash.
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/[.-]+$/, '')
}

export function reportFileName(doc: ReportDocument, extension: string, leadParts: readonly string[] = [], tailParts: readonly string[] = []): string {
  const parts = [
    doc.provenance.source.identity,
    ...leadParts,
    doc.kind,
    doc.provenance.generatedAt.slice(0, 10),
    ...tailParts,
  ].map(sanitizeSlug).filter((part) => part !== '')
  let slug = parts.join('-')
  if (slug.length > MAX_FILE_SLUG_LENGTH) {
    slug = slug.slice(0, MAX_FILE_SLUG_LENGTH).replace(/[.-]+$/, '')
  }
  if (slug === '') slug = SLUG_FALLBACK
  return `${slug}.${extension}`
}
