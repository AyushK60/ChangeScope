#!/usr/bin/env node
/**
 * Minimal static server for the built site — Node built-ins only, no
 * dependency, no install. Mirrors how a plain static host behaves.
 *
 *   node scripts/serve-dist.mjs                        # serve <repo>/dist at /
 *   node scripts/serve-dist.mjs dist --port=4173
 *   node scripts/serve-dist.mjs dist --prefix=/changescope/ --port=4174
 *
 * - `--prefix` serves the SAME dist under a sub-path, the way a GitHub Pages
 *   project site does (https://owner.github.io/repo/). Assets are relative
 *   (vite `base: './'`), so the build needs no rebuild for either mode.
 * - Unknown extension-less paths fall back to index.html: routing is
 *   hash-based, so no rewrite rules are needed beyond the shell page.
 * - Path traversal is rejected: requests are clamped inside the served
 *   directory before anything is read.
 */

import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const port = Number(args.find((arg) => arg.startsWith('--port='))?.slice(7) ?? 4173)
const prefixArg = args.find((arg) => arg.startsWith('--prefix='))?.slice(9) ?? '/'
const positional = args.find((arg) => !arg.startsWith('--'))
const ROOT = resolve(positional ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'))
// Normalize the prefix to `/sub/` form ('' → '/', '/changescope' → '/changescope/').
const PREFIX = prefixArg === '/'
  ? '/'
  : `/${prefixArg.replace(/^\/+|\/+$/g, '')}/`

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

function resolveWithinRoot(relative) {
  // Clamp the request inside ROOT: resolve, then refuse anything that
  // escapes after normalization (`..` segments, absolute paths, NUL).
  const cleaned = normalize(relative).replace(/^([.][.](\\|\/))+/, '')
  const absolute = resolve(ROOT, cleaned)
  if (absolute !== ROOT && !absolute.startsWith(ROOT + sep)) return null
  return absolute
}

const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost')
    if (PREFIX !== '/' && !pathname.startsWith(PREFIX)) {
      // A visit to the bare origin is redirected onto the site prefix, the
      // way a project-site host presents the app under /<repo>/.
      if (pathname === '/') {
        res.writeHead(302, { location: PREFIX })
        res.end()
        return
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found (outside the configured prefix)')
      return
    }
    const relative = PREFIX === '/' ? pathname.slice(1) : pathname.slice(PREFIX.length)
    let filePath = resolveWithinRoot(decodeURIComponent(relative))
    if (filePath !== null) {
      try {
        if ((await stat(filePath)).isDirectory()) filePath = join(filePath, 'index.html')
      } catch {
        // Unknown extension-less path → serve the shell; hash routes are
        // handled client-side, so no rewrite rules are needed.
        if (!extname(filePath)) filePath = join(ROOT, 'index.html')
      }
      const body = await readFile(filePath)
      res.writeHead(200, { 'content-type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream' })
      res.end(body)
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
  }
})

server.listen(port, () => {
  console.log(`serving ${ROOT} at http://localhost:${port}${PREFIX === '/' ? '/' : PREFIX}`)
})
