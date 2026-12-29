/**
 * Python import scanner — extracts import-like relations from Python source
 * text. Pure text analysis inside the browser bundle: the analyzed repository
 * is hostile data and is never executed, imported or interpreted.
 *
 * Design constraints (docs/GRAPH_SCHEMA.md: never fabricate line numbers):
 *   - A scrubbing pass blanks the interiors of comments and string literals
 *     (single, double, triple-quoted, f-strings, docstrings) while PRESERVING
 *     offsets, so quoted prose cannot fabricate imports. String-literal
 *     arguments of dynamic imports are recovered from the ORIGINAL text by
 *     position, exactly like the JS/TS scanner recovers specifiers.
 *   - Logical lines are assembled verbatim from scrubbed code (backslash
 *     continuations and parenthesised multi-line statements joined), so every
 *     reported line number is the real 1-based line of the statement.
 *   - Malformed/hostile input (unterminated strings, binary junk, huge lines,
 *     deeply nested parens) never throws and never hangs: the scrubber is a
 *     single linear pass, bracket depth is a counter (no recursion), and every
 *     parse step degrades to "skip this statement".
 *
 * Known, documented limits (mirrored in coverage notes by the graph builder):
 *   - Only direct `importlib.import_module("literal")` and `__import__("literal")`
 *     calls are detected; aliased entry points (`from importlib import
 *     import_module`) and non-literal arguments are counted, never guessed.
 *   - f-string interpolation holes are treated as string content (their
 *     interior is blanked); an import written inside an f-string is ignored.
 *   - `if TYPE_CHECKING:` / `if typing.TYPE_CHECKING:` (exact statement forms)
 *     mark their indented block as type-only imports. Other conditional forms
 *     (try/except, `if` on other conditions) are treated as real imports.
 */

import type { RelationType } from '../graph/types'

/** Statement form recorded per scanned relation (also used in evidence notes). */
export type PythonImportForm = 'import' | 'from-import' | 'dynamic-importlib' | 'dynamic-builtin'

export interface RawPythonImport {
  /** Dotted module text exactly as written, without leading dots ('' for `from . import x`). */
  module: string
  /** Imported names for from-imports ([] for plain imports and star imports). */
  names: string[]
  /** Number of leading dots (0 = absolute import). */
  level: number
  /** 1-based line of the statement / call site. */
  line: number
  relationType: RelationType
  form: PythonImportForm
  /** True for `from x import *` (star-imported names are untracked by design). */
  star: boolean
  /** True when a dynamic call's argument is not a string literal (counted, never guessed). */
  nonLiteral: boolean
}

/** Source above this size is scanned only up to the cap (belt-and-braces; ingest caps blobs at 256 KB). */
const MAX_SOURCE_CHARS = 4_000_000

/** Blank comment and string interiors, preserving every character offset. */
function scrubPy(source: string): string {
  const out: string[] = []
  const n = Math.min(source.length, MAX_SOURCE_CHARS)
  let i = 0

  const blank = (count: number) => {
    for (let k = 0; k < count && i < n; k += 1) {
      out.push(source[i] === '\n' ? '\n' : ' ')
      i += 1
    }
  }
  const emit = (count: number) => {
    for (let k = 0; k < count && i < n; k += 1) {
      out.push(source[i])
      i += 1
    }
  }

  while (i < n) {
    const ch = source[i]
    // Comment: to end of line.
    if (ch === '#') {
      while (i < n && source[i] !== '\n') { out.push(' '); i += 1 }
      continue
    }
    // String literal (optional r/b/u/f-style prefixes are simply left visible
    // as an identifier token; the quote itself starts the string).
    if (ch === '"' || ch === "'") {
      emit(1)
      const quote = ch
      const triple = i < n && source[i] === quote && source[i + 1] === quote
      if (triple) emit(2)
      while (i < n) {
        const c = source[i]
        if (c === '\\') { blank(2); continue }
        if (triple) {
          if (c === quote && source[i + 1] === quote && source[i + 2] === quote) { emit(3); break }
          blank(1)
        } else {
          if (c === quote) { emit(1); break }
          if (c === '\n') break // unterminated single-line string: lenient stop at newline
          blank(1)
        }
      }
      continue
    }
    emit(1)
  }
  return out.join('')
}

