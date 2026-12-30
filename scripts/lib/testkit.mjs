// The small harness the check scripts share: a check counter, the fixture, a seeded random number
// generator so a failing case can be replayed, and the browser storage the app expects before it is
// imported. No test framework, no dependency: `node --experimental-strip-types --import
// ./scripts/lib/register.mjs <script>`.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(here, '..', '..')
export const FIXTURE = join(ROOT, 'tests', 'fixtures', 'STAT2240_Fall2026_grades_rebuild_REDACTED.csv')

let failures = 0
let passed = 0

export async function check(label, fn) {
  try { await fn(); passed++; console.log('ok   ' + label) }
  catch (e) { failures++; console.log('FAIL ' + label + ' :: ' + e.message) }
}

export function eq(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
}

export function ok(cond, what) { if (!cond) throw new Error(what) }

export function near(got, want, tol, what) {
  if (typeof got !== 'number' || Math.abs(got - want) > tol) throw new Error(`${what}: got ${got}, wanted ${want} +-${tol}`)
}

export function throws(fn, re, what) {
  try { fn() } catch (e) { if (re.test(e.message)) return; throw new Error(`${what}: wrong error: ${e.message}`) }
  throw new Error(`${what}: it did not fail`)
}

export function done(title) {
  console.log(`\n${title}: ${passed} check(s) passed, ${failures} failed`)
  process.exit(failures ? 1 : 0)
}

// mulberry32: same seed, same gradebooks, so a failure names a case that can be replayed
export function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle(list, rand) {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]] }
  return out
}

// The app reads localStorage at import and keeps its rules there. In a check there is no browser, so
// it gets one: a Map that answers like the real thing.
export function memoryStorage(seed = {}) {
  const store = new Map(Object.entries(seed))
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: k => { store.delete(k) },
    key: i => [...store.keys()][i] ?? null,
    get length() { return store.size },
    clear: () => store.clear(),
    _dump: () => Object.fromEntries(store),
  }
}

// Import the app's data layer the way the build sees it. `fresh` gives the module its own empty
// storage, which is how a second machine (or a reload) is simulated.
export async function loadApi(tag = '1', { fresh = false } = {}) {
  if (fresh || !globalThis.localStorage) globalThis.localStorage = memoryStorage()
  if (!globalThis.location) globalThis.location = { reload() {} }
  // the app announces a data change on window; a check has no window, so it gets an EventTarget
  if (!globalThis.window) globalThis.window = new EventTarget()
  const url = new URL('../../src/api.ts', import.meta.url).href + '?check=' + tag
  const mod = await import(url)
  return mod.api
}

// The grade file the repo ships: a D2L export with 17 students and 13 items.
export function fixture() {
  const text = readFileSync(FIXTURE, 'utf8')
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '')
  return { text, head: lines[0], rows: lines.slice(1) }
}

// Which header cell holds each item's marks, so a generated file can put a score in the right column.
export function gradeCols(head, items) {
  const cells = head.split(',')
  return items.map(it => {
    const at = cells.findIndex(h => h.startsWith(it.name + ' Points Grade'))
    if (at < 0) throw new Error('no column for ' + it.name)
    return at
  })
}
