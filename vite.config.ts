import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { localWriter } from './scripts/writer.mjs'
export default defineConfig({ plugins: [react(), localWriter()] })
