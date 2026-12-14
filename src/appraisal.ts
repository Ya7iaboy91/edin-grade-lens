// Fills the college's own Faculty Performance Appraisal form. The form is the template: every
// heading, instruction and signature line stays exactly as it is. Two things are written into it:
// the four self-report header fields (on the form's own labelled lines, on the self-report's first
// page) and the student-evaluation summary under the heading the form gives it in the self-report
// skeleton, the section the faculty member writes in. The supervisor's half is never touched.
import { unzip, zip } from './zip'
import { canAppend, DocxMerger, type Attachment } from './docxmerge'
import { htmlToParagraphs, hasText, hexColor, BASE_SIZE } from './richtext'

export type ApprCourse = {
  id?: number // the course id, used only by the tab's link to the course report
  term: string
  code: string
  name: string
  students: number
  mean: number | null
  pass: number | null
  evaluation: number | null
  scale: number | null
}
export type ApprTerm = {
  term: string
  courses: ApprCourse[]
  students: number
  mean: number | null
  pass: number | null
  evaluation: number | null
  scale: number | null
}
export type AppraisalData = {
  // the teacher's own writing, as HTML from the page's box, one per section of the form
  text?: { teaching?: string; activity?: string; service?: string }
  faculty: string
  department: string
  period: string
  // the supervisor's half of the form, which the teacher fills: rank and the dean/director name.
  // Empty stays empty: the form prints a blank line, and nothing is invented
  rank?: string
  dean?: string
  terms: ApprTerm[]
  prepared: string
}

const enc = new TextEncoder()
const dec = new TextDecoder()

const one = (v: number) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1) }
const pct = (v: number | null) => v === null || v === undefined ? '—' : one(v) + '%'
const evalTxt = (v: number | null, scale: number | null) =>
  v === null || v === undefined ? '—' : v.toFixed(2) + ((scale ?? 5) === 5 ? ' / 5' : '%')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function run(text: string, opts: { bold?: boolean; size?: number } = {}) {
  const rPr = (opts.bold || opts.size)
    ? '<w:rPr>' + (opts.bold ? '<w:b/>' : '') + (opts.size ? '<w:sz w:val="' + opts.size + '"/><w:szCs w:val="' + opts.size + '"/>' : '') + '</w:rPr>'
    : ''
  return '<w:r>' + rPr + '<w:t xml:space="preserve">' + esc(text) + '</w:t></w:r>'
}
function para(text: string, opts: { bold?: boolean; size?: number; before?: number; after?: number } = {}) {
  const pPr = '<w:pPr><w:spacing w:before="' + (opts.before ?? 0) + '" w:after="' + (opts.after ?? 60) + '"/></w:pPr>'
  return '<w:p>' + pPr + run(text, opts) + '</w:p>'
}

type Para = { start: number; end: number; text: string }

const decodeXml = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&')

