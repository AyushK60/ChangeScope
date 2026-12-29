import { type Plugin } from 'vite'
import { defineConfig as defineTestConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { stripCspForDev } from './src/security/csp'

/**
 * The production CSP is a static meta tag in index.html. Vite's dev server
 * injects an inline React-refresh preamble and uses a websocket for HMR, both
 * blocked by `script-src 'self'`; relaxing the shipped policy for dev would
 * defeat it. Instead the meta tag is removed from the HTML the dev server
 * transforms only — `npm run build` and `vite preview` keep the strict policy.
 */
function devCspRelaxation(): Plugin {
  return {
    name: 'changescope-dev-csp-relaxation',
    apply: 'serve',
    transformIndexHtml(html) {
      return stripCspForDev(html)
    },
  }
}

// https://vite.dev/config/
export default defineTestConfig({
  plugins: [react(), devCspRelaxation()],
  // Relative asset URLs so dist/ works from any static host root, including a
  // GitHub Pages project site (https://owner.github.io/repo/). Routing is
  // hash-based, so no server rewrites are needed anywhere.
  base: './',
  test: {
    // Only suite files directly in this directory. Imported helpers and
    // fixtures remain available without collecting nested source trees.
    include: ['src/tests/*.test.{ts,mjs}'],
    // Avoid CPU contention between the bounded scanner and large graph tests.
    maxWorkers: 2,
    minWorkers: 1,
  },
})
