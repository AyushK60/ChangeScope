import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Relative asset URLs so dist/ works from any static host root, including a
  // GitHub Pages project site (https://owner.github.io/repo/). Routing is
  // hash-based, so no server rewrites are needed anywhere.
  base: './',
})
