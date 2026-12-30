// Is the address people are opening the build that was just made? A deploy that says it succeeded and
// a page that still serves last week's bundle look the same from the outside, so this reads the live
// page, takes the bundle name out of it, and compares that with the build on this machine.
//
//   npm run build && npm run check:deploy
//   npm run check:deploy -- --url https://ya1aboy91.github.io/edin-grade-lens/ --dist dist
//
// Exit codes: 0 the live page is this build, 1 it is not, 2 there is no build here to compare with.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const flag = (name, fallback) => { const at = args.indexOf('--' + name); return at >= 0 ? args[at + 1] : fallback }
const url = flag('url', 'https://ya7iaboy91.github.io/edin-grade-lens/')
const dist = flag('dist', 'dist')

const bundleOf = html => (html.match(/<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/) || [])[1] || ''

const localIndex = join(dist, 'index.html')
if (!existsSync(localIndex)) {
  console.log(`SKIP: no build at ${localIndex}. Run \`npm run build\` first.`)
  process.exit(2)
}
const localBundle = bundleOf(readFileSync(localIndex, 'utf8')).split('/').pop()
if (!localBundle) {
  console.log(`SKIP: ${localIndex} names no bundle.`)
  process.exit(2)
}

const get = async target => {
  const res = await fetch(target, { headers: { 'cache-control': 'no-cache' } })
  return { status: res.status, body: await res.text(), at: res.headers.get('date') || '' }
}

let bad = 0
const line = (okay, what, detail = '') => { console.log(`${okay ? 'ok  ' : 'FAIL'} ${what}${detail ? ': ' + detail : ''}`); if (!okay) bad++ }

console.log(`live  ${url}`)
console.log(`local ${localBundle}`)

let page
try { page = await get(url + (url.includes('?') ? '&' : '?') + 'cache=' + Date.now()) }
catch (e) { line(false, 'the address did not answer', e.message); process.exit(1) }
line(page.status === 200, 'the page answers 200', String(page.status))
const liveBundle = bundleOf(page.body).split('/').pop()
line(!!liveBundle, 'the page names its bundle', liveBundle || 'none')
line(liveBundle === localBundle, 'the live bundle is the one built here', liveBundle === localBundle ? liveBundle : `live ${liveBundle}, local ${localBundle}`)
line(/<div id="root"><\/div>/.test(page.body), 'the page still carries the app root')

if (liveBundle) {
  const liveUrl = new URL(page.body.match(/<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/)[1], url).href
  try {
    const bundle = await get(liveUrl)
    line(bundle.status === 200 && bundle.body.length > 1000, 'the bundle downloads', `${bundle.status}, ${bundle.body.length} bytes`)
  } catch (e) { line(false, 'the bundle did not download', e.message) }
}

if (bad) {
  console.log(`\n${bad} check(s) failed: the live page is not this build.`)
  process.exit(1)
}
console.log('\nthe live page is this build. Give it ten minutes of watching before calling it done.')
