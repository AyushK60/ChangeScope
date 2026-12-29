/**
 * Import specifier resolver for Python projects (M3).
 *
 * Semantics deliberately mirror Python's documented import system for THIS
 * tool's scope (small–medium Python repositories), decided as follows:
 *
 * Source roots (import roots):
 *   - The repository root ('') is always a candidate.
 *   - Any top-level directory that contains Python files but no direct
 *     `__init__.py` is a candidate container root (src-layout and similar).
 *     A top-level directory WITH a direct `__init__.py` is itself a root-level
 *     package and is resolved through ''.
 *   - Tie-break when several roots could match (deterministic, tested): the
 *     importer's OWN root first (a candidate root that prefixes the importer
 *     path), then the remaining roots by shortest path (repo root before
 *     `src/`), lexical order as a final decider.
 *
 * `from pkg import name` (submodule-vs-attribute rule, documented in tests):
 *   - If `pkg/name.py` or `pkg/name/__init__.py` exists → the target is that
 *     submodule file (name is imported as a module).
 *   - Otherwise, if `pkg/__init__.py` exists → the target is `pkg/__init__.py`
 *     (name is an attribute defined there).
 *   - Otherwise the relation is unresolved / classified (never guessed).
 *
 * `import a.b.c`:
 *   - Resolves to `a/b/c.py` or `a/b/c/__init__.py` (module preferred).
 *   - Additionally, the parent packages' `__init__.py` files (`a/__init__.py`,
 *     `a/b/__init__.py`) are recorded as extra dependency targets WHEN they
 *     exist: importing `a.b.c` executes them at runtime. Namespace-package
 *     directories have no `__init__.py` and are therefore never nodes.
 *
 * Relative imports (PEP 328): level 1 = the importing file's own package
 * directory, level 2 = its parent, and so on, computed from the importing
 * file's directory. A relative import that climbs above the repository root
 * is `unresolved` with reason "beyond top-level package".
 *
 * PEP 420 namespace packages: a directory without `__init__.py` that contains
 * analyzed Python files acts as a pass-through container — modules inside it
 * resolve normally, but the namespace directory itself never becomes a node
 * (`import ns` alone, with no `ns/__init__.py` and no `ns.py`, is unresolved).
 *
 * `.pyi` stub files are deliberately NOT analyzed (type-stub modules describe
 * types, not the runtime import graph that this tool models) and never
 * resolve.
 *
 * Every returned resolution is a concrete repo file, an explicit external
 * classification, or an explicit unresolved reason — never a guess.
 */

import type { RawPythonImport } from './pyImports'
import type { RelationType } from '../graph/types'

export interface PyResolveContext {
  /** project-relative POSIX path → true if a Python file is present in the analyzed tree. */
  hasFile: (path: string) => boolean
  /** true when at least one analyzed Python file lives under `dir/` (namespace detection). */
  dirHasPy: (dir: string) => boolean
}

export interface PyResolvedRelation {
  /** project-relative POSIX path of the resolved module, or null. */
  target: string | null
  /** Parent-package `__init__.py` files executed by a plain dotted import. */
  extraTargets: string[]
  kind: 'internal' | 'external-package' | 'unresolved'
  /** Why external/unresolved, when target === null. */
  reason?: string
  note?: string
  star: boolean
  relationType: RelationType
}

export const PY_BEYOND_ROOT_REASON = 'beyond top-level package'

/**
 * Static snapshot of Python 3.12 top-level standard-library module names,
 * written inline (never fetched). `import a.b` classifies on its FIRST
 * segment (`a`), so only top-level names are needed. This list can never be
 * exhaustive for every interpreter build; anything unrecognized falls through
 * to "third-party / not in repository", which is the honest default.
 */
