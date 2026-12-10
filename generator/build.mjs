// Builds the self-contained generator page into public/generator/index.html.
// Replicates the original build.ps1: inlines pdfmake, fonts and base64 images into src/app.html.
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
const root = dirname(fileURLToPath(import.meta.url))
const out = join(root, '..', 'public', 'generator')
const pdf = readFileSync(join(root, 'lib', 'pdfmake.min.js'), 'utf8')
const vfs = readFileSync(join(root, 'lib', 'vfs_fonts.js'), 'utf8')
const logo = readFileSync(join(root, 'assets', 'logo.jpg')).toString('base64')
const cover = readFileSync(join(root, 'assets', 'cover_small.jpg')).toString('base64')
let html = readFileSync(join(root, 'src', 'app.html'), 'utf8')
html = html.replace('__PDFMAKE_JS__', () => pdf).replace('__VFS_JS__', () => vfs)
  .replace('__LOGO_B64__', logo).replace('__COVER_B64__', cover)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'index.html'), html)
console.log('built public/generator/index.html', html.length, 'bytes')
