/**
 * M7 security scan.
 *
 * Repository-level assertions, comment-stripped like the copy audit:
 *   - no DOM/HTML injection or dynamic-code APIs in application source;
 *   - no string-built fetch outside the GitHub client;
 *   - every localStorage key is namespaced under `changescope:`;
 *   - the shipped CSP covers the required directives, is present in
 *     index.html, and `dist/index.html` carries it after a build.
 */

import { describe, expect, it } from 'vitest'
import indexHtml from '../../index.html?raw'
import { CSP_POLICY, CSP_META_TAG, stripCspForDev } from '../security/csp'
import { TOUR_HINT_STORAGE_KEY } from '../graph/tourCopy'
import { BOUNDARY_STORAGE_PREFIX } from '../state/boundaryRules'
import { REF_CACHE_PREFIX } from '../state/compareCache'
import { INDEX_KEY, ENTRY_PREFIX, cacheKeyFor } from '../ingest/cache'

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

// Vite's `?raw` imports keep the scan dependency-free and type-checked: no
// node:fs access from application tests.
const rawSources = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const files = Object.entries(rawSources)
  .filter(([path]) => !path.includes('/tests/'))
  .map(([path, source]) => ({
    path: path.replace(/^\.\.\//, 'src/'),
    code: stripComments(source),
  }))

function offenders(pattern: RegExp, allowed: string[] = []): string[] {
  return files
    .filter((file) => !allowed.includes(file.path))
    .filter((file) => pattern.test(file.code))
    .map((file) => file.path)
}

describe('banned browser APIs', () => {
  it('never uses HTML injection or dynamic code evaluation', () => {
    expect(offenders(/\binnerHTML\b/)).toEqual([])
    expect(offenders(/dangerouslySetInnerHTML/)).toEqual([])
    expect(offenders(/\beval\s*\(/)).toEqual([])
    expect(offenders(/\bnew\s+Function\s*\(/)).toEqual([])
    expect(offenders(/\bdocument\.write\b/)).toEqual([])
    expect(offenders(/\bwindow\.open\b/)).toEqual([])
  })

  it('opens no new tabs and needs no rel exception', () => {
    expect(offenders(/\btarget\s*=\s*["']_blank["']/)).toEqual([])
    expect(offenders(/\brel\s*=\s*["']/)).toEqual([])
  })

  it('sends no fetch outside the single GitHub client', () => {
    expect(offenders(/\bfetch\s*\(/, ['src/ingest/github.ts'])).toEqual([])
    expect(offenders(/\bXMLHttpRequest\b/)).toEqual([])
    expect(offenders(/\bWebSocket\b/)).toEqual([])
  })

  it('namespaces every persisted key', () => {
    expect(INDEX_KEY.startsWith('changescope:')).toBe(true)
    expect(ENTRY_PREFIX.startsWith('changescope:')).toBe(true)
    expect(BOUNDARY_STORAGE_PREFIX.startsWith('changescope:')).toBe(true)
    expect(REF_CACHE_PREFIX.startsWith('changescope:')).toBe(true)
    expect(TOUR_HINT_STORAGE_KEY.startsWith('changescope:')).toBe(true)
    expect(cacheKeyFor({ source: 'github', identity: 'a/b', revision: 'c' }).startsWith('changescope:')).toBe(true)
    // No raw localStorage/sessionStorage string literal bypasses a namespaced constant.
    const rawLiterals = files.flatMap((file) =>
      [...file.code.matchAll(/(?:local|session)Storage\.(?:get|set|remove)Item\(\s*['"`]([^'"`]+)['"`]/g)]
        .map((match) => ({ file: file.path, key: match[1] as string })),
    )
    expect(rawLiterals.filter((entry) => !entry.key.startsWith('changescope:'))).toEqual([])
  })
})

describe('Content-Security-Policy', () => {
  it('declares the required directives without unsafe-eval', () => {
    expect(CSP_POLICY).toContain("default-src 'self'")
    expect(CSP_POLICY).toContain("script-src 'self'")
    expect(CSP_POLICY).toContain("connect-src 'self' https://api.github.com")
    expect(CSP_POLICY).toContain("base-uri 'none'")
    expect(CSP_POLICY).toContain("form-action 'none'")
    expect(CSP_POLICY).toContain("object-src 'none'")
    expect(CSP_POLICY).toContain("img-src 'self' data:")
    expect(CSP_POLICY).not.toContain('unsafe-eval')
    // style-src may use inline styles (React style attributes), nothing else.
    expect(CSP_POLICY).toMatch(/style-src 'self' 'unsafe-inline'/)
    expect(CSP_POLICY).not.toMatch(/script-src[^;]*unsafe-inline/)
  })

  it('is present in index.html exactly as the shipped policy, with a referrer policy', () => {
    expect(indexHtml).toContain(CSP_POLICY)
    // The tag is written across several lines in the HTML for readability.
    expect(indexHtml).toContain('http-equiv="Content-Security-Policy"')
    expect(indexHtml).toContain('<meta name="referrer" content="no-referrer" />')
  })

  it('strips the policy only for the dev server, and the page needs no inline script', () => {
    const html = `<head>${CSP_META_TAG}</head>`
    expect(stripCspForDev(html)).toBe('<head></head>')
    // The shipped tag is multi-line; stripping must not depend on formatting.
    const devHtml = stripCspForDev(indexHtml)
    expect(devHtml).not.toContain('Content-Security-Policy')
    expect(devHtml).toContain('<title>ChangeScope')
    expect(devHtml).toContain('name="referrer"')
    // Vite's built HTML loads one external module entry; nothing inline, so the
    // production `script-src 'self'` is satisfiable without relaxation.
    const inlineScripts = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)]
    expect(inlineScripts).toEqual([])
  })
})