// every top-level paragraph with its own text. Word splits a label over several runs, so matching
// has to happen on the paragraph's text, never on a run.
function paragraphs(xml: string): Para[] {
  const out: Para[] = []
  const open = /<w:p(?=[\s>])/g
  let m: RegExpExecArray | null
  while ((m = open.exec(xml))) {
    const start = m.index
    const close = xml.indexOf('</w:p>', start)
    if (close < 0) break
    const body = xml.slice(start, close)
    const text = decodeXml((body.match(/<w:t[^>]*>[\s\S]*?<\/w:t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join(''))
    out.push({ start, end: close + '</w:p>'.length, text })
    open.lastIndex = close
  }
  return out
}

// append a value to the form's own line for a field, e.g. "Faculty/Department:" + value
function fillLabel(xml: string, label: string, value: string) {
  const p = paragraphs(xml).find(x => x.text.trim() === label)
  if (!p) throw new Error('The form no longer has the field "' + label + '".')
  const at = p.end - '</w:p>'.length
  return xml.slice(0, at) + run(' ' + value) + xml.slice(at)
}

// take a paragraph out of the form, by its exact text
function removeParagraph(xml: string, text: string) {
  const p = paragraphs(xml).find(x => x.text.trim() === text.trim())
  if (!p) return xml
  return xml.slice(0, p.start) + xml.slice(p.end)
}

// The form's descriptions of the three areas the teacher writes in. He asked for them to go: in the
// filled file the written content takes their place, and the headings, numbering and every other
// word of the template stay as the college wrote them.
const FORM_DESCRIPTIONS = [
  'Items included in this section include courses taught, student numbers, contact hours; curriculum development; use of exemplary or innovative instructional methods and materials; activities undertaken to improve teaching; any other evidence of contributions to teaching. The faculty member/TA should provide a summary of their student course evaluations (quantitative data), preferably in the form of a table. If students have provided constructive feedback to the faculty member which may help improve their teaching, this information may be included.',
  'Items included in this section include evidence of scholarly endeavours which may include publication in print or electronic form, recognition by one\'s peers, intellectual and creative endeavours and scholarly service. Other items reported may include activities during the reporting period such as: work published, accepted for publication, or submitted for peer review; presentations of invited or contributed lectures, posters, and such; performances and other creative activities; scholarly reviews and editorial service; research grants applied for and/or received; contract research and consulting; ongoing or in-progress work; work with scholarly and professional associations; any other contributions made to your discipline.',
  'For clarity, distinctions should be made between items that are peer versus non-peer-reviewed, between scholarly items that are published, accepted for publication (it is useful to provide supporting documentation in these cases) or submitted for peer review. Distinction should also be made for grants or contracts that are peer versus non-peer reviewed, are competitive or non-competitive and are applied for, versus being received.',
  'Professional activities can also involve individual reading to remain current in the field and/or improve teaching methods; receiving recognition from one\u2019s peers in the profession or developing new and expanded areas of expertise by taking courses or going',
  'to workshops.',
  'This section includes any committees that the faculty member has been involved with, either at the Faculty or University level, and their contributions to those committees.',
]

// insert a block right after the paragraph whose text is exactly this heading. The form repeats
// some headings (the instructions half, then the skeleton the teacher writes in), so the last one
// wins: that is the one in the self-report.
function insertAfterHeading(xml: string, heading: string, block: string) {
  const all = paragraphs(xml).filter(x => x.text.trim() === heading)
  const p = all[all.length - 1]
  if (!p) throw new Error('The form no longer has the heading "' + heading + '".')
  return xml.slice(0, p.end) + block + xml.slice(p.end)
}

// list definitions for the writing box: the form has its own numbering, so two fresh definitions
// are added at the end of it and every bullet and number the teacher types points at those
let LIST_IDS: { ul: string; ol: string } | null = null

function ensureLists(files: Map<string, Uint8Array>) {
  const raw = files.get('word/numbering.xml')
  if (!raw) return
  let xml = dec.decode(raw)
  let maxAbs = 0
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"/g)) maxAbs = Math.max(maxAbs, Number(m[1]))
  let maxNum = 0
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"/g)) maxNum = Math.max(maxNum, Number(m[1]))
  const ulAbs = maxAbs + 1, olAbs = maxAbs + 2, ulNum = maxNum + 1, olNum = maxNum + 2
  const level = (kind: 'bullet' | 'decimal') => (ilvl: number) => {
    const ind = 720 * (ilvl + 1)
    const text = kind === 'bullet' ? (ilvl === 0 ? '\u2022' : ilvl === 1 ? '\u25e6' : '\u25aa') : ['%1.', '%1.%2.', '%1.%2.%3.'][ilvl]
    return '<w:lvl w:ilvl="' + ilvl + '"><w:start w:val="1"/><w:numFmt w:val="' + kind + '"/>'
      + '<w:lvlText w:val="' + text + '"/><w:lvlJc w:val="left"/>'
      + '<w:pPr><w:ind w:left="' + ind + '" w:hanging="360"/></w:pPr>'
      + (kind === 'bullet' ? '<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr>' : '')
      + '</w:lvl>'
  }
  const abs = (id: number, kind: 'bullet' | 'decimal') =>
    '<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="hybridMultilevel"/>'
    + [0, 1, 2].map(level(kind)).join('') + '</w:abstractNum>'
  const num = (id: number, absId: number) => '<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + absId + '"/></w:num>'
  xml = xml.replace('</w:numbering>', abs(ulAbs, 'bullet') + abs(olAbs, 'decimal') + num(ulNum, ulAbs) + num(olNum, olAbs) + '</w:numbering>')
  files.set('word/numbering.xml', enc.encode(xml))
  LIST_IDS = { ul: String(ulNum), ol: String(olNum) }
}

// the teacher's own paragraphs, in the form's own font (Times New Roman, 12pt unless he chose a
// size), carrying everything the writing box can set: bold, italic, underline, strike, colour,
// highlight, font, size, headings, lists, alignment, indent and line spacing
function richParagraphs(html: string): string {
  const paras = htmlToParagraphs(html)
  return paras.map(p => {
    const body = p.runs.map(r => {
      if (r.text === '\n') return '<w:r><w:br/></w:r>'
      const family = r.family || 'Times New Roman'
      const size = r.size || BASE_SIZE
      const rPr = '<w:rPr><w:rFonts w:ascii="' + esc(family) + '" w:hAnsi="' + esc(family) + '" w:cs="' + esc(family) + '"/>'
        + (r.bold ? '<w:b/><w:bCs/>' : '')
        + (r.italic ? '<w:i/><w:iCs/>' : '')
        + (r.underline ? '<w:u w:val="single"/>' : '')
        + (r.strike ? '<w:strike/>' : '')
        + '<w:sz w:val="' + Math.round(size * 2) + '"/><w:szCs w:val="' + Math.round(size * 2) + '"/>'
        + (hexColor(r.color) ? '<w:color w:val="' + hexColor(r.color) + '"/>' : '')
        + (hexColor(r.highlight) ? '<w:shd w:val="clear" w:color="auto" w:fill="' + hexColor(r.highlight) + '"/>' : '')
        + '</w:rPr>'
      return '<w:r>' + rPr + '<w:t xml:space="preserve">' + esc(r.text) + '</w:t></w:r>'
    }).join('')
    const numId = p.list ? (p.list === 'ol' ? LIST_IDS?.ol : LIST_IDS?.ul) : null
    const pPr = '<w:pPr>'
      + (numId ? '<w:numPr><w:ilvl w:val="' + Math.min(2, p.level) + '"/><w:numId w:val="' + numId + '"/></w:numPr>' : '')
      + '<w:spacing w:before="60" w:after="60"' + (p.line ? ' w:line="' + Math.round(p.line * 240) + '" w:lineRule="auto"' : '') + '/>'
      + (!numId && p.level ? '<w:ind w:left="' + 720 * p.level + '"/>' : '')
      + (p.align ? '<w:jc w:val="' + (p.align === 'justify' ? 'both' : p.align) + '"/>' : '')
      + '</w:pPr>'
    return '<w:p>' + pPr + body + '</w:p>'
  }).join('')
}

const BORDER = (side: string) => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="808080"/>'
function cell(text: string, widthPct: number, opts: { bold?: boolean; align?: 'left' | 'right' } = {}) {
  // the form's own paragraphs are justified, which stretches a course name across the cell
  const align = opts.align === 'right' ? '<w:jc w:val="right"/>' : '<w:jc w:val="left"/>'
  return '<w:tc><w:tcPr><w:tcW w:w="' + widthPct + '" w:type="pct"/><w:vAlign w:val="center"/></w:tcPr>'
    + '<w:p><w:pPr><w:spacing w:before="20" w:after="20"/>' + align + '</w:pPr>'
    + run(text, { bold: opts.bold, size: 17 }) + '</w:p></w:tc>'
}

function evaluationTable(d: AppraisalData) {
  const cols: [string, number][] = [['Course', 46], ['Students', 12], ['Average', 12], ['Pass rate', 14], ['Evaluation', 16]]
  const head = '<w:tr><w:trPr><w:tblHeader/></w:trPr>' + cols.map(([h, w]) => cell(h, w, { bold: true, align: w <= 12 ? 'right' : 'left' })).join('') + '</w:tr>'
  // the term is a group row of its own, so it is not repeated down the table
  const body = d.terms.flatMap(t =>
    '<w:tr>' + cell(t.term, 46, { bold: true }) + cell('', 12) + cell('', 12) + cell('', 14) + cell('', 16) + '</w:tr>'
    + t.courses.map(c =>
      '<w:tr>' + [
        cell(c.code + (c.name ? ' — ' + c.name : ''), 46),
        cell(String(c.students), 12, { align: 'right' }),
        cell(pct(c.mean), 12, { align: 'right' }),
        cell(pct(c.pass), 14, { align: 'right' }),
        cell(evalTxt(c.evaluation, c.scale), 16, { align: 'right' }),
      ].join('') + '</w:tr>').join('')).join('')
  // one line for the whole reporting period, which is what the form asks to summarise
  const all = d.terms
  const students = all.reduce((a, t) => a + t.students, 0)
  const courseCount = all.reduce((a, t) => a + t.courses.length, 0)
  const withMean = all.flatMap(t => t.courses).filter(c => c.mean !== null)
  const mean = withMean.length ? withMean.reduce((a, c) => a + (c.mean as number) * c.students, 0) / Math.max(1, withMean.reduce((a, c) => a + c.students, 0)) : null
  const withPass = all.flatMap(t => t.courses).filter(c => c.pass !== null)
  const pass = withPass.length ? withPass.reduce((a, c) => a + (c.pass as number) * c.students, 0) / Math.max(1, withPass.reduce((a, c) => a + c.students, 0)) : null
  const withEval = all.flatMap(t => t.courses).filter(c => c.evaluation !== null)
  const evaluation = withEval.length ? withEval.reduce((a, c) => a + (c.evaluation as number), 0) / withEval.length : null
  const scale = withEval.length ? (withEval[0].scale ?? 5) : null
  const total = '<w:tr>' + [
    cell('All — ' + courseCount + (courseCount === 1 ? ' course' : ' courses') + ' in ' + d.period, 46, { bold: true }),
    cell(String(students), 12, { bold: true, align: 'right' }),
    cell(pct(mean), 12, { bold: true, align: 'right' }),
    cell(pct(pass), 14, { bold: true, align: 'right' }),
    cell(evalTxt(evaluation, scale), 16, { bold: true, align: 'right' }),
  ].join('') + '</w:tr>'

  return '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>'
    + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(BORDER).join('')
    + '</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>'
    + '<w:tblGrid>' + cols.map(([, w]) => '<w:gridCol w:w="' + Math.round(w * 90) + '"/>').join('') + '</w:tblGrid>'
    + head + body + total + '</w:tbl>'
}

// The teaching section: one short paragraph of context, the table, and an honest note about what
// the numbers are and are not.
function teachingBlock(d: AppraisalData) {
  const courseCount = d.terms.reduce((a, t) => a + t.courses.length, 0)
  const students = d.terms.reduce((a, t) => a + t.students, 0)
  const evals = d.terms.flatMap(t => t.courses).filter(c => c.evaluation !== null)
  const lead = 'Courses taught in ' + d.period + ': ' + courseCount + (courseCount === 1 ? ' course' : ' courses')
    + ', ' + students + ' students. The table below gives, for each course, the number of students, the class average, the share passing at 50% or above, and the overall student-evaluation score.'
  const notes: string[] = []
  if (!evals.length) {
    notes.push('No student evaluation form is on file for these courses, so the evaluation column is blank; the course reports print the same blank.')
  }
  if (d.terms.length < 2) {
    notes.push('One term of teaching data is on file (' + d.period + '), so this is that term rather than a two-term cumulative summary; the second term is added once it has run.')
  }
  const own = d.text && hasText(d.text.teaching) ? richParagraphs(d.text.teaching!) : ''
  return para(lead, { before: 160, after: 80 })
    + evaluationTable(d)
    + (notes.length ? para(notes.join(' '), { size: 16, after: 120 }) : '')
    + own
}

// the CV goes into the form's own CV section; every other ticked file goes at the very end, after
// the supervisor's half. Anything that cannot live inside a .docx is not passed in at all.
export type AppraisalAttachments = { cv?: Attachment; tail?: Attachment[]; report?: string }

export async function fillAppraisal(template: Uint8Array, d: AppraisalData, attachments: AppraisalAttachments = {}): Promise<Uint8Array> {
  const files = await unzip(template)
  ensureLists(files)
  const doc = files.get('word/document.xml')
  if (!doc) throw new Error('That Word file has no document body.')
  let xml = dec.decode(doc)

  // the self-report's own cover lines. The supervisor's name is deliberately left blank: that line
  // is not his to fill.
  xml = fillLabel(xml, 'Faculty Member/Teaching Assistant:', d.faculty)
  xml = fillLabel(xml, 'Faculty/Department:', d.department)
  xml = fillLabel(xml, 'Period Covered by this Report:', d.period)
  if (d.rank && d.rank.trim()) xml = fillLabel(xml, 'Rank/Position:', d.rank.trim())
  if (d.dean && d.dean.trim()) xml = fillLabel(xml, 'Associate Dean/Program Director/Manager:', d.dean.trim())

  // the self-report skeleton repeats the section headings and is the space the faculty member
  // writes in, so the teaching summary goes under its own heading there
  // the descriptions go before the content is placed: what the teacher wrote stands in their place
  for (const text of FORM_DESCRIPTIONS) xml = removeParagraph(xml, text)

  xml = insertAfterHeading(xml, 'QUALITY AND EFFECTIVENESS as a TEACHER', teachingBlock(d))
  if (d.text && hasText(d.text.activity)) xml = insertAfterHeading(xml, 'PROFESSIONAL ACTIVITY', richParagraphs(d.text.activity!))
  if (d.text && hasText(d.text.service)) xml = insertAfterHeading(xml, 'SERVICE', richParagraphs(d.text.service!))

  const merger = new DocxMerger(files)
  let n = 0
  if (attachments.cv && canAppend(attachments.cv.name)) {
    const block = await merger.block(attachments.cv, ++n)
    if (block) xml = insertAfterHeading(xml, 'CURRENT CURRICULUM VITAE', block)
  }
  files.set('word/document.xml', enc.encode(xml))

  for (const item of attachments.tail ?? []) {
    if (!canAppend(item.name)) continue
    merger.appendToEnd(await merger.block(item, ++n))
  }
  // the term's own report, built as Word pages, closes the document
  if (attachments.report) merger.appendToEnd(attachments.report)
  merger.save()
  return zip(files)
}

