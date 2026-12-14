// The semester report as real Word pages, so it can sit inside the appraisal form instead of being
// pasted in as a picture. It follows the PDF the dashboard prints: the same masthead, the same
// section labels, the same figures, the same tables and the same accent colour, laid out for the
// form's own page (Letter, one inch margins, 9360 twips of text width).
import { BAND_ROWS, delta, evalTxt, one, pctTxt, quart, sentence, type Palette, type ReportRow, type SemData } from './report'

const FONT = 'Times New Roman'
const TEXT_W = 9360

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const hex = (c: string) => c.replace('#', '').toUpperCase()

type RunOpts = { size?: number; bold?: boolean; color?: string; spacing?: number }

const run = (text: string, o: RunOpts = {}) =>
  '<w:r><w:rPr><w:rFonts w:ascii="' + FONT + '" w:hAnsi="' + FONT + '" w:cs="' + FONT + '"/>'
  + (o.bold ? '<w:b/><w:bCs/>' : '')
  + (o.color ? '<w:color w:val="' + hex(o.color) + '"/>' : '')
  + (o.size ? '<w:sz w:val="' + Math.round(o.size * 2) + '"/><w:szCs w:val="' + Math.round(o.size * 2) + '"/>' : '')
  + (o.spacing ? '<w:spacing w:val="' + Math.round(o.spacing * 20) + '"/>' : '')
  + '</w:rPr><w:t xml:space="preserve">' + esc(text) + '</w:t></w:r>'

type ParaOpts = { align?: 'left' | 'right' | 'center' | 'both'; before?: number; after?: number; line?: number; border?: { side: 'top' | 'bottom'; color: string; size: number }; keep?: boolean }

const para = (runs: string, o: ParaOpts = {}) =>
  '<w:p><w:pPr>'
  + (o.keep ? '<w:keepNext/>' : '')
  + '<w:spacing w:before="' + Math.round((o.before ?? 0) * 20) + '" w:after="' + Math.round((o.after ?? 0) * 20) + '"'
  + (o.line ? ' w:line="' + Math.round(o.line * 240) + '" w:lineRule="auto"' : '') + '/>'
  + (o.border ? '<w:pBdr><w:' + o.border.side + ' w:val="single" w:sz="' + o.border.size + '" w:space="1" w:color="' + hex(o.border.color) + '"/></w:pBdr>' : '')
  + (o.align ? '<w:jc w:val="' + o.align + '"/>' : '')
  + '</w:pPr>' + runs + '</w:p>'

const NO_BORDERS = '<w:tblBorders><w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders>'