interface LogicalLine {
  /** Verbatim slice of the scrubbed code (which shares offsets with the original). */
  text: string
  /** Scrubbed-code offset of text[0]; `startOffset + offsetInText` indexes the original. */
  startOffset: number
  /** 1-based line of the first physical line. */
  line: number
  /** Leading whitespace width (raw chars) of the first physical line. */
  indent: number
}

/**
 * Assemble logical lines from scrubbed code. Each slice is verbatim, so
 * `startOffset + offsetInText` indexes the ORIGINAL source directly.
 * A statement continues across backslash-newline and while bracket depth > 0.
 */
function toLogicalLines(code: string): LogicalLine[] {
  const out: LogicalLine[] = []
  const lines = code.split('\n')
  let pos = 0 // scrubbed-code offset of lines[idx][0]
  let depth = 0
  let pending: { startOffset: number; line: number; indent: number } | null = null

  for (let idx = 0; idx < lines.length; idx += 1) {
    const raw = lines[idx]
    const lineStart = pos
    pos += raw.length + 1
    const continued = depth === 0 && raw.endsWith('\\')
    if (depth === 0 && pending === null) {
      if (raw.trim() === '') continue // blank line: no statement, no slice cost
      let indent = 0
      while (indent < raw.length && (raw[indent] === ' ' || raw[indent] === '\t')) indent += 1
      pending = { startOffset: lineStart, line: idx + 1, indent }
    }
    // Track bracket depth over this physical line (strings/comments already blanked).
    for (let k = lineStart; k < lineStart + raw.length; k += 1) {
      const c = code[k]
      if (c === '(' || c === '[' || c === '{') depth += 1
      else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1)
    }
    if (depth === 0 && !continued && pending !== null) {
      out.push({
        text: code.slice(pending.startOffset, lineStart + raw.length),
        startOffset: pending.startOffset,
        line: pending.line,
        indent: pending.indent,
      })
      pending = null
    }
  }
  // EOF inside an unterminated statement: parse what we have (lenient, never throws).
  if (pending !== null) {
    out.push({
      text: code.slice(pending.startOffset),
      startOffset: pending.startOffset,
      line: pending.line,
      indent: pending.indent,
    })
  }
  return out
}

/** Replace backslash-continuations with a space (Python token-join semantics). */
function deContinued(text: string): string {
  return text.replace(/\\[ \t\r\n]*/g, ' ')
}

/** Split a slice on ';' at bracket depth 0, keeping slice offsets. */
function splitStatements(text: string, baseOffset: number): Array<{ text: string; offsetInSlice: number }> {
  const out: Array<{ text: string; offsetInSlice: number }> = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (c === '(' || c === '[' || c === '{') depth += 1
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1)
    else if (c === ';' && depth === 0) {
      out.push({ text: text.slice(start, i), offsetInSlice: baseOffset + start })
      start = i + 1
    }
  }
  out.push({ text: text.slice(start), offsetInSlice: baseOffset + start })
  return out
}

const isIdentChar = (c: string): boolean => /[A-Za-z0-9_]/.test(c)

function isWordAt(text: string, at: number, word: string): boolean {
  if (!text.startsWith(word, at)) return false
  const before = at === 0 ? '' : text[at - 1]
  const after = text[at + word.length] ?? ''
  return !isIdentChar(before) && !isIdentChar(after)
}

const DOTTED_NAME = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

/** Read a dotted identifier name; `name` is '' when the text is not a valid dotted name. */
function readDottedName(text: string, at: number): { name: string; end: number } {
  let end = at
  while (end < text.length && (isIdentChar(text[end]) || text[end] === '.')) end += 1
  const raw = text.slice(at, end)
  return { name: DOTTED_NAME.test(raw) ? raw : '', end }
}

