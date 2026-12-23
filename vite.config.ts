import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { createListenerCounter } from './server/listeners.ts'

/** Runs the listener counter inside the development server, so two tabs are enough to see it work. */
const listeners = (): Plugin => ({
  name: 'crypto-fm:listeners',
  configureServer(server) {
    server.middlewares.use('/listeners', createListenerCounter())
  },
})

// https://vite.dev/config/
export default defineConfig({
  // Relative asset URLs, so the build works from any path (e.g. a GitHub Pages project site).
  base: './',
  plugins: [react(), tailwindcss(), listeners()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['{src,server}/**/*.test.{ts,tsx}'],
  },
})