export const PYTHON_STDLIB_TOP_LEVEL: ReadonlySet<string> = new Set([
  '__future__', '__main__', '_thread',
  'abc', 'aifc', 'antigravity', 'argparse', 'array', 'ast', 'asynchat', 'asyncio',
  'atexit', 'audioop', 'base64', 'bdb', 'binascii', 'bisect', 'builtins', 'bz2',
  'calendar', 'cgi', 'cgitb', 'chunk', 'cmath', 'cmd', 'code', 'codecs', 'codeop',
  'collections', 'colorsys', 'compileall', 'concurrent', 'configparser',
  'contextlib', 'contextvars', 'copy', 'copyreg', 'cProfile', 'crypt', 'csv',
  'ctypes', 'curses', 'dataclasses', 'datetime', 'dbm', 'decimal', 'difflib',
  'dis', 'distutils', 'doctest', 'email', 'encodings', 'ensurepip', 'enum',
  'errno', 'faulthandler', 'fcntl', 'filecmp', 'fileinput', 'fnmatch',
  'fractions', 'ftplib', 'functools', 'gc', 'getopt', 'getpass', 'gettext',
  'glob', 'graphlib', 'grp', 'gzip', 'hashlib', 'heapq', 'hmac', 'html', 'http',
  'idlelib', 'imaplib', 'importlib', 'imghdr', 'inspect', 'io', 'ipaddress',
  'itertools', 'json', 'keyword', 'linecache', 'locale', 'logging', 'lzma',
  'mailbox', 'mailcap', 'marshal', 'math', 'mimetypes', 'mmap', 'modulenotfound',
  'modulefinder', 'msilib', 'msvcrt', 'multiprocessing', 'netrc', 'nis', 'nntplib',
  'ntpath', 'numbers', 'operator', 'optparse', 'os', 'ossaudiodev', 'pathlib',
  'pdb', 'pickle', 'pickletools', 'pipes', 'pkgutil', 'platform', 'plistlib',
  'poplib', 'posix', 'posixpath', 'pprint', 'profile', 'pstats', 'pty', 'pwd',
  'py_compile', 'pyclbr', 'pydoc', 'queue', 'quopri', 'random', 're', 'readline',
  'reprlib', 'resource', 'rlcompleter', 'runpy', 'sched', 'secrets', 'select',
  'selectors', 'shelve', 'shlex', 'shutil', 'signal', 'site', 'smtplib',
  'socket', 'socketserver', 'sqlite3', 'ssl', 'stat', 'statistics', 'string',
  'stringprep', 'struct', 'subprocess', 'sunau', 'symtable', 'sys', 'sysconfig',
  'syslog', 'tabnanny', 'tarfile', 'telnetlib', 'tempfile', 'termios',
  'textwrap', 'this', 'threading', 'time', 'timeit', 'tkinter', 'token',
  'tokenize', 'tomllib', 'trace', 'traceback', 'tracemalloc', 'tty', 'turtle',
  'turtledemo', 'types', 'typing', 'unicodedata', 'unittest', 'urllib', 'uu',
  'uuid', 'venv', 'warnings', 'wave', 'weakref', 'webbrowser', 'winreg', 'winsound',
  'wsgiref', 'xdrlib', 'xml', 'xmlrpc', 'zipapp', 'zipfile', 'zipimport', 'zlib',
  'zoneinfo',
])

/**
 * Detect candidate source roots from the analyzed Python paths.
 *  - '' (repository root) is always a candidate.
 *  - A top-level directory is a container root (src-layout style) when it
 *    holds Python files, has no direct `__init__.py`, and its own name is
 *    never used as a first import segment — if imports reference `dir.…`,
 *    the directory is a (namespace) package reachable via '' instead.
 * `absoluteFirstSegments` carries the first segments of all absolute imports
 * seen in the repository (empty set in unit tests that pass roots directly).
 */
export function detectPythonRoots(
  pyPaths: readonly string[],
  absoluteFirstSegments: ReadonlySet<string> = new Set(),
): string[] {
  const roots = new Set<string>([''])
  const topDirs = new Set(
    pyPaths
      .filter((p) => p.includes('/'))
      .map((p) => p.slice(0, p.indexOf('/')))
      // A path can only contribute a real in-repository container root. Hostile
      // paths ("../x.py", absolute paths) must not become roots.
      .filter((dir) => dir !== '' && dir !== '.' && dir !== '..' && !dir.startsWith('/') && !dir.includes('\\')),
  )
  const paths = new Set(pyPaths)
  for (const dir of topDirs) {
    const hasDirectInit = paths.has(`${dir}/__init__.py`)
    if (hasDirectInit) continue // a real top-level package, reachable via ''
    if (absoluteFirstSegments.has(dir)) continue // imported as `dir.…` → package at root
    roots.add(dir)
  }
  return [...roots]
}

/**
 * Ordered roots for one importer: the importer's own root first (a candidate
 * root that prefixes the importer path), then the rest by shortest path
 * ('' first), lexical order as the final decider.
 */
export function orderedRootsFor(importerPath: string, roots: readonly string[]): string[] {
  const own = roots
    .filter((r) => r !== '' && (importerPath === `${r}` || importerPath.startsWith(`${r}/`)))
    .sort((a, b) => a.length - b.length || a.localeCompare(b))[0]
  const rest = roots
    .filter((r) => r !== own)
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
  return own === undefined ? rest : [own, ...rest]
}

function modPathOf(module: string): string {
  return module.replace(/\./g, '/')
}

/** Directory of a project-relative path; '' for root files. */
function pyDirname(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '' : path.slice(0, cut)
}

/**
 * Base directory for a relative import of the given level: level 1 = the
 * importing file's own package directory, each further level climbs one
 * directory. Returns null when the import climbs above the repository root.
 */
