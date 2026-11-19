/**
 * M7 independent negative tests — import scanners.
 *
 * Expectations were written from the scanner contract in docs/GRAPH_SCHEMA.md
 * and the ingest budget rules, not from the scanner implementation:
 *   - scanning is total (never throws) for any string;
 *   - every reported line is a real 1-based line of the input;
 *   - a specifier is a string and never contains NUL;
 *   - the same text scans to the same result;
 *   - text that is not code (comments, strings, template text, regex literals,
 *     JSX text, Python docstrings/f-strings) yields no relation;
 *   - pathological inputs finish inside a generous time bound.
 */

import { describe, expect, it } from 'vitest'
import { scanJsTsImports } from '../ingest/jsImports'
import { scanPythonImports } from '../ingest/pyImports'
import { fuzzEach, fuzzJsSource, fuzzPySource } from './helpers/hostile'

const TIME_BOUND_MS = 2000
const SEED = 0xc0ffee

function lineCount(text: string): number {
  return Math.max(1, text.split('\n').length)
}

function timed<T>(label: string, run: () => T, boundMs = TIME_BOUND_MS): T {
  const started = performance.now()
  const value = run()
  const elapsed = performance.now() - started
  expect(elapsed, `${label} took ${elapsed.toFixed(1)}ms (bound ${boundMs}ms)`).toBeLessThan(boundMs)
  return value
}

// Pathological inputs get a wider bound: the point is "no quadratic blow-up",
// not a benchmark. Timing under a loaded CI worker is not a correctness signal.
const PATHOLOGICAL_BOUND_MS = 5000

function checkJs(text: string, label: string): void {
  const lines = lineCount(text)
  const first = timed(`js scan ${label}`, () => scanJsTsImports(text))
  for (const relation of first) {
    expect(typeof relation.specifier, label).toBe('string')
    expect(relation.specifier.includes('\u0000'), label).toBe(false)
    expect(Number.isInteger(relation.line), label).toBe(true)
    expect(relation.line, `${label} line ${relation.line} of ${lines}`).toBeGreaterThanOrEqual(1)
    expect(relation.line, `${label} line ${relation.line} of ${lines}`).toBeLessThanOrEqual(lines)
  }
  const second = scanJsTsImports(text)
  expect(second, `${label} is deterministic`).toEqual(first)
}

function checkPy(text: string, label: string): void {
  const lines = lineCount(text)
  const first = timed(`py scan ${label}`, () => scanPythonImports(text))
  for (const relation of first) {
    expect(typeof relation.module, label).toBe('string')
    expect(relation.module.includes('\u0000'), label).toBe(false)
    expect(Array.isArray(relation.names), label).toBe(true)
    for (const name of relation.names) expect(typeof name, label).toBe('string')
    expect(Number.isInteger(relation.line), label).toBe(true)
    expect(relation.line, `${label} line ${relation.line} of ${lines}`).toBeGreaterThanOrEqual(1)
    expect(relation.line, `${label} line ${relation.line} of ${lines}`).toBeLessThanOrEqual(lines)
  }
  const second = scanPythonImports(text)
  expect(second, `${label} is deterministic`).toEqual(first)
}

