// Cairo is served from the repo with font-display:swap, so the first paint uses a system font and the
// page re-lays out when Cairo lands. A fallback face carrying Cairo's own measurements is what stops
// that jump, and it only works if every stack that names Cairo names the fallback right after it.
// Run with `npm run check:fonts`.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { check, eq, ok, done, ROOT } from './lib/testkit.mjs'

const dir = join(ROOT, 'src')
const css = readdirSync(dir).filter(f => f.endsWith('.css')).map(f => ({ f, text: readFileSync(join(dir, f), 'utf8') }))
const all = css.map(c => c.text).join('\n')
const faces = [...all.matchAll(/@font-face\{[^}]*\}/g)].map(m => m[0])

const cairo = faces.filter(f => /font-family:'Cairo'/.test(f))
const fallback = faces.filter(f => /font-family:'Cairo Fallback'/.test(f))

await check('Cairo is served with font-display:swap, so a fallback face is needed', async () => {
  ok(cairo.length >= 3, 'no Cairo faces found')
  for (const f of cairo) ok(/font-display:swap/.test(f), 'a Cairo face without font-display:swap: ' + f.slice(0, 80))
})

await check('a fallback face exists for every weight Cairo is served at', async () => {
  const weights = [...new Set(cairo.map(f => /font-weight:(\d+)/.exec(f)?.[1]).filter(Boolean))]
  ok(weights.length > 0, 'no weights on the Cairo faces')
  eq([...new Set(fallback.map(f => /font-weight:(\d+)/.exec(f)?.[1]))].sort(), weights.sort(), 'the fallback weights')
})

await check('the fallback carries all four metric overrides and nothing to download', async () => {
  for (const f of fallback) {
    for (const prop of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override']) {
      ok(new RegExp(prop + ':[0-9.]+%').test(f), `a fallback face without ${prop}: ` + f.slice(0, 90))
    }
    ok(/src:local\(/.test(f), 'a fallback face that downloads a font instead of using one on the machine')
    ok(!/url\(/.test(f), 'a fallback face with a url() source: ' + f.slice(0, 90))
    ok(/font-display:swap/.test(f), 'a fallback face without font-display:swap')
  }
})

await check('every stack that names Cairo names the fallback right after it', async () => {
  // the @font-face blocks name Cairo to define it; only the stacks that use it are the subject here
  const noFaces = all.replace(/@font-face\{[^}]*\}/g, '')
  const stacks = [...noFaces.matchAll(/font-family:[^;}]*/g)].map(m => m[0]).filter(s => /'Cairo'/.test(s))
  ok(stacks.length > 0, 'no stack uses Cairo at all')
  for (const s of stacks) ok(/'Cairo','Cairo Fallback'/.test(s), 'a stack without the fallback beside Cairo: ' + s)
})

done('the fonts')
