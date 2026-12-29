import { describe, expect, it } from 'vitest'
import { normalizePath, parseTsconfigAliases, resolveSpecifier, type ResolveContext } from '../ingest/resolver'

function ctxWith(files: string[], overrides: Partial<ResolveContext> = {}): ResolveContext {
  const set = new Set(files)
  return {
    hasFile: (path) => set.has(path),
    packageName: null,
    aliases: [],
    ...overrides,
  }
}

describe('normalizePath', () => {
  it('collapses dot segments and backslashes', () => {
    expect(normalizePath('a/./b/../c')).toBe('a/c')
    expect(normalizePath('a\\b\\c.js')).toBe('a/b/c.js')
    expect(normalizePath('x/../../y')).toBe('y')
  })
  it('never escapes the project root', () => {
    expect(normalizePath('../escape')).toBe('escape')
    expect(normalizePath('a/../../escape')).toBe('escape')
  })
})

describe('resolveSpecifier — relative', () => {
  const ctx = ctxWith([
    'src/a/app.tsx',
    'src/a/util.ts',
    'src/a/util.tsx',
    'src/a/deep/index.ts',
    'src/core/lib.tsx',
    'src/e.ts',
    'src/logos/brand.png',
    'ts/legacy.js',
    'ts/legacy.ts',
    'features/feature.ts',
  ])

  it('resolves extension-less relative imports with extension priority', () => {
    expect(resolveSpecifier('./util', 'src/a/app.tsx', ctx)).toEqual({ target: 'src/a/util.ts', kind: 'relative' })
  })

  it('prefers the canonical .ts over .tsx with a deterministic order', () => {
    const scoped = ctxWith(['m/pick.tsx', 'm/pick.ts'])
    expect(resolveSpecifier('./pick', 'm/x.ts', scoped)).toEqual({ target: 'm/pick.ts', kind: 'relative' })
  })

  it('resolves directory index files', () => {
    expect(resolveSpecifier('./deep', 'src/a/app.tsx', ctx)).toEqual({ target: 'src/a/deep/index.ts', kind: 'relative' })
  })

  it('resolves upward ../ and root-absolute paths', () => {
    expect(resolveSpecifier('../e', 'src/a/app.tsx', ctx)).toEqual({ target: 'src/e.ts', kind: 'relative' })
    expect(resolveSpecifier('/features/feature', 'src/a/app.tsx', ctx)).toEqual({ target: 'features/feature.ts', kind: 'relative' })
  })

  it('maps TS `./legacy.js` specifier to sibling .ts file (TS ESM convention)', () => {
    expect(resolveSpecifier('./legacy.js', 'ts/mod.ts', ctx)).toEqual({ target: 'ts/legacy.ts', kind: 'relative' })
  })

  it('resolves explicit .ts exact match first', () => {
    expect(resolveSpecifier('./legacy.ts', 'ts/mod.ts', ctx)).toEqual({ target: 'ts/legacy.ts', kind: 'relative' })
  })

  it('reports unknown relative specifiers as unresolved with a reason', () => {
    const resolution = resolveSpecifier('./ghost', 'src/a/app.tsx', ctx)
    expect(resolution.target).toBeNull()
    expect(resolution.kind).toBe('unresolved')
    expect(resolution.reason).toContain('./ghost')
  })

  it('classifies non-code assets deterministically and keeps them out of the graph', () => {
    expect(resolveSpecifier('./logos/brand.png', 'src/e.ts', ctx)).toEqual({
      target: null,
      kind: 'asset',
      reason: expect.stringContaining('non-code asset'),
    })
  })
})

describe('resolveSpecifier — aliases and self-package', () => {
  const ctx = ctxWith(['src/lib/deep/file.ts', 'src/lib/index.ts'], {
    packageName: 'my-tool',
    aliases: [{ from: '@/*', to: 'src' }, { from: 'lib', to: 'src/lib' }],
  })

  it('resolves tsconfig star aliases', () => {
    expect(resolveSpecifier('@/lib/deep/file', 'src/x.ts', ctx)).toEqual({ target: 'src/lib/deep/file.ts', kind: 'alias' })
  })

  it('resolves exact aliases', () => {
    expect(resolveSpecifier('lib', 'src/e.ts', ctx)).toEqual({ target: 'src/lib/index.ts', kind: 'alias' })
  })

  it('falls back to unresolved when an alias does not match any file', () => {
    const resolution = resolveSpecifier('@/lib/ghost', 'src/e.ts', ctx)
    expect(resolution).toEqual({ target: null, kind: 'unresolved', reason: expect.stringContaining('@/lib/ghost') })
  })

  it('resolves the package importing itself relative to the root (self-package)', () => {
    expect(resolveSpecifier('my-tool/src/lib/deep/file', 'src/e.ts', ctx)).toEqual({ target: 'src/lib/deep/file.ts', kind: 'self-package' })
  })
})

describe('resolveSpecifier — external packages never become nodes', () => {
  const ctx = ctxWith(['src/e.ts'])

  it('marks bare package names external', () => {
    expect(resolveSpecifier('react', 'src/e.ts', ctx)).toMatchObject({
      target: null,
      kind: 'external-package',
      reason: 'external package "react"',
    })
  })

  it('marks package subpaths external with an entry note', () => {
    expect(resolveSpecifier('chart.js/auto', 'src/e.ts', ctx)).toMatchObject({
      target: null,
      kind: 'external-package',
      reason: expect.stringContaining('auto'),
    })
  })

  it('marks scoped packages external without confusing the scope', () => {
    expect(resolveSpecifier('@opentelemetry/api/trace', 'src/e.ts', ctx)).toMatchObject({
      target: null,
      kind: 'external-package',
      reason: expect.stringContaining('@opentelemetry/api'),
    })
  })

  it('marks node builtins external', () => {
    expect(resolveSpecifier('fs', 'src/e.ts', ctx)).toMatchObject({ target: null, kind: 'external-package' })
    expect(resolveSpecifier('node:path', 'src/e.ts', ctx)).toMatchObject({ target: null, kind: 'external-package' })
  })
})

describe('parseTsconfigAliases (jsonc tolerance)', () => {
  const tsconfig = [
    '{',
    '  // Prettiest comments everywhere',
    '  "extends": "./tsconfig.base.json",',
    '  "compilerOptions": {',
    '    /* c-style */',
    '    "baseUrl": ".",',
    '    "paths": {',
    '      "@ui/*": ["src/components/*"],',
    '      "~/*": ["src/*"],',
    '    },',
    '  }',
    '}',
  ].join('\n')

  it('parses commented and trailing-comma tsconfigs', () => {
    const parsed = parseTsconfigAliases(tsconfig, '')
    expect(parsed.aliases).toEqual([
      { from: '@ui/*', to: 'src/components' },
      { from: '~/*', to: 'src' },
    ])
    expect(parsed.baseUrl).toBeNull()
    expect(parsed.notes.join(' ')).toContain('extends')
  })

  it('notes unparseable configs instead of throwing', () => {
    const parsed = parseTsconfigAliases('{"compilerOptions": {,}', '')
    expect(parsed.aliases).toEqual([])
    expect(parsed.notes.join(' ')).toContain('could not be parsed')
  })
})
