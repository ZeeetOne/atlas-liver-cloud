import { createReadStream, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'

const DEV_DATA_DIR = path.resolve(__dirname, 'dev-data')

/** Dev-server only: serves ./dev-data/<name> at /dev-data/<name>. Never part of the build output. */
function devData(): Plugin {
  return {
    name: 'dev-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/dev-data', (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\//, ''))
        if (!name || name !== path.basename(name) || name.includes('..')) return next()
        const file = path.join(DEV_DATA_DIR, name)
        if (!existsSync(file) || !statSync(file).isFile()) return next()
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader('Content-Length', statSync(file).size)
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), devData()],
  build: {
    // NiiVue is lazy-loaded (Viewer chunk); its size is expected.
    chunkSizeWarningLimit: 1000,
  },
  server: {
    proxy: { '/api': 'http://localhost:8080' },
  },
  test: {
    environment: 'jsdom',
  },
})
