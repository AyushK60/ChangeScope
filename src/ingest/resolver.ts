/**
 * Import specifier resolver for JS/TS projects.
 *
 * Semantics deliberately mirror the common TypeScript/Bundler reality for
 * THIS tool's scope (small–medium JS/TS repositories):
 *   - relative specifiers        → project file with extension/index resolution
 *   - tsconfig.json paths        → alias mapping (baseUrl-relative)
 *   - the package's own name     → resolved at the repository root (self-import)
 *   - scoped or bare package name→ external dependency (NOT a module node)
 *   - non-code asset extensions  → unresolved with an explicit reason
 *
 * Every returned resolution is either a concrete project file or an explicit
 * unresolved reason that will be recorded in the graph's coverage/unresolved
 * list. We never silently guess that an external is internal or vice versa.
 */

export interface FileExists {
  /** project-relative POSIX path → true if present in the analyzed tree */
  (path: string): boolean
}

export interface TsPathMapping {
  /** Alias prefix such as `@/` mapped to root-relative prefix `src/`. */
  to: string
  from: string
}

export interface ResolveContext {
  hasFile: FileExists
  /** package.json `name` of the analyzed repository, when present. */
  packageName: string | null
  /** tsconfig `compilerOptions.paths` patterns, precompiled (trailing /*). */
  aliases: readonly TsPathMapping[]
  /** Scan order for extension-less specifiers. */
  extensions?: readonly string[]
}

export type ResolutionKind = 'relative' | 'alias' | 'self-package' | 'external-package' | 'asset' | 'unresolved'

export interface Resolution {
  /** project-relative POSIX path of the resolved module, or null. */
  target: string | null
  kind: ResolutionKind
  /** Why unresolved, when target === null. */
  reason?: string
}

export const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.jsx', '.js', '.mjs', '.cjs'] as const

/**
 * Extensions recognized as analyzable code inputs. `.py` is included since M3
 * (Python graph); `.pyi` stubs are deliberately excluded (see pyResolver.ts).
 */
export const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py'] as const

/** Asset extensions that a relative import may legitimately target; kept OUT of the graph. */
export const ASSET_EXTENSIONS = new Set([
  '.css', '.scss', '.sass', '.less', '.styl', '.svg', '.png', '.jpg', '.jpeg',
  '.gif', '.webp', '.avif', '.woff', '.woff2', '.ttf', '.eot', '.ico', '.mp3',
  '.mp4', '.json', '.ndjson', '.csv', '.md', '.txt', '.graphql', '.gql', '.wasm',
  '.yaml', '.yml', '.toml', '.html', '.d.ts',
])

/** True for paths ending with a code extension (used by tree classification). */
export function isCodePath(path: string): boolean {
  return (CODE_EXTENSIONS as readonly string[]).some((ext) => path.endsWith(ext))
}

/** Normalize a POSIX-ish path: collapse `.`/`..`, empty segments, backslashes. */
export function normalizePath(path: string): string {
  const out: string[] = []
  for (const raw of path.replace(/\\/g, '/').split('/')) {
    if (raw === '' || raw === '.') continue
    if (raw === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else if (!path.startsWith('..')) { /* do not ascend above root: drop */ }
      continue
    }
    out.push(raw)
  }
  return out.join('/')
}

export function dirname(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const cut = normalized.lastIndexOf('/')
  return cut === -1 ? '' : normalized.slice(0, cut)
}

function joinRelative(baseDir: string, specifier: string): string {
  if (!baseDir) return specifier
  return `${baseDir}/${specifier}`
}

