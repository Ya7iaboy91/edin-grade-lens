// Digit roll for totals.
//
// When a number in a KPI or stat tile changes, its digits roll to the new value
// and settle one after another, 100ms apart, instead of swapping in one frame.
// The number is wrapped in a clipped column per digit; each column is two
// cycles of 0-9 so a digit can always roll forward to its new value.
//
// The original text node is kept, hidden, inside the wrapper: React still holds
// that node, so when it writes a new value the change lands in the DOM and the
// digits roll to it instead of the number disappearing behind our markup.

const SEL = '.kpi b, .stat b, .cstats b'
const STEP = 100 // ms between one digit settling and the next
const DUR = 460 // ms for a single digit to roll

export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

type Parsed = { pre: string; num: string; post: string; neg: boolean; int: string; dec: string }
const parse = (txt: string): Parsed | null => {
  const m = txt.match(/^([^\dA-Za-z-]*)(-?\d[\d,]*\.?\d*)([\s\S]*)$/)
  if (!m) return null
  const raw = m[2].replace(/,/g, '')
  const neg = raw.startsWith('-')
  const body = neg ? raw.slice(1) : raw
  const [int, dec = ''] = body.split('.')
  if (!int) return null
  return { pre: m[1], num: m[2], post: m[3], neg, int, dec }
}

type Wrap = { roll: HTMLElement; ghost: Text; digits: HTMLElement; last: string }
const wraps = new WeakMap<HTMLElement, Wrap>()
const ours = new WeakSet<Text>()
let writing = false

const cell = (): HTMLElement => {
  const dg = document.createElement('span')
  dg.className = 'dg'
  const dc = document.createElement('span')
  dc.className = 'dc'
  for (let i = 0; i < 20; i++) {
    const d = document.createElement('span')
    d.className = 'dd'
    d.textContent = String(i % 10)
    dc.appendChild(d)
  }
  dg.appendChild(dc)
  return dg
}
const at = (dg: HTMLElement, index: number) => {
  const dc = dg.firstElementChild as HTMLElement
  dc.style.transition = 'none'
  dc.style.transform = `translateY(${-index}em)`
}
const rollTo = (dg: HTMLElement, index: number, delay: number, animate: boolean) => {
  const dc = dg.firstElementChild as HTMLElement
  if (!animate || reduced()) { at(dg, index); return }
  dc.style.transition = `transform ${DUR}ms cubic-bezier(.22,.75,.2,1) ${delay}ms`
  dc.style.transform = `translateY(${-index}em)`
}

// digits of the previous value, right-aligned per part, so 9 -> 10 keeps its units digit still
const prevDigits = (w: Wrap) => {
  const p = parse(w.last)
  return p ? { int: p.int.split(''), dec: p.dec.split('').filter(Boolean) } : { int: [] as string[], dec: [] as string[] }
}

function render(w: Wrap, next: Parsed) {
  const before = prevDigits(w)
  const ints = next.int.split('')
  const decs = next.dec.split('').filter(Boolean)
  const out = document.createElement('span')
  out.className = 'digits'
  if (next.neg) { const s = document.createElement('span'); s.className = 'sign'; s.textContent = '-'; out.appendChild(s) }
  if (next.pre) { const s = document.createElement('span'); s.className = 'affix'; s.textContent = next.pre; out.appendChild(s) }
  const cells: { el: HTMLElement; from: number; to: number; order: number }[] = []
  ints.forEach((ch, i) => {
    const fromRight = ints.length - 1 - i
    const old = before.int[before.int.length - 1 - fromRight]
    const el = cell()
    const from = old === undefined ? 0 : Number(old)
    const to = Number(ch)
    cells.push({ el, from, to, order: i })
    out.appendChild(el)
  })
  if (decs.length) {
    const dot = document.createElement('span'); dot.className = 'affix'; dot.textContent = '.'
    out.appendChild(dot)
    decs.forEach((ch, i) => {
      const old = before.dec[i]
      const el = cell()
      const from = old === undefined ? 0 : Number(old)
      cells.push({ el, from, to: Number(ch), order: ints.length + 1 + i })
      out.appendChild(el)
    })
  }
  if (next.post) { const s = document.createElement('span'); s.className = 'affix'; s.textContent = next.post; out.appendChild(s) }

  // place every column at its start, then move to the target on the next frame
  cells.forEach(c => at(c.el, c.from))
  writing = true
  w.digits.replaceWith(out)
  w.digits = out
  writing = false
  requestAnimationFrame(() => {
    cells.forEach(c => {
      const delta = (c.to - c.from + 10) % 10
      rollTo(c.el, c.from + delta, c.order * STEP, delta !== 0)
    })
  })
  w.last = next.num
}

function setup(el: HTMLElement) {
  if (wraps.has(el) || el.dataset.roll === '1') return
  const node = el.firstChild as Text | null
  if (!node || node.nodeType !== 3 || el.childNodes.length !== 1) return // element children (an input, a span) are left alone
  const txt = node.nodeValue || ''
  const p = parse(txt)
  if (!p) return
  const roll = document.createElement('span')
  roll.className = 'roll'
  const ghost = document.createElement('span')
  ghost.className = 'ghost'
  const digits = document.createElement('span')
  digits.className = 'digits'
  ghost.appendChild(node as Text) // the same text node React holds, now hidden
  roll.appendChild(ghost)
  roll.appendChild(digits)
  writing = true
  el.replaceChildren(roll)
  el.dataset.roll = '1'
  writing = false
  ours.add(node)
  const w: Wrap = { roll, ghost: node as Text, digits, last: '' }
  wraps.set(el, w)
  render(w, p) // first appearance: every digit rolls up from 0
}

function rescan(root: Node) {
  if (root.nodeType === 1) {
    const el = root as Element
    if (el.matches(SEL)) setup(el as HTMLElement)
    el.querySelectorAll(SEL).forEach(x => setup(x as HTMLElement))
  }
}

export function initDigits() {
  const all = document.querySelectorAll(SEL)
  all.forEach(el => setup(el as HTMLElement))
  new MutationObserver(ms => {
    if (writing) return
    for (const m of ms) {
      if (m.type === 'characterData') {
        const t = m.target as Text
        if (!ours.has(t)) continue
        const el = t.parentElement?.closest(SEL) as HTMLElement | null
        if (!el) continue
        const w = wraps.get(el)
        const p = parse(t.nodeValue || '')
        if (!w || !p || p.num === w.last) continue
        render(w, p)
      } else {
        m.addedNodes.forEach(n => { if (n.nodeType === 1) rescan(n) })
      }
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true })
}
