/**
 * Content-Security-Policy for the built site (M7 hardening).
 *
 * The policy lives here so the build, the dev-only relaxation and the security
 * test all read the same string. It is injected statically in index.html, so
 * `dist` is protected without a server header and `vite preview` applies it.
 *
 * Notes on the directives:
 *   - `style-src 'unsafe-inline'` is required: several components position
 *     graph chrome with React `style={{…}}` attributes, which are inline styles.
 *     There is no inline <style> block and no inline script.
 *   - `img-src data:` is for the inline SVG favicon.
 *   - `connect-src` allows same-origin requests plus the GitHub REST API only.
 *   - `frame-ancestors` cannot be set from a meta tag; a host that cares must
 *     send that header (documented in docs/SECURITY.md).
 */

export const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://api.github.com",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ')

export const CSP_META_TAG = `<meta http-equiv="Content-Security-Policy" content="${CSP_POLICY}" />`

/**
 * Dev-only relaxation: Vite's React plugin injects an inline module preamble
 * and the HMR client needs a websocket, both of which the production policy
 * blocks. The dev server strips the meta tag; `npm run build` keeps it.
 */
export function stripCspForDev(html: string): string {
  // The tag is written across several lines in index.html, so whitespace
  // between attributes is part of the shape that must match.
  return html.replace(/\s*<meta\s+http-equiv="Content-Security-Policy"[^>]*\/?>/i, '')
}