/** Try every way a target path can identify an existing code file. */
function findExistingFile(base: string, ctx: ResolveContext): string | null {
  const normalized = normalizePath(base)
  if (!normalized) return null
  const extensionOrder = ctx.extensions ?? RESOLVE_EXTENSIONS
  // TypeScript ESM convention takes precedence: `./util.js` from a .ts file identifies `./util.ts`.
  const tsSibling = normalized.match(/\.(js|jsx|mjs|cjs)$/)
  if (tsSibling) {
    const stem = normalized.slice(0, -tsSibling[0].length)
    if (ctx.hasFile(`${stem}.ts`)) return `${stem}.ts`
    if (ctx.hasFile(`${stem}.tsx`)) return `${stem}.tsx`
  }
  if (isCodePath(normalized) && ctx.hasFile(normalized)) return normalized
  for (const ext of extensionOrder) {
    const candidate = `${normalized}${ext}`
    if (ctx.hasFile(candidate)) return candidate
  }
  for (const ext of extensionOrder) {
    const candidate = `${normalized}/index${ext}`
    if (ctx.hasFile(candidate)) return candidate
  }
  return null
}

/**
 * Resolve one specifier. Deterministic; never throws.
 * `importerPath` is the project-relative file containing the import.
 */
export function resolveSpecifier(
  specifier: string,
  importerPath: string,
  ctx: ResolveContext,
): Resolution {
  // ---- relative and absolute-to-root targets -----------------------------------
  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')) {
    const relative = specifier.startsWith('/') ? specifier.slice(1) : specifier
    // Root-absolute specifiers (`/features/x`) anchor at the repository root;
    // everything else anchors at the importing file's directory.
    const joined = specifier.startsWith('/') ? relative : joinRelative(dirname(importerPath), relative)
    const target = findExistingFile(joined, ctx)
    if (target) return { target, kind: 'relative' }
    if (ASSET_EXTENSIONS.has(assetExtension(joined))) {
      return { target: null, kind: 'asset', reason: `non-code asset (${assetExtension(joined)}) is not part of the dependency graph` }
    }
    return { target: null, kind: 'unresolved', reason: `relative specifier not found in analyzed tree: ${specifier}` }
  }

  // ---- tsconfig path aliases ----------------------------------------------------
  let aliasTried = false
  for (const alias of ctx.aliases) {
    if (alias.from.endsWith('/*')) {
      const prefix = alias.from.slice(0, -2)
      if (specifier.startsWith(prefix) && specifier.length > prefix.length) {
        const rest = specifier.slice(prefix.length)
        const target = findExistingFile(`${alias.to}${rest}`, ctx)
        if (target) return { target, kind: 'alias' }
        aliasTried = true
      }
    } else if (specifier === alias.from) {
      const target = findExistingFile(alias.to, ctx)
      if (target) return { target, kind: 'alias' }
      aliasTried = true
    }
  }

  // ---- the repository's own package name (self-import) --------------------------
  if (ctx.packageName && (specifier === ctx.packageName || specifier.startsWith(`${ctx.packageName}/`))) {
    const rest = specifier === ctx.packageName ? '' : specifier.slice(ctx.packageName.length + 1)
    const target = findExistingFile(rest, ctx)
    if (target) return { target, kind: 'self-package' }
    return { target: null, kind: 'unresolved', reason: `self-package import but no matching file: ${specifier}` }
  }

  // An alias-shaped specifier with no matching file is an internal resolution
  // failure, NOT an external dependency — keep it honest.
  if (aliasTried) {
    return { target: null, kind: 'unresolved', reason: `alias specifier matched no analyzed file: ${specifier}` }
  }

  // ---- external package ----------------------------------------------------------
  if (specifier.startsWith('node:')) {
    return {
      target: null,
      kind: 'external-package',
      reason: `Node.js built-in module (${specifier})`,
    }
  }
  if (specifier.startsWith('@')) {
    const scopeEnd = specifier.indexOf('/')
    const nameEnd = specifier.indexOf('/', scopeEnd + 1)
    const pkg = nameEnd === -1 ? specifier : specifier.slice(0, nameEnd)
    const imported = nameEnd === -1 ? '' : specifier.slice(nameEnd + 1)
    return {
      target: null,
      kind: 'external-package',
      reason: `external scoped package "${pkg}"${imported ? ` (entry "${imported}")` : ''}`,
    }
  }
  const slash = specifier.indexOf('/')
  const base = slash === -1 ? specifier : specifier.slice(0, slash)
  return {
    target: null,
    kind: 'external-package',
    reason: `external package "${base}"${slash !== -1 ? ` (entry "${specifier.slice(slash + 1)}")` : ''}`,
  }
}