function relativeBaseDir(importerPath: string, level: number): string | null {
  const dir = pyDirname(importerPath)
  const climbs = level - 1
  if (climbs === 0) return dir
  const segments = dir === '' ? [] : dir.split('/')
  if (climbs > segments.length) return null
  return segments.slice(0, segments.length - climbs).join('/')
}

/** True when `path` exists as a module file or a regular package. */
function moduleFileOrPackage(ctx: PyResolveContext, path: string): boolean {
  return ctx.hasFile(`${path}.py`) || ctx.hasFile(`${path}/__init__.py`)
}

/** True when `path` also exists as a PEP 420 namespace package container. */
function isNamespaceContainer(ctx: PyResolveContext, path: string): boolean {
  return ctx.dirHasPy(path)
}

/** Classify an absolute module that matched no analyzed file. */
function classifyAbsoluteModule(ctx: PyResolveContext, module: string): PyResolvedRelation {
  const first = module.split('.')[0] ?? module
  const looksInternal =
    ctx.hasFile(`${first}.py`) || ctx.hasFile(`${first}/__init__.py`) || ctx.dirHasPy(first)
  if (looksInternal) {
    return {
      target: null, extraTargets: [], kind: 'unresolved', star: false, relationType: 'import',
      reason: `internal import "${module}" matched no analyzed file (check source roots / package layout)`,
    }
  }
  if (PYTHON_STDLIB_TOP_LEVEL.has(first)) {
    return {
      target: null, extraTargets: [], kind: 'external-package', star: false, relationType: 'import',
      reason: `Python standard library ("${first}")`,
    }
  }
  return {
    target: null, extraTargets: [], kind: 'external-package', star: false, relationType: 'import',
    reason: `third-party / not in repository ("${first}")`,
  }
}

/** Resolve `from <pkg> import <name>` per the submodule-vs-attribute rule. */
function fromNameTargets(
  ctx: PyResolveContext,
  pkgRel: string,
  names: readonly string[],
): { submoduleTargets: Array<{ target: string; name: string }>; attributeNames: string[] } {
  const submoduleTargets: Array<{ target: string; name: string }> = []
  const attributeNames: string[] = []
  for (const name of names) {
    if (ctx.hasFile(`${pkgRel}/${name}.py`)) {
      submoduleTargets.push({ target: `${pkgRel}/${name}.py`, name })
    } else if (ctx.hasFile(`${pkgRel}/${name}/__init__.py`)) {
      submoduleTargets.push({ target: `${pkgRel}/${name}/__init__.py`, name })
    } else {
      attributeNames.push(name)
    }
  }
  return { submoduleTargets, attributeNames }
}

/**
 * Resolve one scanned Python import into one or more concrete relations.
 * A from-import with several names can yield several relations (each name may
 * be a distinct submodule). Never throws; never guesses.
 */
export function resolvePythonImport(
  raw: RawPythonImport,
  importerPath: string,
  ctx: PyResolveContext,
  roots: readonly string[],
): PyResolvedRelation[] {
  const isFrom = raw.form === 'from-import'

  // ---- relative imports ---------------------------------------------------------
  if (raw.level > 0) {
    const base = relativeBaseDir(importerPath, raw.level)
    if (base === null) {
      return [{
        target: null, extraTargets: [], kind: 'unresolved', star: raw.star,
        relationType: raw.relationType,
        reason: PY_BEYOND_ROOT_REASON,
      }]
    }
    const pkgRel = raw.module === '' ? base : `${base}/${modPathOf(raw.module)}`
    if (isFrom) return resolveFromAt(ctx, raw, pkgRel)
    // Relative plain imports do not exist in Python syntax; treat defensively.
    return [resolvePlainAt(ctx, raw, pkgRel)]
  }

  // ---- absolute imports: try candidate roots in deterministic order --------------
  const ordered = orderedRootsFor(importerPath, roots)
  const modPath = modPathOf(raw.module)
  for (const root of ordered) {
    const pkgRel = root === '' ? modPath : `${root}/${modPath}`
    const exists = moduleFileOrPackage(ctx, pkgRel) || isNamespaceContainer(ctx, pkgRel)
    if (!exists) continue
    if (isFrom) return resolveFromAt(ctx, raw, pkgRel)
    return [resolvePlainAt(ctx, raw, pkgRel)]
  }
  // Nothing matched anywhere: explicit classification, never a guess.
  const classified = classifyAbsoluteModule(ctx, raw.module)
  return [{ ...classified, star: raw.star, relationType: raw.relationType }]
}