const tableOpen = (widths: number[], borders: string) =>
  '<w:tbl><w:tblPr><w:tblW w:w="' + widths.reduce((a, b) => a + b, 0) + '" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
  + borders
  + '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>'
  + '</w:tblPr><w:tblGrid>' + widths.map(w => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>'

type CellOpts = { shade?: string; bottom?: { color: string; size: number }; grid?: string; valign?: 'center' | 'top'; span?: number }

const cell = (w: number, body: string, o: CellOpts = {}) =>
  '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' + (o.span && o.span > 1 ? '<w:gridSpan w:val="' + o.span + '"/>' : '')
  + (o.shade ? '<w:shd w:val="clear" w:color="auto" w:fill="' + hex(o.shade) + '"/>' : '')
  + (o.grid ? '<w:tcBorders><w:' + o.grid.split(':')[0] + ' w:val="single" w:sz="' + o.grid.split(':')[1] + '" w:space="0" w:color="' + hex(o.grid.split(':')[2]) + '"/></w:tcBorders>' : '')
  + (o.bottom ? '<w:tcBorders><w:bottom w:val="single" w:sz="' + o.bottom.size + '" w:space="0" w:color="' + hex(o.bottom.color) + '"/></w:tcBorders>' : '')
  + (o.valign ? '<w:vAlign w:val="' + o.valign + '"/>' : '')
  + '</w:tcPr>' + body + '</w:tc>'

const row = (cells: string, o: { height?: number; header?: boolean } = {}) =>
  '<w:tr><w:trPr>' + (o.header ? '<w:tblHeader/>' : '') + (o.height ? '<w:trHeight w:val="' + o.height + '" w:hRule="atLeast"/>' : '') + '</w:trPr>' + cells + '</w:tr>'

// the section label the PDF prints: small, letter-spaced, in the accent colour
const section = (t: string, pal: Palette) =>
  para(run(t.toUpperCase(), { size: 7.4, bold: true, color: pal.accent, spacing: 1.1 }), { before: 9, after: 3, keep: true })

// The bar is drawn out of the table's own narrow columns: the filled part and the track are each a
// run of spanned cells, which keeps its width in Word and in LibreOffice alike.
const BAR_STEPS = 20
const BAR_COL = 318
const barCells = (n: number, max: number, pal: Palette): string => {
  const k = n > 0 ? Math.max(1, Math.round((BAR_STEPS * n) / max)) : 0
  const blank = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>'
  const out: string[] = []
  if (k > 0) out.push(cell(BAR_COL * k, blank, { shade: pal.accent, span: k, bottom: { color: '#FFFFFF', size: 16 } }))
  if (k < BAR_STEPS) out.push(cell(BAR_COL * (BAR_STEPS - k), blank, { shade: pal.track, span: BAR_STEPS - k, bottom: { color: '#FFFFFF', size: 16 } }))
  return out.join('')
}

// the whole bundle in one file: the term summary first, then every course's own report page
export function semesterBundleBlock(d: SemData, prev: SemData | null, pal: Palette): string {
  return semesterReportBlock(d, prev, pal) + d.courses.map(c => pageBreak() + courseReportBlock(c.row, pal)).join('')
}

export function semesterReportBlock(d: SemData, prev: SemData | null, pal: Palette): string {
  const prepared = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
  const q = quart(d.pcts)
  const out: string[] = []

  // masthead
  const left = para(run('SCHOOL OF MATHEMATICAL AND COMPUTATIONAL SCIENCES', { size: 7, bold: true, color: pal.accent, spacing: 1.1 }), { after: 1 })
    + para(run('Semester Report', { size: 24, bold: true, color: pal.ink }), { after: 1 })
    + para(run(d.term, { size: 11.5, bold: true, color: pal.ink }), { after: 0 })
  const right = para(run('Prepared ' + prepared, { size: 8.4, color: pal.mute }), { align: 'right', after: 2 })
    + para(run(d.courses.length + (d.courses.length === 1 ? ' course · ' : ' courses · ') + d.students + ' students', { size: 8.4, color: pal.mute }), { align: 'right', after: 0 })
  out.push(tableOpen([6600, 2760], NO_BORDERS)
    + row(cell(6600, left, { valign: 'top' }) + cell(2760, right, { valign: 'top' }))
    + '</w:tbl>')
  out.push(para('', { border: { side: 'bottom', color: pal.accent, size: 7 }, after: 6 }))

  // summary
  const parts: string[] = []
  const lead = sentence(d.students) + ' across ' + d.courses.length + (d.courses.length === 1 ? ' course' : ' courses') + ', with a term mean of ' + pctTxt(d.mean) + (q ? ' and a median of ' + one(q.med) + '%' : '') + '.'
  parts.push(lead.charAt(0).toUpperCase() + lead.slice(1))
  if (d.pass !== null) parts.push(one(d.pass) + '% passed at 50% or above.')
  if (d.evalMean !== null) parts.push('Courses scored ' + evalTxt(d.evalMean, 5) + ' on the student evaluation.')
  if (prev) parts.push('Against ' + prev.term + ', the term mean is ' + (delta(d.mean, prev.mean) !== null ? (delta(d.mean, prev.mean)! >= 0 ? 'up ' : 'down ') + one(Math.abs(delta(d.mean, prev.mean)!)) + ' points' : 'not comparable') + '.')
  out.push(section('Summary', pal))
  out.push(para(run(parts.join(' '), { size: 8.8, color: pal.ink }), { align: 'both', line: 1.25, after: 2 }))

  // key figures
  const figs: [string, string, number | null, string][] = [
    ['Courses', String(d.courses.length), prev ? d.courses.length - prev.courses.length : null, ''],
    ['Students', String(d.students), delta(d.students, prev?.students ?? null), ''],
    ['Term mean', pctTxt(d.mean), delta(d.mean, prev?.mean ?? null), ' pts'],
    ['Pass rate', pctTxt(d.pass), delta(d.pass, prev?.pass ?? null), ' pts'],
  ]
  const figCell = ([label, value, change, suffix]: [string, string, number | null, string], i: number) => {
    const move = change === null
      ? para(run('first term', { size: 6.6, color: pal.mute }), { after: 0 })
      : para(run((change >= 0 ? 'up ' : 'down ') + one(Math.abs(change)) + suffix, { size: 6.6, color: pal.accent }), { after: 0 })
    return cell(2340, para(run(label.toUpperCase(), { size: 6.2, bold: true, color: pal.mute, spacing: 0.3 }), { before: 2, after: 1 })
      + para(run(value, { size: 12.5, bold: true, color: pal.ink }), { after: 1 })
      + move, { grid: i === 0 ? 'left:4:' + pal.line : 'right:4:' + pal.line })
  }
  out.push(section('Key figures', pal))
  out.push(tableOpen([2340, 2340, 2340, 2340],
    '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="' + hex(pal.line) + '"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="' + hex(pal.line) + '"/>'
    + '<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
    + '<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders>')
    + row(figs.map(figCell).join('')) + '</w:tbl>')

  // courses
  const head = (t: string, right = true) => para(run(t.toUpperCase(), { size: 6.6, bold: true, color: pal.mute, spacing: 0.5 }), { align: right ? 'right' : 'left', before: 1, after: 1 })
  const cells: string[] = [
    cell(5040, head('Course', false), { bottom: { color: pal.accent, size: 5 } }),
    cell(1080, head('Students'), { bottom: { color: pal.accent, size: 5 } }),
    cell(920, head('Average'), { bottom: { color: pal.accent, size: 5 } }),
    cell(1080, head('Pass rate'), { bottom: { color: pal.accent, size: 5 } }),
    cell(1240, head('Evaluation'), { bottom: { color: pal.accent, size: 5 } }),
  ]
  const body = d.courses.map(c => {
    const line = (t: string, right = true) => para(run(t, { size: 8.6, color: pal.ink }), { align: right ? 'right' : 'left', before: 1, after: 1 })
    return row(
      cell(5040, para(run(c.code + '  ', { size: 8.6, bold: true, color: pal.ink }) + run(c.name, { size: 8.6, color: pal.ink }), { before: 1, after: 1 }), { bottom: { color: pal.line, size: 2 } })
      + cell(1080, line(String(c.students)), { bottom: { color: pal.line, size: 2 } })
      + cell(920, line(pctTxt(c.mean)), { bottom: { color: pal.line, size: 2 } })
      + cell(1080, line(pctTxt(c.pass)), { bottom: { color: pal.line, size: 2 } })
      + cell(1240, line(c.evalMean === null ? '-' : evalTxt(c.evalMean, 5)), { bottom: { color: pal.line, size: 2 } }),
    )
  }).join('')
  const totalLine = (t: string, right = true) => para(run(t, { size: 8.8, bold: true, color: pal.accent }), { align: right ? 'right' : 'left', before: 1, after: 1 })
  const total = row(
    cell(5040, totalLine('Term', false)) + cell(1080, totalLine(String(d.students))) + cell(920, totalLine(pctTxt(d.mean)))
    + cell(1080, totalLine(pctTxt(d.pass))) + cell(1240, totalLine(d.evalMean === null ? '-' : evalTxt(d.evalMean, 5))),
  )
  out.push(section('Courses', pal))
  out.push(tableOpen([5040, 1080, 920, 1080, 1240], NO_BORDERS) + row(cells.join(''), { header: true }) + body + total + '</w:tbl>')

  out.push(section('Grade distribution', pal))
  out.push(distributionBlock(d.pcts, d.students, pal))

  const qq = quart(d.pcts)
  out.push(para(run('Percent so far · ' + d.pcts.length + ' of ' + d.students + ' students graded' + (qq ? ' · Q1 ' + one(qq.q1) + ' · median ' + one(qq.med) + ' · Q3 ' + one(qq.q3) : ''), { size: 7.5, color: pal.mute }), { before: 4, after: 2 }))

  // closing line
  const withMean = d.courses.filter(c => c.mean !== null).sort((a, b) => (b.mean as number) - (a.mean as number))
  const closing: string[] = []
  if (withMean.length) {
    const hi = withMean[0], lo = withMean[withMean.length - 1]
    closing.push('Highest average: ' + hi.code + ' ' + hi.name + ' at ' + pctTxt(hi.mean) + '.')
    if (withMean.length > 1) closing.push('Lowest: ' + lo.code + ' ' + lo.name + ' at ' + pctTxt(lo.mean) + '.')
  }
  const dm = delta(d.mean, prev?.mean ?? null)
  if (dm !== null) closing.push('The term mean is ' + (dm >= 0 ? 'up ' : 'down ') + one(Math.abs(dm)) + ' points on ' + prev!.term + '.')
  else if (prev) closing.push('No term mean to compare with ' + prev.term + '.')
  if (closing.length) {
    out.push(para('', { border: { side: 'bottom', color: pal.accent, size: 4 }, before: 8, after: 4 }))
    out.push(para(run(closing.join(' '), { size: 8.2, color: pal.ink }), { after: 2 }))
  }

  out.push(para(run('Pass is 50% or above. Percent so far is the grade over the weight graded to date. The evaluation column is the overall rating from each course\'s uploaded evaluation file.', { size: 6.8, color: pal.mute }), { before: 8, after: 0 }))

  return out.join('')
}
const pageBreak = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
const stdev = (v: number[]) => {
  if (v.length < 2) return null
  const m = v.reduce((a, b) => a + b, 0) / v.length
  return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (v.length - 1))
}

