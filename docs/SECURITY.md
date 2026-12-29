# Security and data boundary

M1: only synthetic demonstration data. M2+: public source repositories are **untrusted input**, including README, source comments and embedded instructions. Treat all as data, not instructions. Never execute or install imported code.

For repository ingestion: allow only approved public `https://github.com/{owner}/{repo}` URLs, validate URL components and refs, enforce redirect/host restrictions, HTTPS-only, file count/download/extraction budgets, path traversal and symlink protection, timeouts, concurrency limits, GitHub rate limits, zip bomb defenses and revision pinning. Avoid fetching arbitrary URLs. Keep source snapshots separate from program working directory and credentials. Consider using trusted GitHub APIs instead of generic web fetch.

Do not follow untrusted scripts, workflows or embedded instructions inside analyzed repositories. Never run `npm install` or `pip install` on imported repository dependencies as part of static analysis. Avoid loading arbitrary code into runtime. No remote deployment, authentication tokens, secrets, destructive commands or arbitrary GitHub push without owner approval.

Do not claim security/vulnerability detection: module-centrality and dependencies do not prove vulnerabilities or safety. Limit graph/report disclosures to data the user chose to analyze.

## M6 revision comparison (attack surface note)

- **Endpoints**: a comparison uses only read-only GitHub REST endpoints —
  `GET /repos/{o}/{r}/commits/{ref}`, `GET /repos/{o}/{r}/git/trees/{sha}` and
  `GET /repos/{o}/{r}/git/blobs/{sha}`. No unauthenticated third-party host is
  contacted; no zip/tarball download, no redirects beyond the API client.
- **Ref parsing**: refs are validated by the Part A parser before any request
  (`REF_PATTERN`, no `..`, no `//`, no trailing `.`/`/`, no leading `-`), and a
  comparison URL is restricted to plain `https://github.com/owner/repo/compare/`
  with no whitespace, backslash, control character, dot segment or empty path
  segment. Both sides must be the same owner/repo (case-insensitive).
- **Pinning**: both refs resolve to full 40-hex SHAs through the commit
  endpoint; an immutable SHA that resolves to another commit, or one ref text
  answering with two different commits in a run, aborts the comparison.
- **Cost control**: file selection is the union of both trees under the same
  caps as a single analysis (160 files, 256 KB/file, 6 MB total); blobs are
  deduplicated by SHA and reused. The UI shows API calls and downloads while a
  comparison runs. No background refresh or polling exists.
- **Data at rest**: cached comparison snapshots are graph JSON plus notes and
  coverage metadata (paths, edges, evidence lines) — never file source text and
  never credentials. User boundary rules are validated JSON stored under a
  repository-scoped `localStorage` key; nothing is uploaded.
- **No credentials in Compare**: the compare UI has no token field. An optional
  visitor token may still be supplied on the landing analysis form, where it
  remains in memory for the session only.
- **Rate limits** are surfaced as an explicit error card; partial comparison
  data is never fabricated. Downloaded repository content is still never
  executed or installed.

## M7 hardening

### Content-Security-Policy (shipped as a meta tag)

