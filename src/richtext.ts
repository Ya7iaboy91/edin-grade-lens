// Turning what a teacher types in the appraisal page into the form's own runs. The box is a plain
// contenteditable, so this reads what a browser produces: tags (<b>, <i>, <u>, <s>, <font>, <a>,
// <h2>, <ul>, <ol>) and the inline styles the toolbar sets on spans. Everything the toolbar offers
// has to survive into the Word file, so anything it can set is read here.
export type Run = {
  text: string
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  size: number // points
  color: string | null
  highlight: string | null
  family: string | null
}

export type Para = {
  runs: Run[]
  align: 'left' | 'center' | 'right' | 'justify' | null
  list: 'ul' | 'ol' | null
  level: number
  heading: 1 | 2 | 3 | null
  line: number | null // line height as a multiple of single spacing
}

// the form's body text is 12pt; a size the teacher picks is kept as a multiple of that
export const BASE_SIZE = 12
const SIZE_FROM_TAG: Record<string, number> = { '1': 8, '2': 10, '3': 12, '4': 14, '5': 18, '6': 24, '7': 36 }
const HEAD_SIZE: Record<number, number> = { 1: 16, 2: 14, 3: 12.5 }

const clean = (s: string) => s.replace(/\u00a0/g, ' ')

type Fmt = Omit<Run, 'text'>

const base = (): Fmt => ({ bold: false, italic: false, underline: false, strike: false, size: BASE_SIZE, color: null, highlight: null, family: null })

export function htmlToParagraphs(html: string): Para[] {
  const doc = new DOMParser().parseFromString('<div id="r">' + html + '</div>', 'text/html')
  const root = doc.getElementById('r')
  if (!root) return []
  const out: Para[] = []
  let line: Run[] = []
  let block: Para = { runs: [], align: null, list: null, level: 0, heading: null, line: null }

  const flush = () => {
    // trim the edges of a line but keep its inner spacing
    while (line.length && !line[0].text.trim()) line.shift()
    while (line.length && !line[line.length - 1].text.trim()) line.pop()
    if (line.length) out.push({ ...block, runs: line })
    line = []
    block = { runs: [], align: null, list: null, level: 0, heading: null, line: null }
  }

  const blockOf = (el: HTMLElement, tag: string) => {
    const style = el.style
    const align = style.textAlign || el.getAttribute('align') || ''
    if (/center/.test(align)) block.align = 'center'
    else if (/right/.test(align)) block.align = 'right'
    else if (/justify/.test(align)) block.align = 'justify'
    else if (/left/.test(align)) block.align = 'left'
    if (/^h[123]$/.test(tag)) block.heading = Number(tag[1]) as 1 | 2 | 3
    const qa = /ql-align-(left|center|right|justify)/.exec(el.className)
    if (qa) block.align = qa[1] as 'left' | 'center' | 'right' | 'justify'
    const qi = /ql-indent-(\d+)/.exec(el.className)
    if (qi) block.level = Number(qi[1])
    const li = el.closest('li')
    if (li) {
      const kind = li.getAttribute('data-list')
      const listEl = li.parentElement
      block.list = kind === 'ordered' ? 'ol' : kind === 'bullet' ? 'ul' : listEl && listEl.tagName.toLowerCase() === 'ol' ? 'ol' : 'ul'
      // nesting depth: how many list elements sit above this item
      let depth = 0
      let p: HTMLElement | null = listEl as HTMLElement | null
      while (p) { if (/^(ul|ol)$/i.test(p.tagName)) depth++; p = p.parentElement }
      block.level = Math.max(0, depth - 1)
    }
    const indent = parseFloat(style.marginLeft || style.paddingLeft || '0')
    if (indent > 0 && !block.list) block.level = Math.max(0, Math.round(indent / 40))
    if (style.lineHeight && style.lineHeight !== 'normal') {
      const v = parseFloat(style.lineHeight)
      if (Number.isFinite(v)) block.line = v > 4 ? Math.round((v / 16) * 10) / 10 : v
    }
  }

  const walk = (node: Node, fmt: Fmt) => {
    if (node.nodeType === 3) {
      const text = clean(node.textContent ?? '')
      if (text) line.push({ text, ...fmt })
      return
    }
    if (node.nodeType !== 1) return
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()
    if (tag === 'br') { line.push({ text: '\n', ...fmt }); return }
    const isBlock = ['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre'].includes(tag)
    if (isBlock) {
      if (line.length) flush()
      blockOf(el, tag)
    }
    const next: Fmt = { ...fmt }
    if (tag === 'b' || tag === 'strong') next.bold = true
    if (tag === 'i' || tag === 'em') next.italic = true
    if (tag === 'u' || tag === 'ins') next.underline = true
    if (tag === 's' || tag === 'strike' || tag === 'del') next.strike = true
    if (tag === 'a') { next.underline = true; next.color = '#1155CC' }
    if (tag === 'font') {
      const size = el.getAttribute('size')
      if (size && SIZE_FROM_TAG[size]) next.size = SIZE_FROM_TAG[size]
      const color = el.getAttribute('color')
      if (color) next.color = color
      const face = el.getAttribute('face')
      if (face) next.family = face
    }
    if (/^h[123]$/.test(tag)) { next.bold = true; next.size = HEAD_SIZE[Number(tag[1])] ?? BASE_SIZE }
    const style = el.style
    if (style) {
      if (style.fontWeight && (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600)) next.bold = true
      if (style.fontStyle === 'italic') next.italic = true
      if (style.textDecorationLine?.includes('underline') || style.textDecoration?.includes('underline')) next.underline = true
      if (style.textDecorationLine?.includes('line-through') || style.textDecoration?.includes('line-through')) next.strike = true
      if (style.fontSize) {
        const px = parseFloat(style.fontSize)
        if (Number.isFinite(px) && px > 0) next.size = Math.round((px * 72) / 96)
      }
      if (style.color) next.color = style.color
      if (style.backgroundColor && style.backgroundColor !== 'transparent' && style.backgroundColor !== 'rgba(0, 0, 0, 0)') next.highlight = style.backgroundColor
      if (style.fontFamily) next.family = style.fontFamily.replace(/["']/g, '').split(',')[0].trim()
    if (/ql-size-small/.test(el.className)) next.size = 9
    if (/ql-size-large/.test(el.className)) next.size = 18
    if (/ql-size-huge/.test(el.className)) next.size = 30
    }
    const bg = el.getAttribute('data-highlight')
    if (bg) next.highlight = bg
    for (const child of Array.from(el.childNodes)) walk(child, next)
    if (isBlock && line.length) flush()
  }

  for (const child of Array.from(root.childNodes)) walk(child, base())
  if (line.length) flush()
  return out
}

export function hasText(html: string | undefined | null): boolean {
  if (!html) return false
  const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html')
  return !!doc.body.textContent && doc.body.textContent.trim() !== ''
}

// the colour the browser reports ("rgb(200, 0, 0)") in the form Word wants ("C80000")
export function hexColor(c: string | null): string | null {
  if (!c) return null
  const m = /^#([0-9a-f]{6})$/i.exec(c.trim())
  if (m) return m[1].toUpperCase()
  const r = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c)
  if (!r) return null
  const hex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')
  return (hex(r[1]) + hex(r[2]) + hex(r[3])).toUpperCase()
}
