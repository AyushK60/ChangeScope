/**
 * M7 independent negative tests — specifier resolution.
 *
 * Contract under test (docs/GRAPH_SCHEMA.md + resolver comments): resolution
 * either names a file that exists in the analyzed set, or returns a typed
 * non-target outcome with an honest reason. It never throws, never invents a
 * path, and never lets a specifier climb out of the repository root.
 */

import { describe, expect, it } from 'vitest'
import {
  normalizePath,
  parseTsconfigAliases,
  resolveSpecifier,
  type ResolveContext,
  type ResolutionKind,
} from '../ingest/resolver'
import {
  detectPythonRoots,
  makePyContext,
  orderedRootsFor,
  PY_BEYOND_ROOT_REASON,
  resolvePythonImport,
} from '../ingest/pyResolver'
import type { RawPythonImport } from '../ingest/pyImports'
import { fuzzEach, mulberry32, pick } from './helpers/hostile'

const JS_FILES = new Set([
  'src/a.ts',
  'src/b.ts',
  'src/core/index.ts',
  'src/util.js',
  'src/layout/pages/x.tsx',
  'lib/other.ts',
])
const CONTEXT: ResolveContext = {
  hasFile: (path) => JS_FILES.has(path),
  packageName: 'widget',
  aliases: [{ from: '@/*', to: 'src' }],
}

const KINDS: ResolutionKind[] = ['relative', 'alias', 'self-package', 'external-package', 'asset', 'unresolved']

function expectContained(specifier: string, importer = 'src/a.ts'): void {
  const result = resolveSpecifier(specifier, importer, CONTEXT)
  expect(KINDS, `kind for ${JSON.stringify(specifier)}`).toContain(result.kind)
  if (result.target !== null) {
    expect(JS_FILES.has(result.target), `${JSON.stringify(specifier)} resolved outside the file set: ${result.target}`).toBe(true)
    expect(result.target.startsWith('/')).toBe(false)
    expect(result.target.includes('..')).toBe(false)
  } else {
    expect(typeof result.reason, `reason for ${JSON.stringify(specifier)}`).toBe('string')
    expect((result.reason ?? '').length).toBeGreaterThan(0)
  }
}

describe('JS/TS resolution: traversal and prefix attacks', () => {
  const hostile = [
    '../../../../etc/passwd',
    '../../../../../../../../Windows/win.ini',
    '..\\..\\..\\secret.ts',
    'src/../../../../etc/passwd',
    '/etc/passwd',
    '//evil.example/x.ts',
    '%2e%2e/%2e%2e/etc/passwd',
    '%2E%2E%2fsecret',
    'C:\\Windows\\system32\\drivers\\etc\\hosts',
    'C:/Windows/x.ts',
    '\\\\server\\share\\x.ts',
    'node:fs',
    'data:text/javascript,import("x")',
    'http://evil.example/payload.js',
    'https://evil.example/payload.js',
    'file:///etc/passwd',
    'javascript:alert(1)',
    '',
    '\u0000',
    'src/a.ts\u0000.png',
    '__proto__',
    'constructor',
    'hasOwnProperty',
    'toString/../../etc',
    '@scope/../../etc',
    'SRC/A.TS',
    'src/a',
    'src/a.ts/',
    './',
    '../',
    '.',
    '..',
    'a'.repeat(100_000),
    `${'./'.repeat(10_000)}x`,
    '@' + 'a'.repeat(100_000),
  ]

  for (const specifier of hostile) {
    it(`contains ${JSON.stringify(specifier.slice(0, 32))} within the file set`, () => {
      expectContained(specifier)
    })
  }

  it('normalizePath never climbs above the repository root', () => {
    const inputs = ['../../etc/passwd', '/a/../../b', 'a/./b//c', '..\\..\\x', '', '.', '..']
    for (const input of inputs) {
      const normalized = normalizePath(input)
      expect(normalized.startsWith('/')).toBe(false)
      expect(normalized.split('/')).not.toContain('..')
    }
  })

  it('resolves real files and keeps the edge direction honest', () => {
    expect(resolveSpecifier('./b', 'src/a.ts', CONTEXT)).toEqual({ target: 'src/b.ts', kind: 'relative' })
    expect(resolveSpecifier('./core', 'src/a.ts', CONTEXT)).toEqual({ target: 'src/core/index.ts', kind: 'relative' })
    expect(resolveSpecifier('@/util', 'src/a.ts', CONTEXT)).toEqual({ target: 'src/util.js', kind: 'alias' })
    expect(resolveSpecifier('widget/src/b', 'lib/other.ts', CONTEXT)).toEqual({ target: 'src/b.ts', kind: 'self-package' })
    expect(resolveSpecifier('node:path', 'src/a.ts', CONTEXT)).toMatchObject({ target: null, kind: 'external-package' })
  })

  it('does not pollute Object.prototype through crafted specifiers', () => {
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      resolveSpecifier(name, 'src/a.ts', CONTEXT)
      resolveSpecifier(`${name}/polluted`, 'src/a.ts', CONTEXT)
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.keys(Object.prototype)).toEqual([])
  })

  it('resolves 300 seeded hostile specifiers inside the time bound', () => {
    const seed = 0xbadc0de
    const fragments = ['./', '../', '/', '\\', '@scope/', 'node:', 'http:', 'data:', '%2e%2e', 'a', '.ts', '..', '\u0000', 'widget/', '__proto__', 'C:/']
    const rand = mulberry32(seed)
    fuzzEach(seed, 300, () => {
      let text = ''
      for (let i = 0; i < 1 + Math.floor(rand() * 8); i += 1) text += pick(rand, fragments)
      return text
    }, (text) => {
      const started = performance.now()
      expectContained(text)
      expect(performance.now() - started).toBeLessThan(2000)
    })
  })

  it('a hostile tsconfig alias cannot escape the analyzed set', () => {
    const parsed = parseTsconfigAliases(
      '{ // comment\n "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["../outside/*"], } } }',
      '',
    )
    expect(parsed.aliases.length).toBe(1)
    const result = resolveSpecifier('@/x', 'src/a.ts', { ...CONTEXT, aliases: parsed.aliases })
    expect(result.target).toBeNull()
  })
})