/** True when the trimmed segment is `if TYPE_CHECKING:` / `if typing.TYPE_CHECKING:`. */
function typeCheckingHead(trimmed: string): { head: boolean; restAfterColon: string } {
  const match = /^if\s+((?:typing\.)?TYPE_CHECKING)\s*:(.*)$/.exec(trimmed)
  if (!match) return { head: false, restAfterColon: '' }
  return { head: true, restAfterColon: match[2] ?? '' }
}

/** Parse the names tail of a `from … import …` statement. */
function parseFromNames(tail: string): { names: string[]; star: boolean } {
  let body = tail.trim()
  if (body.startsWith('(')) {
    const close = body.lastIndexOf(')')
    body = close === -1 ? body.slice(1) : body.slice(1, close)
  }
  const names: string[] = []
  let star = false
  for (const item of body.split(',')) {
    const trimmed = item.trim()
    if (trimmed === '') continue
    if (trimmed === '*') { star = true; continue }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?$/.exec(trimmed)
    if (match?.[1]) names.push(match[1])
  }
  return { names, star }
}

/** 1-based line of a slice offset (counts newlines inside the verbatim slice). */
function lineInSlice(slice: LogicalLine, offsetInText: number): number {
  let line = slice.line
  const limit = Math.min(offsetInText, slice.text.length)
  for (let i = 0; i < limit; i += 1) if (slice.text[i] === '\n') line += 1
  return line
}

/**
 * Scan one dynamic-call site (`importlib.import_module(…)` / `__import__(…)`).
 * A string-literal argument is read from the ORIGINAL source (offsets are
 * identical because scrubbing preserves them). A non-literal argument produces
 * a counted entry with an empty module and `nonLiteral: true` — never guessed.
 */
function scanDynamicCall(
  original: string,
  slice: LogicalLine,
  atInSlice: number,
  form: 'dynamic-importlib' | 'dynamic-builtin',
  out: RawPythonImport[],
): void {
  let j = atInSlice
  while (j < slice.text.length && (/\s/.test(slice.text[j]) || slice.text[j] === '\\')) {
    // tolerate backslash continuations between the call and its argument
    if (slice.text[j] === '\\') { j += 1; continue }
    j += 1
  }
  if (slice.text[j] !== '(') return
  j += 1
  while (j < slice.text.length && /\s/.test(slice.text[j])) j += 1
  const line = lineInSlice(slice, atInSlice)
  const originalAt = slice.startOffset + j
  const quote = original[originalAt]
  if (quote === '"' || quote === "'") {
    let end = originalAt + 1
    while (end < original.length && original[end] !== quote && original[end] !== '\n') {
      if (original[end] === '\\') end += 1 // skip escaped char
      end += 1
    }
    if (end < original.length && original[end] === quote) {
      const literal = original.slice(originalAt + 1, end)
      if (literal.length > 0) {
        out.push({
          module: literal, names: [], level: 0, line,
          relationType: 'dynamic-import', form, star: false, nonLiteral: false,
        })
        return
      }
    }
  }
  out.push({
    module: '', names: [], level: 0, line,
    relationType: 'dynamic-import', form, star: false, nonLiteral: true,
  })
}

/** Parse one `from … import …` statement (normalized text, leading 'from' trimmed context). */
function parseFromStatement(segment: string, line: number, typeImport: boolean, out: RawPythonImport[]): void {
  let i = 4 // after 'from'
  while (i < segment.length && /\s/.test(segment[i])) i += 1
  let level = 0
  while (segment[i] === '.') { level += 1; i += 1 }
  while (i < segment.length && /\s/.test(segment[i])) i += 1

  let module: string
  if (level >= 1 && isWordAt(segment, i, 'import')) {
    module = '' // `from . import x` (also tolerates `from .import x`)
  } else {
    const name = readDottedName(segment, i)
    if (name.name === '') return // hostile/invalid module text: skip, never guess
    module = name.name
    i = name.end
    while (i < segment.length && /\s/.test(segment[i])) i += 1
    if (!isWordAt(segment, i, 'import')) return
  }
  i += 6 // past 'import'
  const tail = segment.slice(i)
  const { names, star } = parseFromNames(tail)
  if (!star && names.length === 0) return // e.g. hostile `from x import ()`
  out.push({
    module, names, level, line,
    relationType: typeImport ? 'type-import' : 'import',
    form: 'from-import', star, nonLiteral: false,
  })
}

