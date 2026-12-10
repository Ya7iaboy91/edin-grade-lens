// Light motion helpers. Everything here is skipped when the visitor prefers reduced motion.
export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Count-up: numbers in KPI tiles and item stat tiles run from 0 to their value once, when they first show up.
export function initMotion() {
  if (reduced()) return
  const done = new WeakSet<Element>()
  const SEL = '.kpi b, .stat b'
  const animate = (el: Element) => {
    if (done.has(el)) return
    const tn = Array.from(el.childNodes).find(n => n.nodeType === 3 && /\d/.test(n.nodeValue || '')) as Text | undefined
    if (!tn) return
    const txt = tn.nodeValue || ''
    const m = txt.match(/^([^\dA-Za-z-]*)(-?\d[\d,]*\.?\d*)([\s\S]*)$/)
    if (!m) return
    const num = parseFloat(m[2].replace(/,/g, ''))
    if (!isFinite(num) || num === 0) return
    done.add(el)
    const dec = (m[2].split('.')[1] || '').length, comma = m[2].includes(',')
    const fmt = (v: number) => comma ? v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec)
    const t0 = performance.now(), D = 650; let last = ''
    const step = (t: number) => {
      if (!tn.isConnected) return
      if (last && tn.nodeValue !== last) return // React changed the text meanwhile: leave it alone
      const p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 3)
      last = p >= 1 ? txt : m[1] + fmt(num * e) + m[3]
      tn.nodeValue = last
      if (p < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  const scan = (n: Node) => {
    const el = n.nodeType === 1 ? (n as Element) : n.parentElement
    if (!el) return
    if (el.matches?.(SEL)) animate(el)
    el.querySelectorAll?.(SEL).forEach(animate)
    const up = el.closest?.(SEL); if (up) animate(up)
  }
  new MutationObserver(ms => { for (const m of ms) { if (m.type === 'characterData') scan(m.target); else m.addedNodes.forEach(scan) } })
    .observe(document.body, { childList: true, subtree: true, characterData: true })
}