describe('JS/TS scanner: seeded fuzz', () => {
  it('never throws, keeps line numbers real and is deterministic over 320 hostile inputs', () => {
    fuzzEach(SEED, 320, fuzzJsSource, checkJs)
  })

  it('handles a BOM, CRLF/LF mixes and lone surrogates without shifting lines', () => {
    const text = '\ufeffimport a from "./a"\r\n\r\nimport b from "./b"\nconst s = "\ud800"\nimport c from "./c"'
    const relations = scanJsTsImports(text)
    expect(relations.map((r) => [r.specifier, r.line])).toEqual([
      ['./a', 1],
      ['./b', 3],
      ['./c', 5],
    ])
  })

  it('bounds a 1 MB single line, 50k nested parens and 50k nested braces', () => {
    const hugeLine = `import a from "./a";${'x'.repeat(1_000_000)}`
    timed('1MB line', () => scanJsTsImports(hugeLine), PATHOLOGICAL_BOUND_MS)
    const nestedParens = `${'('.repeat(50_000)}import a from "./a"${')'.repeat(50_000)}`
    const parenRelations = timed('50k parens', () => scanJsTsImports(nestedParens), PATHOLOGICAL_BOUND_MS)
    expect(parenRelations.every((r) => r.line === 1)).toBe(true)
    const nestedBraces = `${'{'.repeat(50_000)}import a from "./a"${'}'.repeat(50_000)}`
    timed('50k braces', () => scanJsTsImports(nestedBraces), PATHOLOGICAL_BOUND_MS)
  })

  it('finishes ReDoS-shaped runs inside the time bound', () => {
    const runs = [
      'import '.repeat(20_000),
      'from '.repeat(40_000),
      '"'.repeat(100_000),
      '\\'.repeat(200_000),
      '/*'.repeat(50_000),
      '`${'.repeat(30_000),
      `${"a from 'b'".repeat(50_000)}`,
    ]
    for (const [index, run] of runs.entries()) {
      timed(`redos run ${index}`, () => scanJsTsImports(run), PATHOLOGICAL_BOUND_MS)
    }
  })
})

describe('JS/TS scanner: non-code text yields no relation', () => {
  const cases: Array<[string, string]> = [
    ['double-quoted string', 'const s = "import x from \'./evil\'"\n'],
    ['single-quoted string', "const s = 'export { y } from \"./evil\"'\n"],
    ['template literal text', 'const s = `import x from "./evil"`\n'],
    ['multi-line template text', 'const s = `\nimport x from "./evil"\nfrom "./also-evil"\n`\n'],
    ['line comment', '// import x from "./evil"\nconst ok = 1\n'],
    ['block comment', '/*\nimport x from "./evil"\n*/\nconst ok = 1\n'],
    ['regex literal', 'const re = /import x from "\\.\\/evil"/g\n'],
    ['JSX text', 'const el = <p>import x from "./evil"</p>\n'],
    ['unterminated string', 'const s = "import x from "./evil"\n'],
    ['unterminated template', 'const s = `import x from "./evil"\n'],
    ['unterminated block comment', '/* import x from "./evil"\nimport y from "./still-evil"\n'],
    ['JSX text after an attribute', 'const el = <p title="x">import x from "./evil"</p>\n'],
    ['JSX text in a nested element', 'const el = <div><span>import x from "./evil"</span></div>\n'],
  ]

  for (const [name, text] of cases) {
    it(`ignores ${name}`, () => {
      expect(scanJsTsImports(text)).toEqual([])
    })
  }

  it('still finds real imports next to hostile text', () => {
    const text = [
      '// import fake from "./fake"',
      'const s = `import nope from "./nope"`',
      'import real from "./real"',
      'export { thing } from "./re-export"',
      'const lazy = import("./lazy")',
      'const req = require("./req")',
    ].join('\n')
    const relations = scanJsTsImports(text)
    expect(relations.map((r) => r.specifier).sort()).toEqual(['./lazy', './re-export', './real', './req'])
    expect(relations.map((r) => r.line).sort()).toEqual([3, 4, 5, 6])
  })

  it('keeps a dynamic import that follows a comparison', () => {
    const text = 'const big = total > import("./lazy")\nconst decl = 1 > 2\nimport real from "./real"\n'
    const relations = scanJsTsImports(text)
    expect(relations.map((r) => [r.specifier, r.relationType])).toEqual([
      ['./lazy', 'dynamic-import'],
      ['./real', 'import'],
    ])
  })
})