/** Parse one `import …` statement (normalized text; leading 'import' trimmed context). */
function parseImportStatement(segment: string, line: number, typeImport: boolean, out: RawPythonImport[]): void {
  const tail = segment.slice(6)
  for (const part of tail.split(',')) {
    const trimmed = part.trim()
    if (trimmed === '') continue
    const match = /^([A-Za-z_][A-Za-z0-9_.]*)(\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?$/.exec(trimmed)
    const module = match?.[1]
    if (!module || !DOTTED_NAME.test(module)) continue // hostile: skip, never guess
    out.push({
      module, names: [], level: 0, line,
      relationType: typeImport ? 'type-import' : 'import',
      form: 'import', star: false, nonLiteral: false,
    })
  }
}

/**
 * Scan a Python source for import relations. Handles: `import a.b.c [as x][, …]`,
 * `from x import y [as z]`, parenthesised and backslash-continued multi-line
 * statements, `;`-separated statements, imports at any indentation
 * (function/class/try-except bodies are still real imports), relative forms
 * `from .`/`..`/`.pkg`, `from x import *`, TYPE_CHECKING blocks (type-import),
 * literal dynamic calls, and ignores `from __future__ import …`.
 */
export function scanPythonImports(source: string): RawPythonImport[] {
  const code = scrubPy(source)
  const logicalLines = toLogicalLines(code)
  const out: RawPythonImport[] = []
  const typeCheckStack: number[] = []

  for (const slice of logicalLines) {
    // TYPE_CHECKING block tracking: a dedent to ≤ the block's indent ends it.
    while (typeCheckStack.length > 0 && slice.indent <= (typeCheckStack[typeCheckStack.length - 1] ?? 0)) {
      typeCheckStack.pop()
    }
    const inTypeCheck = typeCheckStack.length > 0

    // Dynamic-call sites are scanned on the verbatim slice (string-literal
    // arguments need original-text offsets). They are dynamic imports
    // regardless of the conditional context they appear in.
    for (let at = slice.text.indexOf('importlib.import_module'); at !== -1; at = slice.text.indexOf('importlib.import_module', at + 23)) {
      const before = at === 0 ? '' : slice.text[at - 1]
      if (isIdentChar(before)) continue
      scanDynamicCall(source, slice, at + 23, 'dynamic-importlib', out)
    }
    for (let at = slice.text.indexOf('__import__'); at !== -1; at = slice.text.indexOf('__import__', at + 10)) {
      const before = at === 0 ? '' : slice.text[at - 1]
      if (isIdentChar(before)) continue
      scanDynamicCall(source, slice, at + 10, 'dynamic-builtin', out)
    }

    for (const segment of splitStatements(slice.text, 0)) {
      const statementStart = lineInSlice(slice, segment.offsetInSlice)
      const normalized = deContinued(segment.text).trim()
      if (normalized === '') continue

      // `if TYPE_CHECKING:` — a one-liner imports its rest as type-import.
      const tc = typeCheckingHead(normalized)
      if (tc.head) {
        const rest = tc.restAfterColon.trim()
        if (rest === '') {
          typeCheckStack.push(slice.indent)
          continue
        }
        if (isWordAt(rest, 0, 'from')) { parseFromStatement(rest, statementStart, true, out); continue }
        if (isWordAt(rest, 0, 'import')) { parseImportStatement(rest, statementStart, true, out); continue }
        continue
      }

      // `from __future__ import …` — compiler directive, not a dependency.
      if (/^from\s+__future__\s+import\b/.test(normalized)) continue

      if (isWordAt(normalized, 0, 'from')) {
        parseFromStatement(normalized, statementStart, inTypeCheck, out)
      } else if (isWordAt(normalized, 0, 'import')) {
        parseImportStatement(normalized, statementStart, inTypeCheck, out)
      }
    }
  }
  // Stable positional order: statement line, then scanner discovery order.
  return out
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => a.entry.line - b.entry.line || a.order - b.order)
    .map((item) => item.entry)
}
