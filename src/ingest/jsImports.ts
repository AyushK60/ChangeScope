/**
 * JS/TS import scanner — extracts import-like relations from source text.
 *
 * Design constraints (docs/GRAPH_SCHEMA.md: never fabricate line numbers):
 *   - Every returned relation carries a real, 1-based line number of the
 *     statement/expression that produced it.
 *   - A scrubbing pass blanks the interiors of comments and string/template
 *     literals while PRESERVING offsets, so quoted prose cannot fabricate
 *     imports. Quoted specifiers are recovered from the ORIGINAL text by
 *     position (scrubbed text keeps the outer quotes as markers).
 *   - Regex literals are distinguished from division by the classic
 *     "prev meaningful token" heuristic. Worst case a misclassification only
 *     loses text between offset markers; no line numbers can shift because
 *     scrubbing preserves every character position.
 *
 * This is static parsing only. Dynamic import(`…${…}`) templates cannot be
 * resolved by definition and are reported upstream as unresolved.
 */

import type { RelationType } from '../graph/types'

export interface RawImportRelation {
  /** Specifier text exactly as written (outer quotes removed). */
  specifier: string
  /** 1-based line of the import keyword / call site. */
  line: number
  relationType: RelationType
  /** True for `require(…)` call syntax (CommonJS-related). */
  requireSyntax: boolean
}

/** Keywords after which a `/` starts a regex, not a division operator. */
const REGEX_KEYWORD_PREFIXES = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'do',
  'else', 'case', 'yield', 'await', 'throw',
])

/** Previous-token classification status, threaded through the scrub pass. */
interface PrevToken {
  /** Last non-blanked, non-whitespace character ('' before start). */
  char: string
  /** Word to the left when `char` is alnum/underscore/`.` (used for keyword check). */
  word: string
}

  type Frame =
  | { kind: 'block' }
  | { kind: 'string'; quote: string }
  | { kind: 'template' }
  | { kind: 'template-hole'; depth: number }
/**
 * Blank comment/string interiors, preserving all offsets (same length and
 * newlines as the input). Returns scrubbed text for keyword scanning plus the
 * final PrevToken state (not used after return, kept for clarity).
 */
