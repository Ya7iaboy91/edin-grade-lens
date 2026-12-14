// Appends the files the teacher ticked to the end of the filled appraisal form. A Word file goes in
// as its own body content, formatting, pictures, list numbering and styles carried over; a picture
// goes in as a picture. Nothing else can go inside a .docx as content, so anything else is skipped
// here and the page says so instead of pretending.
import { unzip, zip } from './zip'

const enc = new TextEncoder()
const dec = new TextDecoder()

export type Attachment = { name: string; bytes: Uint8Array }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const attr = (tag: string, name: string) => {
  const m = new RegExp('\\b' + name + '="([^"]*)"').exec(tag)
  return m ? m[1] : ''
}

// one attachment starts on a fresh page, under its own name
const pageBreak = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
const heading = (n: number, name: string) =>
  '<w:p><w:pPr><w:spacing w:before="0" w:after="160"/></w:pPr>'
  + '<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:sz w:val="26"/></w:rPr>'
  + '<w:t xml:space="preserve">Attachment ' + n + ': ' + esc(name) + '</w:t></w:r></w:p>'

const EMU = 914400
const MAX_W = Math.round(6 * EMU)

function pngSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50) return null
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return { w: dv.getUint32(16), h: dv.getUint32(20) }
}

function jpgSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue }
    const marker = b[i + 1]
    const len = (b[i + 2] << 8) | b[i + 3]
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 carry the size
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] }
    }
    i += 2 + len
  }
  return null
}

const extOf = (name: string) => {
  const m = /\.([a-z0-9]+)$/i.exec(name)
  return m ? m[1].toLowerCase() : ''
}

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
}

// keeps a relationship per referenced part, so two attachments can each carry a picture1.png
class Bag {
  files: Map<string, Uint8Array>
  rels: string
  nextId: number
  counter = 0
  constructor(files: Map<string, Uint8Array>) {
    this.files = files
    this.rels = files.has('word/_rels/document.xml.rels') ? dec.decode(files.get('word/_rels/document.xml.rels')!) : ''
    let max = 0
    for (const m of this.rels.matchAll(/Id="rId(\d+)"/g)) max = Math.max(max, Number(m[1]))
    this.nextId = max + 1
  }
  addRel(type: string, target: string, external: boolean) {
    const id = 'rId' + this.nextId++
    this.rels = this.rels.replace('</Relationships>',
      '<Relationship Id="' + id + '" Type="' + type + '" Target="' + esc(target) + '"' + (external ? ' TargetMode="External"' : '') + '/></Relationships>')
    return id
  }
  // a part from another package, copied in under a name of its own
  addPart(target: string, bytes: Uint8Array) {
    const base = target.split('/').pop() || 'part'
    const name = 'word/media/ap' + this.nextId + '-' + base
    this.files.set(name, bytes)
    return name.replace(/^word\//, '')
  }
  save() {
    this.files.set('word/_rels/document.xml.rels', enc.encode(this.rels))
  }
}

function ensureContentType(files: Map<string, Uint8Array>, ext: string) {
  const type = IMAGE_TYPES[ext]
  if (!type) return
  const raw = files.get('[Content_Types].xml')
  if (!raw) return
  let xml = dec.decode(raw)
  if (new RegExp('Extension="' + ext + '"', 'i').test(xml)) return
  xml = xml.replace('<Types', '<Types').replace(/(<Types[^>]*>)/, '$1<Default Extension="' + ext + '" ContentType="' + type + '"/>')
  files.set('[Content_Types].xml', enc.encode(xml))
}

// the body of another Word file, with its parts, styles and list numbering brought along
async function docxBody(bag: Bag, bytes: Uint8Array, n: number): Promise<string> {
  const parts = await unzip(bytes)
  const raw = parts.get('word/document.xml')
  if (!raw) return ''
  const doc = dec.decode(raw)
  const from = doc.indexOf('<w:body>')
  const to = doc.lastIndexOf('</w:body>')
  if (from < 0 || to < 0) return ''
  let body = doc.slice(from + '<w:body>'.length, to)

  // a section of its own, footnotes and comments would point at parts that are not copied
  body = body.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, '')
  body = body.replace(/<w:(footnoteReference|endnoteReference|commentReference)\b[^>]*\/>/g, '')