describe('JS/TS scanner: `>` immediately before an import (M7 regression)', () => {
  // A `>` closing a generic argument list is type syntax; a real import may
  // follow it. A `>` closing a JSX tag is markup; the text after it is prose.
  it('keeps a real import after a generic type alias', () => {
    const text = 'type A = Array<string>\nimport b from "./b"\n'
    expect(scanJsTsImports(text).map((r) => [r.specifier, r.line])).toEqual([['./b', 2]])
  })

  it('keeps a real import after a Promise<void> annotation', () => {
    const text = 'const done: Promise<void> = work()\nimport b from "./b"\n'
    expect(scanJsTsImports(text).map((r) => [r.specifier, r.line])).toEqual([['./b', 2]])
  })

  it('keeps a real import after a numeric comparison', () => {
    const text = 'const big = x > 1\nimport b from "./b"\n'
    expect(scanJsTsImports(text).map((r) => [r.specifier, r.line])).toEqual([['./b', 2]])
  })

  it('still refuses an import written as <div> text', () => {
    const text = 'const el = <div>import x from "./evil"</div>\n'
    expect(scanJsTsImports(text)).toEqual([])
  })

  it('still refuses an import written as text inside nested JSX with attributes', () => {
    const text = 'const el = <div className="wrap"><span title="t">import x from "./evil"</span></div>\n'
    expect(scanJsTsImports(text)).toEqual([])
  })

  it('keeps a real import after a nested generic list', () => {
    const text = 'const m: Map<string, Array<number>> = build()\nimport b from "./b"\n'
    expect(scanJsTsImports(text).map((r) => [r.specifier, r.line])).toEqual([['./b', 2]])
  })
})

describe('Python scanner: seeded fuzz', () => {
  it('never throws, keeps line numbers real and is deterministic over 320 hostile inputs', () => {
    fuzzEach(SEED ^ 0x5f5f, 320, fuzzPySource, checkPy)
  })

  it('handles 1 MB lines, deep brackets and long dotted names inside the bound', () => {
    const huge = `import os  # ${'x'.repeat(1_000_000)}`
    timed('py 1MB line', () => scanPythonImports(huge), PATHOLOGICAL_BOUND_MS)
    const deep = `${'('.repeat(50_000)}import os${')'.repeat(50_000)}`
    timed('py 50k parens', () => scanPythonImports(deep), PATHOLOGICAL_BOUND_MS)
    const longName = `from ${'a.'.repeat(50_000)}b import c`
    timed('py 50k dotted', () => scanPythonImports(longName), PATHOLOGICAL_BOUND_MS)
  })

  it('finishes ReDoS-shaped runs inside the time bound', () => {
    const runs = [
      'from '.repeat(40_000),
      'import '.repeat(40_000),
      '"'.repeat(100_000),
      '\\\n'.repeat(50_000),
      'from a import '.repeat(20_000),
      '#'.repeat(200_000),
    ]
    for (const [index, run] of runs.entries()) {
      timed(`py redos run ${index}`, () => scanPythonImports(run), PATHOLOGICAL_BOUND_MS)
    }
  })
})

describe('Python scanner: non-code text yields no relation', () => {
  const cases: Array<[string, string]> = [
    ['docstring', '"""\nimport os\nfrom a import b\n"""\n'],
    ['single-line docstring', '"""from a import b"""\n'],
    ['f-string text', 'x = f"from a import {b}"\n'],
    ['raw string', 'x = r"import os"\n'],
    ['comment', '# from a import b\n'],
    ['continued comment', '# from a import b \\\n# still a comment\n'],
    ['triple-quoted single', "'''\nimport os\n'''\n"],
    ['unterminated docstring', '"""import os\n'],
  ]

  for (const [name, text] of cases) {
    it(`ignores ${name}`, () => {
      expect(scanPythonImports(text)).toEqual([])
    })
  }

  it('still finds real imports around them', () => {
    const text = [
      '"""import fake"""',
      '# from nope import nope',
      'import real',
      'from pkg.mod import thing',
      'text = f"import {value}"',
    ].join('\n')
    const relations = scanPythonImports(text)
    expect(relations.map((r) => [r.form, r.module, r.line])).toEqual([
      ['import', 'real', 3],
      ['from-import', 'pkg.mod', 4],
    ])
  })
})