function scrub(source: string): { code: string } {
  const out: string[] = []
  const frames: Frame[] = []
  let prev: PrevToken = { char: '', word: '' }
  let i = 0

  const blank = (n: number) => {
    for (let k = 0; k < n; k += 1) out.push(source[i + k] === '\n' ? '\n' : ' ')
    i += n
  }
  const emit = (n: number) => {
    for (let k = 0; k < n; k += 1) out.push(source[i + k])
    i += n
  }

  while (i < source.length) {
    const ch = source[i]
    const next = i + 1 < source.length ? source[i + 1] : ''
    const top = frames[frames.length - 1]

    // ---- inside a block comment -------------------------------------------------
    if (top?.kind === 'block') {
      if (ch === '*' && next === '/') { blank(2); frames.pop() } else blank(1)
      continue
    }
    // ---- inside a quoted string --------------------------------------------------
    if (top?.kind === 'string') {
      if (ch === '\\') blank(2)
      else if (ch === top.quote) { emit(1); frames.pop() }
      else blank(1)
      continue
    }
    // ---- inside template literal text -------------------------------------------
    if (top?.kind === 'template') {
      if (ch === '\\') blank(2)
      else if (ch === '`') { emit(1); frames.pop() }
      else if (ch === '$' && next === '{') {
        out.push(ch); out.push(next); i += 2
        frames.push({ kind: 'template-hole', depth: 0 })
        prev = { char: '', word: '' } // hole is a fresh expression context
      } else blank(1)
      continue
    }
    // ---- inside a `${ … }` hole --------------------------------------------------
    if (top?.kind === 'template-hole') {
      if (ch === '\\') blank(2)
      else if (ch === '"' || ch === "'") { out.push(ch); i += 1; frames.push({ kind: 'string', quote: ch }); prev = { char: '', word: '' } }
      else if (ch === '`') { out.push(ch); i += 1; frames.push({ kind: 'template' }) }
      else if (ch === '/' && next === '/') blankStringToEOL()
      else if (ch === '/' && next === '*') { blanksCommentOpen() }
      else if (ch === '{' || ch === '(') { emit(1); top.depth += 1 }
      else if (ch === '}' || ch === ')') {
        emit(1)
        if (top.depth === 0) { frames.pop(); prev = { char: '', word: '' } } // hole closed
        else top.depth -= 1 // inner block/paren closes
      } else {
        // Ordinary code inside a hole: mirror top-level prev-token bookkeeping.
        if (/\S/.test(ch)) {
          if (/[A-Za-z0-9_$.]/.test(ch)) {
            prev = { char: ch, word: /[A-Za-z0-9_]/.test(ch) ? (/\./.test(prev.char) ? prev.word + ch : ch) : '' }
          } else {
            prev = { char: ch, word: '' }
          }
        }
        emit(1)
      }
      continue
    }

    // ---- top-level code ----------------------------------------------------------
    if (ch === '/' && next === '/') { blankStringToEOL(); continue }
    if (ch === '/' && next === '*') { blanksCommentOpen(); continue }
    if (ch === '"' || ch === "'") {
      out.push(ch); i += 1
      frames.push({ kind: 'string', quote: ch })
      prev = { char: '', word: '' }
      continue
    }
    if (ch === '`') { out.push(ch); i += 1; frames.push({ kind: 'template' }); prev = { char: '', word: '' }; continue }
    if (ch === '/' && regexStartsHere(prev)) {
      // Regex literal: blank the interior (closing / and flags stay visible).
      out.push('/')
        ; i += 1
      let closed = false
      while (i < source.length) {
        const r = source[i]
        if (r === '\\') { out.push(' '); out.push(' '); i += 2; continue }
        if (r === '[') {
          out.push(' '); i += 1
          while (i < source.length && source[i] !== ']') {
            out.push(' ')
            if (source[i] === '\\') { out.push(' '); i += 2 } else i += 1
          }
          if (i < source.length) { out.push(' '); i += 1 }
          continue
        }
        if (r === '/') { out.push('/'); i += 1; closed = true; break }
        out.push(r === '\n' ? '\n' : ' ')
        i += 1
      }
      prev = { char: '', word: '' }
      void closed
      continue
    }
    // Ordinary code: track prev token for the regex heuristic.
    if (/\S/.test(ch)) {
      if (/[A-Za-z0-9_$.]/.test(ch)) {
        prev = { char: ch, word: /[A-Za-z0-9_]/.test(ch) ? (/\./.test(prev.char) ? prev.word + ch : ch) : '' }
      } else {
        prev = { char: ch, word: '' }
      }
    }
    emit(1)
  }

  function blanksCommentOpen() {
    out.push(' '); out.push(' ')
    i += 2
    frames.push({ kind: 'block' })
    prev = { char: '', word: '' }
  }
  function blankStringToEOL() {
    while (i < source.length && source[i] !== '\n') { out.push(' '); i += 1 }
    prev = { char: '', word: '' }
  }

  return { code: out.join('') }
}

function regexStartsHere(prev: PrevToken): boolean {
  if (prev.char === '') return true
  if (prev.char === '.') return false
  if (prev.char === ')') return false
  if (prev.char === '}') return false // block end → usually a statement follows; ambiguous, choose false (division) to avoid false regex swallowing an import
  if (/[0-9A-Za-z_]/.test(prev.char)) return REGEX_KEYWORD_PREFIXES.has(prev.word)
  return true // operators, (, [, {, ,, =, :, =>, !, etc.
}

function isIdentBoundaryBefore(code: string, at: number): boolean {
  return at === 0 || !/[A-Za-z0-9_$.]/.test(code[at - 1])
}

function isIdentBoundaryAfter(code: string, at: number): boolean {
  return at >= code.length || !/[A-Za-z0-9_$]/.test(code[at])
}


/**
 * Read a quoted specifier starting no later than `from` (whitespace allowed
 * first). Reads from the ORIGINAL source (offsets are identical in scrubbed
 * text) because the specifier's own text is blanked in scrubbed output.
 */
function readSpecifier(original: string, from: number): { specifier: string; end: number } | null {
  let i = from
  while (i < original.length && /\s/.test(original[i])) i += 1
  const quote = original[i]
  if (quote !== '"' && quote !== "'") return null
  const start = i + 1
  let end = start
  while (end < original.length && original[end] !== quote && original[end] !== '\n') end += 1
  if (end >= original.length || original[end] === '\n') return null // unterminated/no newline-crossing specifier
  return { specifier: original.slice(start, end), end: end + 1 }
}

