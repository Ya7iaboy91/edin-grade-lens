import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// This app has no database: ./supa is always the database-free module, so the bundle carries no
// client, no project URL and no key, and nothing here can reach the real project.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [{ find: /^\.\/supa$/, replacement: fileURLToPath(new URL('./src/supa.sample.ts', import.meta.url)) }],
  },
})
