/**
 * Python resolver tests — expectations hand-derived from Python's documented
 * import semantics (PEP 328 relative imports, PEP 420 namespace packages,
 * package `__init__` execution), never generated from the resolver itself.
 */

import { describe, expect, it } from 'vitest'
import {
  detectPythonRoots,
  makePyContext,
  orderedRootsFor,
  resolvePythonImport,
  PY_BEYOND_ROOT_REASON,
} from '../ingest/pyResolver'
import type { RawPythonImport } from '../ingest/pyImports'

function raw(partial: Partial<RawPythonImport>): RawPythonImport {
  return {
    module: '', names: [], level: 0, line: 1,
    relationType: 'import', form: 'import', star: false, nonLiteral: false,
    ...partial,
  }
}

/** Synthetic tree: `hasFile` over an explicit path list. */
function ctxOf(paths: string[]) {
  return makePyContext(paths)
}

describe('detectPythonRoots', () => {
  it('repo root only for a flat package (top-level dir has __init__.py)', () => {
    const paths = ['flatpkg/__init__.py', 'flatpkg/core.py', 'launch.py']
    expect(detectPythonRoots(paths)).toEqual([''])
  })

  it('adds a container root for a src-layout (no direct __init__.py in src/)', () => {
    const paths = ['src/mypkg/__init__.py', 'src/mypkg/api.py']
    expect(detectPythonRoots(paths).sort()).toEqual(['', 'src'])
  })
})

describe('orderedRootsFor — deterministic tie-break', () => {
  const roots = ['', 'src', 'vendor_src']
  it('prefers the importer’s own root', () => {
    expect(orderedRootsFor('src/pkg/mod.py', roots)[0]).toBe('src')
    expect(orderedRootsFor('vendor_src/pkg/mod.py', roots)[0]).toBe('vendor_src')
  })
  it('repo root files fall back to shortest-path order', () => {
    expect(orderedRootsFor('app.py', roots)).toEqual(['', 'src', 'vendor_src'])
  })
})

describe('resolvePythonImport — plain dotted imports', () => {
  const paths = ['flatpkg/__init__.py', 'flatpkg/core.py', 'flatpkg/helpers/__init__.py']

  it('resolves import a.b.c to a/b/c.py', () => {
    const ctx = ctxOf([...paths, 'flatpkg/helpers/core.py'])
    const out = resolvePythonImport(raw({ module: 'flatpkg.core' }), 'launch.py', ctx, detectPythonRoots([...paths, 'flatpkg/helpers/core.py']))
    expect(out).toEqual([expect.objectContaining({ target: 'flatpkg/core.py', kind: 'internal' })])
  })

  it('resolves to a/b/c/__init__.py when c is a package', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'flatpkg.helpers' }), 'flatpkg/core.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: 'flatpkg/helpers/__init__.py', kind: 'internal' })])
  })

  it('records existing parent package __init__.py files as extra targets (documented choice)', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'flatpkg.helpers' }), 'launch.py', ctx, [''])
    expect(out[0]?.target).toBe('flatpkg/helpers/__init__.py')
    expect(out[0]?.extraTargets).toEqual(['flatpkg/__init__.py'])
  })

  it('a namespace directory is never a node (import ns alone is unresolved)', () => {
    const ctx = ctxOf(['ns/mod.py'])
    const out = resolvePythonImport(raw({ module: 'ns' }), 'launch.py', ctx, ['', 'ns'])
    expect(out[0]?.target).toBeNull()
    expect(out[0]?.kind).toBe('unresolved')
    expect(out[0]?.reason).toContain('namespace')
  })

  it('resolves a module inside a namespace directory (dir itself is not a node)', () => {
    const ctx = ctxOf(['ns/mod.py'])
    const out = resolvePythonImport(raw({ module: 'ns.mod' }), 'launch.py', ctx, ['', 'ns'])
    expect(out[0]?.target).toBe('ns/mod.py')
    expect(out[0]?.kind).toBe('internal')
    expect(out[0]?.extraTargets).toEqual([])
  })
})

describe('resolvePythonImport — from-imports (submodule-vs-attribute rule)', () => {
  const paths = ['pkg/__init__.py', 'pkg/sub.py', 'pkg/subpackage/__init__.py']

  it('prefers pkg/name.py as the submodule target', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'pkg', names: ['sub'], form: 'from-import' }), 'app.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: 'pkg/sub.py', kind: 'internal' })])
    expect(out[0]?.note).toContain('submodule')
  })

  it('prefers pkg/name/__init__.py when name is a subpackage', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'pkg', names: ['subpackage'], form: 'from-import' }), 'app.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: 'pkg/subpackage/__init__.py', kind: 'internal' })])
  })

  it('falls back to pkg/__init__.py when the name is an attribute (documented + tested)', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'pkg', names: ['CONSTANT'], form: 'from-import' }), 'app.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({
      target: 'pkg/__init__.py',
      kind: 'internal',
      note: expect.stringContaining('attribute import'),
    })])
  })

  it('several names can resolve to several distinct targets', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'pkg', names: ['sub', 'subpackage'], form: 'from-import' }), 'app.py', ctx, [''])
    expect(out.map((r) => r.target).sort()).toEqual(['pkg/sub.py', 'pkg/subpackage/__init__.py'])
  })

  it('unresolved when the package is a namespace container without __init__ and the name is not a submodule', () => {
    const ctx = ctxOf(['pkg/real.py'])
    const out = resolvePythonImport(raw({ module: 'pkg', names: ['missing'], form: 'from-import' }), 'app.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: null, kind: 'unresolved' })])
    expect(out[0]?.reason).toContain('missing')
  })

  it('star import resolves to the package __init__ and marks the star note', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'pkg', names: [], star: true, form: 'from-import' }), 'app.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: 'pkg/__init__.py', star: true, note: expect.stringContaining('not tracked') })])
  })
})