/** Resolve a from-import against a concrete (already located) package path. */
function resolveFromAt(ctx: PyResolveContext, raw: RawPythonImport, pkgRel: string): PyResolvedRelation[] {
  const relationType = raw.relationType

  // Star import: the target is the package or module itself; the names it
  // spreads are not tracked (recorded as a coverage note by the builder).
  if (raw.star) {
    if (ctx.hasFile(`${pkgRel}.py`)) {
      return [{ target: `${pkgRel}.py`, extraTargets: [], kind: 'internal', star: true, relationType, note: 'star import from a module; imported names are not tracked' }]
    }
    if (ctx.hasFile(`${pkgRel}/__init__.py`)) {
      return [{ target: `${pkgRel}/__init__.py`, extraTargets: [], kind: 'internal', star: true, relationType, note: 'star import from a package __init__; imported names are not tracked' }]
    }
    // e.g. a namespace container: no file to attribute the star import to.
    return [{ target: null, extraTargets: [], kind: 'unresolved', star: true, relationType, reason: `star import matched no analyzed module or package __init__: "${raw.module}"` }]
  }

  const { submoduleTargets, attributeNames } = fromNameTargets(ctx, pkgRel, raw.names)
  const results: PyResolvedRelation[] = submoduleTargets.map(({ target, name }) => ({
    target, extraTargets: [], kind: 'internal' as const, star: false, relationType,
    note: `from-import of submodule "${name}"`,
  }))

  if (attributeNames.length > 0) {
    // Submodule-vs-attribute rule: no `pkg/name.py` and no `pkg/name/` package,
    // so the names must be attributes of the containing package's __init__.py
    // — or, when the container is a single module file (`from .b import thing`
    // where only b.py exists), attributes of that module.
    if (pkgRel !== '' && ctx.hasFile(`${pkgRel}/__init__.py`)) {
      results.push({
        target: `${pkgRel}/__init__.py`, extraTargets: [], kind: 'internal', star: false, relationType,
        note: `attribute import of ${attributeNames.map((n) => `"${n}"`).join(', ')} from package __init__`,
      })
    } else if (pkgRel !== '' && ctx.hasFile(`${pkgRel}.py`)) {
      results.push({
        target: `${pkgRel}.py`, extraTargets: [], kind: 'internal', star: false, relationType,
        note: `attribute import of ${attributeNames.map((n) => `"${n}"`).join(', ')} from module "${raw.module}"`,
      })
    } else {
      results.push({
        target: null, extraTargets: [], kind: 'unresolved', star: false, relationType,
        reason: `from "${raw.module || '.'}" import ${attributeNames.join(', ')} matched no submodule or package __init__ in the analyzed tree`,
      })
    }
  }
  return results
}

/** Resolve a plain `import a.b.c` (and literal dynamic imports) at a package path. */
function resolvePlainAt(ctx: PyResolveContext, raw: RawPythonImport, pkgRel: string): PyResolvedRelation {
  // Module file preferred over package __init__ (they cannot coexist in real Python).
  if (ctx.hasFile(`${pkgRel}.py`)) {
    return {
      target: `${pkgRel}.py`,
      extraTargets: parentPackageInits(ctx, raw, pkgRel),
      kind: 'internal', star: false, relationType: raw.relationType,
      note: raw.form === 'import' ? 'dotted import statement' : 'dynamic import with a literal module name',
    }
  }
  if (ctx.hasFile(`${pkgRel}/__init__.py`)) {
    return {
      target: `${pkgRel}/__init__.py`,
      extraTargets: parentPackageInits(ctx, raw, pkgRel),
      kind: 'internal', star: false, relationType: raw.relationType,
      note: raw.form === 'import' ? 'dotted import of a package' : 'dynamic import of a package with a literal name',
    }
  }
  // A namespace container matched a deeper module — but `import ns` alone has
  // no file to point at (namespace directories are never nodes).
  return {
    target: null, extraTargets: [], kind: 'unresolved', star: false, relationType: raw.relationType,
    reason: `"${raw.module}" matches a namespace package directory with no module file (namespace dirs are not nodes)`,
  }
}

/**
 * Parent packages' `__init__.py` for `import a.b.c`: importing a dotted path
 * executes every parent package's `__init__.py` at runtime, so existing ones
 * are recorded as extra dependency targets. Namespace directories have no
 * `__init__.py` and contribute nothing.
 */
function parentPackageInits(ctx: PyResolveContext, raw: RawPythonImport, pkgRel: string): string[] {
  void raw
  const segments = pkgRel.split('/')
  const extras: string[] = []
  for (let i = 1; i < segments.length; i += 1) {
    const prefix = segments.slice(0, i).join('/')
    const init = `${prefix}/__init__.py`
    if (ctx.hasFile(init)) extras.push(init)
  }
  return extras
}

/** Build a PyResolveContext over a set of analyzed Python paths. */
export function makePyContext(pyPaths: readonly string[]): PyResolveContext {
  const set = new Set(pyPaths)
  return {
    hasFile: (path) => set.has(path),
    dirHasPy: (dir) => (dir === '' ? set.size > 0 : [...set].some((p) => p.startsWith(`${dir}/`))),
  }
}
