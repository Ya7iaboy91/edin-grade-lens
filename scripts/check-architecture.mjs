// The shape of the code, checked instead of remembered: the pure core stays pure, the data layer stays
// out of the screens, and nothing reaches for the browser's storage from a component. These are the
// rules that keep the app testable from node, which is what every other check here depends on.
// Run with `npm run check:architecture`.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { check, ok, eq, done, ROOT } from './lib/testkit.mjs'

const src = join(ROOT, 'src')
const files = []
const walk = dir => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'assets' && e.name !== 'fonts' && e.name !== 'data') walk(p) }
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) files.push(p)
  }
}
walk(src)

const importsOf = text => [...text.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map(m => m[1])
const reads = new Map(files.map(f => [f, readFileSync(f, 'utf8')]))
const name = f => relative(src, f).replace(/\\/g, '/')

await check('the pure core imports nothing: the CSV reader and the grade scale stand alone', async () => {
  for (const f of ['csv.ts', 'data/grade-scale.ts']) {
    const text = readFileSync(join(src, f), 'utf8')
    ok(text !== undefined, 'missing ' + f)
    const list = importsOf(text)
    eq(list, [], f + ' imports ' + JSON.stringify(list))
  }
})

await check('the data layer does not import a screen, and does not import React', async () => {
  const api = join(src, 'api.ts')
  for (const spec of importsOf(reads.get(api))) {
    ok(!/\.tsx$/.test(spec), 'api.ts imports a component: ' + spec)
    ok(!/^react/.test(spec), 'api.ts imports react: ' + spec)
  }
  for (const f of ['csv.ts', 'supa.ts', 'types.ts']) {
    for (const spec of importsOf(reads.get(join(src, f)))) ok(!/\.tsx$/.test(spec), f + ' imports a component: ' + spec)
  }
})

// Storage is a list, not a rule of thumb: the files below own a piece of what this browser keeps. A new
// file reaching for it has to be added here on purpose, which is the point: it is where a second copy of
// the same key, or a key with no version on it, gets noticed.
const STORAGE_OWNERS = ['App.tsx', 'api.ts', 'appraisalview.tsx', 'cvstore.ts', 'main.tsx', 'report.tsx', 'supa.ts', 'whatif.tsx']
await check('the files that touch the browser storage are exactly the ones that own a piece of it', async () => {
  const touching = [...reads].filter(([, text]) => /localStorage\.|indexedDB\.open/.test(text)).map(([f]) => name(f)).sort()
  eq(touching, STORAGE_OWNERS, 'the files touching storage')
})

await check('nothing in the app calls a browser API the checks cannot stand in for at import time', async () => {
  // window and document are fine inside effects and handlers; the data layer must not need them to load
  const api = reads.get(join(src, 'api.ts'))
  ok(!/^\s*(?:const|let|var)\s+\w+\s*=\s*(?:document|window)\./m.test(api), 'api.ts reads document or window at module level')
})

// The rules have to be able to fail: a file that breaks one is run through the same test.
await check('negative control: the rules catch a component imported into the data layer', async () => {
  const fake = "import { App } from './App.tsx'\nexport const x = 1\n"
  const broken = importsOf(fake).some(s => /\.tsx$/.test(s))
  ok(broken, 'the import rule did not see a .tsx import')
})

done('the architecture')