The built page carries a static CSP meta tag (`index.html`, kept in sync with
`src/security/csp.ts`):

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.github.com;
base-uri 'none'; form-action 'none'; object-src 'none'
```

- `style-src 'unsafe-inline'` is required, not a convenience: several components
  position graph chrome with React `style={{…}}` attributes. There is no inline
  `<style>` block and no inline script; the built HTML has one external module
  entry.
- `img-src data:` covers the inline SVG favicon. `connect-src` allows the GitHub
  REST API only (plus same-origin).
- `vite dev` needs an inline React-refresh preamble and a HMR websocket, which
  the production policy blocks. A serve-only Vite plugin removes the meta tag
  from the dev-transformed HTML; `npm run build` and `vite preview` keep it.
- `<meta name="referrer" content="no-referrer">` is always present.

### Banned API and key policy

`src/tests/security-scan.test.ts` scans every non-test `src/**/*.ts(x)` file
(comments stripped) and fails on `innerHTML`, `dangerouslySetInnerHTML`, `eval(`,
`new Function`, `document.write`, `window.open`, `target="_blank"` (no new tabs
are opened at all), raw `fetch(` outside `src/ingest/github.ts`, and
`XMLHttpRequest`/`WebSocket`. It also proves every persisted key is namespaced
under `changescope:` and that no raw `localStorage.setItem('…')` literal bypasses
the constants.

### Threat model

| Untrusted input | Example | Control | Test file |
|---|---|---|---|
| Repository source text | 1 MB lines, NUL/control chars, lone surrogates, deep nesting, JSX text and docstrings pretending to be imports | scanners are total and position-preserving; non-code text scrubbed; line numbers bounded by the real line count | `negative-scanners.test.ts` |
| Import specifiers | `../../etc/passwd`, `C:\`, `%2e%2e`, 100 KB names, `__proto__`, alias escape | resolution returns only files in the analyzed set or a typed non-target outcome with a reason | `negative-resolvers.test.ts` |
| API response bodies | unsafe/duplicate tree paths, invalid base64, HTML 200, empty 200, redirects, malformed rate-limit headers, 100k entries | typed `GitHubError`/`GitHubRateLimitError`, path allowlist, caps, URL origin fixed in code | `negative-github.test.ts` |
| Cached snapshots and local JSON | wrong schema, dangling edges, `__proto__` ids, 100k nodes, 5 MB text, BOM tsconfig, hostile boundary/ref cache | validate-or-drop with typed outcomes; no prototype mutation; quota refusal is non-fatal | `negative-json.test.ts` |
| Visitor token | token in URLs, logs, error messages, cached snapshots | header-only (`Authorization: Bearer …`), asserted on success and failure paths, no storage write | `token-handling.test.ts` |

Also covered: 50k-module chains and 100k-edge stars stay iterative
(`negative-graph.test.ts`), and CSP assertions plus the dev-only strip
(`security-scan.test.ts`).

### Explicitly NOT covered here

- **Dependency audit**: not run, because it needs a registry call. Owner-run
  command: `npm audit --omit=dev` (then `npm audit` for dev-only findings).
- **Hosting-level headers**: `frame-ancestors`, `Strict-Transport-Security` and
  `X-Content-Type-Options` cannot be set from a meta tag; a static host must add
  them. Only the meta CSP and referrer policy ship in `dist/`.
- **Supply chain / browser extensions**: no integrity checking of the served
  bundle, no protection against a compromised extension reading page state.
- **CSP reporting**: no `report-uri`/`report-to` endpoint exists (nothing would
  receive reports, and it would add a network destination).
- **Token in the running React app**: the token lives in the analysis-store
  closure only; the tests cover the ingest/revision-pair/cache paths, not a
  browser heap inspection.

## M8 export threat model

Reports are built from data the app already holds and downloaded as local
files. Nothing is uploaded; no format performs a network request (the CSP is
unchanged: `connect-src 'self' https://api.github.com`). Untrusted inputs —
file names, package names, specifiers, repository identity, refs — reach the
exports only as data.

| Untrusted input in exports | Control | Test file |
|---|---|---|
| Hostile names reaching HTML | one shared `escapeHtml` for every dynamic string; no dynamic attribute values are ever emitted; no `<script>`, no event-handler attributes, no links, no `javascript:`; zero network requests by construction | `reportSerializers.test.ts`, `e2e-m8.mjs` (standalone `file://` open with zero script elements, canary stays unset) |
| Names that look like spreadsheet formulas | every CSV cell beginning with `=`, `+`, `-`, `@`, tab or CR is prefixed with a single quote before RFC 4180 quoting; quoting/escaping of commas, quotes and newlines verified by a parser written in the test | `reportSerializers.test.ts`, `e2e-m8.mjs` (CSV neutralisation in the browser) |
| Hostile names in JSON | plain `JSON.stringify` output — hostile strings stay JSON-escaped text, never interpreted | `reportSerializers.test.ts` |
| Export file names | sanitised slug: control characters removed, path separators and non-`[A-Za-z0-9._-]` become dashes, capped at 80 characters, empty-stem fallback | `reportExport.test.ts` |
| Download mechanism | `Blob` + object URL + temporary anchor with `download`, URL revoked afterwards; quota or Blob failures surface as a calm status line, never a crash | `e2e-m8.mjs` (simulated Blob failure flow) |

Additional properties asserted by tests and the browser E2E: the exported
HTML contains a visible provenance block and no external URLs; JSON round
trips to the exact report document; every number is re-derived independently
from graph fixtures in tests; print styling exists only as CSS (`@page`,
no-break rows) with no scripts involved. The print path downloads the HTML
report rather than opening a tab — the app never opens new tabs or windows
(banned API scan), and the CSP is not relaxed for exports.

## Local intake

The page enumerates browser-selected entries only. The app does not traverse
the OS, extract to disk, execute code or persist local graphs. Folder APIs
expose browser-provided Files and do not reliably expose filesystem link
metadata. Select a trusted directory boundary. The app never resolves a link.
Review selected roots and exports. Filename filtering cannot discover secrets
embedded in ordinary source code.

ZIP support is deliberately narrow. Single-disk ZIP32, stored or raw DEFLATE,
known sizes, plain ASCII or flagged UTF-8 names, optional timestamp and UID/GID
metadata. No descriptors, encryption, ZIP64, links, special types, conflicting
headers, overlaps, path overrides, traversal, ambiguous paths, case-folded
duplicates or nested archive extensions. Nested content is never unpacked.
Only selected sources and root manifests are inflated. A terminable worker
counts output and checks exact length and CRC for those entries. Skipped payloads
are never inflated or integrity checked. A 16 MiB archive ceiling and 12,000
entry cap precede selection. Invalid text and binary controls are skipped.
VCS, dependency, virtual environment, output and common credential names are
filtered before reading, including protected wrapper directories. See
src/ingest/local/read.ts for the exact patterns. The same-origin worker runs
under the existing production policy.
