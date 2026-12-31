import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { localWriter } from './scripts/writer.mjs'

// Vercel Web Analytics. The insights script is served by Vercel for this project, so it goes into the
// build Vercel makes and stays out of the copy published to GitHub Pages, where the path does not exist.
function vercelAnalytics() {
  return {
    name: 'vercel-analytics',
    apply: 'build' as const,
    transformIndexHtml(html: string) {
      if (!process.env.VERCEL) return html
      return html.replace('</head>', '  <script defer src="/_vercel/insights/script.js"></script>\n</head>')
    },
  }
}

export default defineConfig({
  plugins: [react(), localWriter(), vercelAnalytics()],
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
})
