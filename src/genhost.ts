// The course outline generator as a screen inside this app.
//
// Its markup, styles and code are built into the app bundle by generator/embed.mjs, so the
// content column paints in the same frame as the rail: nothing is fetched and nothing is
// empty while it loads. The generator's styles and markup live in a shadow root on the host
// element, which is what an iframe was giving us: its CSS cannot reach the dashboard and the
// dashboard's CSS cannot reach it. Its code looks up its own tree, never the document.
//
// The rail is not in here. The app shell draws the rail once and the generator's buttons in
// it call the generator through the handle this returns, so the rail is never rebuilt when
// you move between the dashboard and the generator.
//
// The PDF library is the one thing kept out of the bundle: it is 3 MB and only Generate PDF
// needs it, so it is fetched the first time that button is pressed.

import genCss from './gen/page.css?inline'
import genHtml from './gen/page.html?raw'
import { mountGen } from './gen/page.js'

export type GenStatus = {
  dots: string[]
  saved: string
  msg: string
  msgKind: string
  pdf: 'idle' | 'loading' | 'ready'
}
export type GenHandle = { click: (id: string) => void; destroy: () => void }

let emit: ((s: GenStatus) => void) | null = null
let status: GenStatus = { dots: [], saved: '', msg: '', msgKind: '', pdf: 'idle' }
const push = (patch: Partial<GenStatus>) => { status = { ...status, ...patch }; emit?.(status) }

let pdfLibs: Promise<void> | null = null

function ensurePdfLibs(): Promise<void> {
  const w = window as unknown as { pdfMake?: unknown }
  if (w.pdfMake) { push({ pdf: 'ready' }); return Promise.resolve() }
  if (!pdfLibs) {
    push({ pdf: 'loading' })
    pdfLibs = new Promise<void>((resolve, reject) => {
      const base = location.origin + location.pathname.replace(/[^/]*$/, '')
      const s = document.createElement('script')
      s.src = new URL('generator/pdf-libs.js', base).href
      s.onload = () => { push({ pdf: 'ready' }); resolve() }
      s.onerror = () => { pdfLibs = null; push({ pdf: 'idle' }); reject(new Error('the PDF library could not be loaded')) }
      document.head.append(s)
    })
  }
  return pdfLibs
}

export function mountGenerator(host: HTMLElement, onStatus: (s: GenStatus) => void): GenHandle {
  emit = onStatus
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  shadow.replaceChildren()

  const style = document.createElement('style')
  style.textContent = genCss
  shadow.append(style)

  const box = document.createElement('div')
  box.innerHTML = genHtml
  shadow.append(...Array.from(box.childNodes))

  const gen = mountGen(shadow, ensurePdfLibs)

  let queued = false
  const read = () => {
    queued = false
    const msg = shadow.getElementById('msg')
    push({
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
    click: (id: string) => gen.click(id),
    destroy: () => { mo.disconnect(); emit = null; shadow.replaceChildren() },
  }
}
