import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: 'dist-single',
    target: 'es2019',
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
  },
})
