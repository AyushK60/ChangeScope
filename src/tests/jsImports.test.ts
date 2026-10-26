import { describe, expect, it } from 'vitest'
import { scanJsTsImports } from '../ingest/jsImports'

const specifiers = (src: string) => scanJsTsImports(src).map((r) => `${r.relationType}:${r.specifier}:${r.line}`)

describe('scanJsTsImports — standard ESM', () => {
  it('extracts named exports with a real 1-based line', () => {
    const src = `'use strict'\n\nimport { alpha, beta } from './core/util'\nconst x = 1`
    expect(specifiers(src)).toEqual(['import:./core/util:3'])
  })

  it('extracts default + namespace import wrapping multiple lines (line = keyword line)', () => {
    const src = `import {\n  a as x,\n  b,\n} from '../lib/mod.mjs';`
    expect(specifiers(src)).toEqual(['import:../lib/mod.mjs:1'])
  })

  it('extracts bare side-effect imports', () => {
    expect(specifiers(`import 'polyfill'`)).toEqual(['import:polyfill:1'])
  })

  it('distinguishes explicit type imports', () => {
    expect(specifiers(`import type { Shape } from './types'`)).toEqual(['type-import:./types:1'])
    expect(specifiers(`import type Default from './other'`)).toEqual(['type-import:./other:1'])
  })

  it('extracts re-exports from export … from', () => {
    expect(specifiers(`export { first, second } from './siblings'\nexport * from './wildcard'`)).toEqual([
      're-export:./siblings:1',
      're-export:./wildcard:2',
    ])
  })

  it('marks export type … from as type-import', () => {
    expect(specifiers(`export type { Fastish } from './contracts'`)).toEqual(['type-import:./contracts:1'])
  })

  it('extracts dynamic import() including call with spacing', () => {
    expect(specifiers(`const lazy = await import('./lazy'); const later = import ('./later')`)).toEqual([
      'dynamic-import:./lazy:1',
      'dynamic-import:./later:1',
    ])
  })

  it('extracts require() CommonJS syntax and flags it', () => {
    const rels = scanJsTsImports(`const fs = require('fs')\nconst y = require("./x")`)
    expect(rels).toEqual([
      { specifier: 'fs', line: 1, relationType: 'import', requireSyntax: true },
      { specifier: './x', line: 2, relationType: 'import', requireSyntax: true },
    ])
  })

  it('ignores import.meta / non-node import words / require methods', () => {
    expect(specifiers(`console.log(import.meta.url)`)).toEqual([])
    expect(specifiers(`foo.import('not-an-import'); require.resolve('nope')`)).toEqual([])
    expect(specifiers(`importantly — no keyword here`)).toEqual([])
  })
})

describe('scanJsTsImports — hostile decoration must not fabricate imports', () => {
  it('ignores commented-out imports (line and block comments)', () => {
    const src = `// import { fake } from './comment.js'\n/* import { fake2 } from './block.js' */\nconst real = 1`
    expect(specifiers(src)).toEqual([])
  })

  it('ignores imports quoted inside string literals', () => {
    const src = `const one = "import { x } from './in-string.js'"\nconst two = 'import y from "./other.js"';`
    expect(specifiers(src)).toEqual([])
  })

  it('ignores fake imports inside template literal text but keeps real ones in holes', () => {
    const src = [
      "const doc = `",
      "  import { fake } from './template-text.js'",
      "  ${import('./real-hole.js')}",
      "`;",
    ].join('\n')
    expect(specifiers(src)).toEqual(['dynamic-import:./real-hole.js:3'])
  })

  it('ignores regex literals that would otherwise look like clauses', () => {
    const src = `const re = /import { bait } from 'fake-mode.js'/;\nconst div = x / y;`
    expect(specifiers(src)).toEqual([])
  })

  it('ignores fake imports inside JSX attribute strings', () => {
    const src = `const el = <div title="import { q } from './jsx-quote.js'" data-x={'also fake'} />`
    expect(specifiers(src)).toEqual([])
  })

  it('does not treat path segments containing keywords as imports', () => {
    expect(specifiers(`path.join(repo, 'important', 'thing')`)).toEqual([])
    expect(specifiers(`this.exportedValue = 3`)).toEqual([])
  })
})

describe('scanJsTsImports — realistic module files', () => {
  it('scans a TSX component with mixed relations', () => {
    const src = [
      "import { useEffect, useState } from 'react'",
      "import type { ButtonProps } from './props'",
      "import styled from '@emotion/styled'",
      "",
      "import { helper } from '../utils/helper'",
      "const lazyPanel = import('./Panel')",
      "",
      "export { default as Panel } from './Panel'",
      "",
      "export function Widget({ size }: ButtonProps) {",
      "  return <div className={styled}>x</div>",
      "}",
    ].join('\n')
    expect(specifiers(src)).toEqual([
      "import:react:1",
      "type-import:./props:2",
      "import:@emotion/styled:3",
      "import:../utils/helper:5",
      "dynamic-import:./Panel:6",
      "re-export:./Panel:8",
    ])
  })

  it('handles JSON import attributes', () => {
    expect(specifiers(`import data from './data.json' with { type: 'json' }`)).toEqual(['import:./data.json:1'])
  })

  it('module augmentation and import-like identifiers in values', () => {
    expect(specifiers(`import { a } from './a'\nconst imports = collectImports()`)).toEqual(['import:./a:1'])
  })
})