  // relationships the body points at: pictures, embedded objects, hyperlinks
  const relXml = parts.has('word/_rels/document.xml.rels') ? dec.decode(parts.get('word/_rels/document.xml.rels')!) : ''
  const rels = new Map<string, { type: string; target: string; external: boolean }>()
  for (const m of relXml.matchAll(/<Relationship\b[^>]*\/>/g)) {
    const tag = m[0]
    rels.set(attr(tag, 'Id'), { type: attr(tag, 'Type'), target: attr(tag, 'Target'), external: attr(tag, 'TargetMode') === 'External' })
  }
  const swapped = new Map<string, string>()
  body = body.replace(/\br:(embed|id|link)="([^"]+)"/g, (whole, _kind: string, id: string) => {
    const rel = rels.get(id)
    if (!rel) return whole
    if (swapped.has(id)) return whole.replace(id, swapped.get(id)!)
    let target = rel.target
    if (!rel.external) {
      const src = parts.get('word/' + target.replace(/^\.\//, '').replace(/^\//, ''))
      if (!src) return whole
      target = bag.addPart(target, src)
      const ext = extOf(target)
      if (IMAGE_TYPES[ext]) ensureContentType(bag.files, ext)
    }
    const newId = bag.addRel(rel.type, target, rel.external)
    swapped.set(id, newId)
    return whole.replace(id, newId)
  })

  // list numbering first: the other file's numbering ids are its own, so they are renumbered on
  // the way in, and every style that carries a list definition is rewritten with them
  const numRaw = parts.get('word/numbering.xml')
  const stylesRaw = parts.get('word/styles.xml')
  const numMap = new Map<string, string>()
  if (numRaw) {
    const src = dec.decode(numRaw)
    const tgtRaw = bag.files.get('word/numbering.xml')
    let tgt = tgtRaw ? dec.decode(tgtRaw) : ''
    if (!tgt) {
      tgt = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:numbering>'
    }
    let maxAbs = 0
    for (const m of tgt.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"/g)) maxAbs = Math.max(maxAbs, Number(m[1]))
    let maxNum = 0
    for (const m of tgt.matchAll(/<w:num\b[^>]*w:numId="(\d+)"/g)) maxNum = Math.max(maxNum, Number(m[1]))

    // every list id the incoming content could reach: its own paragraphs and its own styles
    const used = new Set<string>()
    for (const m of body.matchAll(/<w:numId w:val="(\d+)"\/>/g)) used.add(m[1])
    if (stylesRaw) for (const m of dec.decode(stylesRaw).matchAll(/<w:numId w:val="(\d+)"\/>/g)) used.add(m[1])

    const absById = new Map<string, string>()
    for (const m of src.matchAll(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g)) {
      absById.set(attr(m[0].slice(0, m[0].indexOf('>') + 1), 'w:abstractNumId'), m[0])
    }
    for (const m of src.matchAll(/<w:num\b[\s\S]*?<\/w:num>/g)) {
      const numId = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'w:numId')
      if (!used.has(numId) || numMap.has(numId)) continue
      const absRef = /<w:abstractNumId w:val="(\d+)"\/>/.exec(m[0])
      const abs = absRef ? absById.get(absRef[1]) : undefined
      if (!abs) continue
      const newAbs = String(++maxAbs)
      const newNum = String(++maxNum)
      tgt = tgt.replace('</w:numbering>',
        abs.replace(/w:abstractNumId="\d+"/, 'w:abstractNumId="' + newAbs + '"') + '</w:numbering>')
      tgt = tgt.replace('</w:numbering>',
        '<w:num w:numId="' + newNum + '"><w:abstractNumId w:val="' + newAbs + '"/></w:num></w:numbering>')
      numMap.set(numId, newNum)
    }
    if (numMap.size) bag.files.set('word/numbering.xml', enc.encode(tgt))
  }
  const renumber = (xml: string) => xml.replace(/<w:numId w:val="(\d+)"\/>/g, (whole, id: string) =>
    numMap.has(id) ? '<w:numId w:val="' + numMap.get(id) + '"/>' : whole)
  body = renumber(body)
  // a list the form has no numbering for is better off plain than numbered like the form's own
  body = body.replace(/<w:numPr><w:ilvl w:val="\d+"\/><w:numId w:val="(\d+)"\/><\/w:numPr>/g, (whole, id: string) =>
    numMap.has(id) ? whole : '')

  // styles: only the ones the form does not already define, so the form's own look wins
  if (stylesRaw) {
    const target = bag.files.get('word/styles.xml')
    if (target) {
      let txml = dec.decode(target)
      const have = new Set<string>()
      for (const m of txml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"/g)) have.add(m[1])
      const add: string[] = []
      for (const m of dec.decode(stylesRaw).matchAll(/<w:style\b[\s\S]*?<\/w:style>/g)) {
        const id = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'w:styleId')
        if (id && !have.has(id)) { have.add(id); add.push(renumber(m[0])) }
      }
      if (add.length) {
        txml = txml.replace('</w:styles>', add.join('') + '</w:styles>')
        bag.files.set('word/styles.xml', enc.encode(txml))
      }
    }
  }

  return body
}

