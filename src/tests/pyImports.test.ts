/**
 * Python import scanner tests — hand-written expectations derived from
 * Python's documented import semantics, never from the scanner's own output.
 * Includes hostile-input negative tests (no throw, no hang, no fabricated
 * imports from strings/comments/docstrings).
 */

import { describe, expect, it } from 'vitest'
import { scanPythonImports } from '../ingest/pyImports'

/** Compact summary of a scan: module, names, level, line, relationType. */
function summary(source: string) {
  return scanPythonImports(source).map((r) => ({
    module: r.module, names: r.names, level: r.level, line: r.line,
    type: r.relationType, star: r.star, nonLiteral: r.nonLiteral, form: r.form,
  }))
}

describe('scanPythonImports — statement forms', () => {
  it('scans plain and dotted imports with aliases', () => {
    const src = 'import os\nimport a.b.c as x, plain\n'
    expect(summary(src)).toEqual([
      { module: 'os', names: [], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'import' },
      { module: 'a.b.c', names: [], level: 0, line: 2, type: 'import', star: false, nonLiteral: false, form: 'import' },
      { module: 'plain', names: [], level: 0, line: 2, type: 'import', star: false, nonLiteral: false, form: 'import' },
    ])
  })

  it('scans from-imports with aliases and multiple names', () => {
    const src = 'from a.b import c as d, e\nfrom single import thing\n'
    expect(summary(src)).toEqual([
      { module: 'a.b', names: ['c', 'e'], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'single', names: ['thing'], level: 0, line: 2, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
    ])
  })

  it('scans relative forms: from ., from .., from .pkg', () => {
    const src = 'from . import x\nfrom .. import y\nfrom .pkg import z\nfrom ...far import w\n'
    expect(summary(src)).toEqual([
      { module: '', names: ['x'], level: 1, line: 1, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: '', names: ['y'], level: 2, line: 2, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'pkg', names: ['z'], level: 1, line: 3, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'far', names: ['w'], level: 3, line: 4, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
    ])
  })

  it('records star imports with the star flag and no names', () => {
    expect(summary('from mod import *\n')).toEqual([
      { module: 'mod', names: [], level: 0, line: 1, type: 'import', star: true, nonLiteral: false, form: 'from-import' },
    ])
  })

  it('ignores `from __future__ import …` entirely', () => {
    expect(scanPythonImports('from __future__ import annotations\nimport os\n')).toEqual([
      expect.objectContaining({ module: 'os' }),
    ])
  })
})

describe('scanPythonImports — physical layout', () => {
  it('handles parenthesised multi-line from-imports with real line numbers', () => {
    const src = [
      'from pkg import (',
      '    alpha,',
      '    beta as bee,',
      ')',
      '',
      'import os',
    ].join('\n')
    const results = summary(src)
    expect(results).toEqual([
      { module: 'pkg', names: ['alpha', 'beta'], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'os', names: [], level: 0, line: 6, type: 'import', star: false, nonLiteral: false, form: 'import' },
    ])
  })

  it('handles backslash line continuation', () => {
    const src = 'import os, \\\n    sys\nfrom json import dumps, \\\n    loads\n'
    expect(summary(src)).toEqual([
      { module: 'os', names: [], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'import' },
      { module: 'sys', names: [], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'import' },
      { module: 'json', names: ['dumps', 'loads'], level: 0, line: 3, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
    ])
  })

  it('handles `;`-separated statements', () => {
    expect(summary('import os; from sys import path; import json\n')).toEqual([
      { module: 'os', names: [], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'import' },
      { module: 'sys', names: ['path'], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'json', names: [], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'import' },
    ])
  })

  it('finds function-level, class-level and try/except imports (indentation is not hiding)', () => {
    const src = [
      'def loader():',
      '    import hidden_inside',
      '    return hidden_inside',
      '',
      'class Wrapper:',
      '    from .sibling import helper',
      '',
      'try:',
      '    import fastpath',
      'except ImportError:',
      '    import slowpath',
    ].join('\n')
    expect(summary(src).map((r) => r.module)).toEqual(['hidden_inside', 'sibling', 'fastpath', 'slowpath'])
    const inside = scanPythonImports(src)
    expect(inside.find((r) => r.module === 'hidden_inside')?.line).toBe(2)
    expect(inside.find((r) => r.module === 'slowpath')?.line).toBe(11)
  })
})

describe('scanPythonImports — TYPE_CHECKING blocks', () => {
  it('marks imports inside `if TYPE_CHECKING:` as type-import, ending at dedent', () => {
    const src = [
      'from typing import TYPE_CHECKING',
      '',
      'if TYPE_CHECKING:',
      '    from heavy import BigThing',
      '    import heavy_module',
      '',
      'def runtime():',
      '    from light import SmallThing',
    ].join('\n')
    expect(summary(src)).toEqual([
      { module: 'typing', names: ['TYPE_CHECKING'], level: 0, line: 1, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'heavy', names: ['BigThing'], level: 0, line: 4, type: 'type-import', star: false, nonLiteral: false, form: 'from-import' },
      { module: 'heavy_module', names: [], level: 0, line: 5, type: 'type-import', star: false, nonLiteral: false, form: 'import' },
      { module: 'light', names: ['SmallThing'], level: 0, line: 8, type: 'import', star: false, nonLiteral: false, form: 'from-import' },
    ])
  })

  it('marks `if typing.TYPE_CHECKING:` blocks and the one-liner form', () => {
    const src = [
      'import typing',
      '',
      'if typing.TYPE_CHECKING:',
      '    from a import One',
      '',
      'if typing.TYPE_CHECKING: from b import Two',
      'from c import Real',
    ].join('\n')
    const results = summary(src)
    expect(results.find((r) => r.module === 'a')?.type).toBe('type-import')
    expect(results.find((r) => r.module === 'b')?.type).toBe('type-import')
    expect(results.find((r) => r.module === 'c')?.type).toBe('import')
    expect(results.find((r) => r.module === 'b')?.line).toBe(6)
  })
})

describe('scanPythonImports — dynamic imports', () => {
  it('records importlib.import_module with a string literal', () => {
    const src = 'mod = importlib.import_module("pkg.dynamic")\n'
    expect(summary(src)).toEqual([
      { module: 'pkg.dynamic', names: [], level: 0, line: 1, type: 'dynamic-import', star: false, nonLiteral: false, form: 'dynamic-importlib' },
    ])
  })

  it('records __import__ with a string literal', () => {
    const src = "legacy = __import__('legacy.mod')\n"
    expect(summary(src)).toEqual([
      { module: 'legacy.mod', names: [], level: 0, line: 1, type: 'dynamic-import', star: false, nonLiteral: false, form: 'dynamic-builtin' },
    ])
  })

  it('counts non-literal dynamic calls but never guesses a module', () => {
    const src = 'mod = importlib.import_module(user_choice)\nother = __import__("literal.ok")\n'
    const results = summary(src)
    expect(results).toHaveLength(2)
    expect(results[0]).toEqual({ module: '', names: [], level: 0, line: 1, type: 'dynamic-import', star: false, nonLiteral: true, form: 'dynamic-importlib' })
    expect(results[1]).toMatchObject({ module: 'literal.ok', nonLiteral: false })
  })

  it('does not confuse similar identifiers (ximport_module, my__import__)', () => {
    expect(scanPythonImports('ximport_module("a")\nmy__import__("b")\n')).toEqual([])
  })
})

describe('scanPythonImports — hostile and negative inputs', () => {
  it('ignores imports inside comments, single/double-quoted strings, f-strings and docstrings', () => {
    const src = [
      '# import fake.one',
      'x = "import fake.two"',
      "y = 'from fake import three'",
      'z = f"import fake.four"',
      '"""',
      'import fake.five',
      'from fake import six',
      '"""',
      "w = 'it\\'s not import fake.seven'",
      'import real.one',
    ].join('\n')
    expect(summary(src)).toEqual([
      { module: 'real.one', names: [], level: 0, line: 10, type: 'import', star: false, nonLiteral: false, form: 'import' },
    ])
  })

  it('unterminated triple quotes never throw and produce no imports', () => {
    const src = 'start = """\nimport fake.one\nfrom fake import two\n'
    expect(() => scanPythonImports(src)).not.toThrow()
    expect(scanPythonImports(src)).toEqual([])
  })

  it('1 MB of junk finishes quickly and never throws', () => {
    const junk = ('x = 1 # pad\n' + 'a'.repeat(120) + '\n').repeat(7000)
    const started = performance.now()
    const result = scanPythonImports(junk)
    const elapsed = performance.now() - started
    expect(result).toEqual([])
    expect(elapsed).toBeLessThan(2000)
  })

  it('deeply nested parentheses never throw or hang', () => {
    const src = 'value = ' + '('.repeat(5000) + '1' + ')'.repeat(5000) + '\nimport real.mod\n'
    expect(() => scanPythonImports(src)).not.toThrow()
    expect(summary(src).map((r) => r.module)).toEqual(['real.mod'])
  })

  it('binary junk and NUL bytes never throw', () => {
    const src = 'import os\n\x00\x01\x02\xFF "unterminated\n'
    expect(() => scanPythonImports(src)).not.toThrow()
    expect(summary(src).map((r) => r.module)).toEqual(['os'])
  })

  it('empty and whitespace-only sources yield nothing', () => {
    expect(scanPythonImports('')).toEqual([])
    expect(scanPythonImports('\n\n   \n\t\n')).toEqual([])
  })
})