describe('Python resolution: roots, levels and hostile modules', () => {
  const pyPaths = ['pkg/__init__.py', 'pkg/mod.py', 'pkg/sub/__init__.py', 'pkg/sub/deep.py', 'lib.py', 'tests/test_a.py']
  const ctx = makePyContext(pyPaths)
  const roots = detectPythonRoots(pyPaths, new Set())

  function raw(overrides: Partial<RawPythonImport>): RawPythonImport {
    return {
      module: '',
      names: [],
      level: 0,
      line: 1,
      relationType: 'import',
      form: 'import',
      star: false,
      nonLiteral: false,
      ...overrides,
    }
  }

  function resolved(overrides: Partial<RawPythonImport>, importer = 'pkg/mod.py') {
    const results = resolvePythonImport(raw(overrides), importer, ctx, roots)
    expect(results.length).toBeGreaterThan(0)
    for (const result of results) {
      if (result.target !== null) {
        expect(pyPaths.includes(result.target), `target outside the analyzed set: ${result.target}`).toBe(true)
      } else {
        expect(typeof result.reason, `reason for ${JSON.stringify(overrides)}`).toBe('string')
      }
    }
    return results
  }

  it('resolves real imports and climbs one package per extra dot', () => {
    expect(resolved({ module: 'pkg.mod', form: 'from-import', names: ['x'] }, 'lib.py')[0]?.target).toBe('pkg/mod.py')
    expect(resolved({ module: 'mod', level: 1 }, 'pkg/mod.py')[0]?.target).toBe('pkg/mod.py')
    expect(resolved({ module: 'sub', level: 1, form: 'from-import', names: ['deep'] })[0]?.target).toBe('pkg/sub/deep.py')
  })

  it('reports a relative import that climbs above the top-level package', () => {
    const results = resolved({ module: 'x', level: 9, form: 'from-import', names: ['y'] }, 'lib.py')
    expect(results[0]).toMatchObject({ target: null, kind: 'unresolved', reason: PY_BEYOND_ROOT_REASON })
  })

  it('classifies stdlib separately from a hostile third-party name', () => {
    expect(resolved({ module: 'os' }, 'lib.py')[0]).toMatchObject({ target: null, kind: 'external-package' })
    const hostile = resolved({ module: '__proto__.polluted' }, 'lib.py')[0]
    expect(hostile?.target).toBeNull()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('survives NUL, 100 KB module names and malformed roots', () => {
    const started = performance.now()
    for (const module of ['a\u0000b', 'x'.repeat(100_000), '...', 'a..b', 'constructor', 'hasOwnProperty']) {
      resolved({ module, form: 'from-import', names: ['x'] }, 'lib.py')
    }
    expect(performance.now() - started).toBeLessThan(2000)
    expect(Object.keys(Object.prototype)).toEqual([])
  })

  it('orderedRootsFor and detectPythonRoots tolerate empty and odd inputs', () => {
    expect(orderedRootsFor('pkg/mod.py', [])).toEqual([])
    expect(orderedRootsFor('', ['', 'src'])).toEqual(['', 'src'])
    expect(detectPythonRoots([], new Set())).toEqual([''])
    expect(detectPythonRoots(['../x.py', '/abs.py'], new Set())).toEqual([''])
  })
})