describe('resolvePythonImport — relative imports (PEP 328)', () => {
  const paths = ['relpkg/__init__.py', 'relpkg/a.py', 'relpkg/b.py', 'relpkg/sub/__init__.py', 'relpkg/sub/c.py']

  it('level 1 anchors at the importing file’s package directory', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: '', names: ['b'], level: 1, form: 'from-import' }), 'relpkg/a.py', ctx, [''])
    expect(out[0]?.target).toBe('relpkg/b.py')
  })

  it('level 1 with a module part (from .b import thing)', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'b', names: ['thing'], level: 1, form: 'from-import' }), 'relpkg/a.py', ctx, [''])
    expect(out[0]?.target).toBe('relpkg/b.py')
  })

  it('level 2 climbs to the parent package', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: '', names: ['a'], level: 2, form: 'from-import' }), 'relpkg/sub/c.py', ctx, [''])
    expect(out[0]?.target).toBe('relpkg/a.py')
  })

  it('a relative import that climbs above the repo root is unresolved "beyond top-level package"', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: '', names: ['x'], level: 4, form: 'from-import' }), 'relpkg/sub/c.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: null, kind: 'unresolved', reason: PY_BEYOND_ROOT_REASON })])
  })

  it('level 3 from a depth-1 file climbs above the repo root (beyond top-level package)', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: '', names: ['x'], level: 3, form: 'from-import' }), 'relpkg/a.py', ctx, [''])
    expect(out[0]?.reason).toBe(PY_BEYOND_ROOT_REASON)
  })

  it('an attribute of a sibling module resolves to that module (from .b import thing)', () => {
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'b', names: ['thing'], level: 1, form: 'from-import' }), 'relpkg/a.py', ctx, [''])
    expect(out[0]?.target).toBe('relpkg/b.py')
    expect(out[0]?.note).toContain('attribute import')
  })
})

describe('resolvePythonImport — stdlib vs third-party vs internal-unresolved', () => {
  it('stdlib modules are external-package with reason "stdlib"', () => {
    const ctx = ctxOf(['pkg/__init__.py'])
    const out = resolvePythonImport(raw({ module: 'os.path' }), 'pkg/a.py', ctx, [''])
    expect(out).toEqual([expect.objectContaining({ target: null, kind: 'external-package' })])
    expect(out[0]?.reason).toContain('standard library')
    expect(out[0]?.reason).toContain('os')
  })

  it('unknown names are external-package "third-party / not in repository"', () => {
    const ctx = ctxOf(['pkg/__init__.py'])
    const out = resolvePythonImport(raw({ module: 'requests.adapters' }), 'pkg/a.py', ctx, [''])
    expect(out[0]?.kind).toBe('external-package')
    expect(out[0]?.reason).toContain('third-party')
    expect(out[0]?.reason).toContain('requests')
  })

  it('an import that looks internal but does not resolve is unresolved (not external)', () => {
    const ctx = ctxOf(['pkg/__init__.py', 'pkg/a.py'])
    const out = resolvePythonImport(raw({ module: 'pkg.ghost' }), 'pkg/a.py', ctx, [''])
    expect(out[0]?.kind).toBe('unresolved')
    expect(out[0]?.reason).toContain('internal import')
  })
})

describe('resolvePythonImport — source roots and tie-break in practice', () => {
  it('handles the src-layout: import pkg.mod resolves under src/', () => {
    const paths = ['src/mypkg/__init__.py', 'src/mypkg/api.py', 'src/mypkg/utils.py']
    const roots = detectPythonRoots(paths)
    const ctx = ctxOf(paths)
    const out = resolvePythonImport(raw({ module: 'mypkg.utils' }), 'src/mypkg/api.py', ctx, roots)
    expect(out[0]?.target).toBe('src/mypkg/utils.py')
  })

  it('tie-break: same import from inside src/ prefers src/, from root prefers the root package', () => {
    // Both roots contain a `pkg` package: the importer's own root wins.
    const paths = [
      'pkg/util.py',
      'src/pkg/util.py',
      'src/other.py',
      'app.py',
    ]
    // `pkg` is referenced as a first import segment → it is a root-level
    // (namespace) package reachable via '', NOT a container root.
    const roots = detectPythonRoots(paths, new Set(['pkg']))
    expect(roots.sort()).toEqual(['', 'src'])
    const ctx = ctxOf(paths)
    const fromSrc = resolvePythonImport(raw({ module: 'pkg.util' }), 'src/other.py', ctx, roots)
    expect(fromSrc[0]?.target).toBe('src/pkg/util.py')
    const fromRoot = resolvePythonImport(raw({ module: 'pkg.util' }), 'app.py', ctx, roots)
    expect(fromRoot[0]?.target).toBe('pkg/util.py')
  })
})

describe('resolvePythonImport — dynamic literal imports', () => {
  it('resolves a literal dynamic import like a plain dotted import', () => {
    const ctx = ctxOf(['pkg/__init__.py', 'pkg/hidden.py'])
    const out = resolvePythonImport(
      raw({ module: 'pkg.hidden', form: 'dynamic-importlib', relationType: 'dynamic-import' }),
      'app.py', ctx, [''],
    )
    expect(out[0]?.target).toBe('pkg/hidden.py')
    expect(out[0]?.relationType).toBe('dynamic-import')
  })
})
