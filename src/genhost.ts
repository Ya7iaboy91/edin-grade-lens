// The course outline generator, mounted into this page instead of an iframe.
//
// The page the lens already ships at /generator/index.html stays the one source of the
// generator's markup, styles and logic. It is fetched once, then its style block and its
// layout go into a shadow root on the host element: that is what the iframe was giving us,
// the generator's CSS cannot reach the dashboard and the dashboard's CSS cannot reach the
// generator. Its three script blocks then run once against that shadow root, with every
// document lookup pointed at the shadow root, so the generator only ever sees its own tree
// and its delegated clicks and keys never fire for the dashboard.
//
// The rail is not in here. The app shell draws the rail once and the generator's buttons in
// it call the generator through the handle this returns, so the rail is never rebuilt when
// you move between the dashboard and the generator.

export type GenStatus = { dots: string[]; saved: string; msg: string; msgKind: string }
export type GenHandle = { click: (id: string) => void; destroy: () => void }

let page: Promise<Document> | null = null

function pageDoc(): Promise<Document> {
  if (!page) {
    const base = location.origin + location.pathname.replace(/[^/]*$/, '')
    page = fetch(new URL('generator/index.html', base).href)
      .then(r => { if (!r.ok) throw new Error('the generator page returned ' + r.status); return r.text() })
      .then(t => new DOMParser().parseFromString(t, 'text/html'))
      .catch((e: Error) => { page = null; throw e })
  }
  return page
}

// Every lookup the generator makes is inside its own tree, never the dashboard's.
const SCOPED: [RegExp, string][] = [
  [/document\.getElementById\(/g, 'ROOT.getElementById('],
  [/document\.addEventListener\(/g, 'ROOT.addEventListener('],
  [/document\.querySelectorAll\(/g, 'ROOT.querySelectorAll('],
  [/document\.querySelector\(/g, 'ROOT.querySelector('],
]

// The page's own body rules become :host rules, and the generator's rail stays in the tree
// but hidden: the app shell's rail is the one people see, and the hidden one keeps the
// generator's buttons and status elements addressable by the ids its own code uses.
const EMBED_CSS = `
:host{display:block;min-height:100vh}
.sidebar{display:none!important}
.layout{min-height:100vh}
`

export async function mountGenerator(host: HTMLElement, onStatus: (s: GenStatus) => void): Promise<GenHandle> {
  const doc = await pageDoc()
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  shadow.replaceChildren()

  const css = (doc.querySelector('style')?.textContent ?? '')
    .replace(/html\s*,\s*body\s*\{/g, ':host{')
    .replace(/(^|\})\s*body\s*\{/g, '$1:host{')
    .replace(/(^|\})\s*:root\s*\{/g, '$1:host{')
  const style = document.createElement('style')
  style.textContent = css + EMBED_CSS
  shadow.append(style)

  const layout = doc.body.querySelector('.layout')
  if (!layout) throw new Error('the generator page has no layout')
  shadow.append(document.importNode(layout, true))

  const code = Array.from(doc.body.querySelectorAll('script')).map(s => s.textContent ?? '').join('\n;\n')
  if (!code.trim()) throw new Error('the generator page has no script')
  const scoped = SCOPED.reduce((t, [re, to]) => t.replace(re, to), code)
  // one function body, so the pdf library and the page logic share a scope
  new Function('ROOT', scoped)(shadow)

  let queued = false
  const read = () => {
    queued = false
    const msg = shadow.getElementById('msg')
    onStatus({
      dots: Array.from(shadow.querySelectorAll('#progress .pdot')).map(d => d.className.replace(/\bpdot\b/g, '').trim()),
      saved: shadow.getElementById('saveState')?.textContent ?? '',
      msg: msg?.textContent ?? '',
      msgKind: (msg?.className ?? '').replace(/\bmsg\b/g, '').trim(),
    })
  }
  const mo = new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(read) } })
  mo.observe(shadow, { subtree: true, childList: true, characterData: true, attributes: true })
  read()

  return {
    click: (id: string) => (shadow.getElementById(id) as HTMLElement | null)?.click(),
    destroy: () => { mo.disconnect(); shadow.replaceChildren() },
  }
}