// a picture on its own, scaled to the page width
function imageBody(bag: Bag, name: string, bytes: Uint8Array, n: number): string {
  const ext = extOf(name)
  const size = ext === 'png' ? pngSize(bytes) : jpgSize(bytes)
  if (!size || !size.w || !size.h) return ''
  let w = MAX_W
  let h = Math.round((size.h / size.w) * MAX_W)
  if (h > 8.6 * EMU) { h = Math.round(8.6 * EMU); w = Math.round((size.w / size.h) * h) }
  const part = bag.addPart(name, bytes)
  ensureContentType(bag.files, ext)
  const id = bag.addRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/image', part, false)
  return '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>'
    + '<wp:inline distT="0" distB="0" distL="0" distR="0">'
    + '<wp:extent cx="' + w + '" cy="' + h + '"/>'
    + '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
    + '<wp:docPr id="' + (900 + n) + '" name="Attachment ' + n + '"/>'
    + '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>'
    + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    + '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + '<pic:nvPicPr><pic:cNvPr id="' + (900 + n) + '" name="' + esc(name) + '"/><pic:cNvPicPr/></pic:nvPicPr>'
    + '<pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
    + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + w + '" cy="' + h + '"/></a:xfrm>'
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
}

// what can actually go inside the file; anything else is left out rather than faked
export const canAppend = (name: string) => {
  const ext = extOf(name)
  return ext === 'docx' || !!IMAGE_TYPES[ext]
}

// Pulls attachments into one package. A block is the attachment's name line plus its content, ready
// to be dropped in wherever the caller wants it: the CV in the form's own CV section, everything
// else at the very end of the document.
export class DocxMerger {
  private bag: Bag
  constructor(files: Map<string, Uint8Array>) {
    this.bag = new Bag(files)
  }

  async block(item: Attachment, n: number): Promise<string> {
    if (!canAppend(item.name)) return ''
    const ext = extOf(item.name)
    const content = ext === 'docx' ? await docxBody(this.bag, item.bytes, n) : imageBody(this.bag, item.name, item.bytes, n)
    if (!content) return ''
    return heading(n, item.name) + content
  }

  // the very end of the document, after the supervisor's half and every signature line
  appendToEnd(block: string) {
    if (!block) return
    const doc = dec.decode(this.bag.files.get('word/document.xml')!)
    const at = doc.lastIndexOf('<w:sectPr')
    const cut = at > 0 ? at : doc.lastIndexOf('</w:body>')
    this.bag.files.set('word/document.xml', enc.encode(doc.slice(0, cut) + pageBreak() + block + doc.slice(cut)))
  }

  save() {
    this.bag.save()
  }
}