// the band table, printed the same on the term page and on every course page
function distributionBlock(pcts: number[], students: number, pal: Palette): string {
  const counts = BAND_ROWS.map(([, lo, hi]) => pcts.filter(v => v >= lo && v < hi).length)
  const max = Math.max(1, ...counts)
  const BAR = 6360
  const head = (t: string, right = true) => para(run(t.toUpperCase(), { size: 6.6, bold: true, color: pal.mute, spacing: 0.5 }), { align: right ? 'right' : 'left', before: 1, after: 1 })
  const cells = [
    cell(920, head('Band', false), { bottom: { color: pal.accent, size: 5 } }),
    cell(BAR, head('Distribution', false), { bottom: { color: pal.accent, size: 5 }, span: BAR_STEPS }),
    cell(120, head('', false), { bottom: { color: pal.accent, size: 5 } }),
    cell(920, head('Students'), { bottom: { color: pal.accent, size: 5 } }),
    cell(840, head('Share'), { bottom: { color: pal.accent, size: 5 } }),
  ]
  const rows = BAND_ROWS.map(([label], i) => {
    const n = counts[i]
    const share = pcts.length ? (100 * n) / pcts.length : 0
    const line = (t: string, right = false) => para(run(t, { size: 9.4, color: pal.ink }), { align: right ? 'right' : 'left', before: 1, after: 1 })
    return row(
      cell(920, line(label), { bottom: { color: pal.line, size: 2 }, valign: 'center' })
      + barCells(n, max, pal)
      + cell(120, para('', { after: 0 }), { bottom: { color: pal.line, size: 2 } })
      + cell(920, line(String(n), true), { bottom: { color: pal.line, size: 2 }, valign: 'center' })
      + cell(840, line(pcts.length ? one(share) + '%' : '-', true), { bottom: { color: pal.line, size: 2 }, valign: 'center' }),
      { height: 260 },
    )
  }).join('')
  const q = quart(pcts)
  return tableOpen([920, ...Array(BAR_STEPS).fill(BAR_COL), 120, 920, 840], NO_BORDERS)
    + row(cells.join(''), { header: true }) + rows + '</w:tbl>'
    + para(run('Percent so far · ' + pcts.length + ' of ' + students + ' students graded' + (q ? ' · Q1 ' + one(q.q1) + ' · median ' + one(q.med) + ' · Q3 ' + one(q.q3) : ''), { size: 7.5, color: pal.mute }), { before: 4, after: 2 })
}