/**
 * Scan a JS/TS/JSX/TSX source for import relations, ordered by position.
 * Handles:
 *   - `import … from '…'` and bare `import '…'`
 *   - `import type … from '…'` / `import { type X } from '…'` (type-import)
 *   - `import … attributes {…} from '…'` (skip clause syntax tolerated)
 *   - `export [type] … from '…'` (re-export)
 *   - `import('…')` dynamic-import
 *   - `require('…')` CommonJS syntax
 * Known static-analysis limitation (documented, not hidden):
 *   - a `}` that closes a `{ … }` block nested inside a template hole, when
 *     that hole contains ANOTHER `${}` hole, is treated as hole-closing.
 *     This can stop blanking early for exotic nested templates — an edge case
 *     that can only ever ADD text visibility, never fake line numbers.
 */
export function scanJsTsImports(source: string): RawImportRelation[] {
  const { code } = scrub(source)
  // Each keyword pass advances monotonically. Rewind only between passes.
  let cursor = 0
  let currentLine = 1
  function lineAt(index: number) {
    if (index < cursor) {
      cursor = 0
      currentLine = 1
    }
    while (cursor < index) if (code[cursor++] === '\n') currentLine++
    return currentLine
  }
  const out: RawImportRelation[] = []

  const push = (h: { specifier: string; line: number; relationType: RelationType; requireSyntax: boolean }) => {
    if (h.specifier.length > 0) out.push(h)
  }

  for (let at = code.indexOf('import'); at !== -1; at = code.indexOf('import', at + 6)) {
    if (!isIdentBoundaryBefore(code, at) || !isIdentBoundaryAfter(code, at + 6)) continue
    // A static import declaration can never follow a `>` that closes a JSX
    // tag (`<p>import x from "./evil"</p>`): that text is markup, not code,
    // and without this guard it would fabricate an edge from prose. A `>` that
    // closes a generic argument list (`Array<string>`) is ordinary type syntax
    // and a real import may follow it. Dynamic `import(` after `>` is valid
    // JavaScript and stays allowed.
    const prevIndex = previousSignificantIndex(code, at)
    if (
      prevIndex >= 0 &&
      code[prevIndex] === '>' &&
      code[skipSpace(code, at + 6)] !== '(' &&
      closesJsxTag(code, prevIndex)
    ) {
      continue
    }
    const line = lineAt(at)
    let j = at + 6
    let isType = false
    for (let guard = 0; guard < 8; guard += 1) {
      while (j < code.length && /\s/.test(code[j])) j += 1
      if (code.startsWith('type', j) && isIdentBoundaryAfter(code, j + 4)) {
        // `import type` — unless followed by `(` (that would be a hole-wrapped call, impossible) or `.`
        isType = true
        j += 4
        continue
      }
      break
    }
    const afterWs = code[j]
    if (afterWs === undefined) continue
    if (afterWs === '.') continue // import.meta / import.something — not a dependency edge
    if (afterWs === '(') {
      const spec = readSpecifier(source, j + 1)
      if (spec) push({ specifier: spec.specifier, line, relationType: 'dynamic-import', requireSyntax: false })
      continue
    }
    // Bare specifier import: import 'module';
    if (afterWs === '"' || afterWs === "'") {
      const spec = readSpecifier(source, j)
      if (spec) push({ specifier: spec.specifier, line, relationType: isType ? 'type-import' : 'import', requireSyntax: false })
      continue
    }
    // Standard clause syntax: scan to the clause terminator for `from`.
    const from = findClauseSpecifier(code, source, j, 'from')
    if (from) push({ specifier: from.specifier, line, relationType: isType ? 'type-import' : 'import', requireSyntax: false })
  }

  for (let at = code.indexOf('export'); at !== -1; at = code.indexOf('export', at + 6)) {
    if (!isIdentBoundaryBefore(code, at) || !isIdentBoundaryAfter(code, at + 6)) continue
    const line = lineAt(at)
    let j = at + 6
    let isType = false
    for (let guard = 0; guard < 8; guard += 1) {
      while (j < code.length && /\s/.test(code[j])) j += 1
      if (code.startsWith('type', j) && isIdentBoundaryAfter(code, j + 4)) { isType = true; j += 4; continue }
      if (code.startsWith('default', j) && isIdentBoundaryAfter(code, j + 7)) { j += 7; continue }
      if (code.startsWith('const', j) && isIdentBoundaryAfter(code, j + 5)) { j += 5; continue }
      break
    }
    // `export ` followed by `{`, `*`, `default`, `const`, `class`, `function`, `let`, `var`…
    // Only `{ … } from '…'` / `* from '…'` carry a specifier.
    const afterWs = code[j]
    if (afterWs !== undefined && afterWs !== '{' && afterWs !== '*') continue
    const from = findClauseSpecifier(code, source, j, 'from')
    if (from) push({ specifier: from.specifier, line, relationType: isType ? 'type-import' : 're-export', requireSyntax: false })
  }

  for (let at = code.indexOf('require'); at !== -1; at = code.indexOf('require', at + 7)) {
    if (!isIdentBoundaryBefore(code, at) || !isIdentBoundaryAfter(code, at + 7)) continue
    let j = at + 7
    while (j < code.length && /\s/.test(code[j])) j += 1
    if (code[j] !== '(') continue // require.resolve etc. — skip deliberately
    const line = lineAt(at)
    const spec = readSpecifier(source, j + 1)
    if (spec) push({ specifier: spec.specifier, line, relationType: 'import', requireSyntax: true })
  }

  return out
}