function assetExtension(path: string): string {
  const normalized = path.toLowerCase()
  for (const ext of ASSET_EXTENSIONS) {
    if (normalized.endsWith(ext)) return ext
  }
  return ''
}

// ---- tsconfig parsing -----------------------------------------------------------------

export interface TsAliasParse {
  aliases: TsPathMapping[]
  baseUrl: string | null
  notes: string[]
}

/**
 * Parse compilerOptions.paths + baseUrl out of tsconfig JSON (tolerates //
 * comments (line and block), and trailing commas so real-world tsconfigs load).
 * Non-value JSONC constructs (directives) are tolerated by simply being
 * comments. `extends` chains are intentionally out of MVP scope and reported
 * as notes.
 */
export function parseTsconfigAliases(tsconfigText: string, tsconfigDir: string): TsAliasParse {
  const notes: string[] = []
  const json = stripJsonc(tsconfigText)
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    notes.push('tsconfig.json could not be parsed as JSON after comment stripping; aliases unresolved')
    return { aliases: [], baseUrl: null, notes }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { aliases: [], baseUrl: null, notes }
  }
  const root = parsed as Record<string, unknown>
  if (typeof root.extends === 'string' && root.extends !== '') {
    notes.push(`tsconfig extends "${String(root.extends)}" — inherited compilerOptions not merged (limitation)`)
  }
  const compiler = (typeof root.compilerOptions === 'object' && root.compilerOptions !== null)
    ? (root.compilerOptions as Record<string, unknown>)
    : null
  if (!compiler) return { aliases: [], baseUrl: null, notes }

  const baseUrlRaw = typeof compiler.baseUrl === 'string' ? compiler.baseUrl : null
  const baseUrl = baseUrlRaw == null || normalizePath(baseUrlRaw === '.' ? tsconfigDir : joinRelative(tsconfigDir, baseUrlRaw)) === ''
    ? null
    : normalizePath(baseUrlRaw === '.' ? tsconfigDir : joinRelative(tsconfigDir, baseUrlRaw))
  // compilerOptions.paths entries resolve relative to baseUrl (or tsconfigDir when baseUrl absent).
  const baseForPaths = baseUrl ?? tsconfigDir
  const paths = compiler.paths
  const aliases: TsPathMapping[] = []
  if (typeof paths === 'object' && paths !== null) {
    for (const [from, targets] of Object.entries(paths as Record<string, unknown>)) {
      if (!Array.isArray(targets)) continue
      const first = targets.find((t): t is string => typeof t === 'string')
      if (!first) continue
      aliases.push({ from, to: normalizePath(joinRelative(baseForPaths, first.slice(0, first.endsWith('/*') ? -2 : undefined))) })
    }
  }
  return { aliases, baseUrl, notes }
}

/** Strip // and block comments plus trailing commas; preserves strings verbatim. */
function stripJsonc(text: string): string {
  const out: string[] = []
  // A UTF-8 BOM is common in Windows-authored tsconfig files and makes
  // JSON.parse throw; it carries no meaning here.
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  let inString = false
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inString) {
      if (ch === '\\') { out.push(ch, next ?? ''); i += 2; continue }
      if (ch === '"') inString = false
      out.push(ch); i += 1
      continue
    }
    if (ch === '"') { inString = true; out.push(ch); i += 1; continue }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (ch === ',') {
      // trailing comma detection: next non-ws char is } or ]
      let probe = i + 1
      while (probe < text.length && /\s/.test(text[probe])) probe += 1
      if (text[probe] === '}' || text[probe] === ']') { i += 1; continue }
    }
    out.push(ch)
    i += 1
  }
  return out.join('')
}