// one course's report page, the same shape the PDF prints for that course
export function courseReportBlock(r: ReportRow, pal: Palette): string {
  const out: string[] = []
  const q = quart(r.pcts)
  const sd = stdev(r.pcts)
  const weights = (r.items ?? []).reduce((a, i) => a + (i.weight || 0), 0)
  const gradedW = (r.items ?? []).filter(i => i.graded > 0).reduce((a, i) => a + (i.weight || 0), 0)

  const left = para(run('SCHOOL OF MATHEMATICAL AND COMPUTATIONAL SCIENCES', { size: 7, bold: true, color: pal.accent, spacing: 1.1 }), { after: 1 })
    + para(run(r.code, { size: 22, bold: true, color: pal.ink }), { after: 1 })
    + para(run(r.name, { size: 12.5, bold: true, color: pal.ink }), { after: 1 })
    + para(run(r.term + (r.instructor ? ' · ' + r.instructor : ''), { size: 9, color: pal.mute }), { after: 0 })
  const right = para(run('Course report', { size: 8.4, color: pal.mute }), { align: 'right', after: 2 })
    + para(run(r.students + ' students · ' + r.pcts.length + ' graded', { size: 8.4, color: pal.mute }), { align: 'right', after: 0 })
  out.push(tableOpen([6600, 2760], NO_BORDERS) + row(cell(6600, left, { valign: 'top' }) + cell(2760, right, { valign: 'top' })) + '</w:tbl>')
  out.push(para('', { border: { side: 'bottom', color: pal.accent, size: 7 }, after: 6 }))

  const figs: [string, string][] = [
    ['Students', String(r.students)],
    ['Average', pctTxt(r.mean)],
    ['Median', q ? one(q.med) + '%' : '-'],
    ['Std deviation', sd === null ? '-' : one(sd)],
    ['Pass rate', pctTxt(r.pass)],
    ['Highest', q ? one(q.max) + '%' : '-'],
    ['Lowest', q ? one(q.min) + '%' : '-'],
    ['Weight graded', weights ? Math.round((1000 * gradedW) / weights) / 10 + '%' : '-'],
  ]
  const figCell = ([label, value]: [string, string], i: number) => cell(2340,
    para(run(label.toUpperCase(), { size: 6.2, bold: true, color: pal.mute, spacing: 0.3 }), { before: 2, after: 1 })
    + para(run(value, { size: 12.5, bold: true, color: pal.ink }), { after: 2 }),
    { grid: i === 0 ? 'left:4:' + pal.line : 'right:4:' + pal.line })
  const border = '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="' + hex(pal.line) + '"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="' + hex(pal.line) + '"/>'
    + '<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
    + '<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders>'
  out.push(section('Key figures', pal))
  out.push(tableOpen([2340, 2340, 2340, 2340], border) + row(figs.slice(0, 4).map(figCell).join('')) + row(figs.slice(4).map(figCell).join('')) + '</w:tbl>')

  out.push(section('Grade distribution', pal))
  out.push(distributionBlock(r.pcts, r.students, pal))

  const items = r.items ?? []
  const gradedItems = items.filter(i => i.graded > 0)
  const avgSubmitted = items.length ? Math.round(items.reduce((a, i) => a + i.graded, 0) / items.length) : 0
  const pairs: [string, string][] = [
    ['Assignments', String(items.length)],
    ['Items graded', String(gradedItems.length)],
    ['Lectures held', r.lectures === null ? '-' : String(r.lectures) + (r.manual.includes('lectures') ? ' †' : '')],
    ['Average attendance', r.attendance === null ? '-' : one(r.attendance) + '%' + (r.manual.includes('attendance') ? ' †' : '')],
    ['Students graded', r.graded + ' of ' + r.students],
    ['Average submitted', avgSubmitted + ' of ' + r.students],
  ]
  out.push(section('Content and engagement', pal))
  for (let i = 0; i < pairs.length; i += 2) {
    const pairCell = (k: number) => {
      const pr = pairs[k]
      if (!pr) return cell(4680, para('', { after: 0 }))
      return cell(4680, para(run(pr[0] + '  ', { size: 8.4, color: pal.mute }) + run(pr[1], { size: 8.8, bold: true, color: pal.ink }), { before: 1, after: 1 }))
    }
    out.push(tableOpen([4680, 4680], NO_BORDERS) + row(pairCell(i) + pairCell(i + 1)) + '</w:tbl>')
  }
  out.push(para(run('Lectures held and attendance come from what you entered; the export has no attendance column. Every other figure is computed from the export.', { size: 6.8, color: pal.mute }), { before: 4, after: 2 }))

  out.push(section('Course evaluation', pal))
  const sv = r.survey
  if (!sv) {
    out.push(para(run('No evaluation file uploaded for this course.', { size: 8.4, color: pal.mute }), { after: 2 }))
  } else {
    const facts: string[] = []
    if (sv.overall !== null) facts.push('Overall ' + evalTxt(sv.overall, sv.scale ?? 5))
    if (sv.responses !== null) facts.push(sv.responses + ' responses')
    if (sv.instructorMean !== null) facts.push('Instructor ' + evalTxt(sv.instructorMean, sv.scale ?? 5))
    if (sv.courseMean !== null) facts.push('Course ' + evalTxt(sv.courseMean, sv.scale ?? 5))
    out.push(para(run(facts.join(' · '), { size: 8.8, bold: true, color: pal.ink }), { after: 3 }))
    const qs = sv.questions.slice(0, 8)
    if (qs.length) {
      const head = (t: string, right = true) => para(run(t.toUpperCase(), { size: 6.6, bold: true, color: pal.mute, spacing: 0.5 }), { align: right ? 'right' : 'left', before: 1, after: 1 })
      const rows = qs.map(qq => row(
        cell(7960, para(run(qq.q, { size: 8.4, color: pal.ink }), { before: 1, after: 1 }), { bottom: { color: pal.line, size: 2 } })
        + cell(1400, para(run(evalTxt(qq.mean, sv.scale ?? 5), { size: 8.4, color: pal.ink }), { align: 'right', before: 1, after: 1 }), { bottom: { color: pal.line, size: 2 } }),
      )).join('')
      out.push(tableOpen([7960, 1400], NO_BORDERS)
        + row(cell(7960, head('Question', false), { bottom: { color: pal.accent, size: 5 } }) + cell(1400, head('Average'), { bottom: { color: pal.accent, size: 5 } }), { header: true })
        + rows + '</w:tbl>')
    }
  }

  out.push(para(run('Pass is 50% or above. Percent so far is the grade over the weight graded to date. † Entered by the instructor; every other figure is computed from the export when the report is generated.', { size: 6.8, color: pal.mute }), { before: 8, after: 0 }))
  return out.join('')
}