/**
 * Starting inside `import`/`export` clause region at `j`, scan forward for
 * `<word> 'spec'`, respecting brace balance so nested destructuring doesn't
 * confuse the search. Stops at `;` at depth 0 or after a bounded window.
 */
function skipSpace(code: string, index: number): number {
  let i = index
  while (i < code.length && /\s/.test(code[i])) i += 1
  return i
}

/**
 * Does the `>` at `gtIndex` close a JSX tag (`<div>`) rather than a generic
 * argument list (`Array<string>`)? Decided by pairing the `<…>` that this `>`
 * ends with a bounded backward scan and an explicit nesting depth — no regex,
 * no backtracking. The opener's own predecessor classifies the pair:
 *   - a generic's `<` is directly preceded by an identifier character, `)`
 *     or `]` (`Array<string>`, `Map<K, V>`, `(f)<T>()`, `lookup[i]<T>`);
 *   - a JSX tag's `<` is preceded by whitespace, `(`, `{`, `=`, `>`, `,`, `?`,
 *     `:`, `&`, `|`, `;`, `}` or the start of the file.
 * Anything unpaired inside the window, or preceded by any other character, is
 * treated as JSX so the conservative refusal still applies.
 */
function closesJsxTag(code: string, gtIndex: number): boolean {
  let depth = 0
  const floor = Math.max(0, gtIndex - 4096)
  for (let i = gtIndex - 1; i >= floor; i -= 1) {
    const ch = code[i]
    if (ch === '>') {
      depth += 1
      continue
    }
    if (ch !== '<') continue
    if (depth > 0) {
      depth -= 1
      continue
    }
    const before = i > 0 ? code[i - 1] : ''
    if (before === ')' || before === ']' || /[A-Za-z0-9_$]/.test(before)) return false // generic argument list
    return true // JSX tag opener (or start of file)
  }
  return true // no matching `<` inside the window: keep the conservative refusal
}

/** Index of the last non-whitespace character before `index` (-1 at start of file). */
function previousSignificantIndex(code: string, index: number): number {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (!/\s/.test(code[i])) return i
  }
  return -1
}

function findClauseSpecifier(
  code: string,
  source: string,
  start: number,
  word: 'from',
): { specifier: string } | null {
  let depth = 0
  let i = start
  const limit = Math.min(code.length, start + 4096)
  while (i < limit) {
    const ch = code[i]
    if (ch === '{' || ch === '(') { depth += 1; i += 1; continue }
    if (ch === '}' || ch === ')') {
      if (depth === 0) break
      depth -= 1
      i += 1
      continue
    }
    if (depth === 0) {
      if (ch === ';' || ch === '=') break
      // A static `import` keyword at depth 0 begins another statement, so the
      // current clause has no `from`. Stopping here keeps a file made of
      // thousands of import keywords linear instead of rescanning 4 KB each.
      if (code.startsWith('import', i) && isIdentBoundaryBefore(code, i) && isIdentBoundaryAfter(code, i + 6)) break
      if (code.startsWith(word, i) && isIdentBoundaryBefore(code, i) && isIdentBoundaryAfter(code, i + word.length)) {
        const spec = readSpecifier(source, i + word.length)
        if (spec) return { specifier: spec.specifier }
      }
    }
    i += 1
  }
  return null
}
