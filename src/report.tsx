// Course Report and Term Reports.
//
// The report is one page of numbers a teacher can hand in: the class figures the dashboard
// already knows, the two figures only he has (attendance and how many lectures he actually
// held), and the four numbers from the university's course evaluation file. A figure he types
// wins over the one the grades give, and the grades' own value stays visible so he can put it
// back. The PDF prints the numbers only: no question list, no comments.
//
// Values he types and the evaluation file he uploads are kept in this browser, keyed by course
// and term. Nothing here writes to the database.

import { useEffect, useMemo, useRef, useState } from 'react'
import { SAMPLE_MODE } from './config'
import { sortTerms } from './terms'
import { fakeApi } from './fake'
import { realApi } from './supa'
import type { Assessment, CourseRow, Overview, TeacherRow } from './types'
import { BANDS, GradeDonut } from './whatif'
import { SegQuart } from './charts'

const api = (SAMPLE_MODE ? fakeApi : realApi) as typeof realApi

// ---------- stored values ----------
export type FigureKey = 'mean' | 'pass' | 'attendance' | 'lectures'
export type Survey = {
  file: string
  at: string
  overall: number | null
  instructorMean: number | null
  courseMean: number | null
  responses: number | null
  scale?: number
  ignored?: { ta: number; comments: number }
  instCount?: number
  courseCount?: number
  overallDist?: { v: number; n: number }[]
  // every response's own overall rating, kept so the spread can always be rebuilt
  respValues?: number[]
  released?: string | null
  questions: { q: string; mean: number }[]
}
type Saved = { manual: Partial<Record<FigureKey, number>>; survey?: Survey }

const storeKey = (course: number, term: string) => 'course-report:' + course + ':' + term
// counts of whole ratings from raw values, used both when a file is parsed and when an older
// stored survey has to be drawn without a spread of its own
function distFromValues(vals: number[] | undefined, scale: number | undefined) {
  const top = scale === 100 ? 100 : 5
  const m = new Map<number, number>()
  for (const v of vals ?? []) {
    const r = Math.round(v)
    if (r >= 1 && r <= top) m.set(r, (m.get(r) ?? 0) + 1)
  }
  return Array.from(m.entries()).map(([v, n]) => ({ v, n })).sort((a, b) => b.v - a.v)
}

function readSaved(course: number, term: string): Saved {
  try {
    const raw = localStorage.getItem(storeKey(course, term))
    const v = raw ? JSON.parse(raw) as Saved : null
    return v && typeof v === 'object' ? { manual: v.manual || {}, survey: v.survey } : { manual: {} }
  } catch { return { manual: {} } }
}
function writeSaved(course: number, term: string, v: Saved) {
  try { localStorage.setItem(storeKey(course, term), JSON.stringify(v)) } catch { /* private mode: the page still works, it just forgets */ }
}

// ---------- numbers ----------
export const one = (v: number) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1) }
export const pctTxt = (v: number | null | undefined) => v === null || v === undefined ? '-' : one(v) + '%'
// Points are printed to two places and no further: 69.22, 20, 98.
const pts2 = (v: number) => String(Math.round(v * 100) / 100)
// evaluation means come on the form's own scale: 1-5 on the university form, 0-100 on a percentage export
// evaluation figures keep two decimals: on a 1-5 form 4.02 and 4.28 must not both print as 4
const two2 = (v: number) => v.toFixed(2)
export const evalTxt = (v: number | null | undefined, scale?: number) => v === null || v === undefined ? '-' : scale === 5 ? two2(v) + ' / 5' : two2(v) + '%'
export const quart = (v: number[]) => {
  if (!v.length) return null
  const s = [...v].sort((a, b) => a - b)
  const at = (p: number) => { const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo) }
  return { q1: at(0.25), med: at(0.5), q3: at(0.75), min: s[0], max: s[s.length - 1] }
}
const meanOf = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null

type Figures = {
  students: number
  graded: number
  pcts: number[]
  mean: number | null
  pass: number | null
  attendance: number | null
  lectures: number | null
  quart: { q1: number; med: number; q3: number; min: number; max: number } | null
}

function figuresOf(o: Overview | null): Figures {
  const pcts = (o?.students ?? []).map((s: TeacherRow) => s.percent_so_far).filter((v): v is number => v !== null)
  const pass = pcts.length ? (100 * pcts.filter(v => v >= 50).length) / pcts.length : null
  return { students: (o?.students ?? []).length, graded: pcts.length, pcts, mean: meanOf(pcts), pass, attendance: null, lectures: null, quart: quart(pcts) }
}

// ---------- the university evaluation file ----------
// Sheet1 only. Every column whose heading mentions a comment is dropped, and the teaching
// assistant block is dropped with it: the report is about the instructor and the course.
const COMMENT = /comment|remark|written|verbatim|feedback text/i
const TA = /\bta\b|teaching\s*assistant|assistant/i
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && isFinite(v)) return v
  if (typeof v === 'string') {
    const t = v.trim().replace('%', '').replace(',', '.')
    if (t && /^-?\d+(\.\d+)?$/.test(t)) { const n = Number(t); return isFinite(n) ? n : null }
  }
  return null
}

const COMMENT_H = /comment|what do you like|what would you have done/i
const TA_H = /(^|[^a-z])ta([^a-z]|$)|teaching assistant/i
const COURSE_H = /course|reading material|tests? and assignments?|workload|materials/i
const INST_H = /instructor|teacher|lecturer/i
const INST_LEAD = /^\s*the\s+(instructor|teacher|lecturer)/i

// The university export is one row per student response, one column per question, with the TA
// block and the free-text comment columns sitting between the instructor and course questions.
// readEvaluation reads the question headings, keeps the instructor and course columns, drops the
// TA block and every comment column, and returns the four numbers the report prints.
export async function readEvaluation(buf: ArrayBuffer): Promise<Survey> {
  // the spreadsheet reader is only fetched when a file is actually uploaded
  const XLSX = await import('xlsx')
  const wb = XLSX.read(buf, { type: 'array' })
  const sheetName = wb.SheetNames.find(n => /^sheet1$/i.test(n.trim())) ?? wb.SheetNames[0]
  if (!sheetName) throw new Error('The file has no sheets.')
  // read the sheet cell by cell, by column letter, so every row lines up with its headings even
  // when the export leaves a cell empty
  const ws = wb.Sheets[sheetName]
  const ref = XLSX.utils.decode_range(ws['!ref'] || 'A1')
  const rows: unknown[][] = []
  for (let r = ref.s.r; r <= ref.e.r; r++) {
    const row: unknown[] = []
    let any = false
    for (let c = ref.s.c; c <= ref.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as { v?: unknown } | undefined
      const v = cell && cell.v !== undefined && cell.v !== null ? cell.v : ''
      if (String(v).trim() !== '') any = true
      row.push(v)
    }
    if (any) rows.push(row)
  }

  // the heading row: the row that names the most questions
  let head = -1
  let best = 0
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i].map(c => String(c ?? '').trim())
    const n = r.filter(c => c.length > 8 && !/^-?\d+([.,]\d+)?$/.test(c)).length
    if (n > best) { best = n; head = i }
  }
  if (head < 0 || best < 3) throw new Error('I could not find the question headings in Sheet1. Expected the row of question text above one row per response.')

  const headings = rows[head].map(c => String(c ?? '').trim())
  const body = rows.slice(head + 1)
  const kind = headings.map(h => {
    if (!h) return 'other'
    if (COMMENT_H.test(h)) return 'comment'
    if (TA_H.test(h)) return 'ta'
    // "The instructor communicated the course content clearly" is an instructor question
    if (INST_LEAD.test(h)) return 'inst'
    if (COURSE_H.test(h)) return 'course'
    if (INST_H.test(h)) return 'inst'
    return 'other'
  })

  const items: { q: string; mean: number; kind: 'inst' | 'course'; vals: number[] }[] = []
  let taCols = 0
  let commentCols = 0
  headings.forEach((h, c) => {
    const k = kind[c]
    if (k === 'ta') { taCols++; return }
    if (k === 'comment') { commentCols++; return }
    if (k !== 'inst' && k !== 'course') return
    const vals = body.map(r => num(r[c])).filter((v): v is number => v !== null)
    if (!vals.length) return
    items.push({ q: h, mean: vals.reduce((a, b) => a + b, 0) / vals.length, kind: k, vals })
  })

  const qcols = headings.map((_, c) => c).filter(c => kind[c] === 'inst' || kind[c] === 'course')
  const answered = body.filter(r => qcols.some(c => num(r[c]) !== null)).length

  if (!items.length) throw new Error('No numeric answers under the question headings in Sheet1.')

  const instItems = items.filter(i => i.kind === 'inst')
  const courseItems = items.filter(i => i.kind === 'course')
  const overallItem = instItems.find(i => /overall/i.test(i.q))
  const instructorMean = meanOf(instItems.map(i => i.mean))
  const courseMean = meanOf(courseItems.map(i => i.mean))
  const top = Math.max(...items.map(i => i.mean))
  const scaleGuess = top > 10 ? 100 : 5
  // one rating per response: the Overall column when the file has one, otherwise that response's
  // own average across the instructor questions. Either way the spread is a real count of people.
  const instCols = headings.map((_, c) => c).filter(c => kind[c] === 'inst')
  const respValues = overallItem
    ? overallItem.vals.slice()
    : body.map(r => {
        const vs = instCols.map(c => num(r[c])).filter((v): v is number => v !== null)
        return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null
      }).filter((v): v is number => v !== null)
  const overallDist = distFromValues(respValues, scaleGuess)
  // when the export carries a completion timestamp, the report can say when the survey closed
  let released: string | null = null
  const timeCol = headings.findIndex(h => /completion|end time|submitted|timestamp/i.test(h))
  if (timeCol >= 0) {
    const when = body.map(r => r[timeCol]).map(v => {
      if (typeof v === 'number' && v > 20000) return new Date(Math.round((v - 25569) * 86400000))
      const d = new Date(String(v ?? ''))
      return isNaN(d.getTime()) ? null : d
    }).filter((d): d is Date => d !== null)
    if (when.length) released = new Date(Math.max(...when.map(d => d.getTime()))).toISOString()
  }
  return {
    file: '',
    at: new Date().toISOString(),
    overall: overallItem ? overallItem.mean : instructorMean,
    instructorMean,
    courseMean,
    responses: answered || null,
    scale: scaleGuess,
    ignored: { ta: taCols, comments: commentCols },
    instCount: instItems.length,
    courseCount: courseItems.length,
    overallDist,
    respValues,
    released,
    questions: [...instItems, ...courseItems].map(i => ({ q: i.q, mean: i.mean })),
  }
}

// ---------- the PDF ----------
let pdfLibs: Promise<PdfMake> | null = null
type PdfBuffer = Uint8Array | ArrayBuffer
type PdfMake = {
  vfs?: Record<string, string>
  fonts?: Record<string, unknown>
  createPdf: (def: unknown) => { getBuffer: (cb: (b: PdfBuffer) => void, err?: (e: unknown) => void) => unknown }
}
// the dashboard's own PDF library carries PTSerif inside its bundle and nothing else: naming a
// font it does not carry makes it reach for the network, and on a phone that never comes back
const PTSERIF = { normal: 'PTSerif-Regular.ttf', bold: 'PTSerif-Bold.ttf', italics: 'PTSerif-Italic.ttf', bolditalics: 'PTSerif-BoldItalic.ttf' }
function withFonts(pdf: PdfMake): PdfMake {
  if (!pdf.fonts || !pdf.fonts.PTSerif) pdf.fonts = { ...(pdf.fonts || {}), PTSerif: PTSERIF }
  return pdf
}
function ensurePdf(): Promise<PdfMake> {
  const w = window as unknown as { pdfMake?: PdfMake }
  if (w.pdfMake) return Promise.resolve(withFonts(w.pdfMake))
  if (!pdfLibs) {
    pdfLibs = new Promise<PdfMake>((resolve, reject) => {
      const base = location.origin + location.pathname.replace(/[^/]*$/, '')
      const s = document.createElement('script')
      s.src = new URL('generator/pdf-libs.js', base).href
      s.onload = () => w.pdfMake ? resolve(withFonts(w.pdfMake)) : reject(new Error('the PDF library did not start'))
      s.onerror = () => { pdfLibs = null; reject(new Error('the PDF library could not be loaded')) }
      document.head.append(s)
    })
  }
  return pdfLibs
}

export type ReportItem = { name: string; weight: number; graded: number; mean: number | null; disc?: number | null; bonus?: boolean }

export type ReportRow = {
  code: string
  name: string
  term: string
  instructor: string
  students: number
  graded: number
  mean: number | null
  pass: number | null
  attendance: number | null
  lectures: number | null
  manual: FigureKey[]
  pcts: number[]
  // true when any student in the course carries an adjusted final grade, so the legend can say what
  // "percent so far" means on this page
  adjusted?: boolean
  gradeStudents?: { name: string; email: string; pct: number | null }[]
  // null when the caller does not know the assessments (term reports), which drops the block
  items: ReportItem[] | null
  survey: Survey | null
}

// ---------- the palette the document prints in ----------
export type Palette = { accent: string; ink: string; mute: string; line: string; tint: string; track: string; series: string[]; letters: string[] }
const PAL_FALLBACK: Palette = { accent: '#8F0D40', ink: '#1A1428', mute: '#5F5A72', line: '#D9DBE6', tint: '#F8E9F0', track: '#EFEAF0', series: ['#7d9a3a', '#e0bd55', '#e39a52', '#a8345a'], letters: ['#4d6a1f', '#5f7e2a', '#7d9a3a', '#a3b94c', '#cbc450', '#e0bd55', '#e8a94a', '#e39a52', '#d9803a', '#c9602f', '#b84a3a', '#a8345a', '#6e1530'] }

const rgbOf = (c: string): [number, number, number] | null => {
  const h = c.trim()
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h)
  if (m) {
    const v = m[1].length === 3 ? m[1].split('').map(x => x + x).join('') : m[1]
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]
  }
  const r = /^rgba?\(([^)]+)\)$/i.exec(h)
  if (r) {
    const p = r[1].split(',').map(x => parseFloat(x))
    if (p.length >= 3 && p.slice(0, 3).every(n => isFinite(n))) return [p[0], p[1], p[2]]
  }
  return null
}
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
// t = how much of b is mixed in
const mix = (a: string, b: string, t: number) => {
  const A = rgbOf(a), B = rgbOf(b)
  if (!A || !B) return a
  return '#' + hex2(A[0] + (B[0] - A[0]) * t) + hex2(A[1] + (B[1] - A[1]) * t) + hex2(A[2] + (B[2] - A[2]) * t)
}
const lum = (c: string) => {
  const A = rgbOf(c)
  if (!A) return 0
  const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4) }
  return 0.2126 * f(A[0]) + 0.7152 * f(A[1]) + 0.0722 * f(A[2])
}
const contrastOnWhite = (c: string) => 1.05 / (lum(c) + 0.05)

// The report follows the dashboard's theme: the accent comes from --or, the body from --ink.
// A light accent is darkened until it reads on paper instead of being printed pale.
export function themePalette(): Palette {
  const el = typeof document !== 'undefined' ? document.documentElement : null
  if (!el || typeof getComputedStyle !== 'function') return PAL_FALLBACK
  const cs = getComputedStyle(el)
  const v = (n: string, fb: string) => (cs.getPropertyValue(n) || '').trim() || fb
  const raw = v('--or', PAL_FALLBACK.accent)
  const ink = v('--ink', PAL_FALLBACK.ink)
  let accent = raw
  for (let i = 0; i < 8 && contrastOnWhite(accent) < 4.5; i++) accent = mix(accent, ink, 0.22)
  // the dashboard's own chart colours: the quartile ramp the screen draws with, read from the
  // theme so the sheet and the page never disagree about what colour a quartile is
  const series = ['--rq1', '--rq3', '--rq5', '--rq7'].map((n, i) => v(n, PAL_FALLBACK.series[i]))
  const letters = Array.from({ length: 13 }, (_, i) => v('--rg' + (i + 1), PAL_FALLBACK.letters[i]))
  return {
    accent,
    ink,
    mute: v('--mute', PAL_FALLBACK.mute),
    line: v('--line', PAL_FALLBACK.line),
    tint: mix(accent, '#ffffff', 0.9),
    track: mix(accent, '#ffffff', 0.93),
    series,
    letters,
  }
}

// ---------- the page ----------
const SECT = (t: string, pal: Palette): Record<string, unknown> => ({
  text: t.toUpperCase(), fontSize: 7.4, bold: true, color: pal.accent, characterSpacing: 1.1,
  margin: [0, 14.17, 0, 3] as [number, number, number, number],
})
const rule = (pal: Palette, w = 0.9, top = 5, bottom = 5) => ({
  table: { widths: ['*'], body: [[{ text: '', fontSize: 1 }]] },
  layout: { hLineWidth: (i: number) => i === 0 ? 0 : w, vLineWidth: () => 0, hLineColor: () => pal.accent, paddingTop: () => 0, paddingBottom: () => 0 },
  margin: [0, top, 0, bottom] as [number, number, number, number],
})
const cellLabel = (t: string, pal: Palette) => ({ text: t.toUpperCase(), fontSize: 6.6, bold: true, color: pal.mute, characterSpacing: 0.5 })
const two = (label: string, value: string, pal: Palette): Record<string, unknown> => ({
  columns: [
    { text: label, color: pal.mute, fontSize: 9, width: 240 },
    { text: value, bold: true, fontSize: 11, color: pal.ink, alignment: 'right', width: '*' },
  ],
  margin: [0, 2, 0, 2] as [number, number, number, number],
})

const stdev = (v: number[]) => {
  if (v.length < 2) return null
  const m = v.reduce((a, b) => a + b, 0) / v.length
  return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (v.length - 1))
}
const wordOf = (n: number) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n)
export const sentence = (n: number) => n === 0 ? 'No students' : (n <= 10 ? wordOf(n) : String(n)) + (n === 1 ? ' student' : ' students')

export const BAND_ROWS: [string, number, number][] = [
  ['0 – 9', 0, 10], ['10 – 19', 10, 20], ['20 – 29', 20, 30], ['30 – 39', 30, 40], ['40 – 49', 40, 50],
  ['50 – 59', 50, 60], ['60 – 69', 60, 70], ['70 – 79', 70, 80], ['80 – 89', 80, 90], ['90 – 100', 90, 101],
]

function keyFigures(r: ReportRow, pal: Palette) {
  const q = quart(r.pcts)
  const sd = stdev(r.pcts)
  const weights = (r.items ?? []).reduce((a, i) => a + (i.weight || 0), 0)
  const gradedW = (r.items ?? []).filter(i => i.graded > 0).reduce((a, i) => a + (i.weight || 0), 0)
  const cells: [string, string][] = [
    ['Students', String(r.students)],
    ['Average', pctTxt(r.mean)],
    ['Median', q ? one(q.med) + '%' : '-'],
    ['Std deviation', sd === null ? '-' : one(sd)],
    ['Pass rate', pctTxt(r.pass)],
    ['Highest', q ? one(q.max) + '%' : '-'],
    ['Lowest', q ? one(q.min) + '%' : '-'],
    ['Weight graded', weights ? Math.round((1000 * gradedW) / weights) / 10 + '%' : '-'],
  ]
  const cell = ([label, value]: [string, string]) => ({
    stack: [
      { text: label.toUpperCase(), fontSize: 6.2, bold: true, color: pal.mute, characterSpacing: 0.3 },
      { text: value, fontSize: 12.5, bold: true, color: pal.ink, margin: [0, 2, 0, 0] as [number, number, number, number] },
    ],
    margin: [5, 4, 5, 4] as [number, number, number, number],
  })
  return {
    table: {
      widths: ['*', '*', '*', '*'],
      body: [cells.slice(0, 4).map(cell), cells.slice(4).map(cell)],
    },
    layout: {
      hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => pal.line, vLineColor: () => pal.line,
      paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0,
    },
  }
}

function distributionTable(r: ReportRow, pal: Palette, labelSize = 8.6) {
  const total = r.pcts.length
  const counts = BAND_ROWS.map(([, lo, hi]) => r.pcts.filter(v => v >= lo && v < hi).length)
  const max = Math.max(1, ...counts)
  const TRACK = 318
  const head = ['Band', 'Distribution', '', 'Students', 'Share'].map((t, i) => ({
    text: t.toUpperCase(), fontSize: 6.6, bold: true, color: pal.mute,
    alignment: i >= 3 ? 'right' as const : 'left' as const, characterSpacing: 0.5,
  }))
  const rows = BAND_ROWS.map(([label], i) => {
    const n = counts[i]
    const share = total ? (100 * n) / total : 0
    return [
      { text: label, fontSize: labelSize, color: pal.ink },
      { canvas: [
        { type: 'rect', x: 0, y: 2, w: TRACK, h: 5.5, color: pal.track },
        ...(n > 0 ? [{ type: 'rect', x: 0, y: 2, w: Math.max(1.2, (TRACK * n) / max), h: 5.5, color: pal.accent }] : []),
      ] },
      { text: '', fontSize: 1 },
      { text: String(n), fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
      { text: total ? one(share) + '%' : '-', fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
    ]
  })
  return {
    table: { headerRows: 1, widths: [46, TRACK, 6, 46, 42], body: [head, ...rows] },
    layout: {
      hLineWidth: (i: number) => i === 0 ? 0 : (i === 1 ? 0.6 : 0.3),
      vLineWidth: () => 0, hLineColor: (i: number) => i === 1 ? pal.accent : pal.line,
      paddingTop: () => 1.0, paddingBottom: () => 1.0, paddingLeft: () => 0, paddingRight: () => 0,
    },
  }
}

const LETTER_ROWS = [
  ['A+', 91], ['A', 85], ['A-', 80], ['B+', 77], ['B', 74], ['B-', 70],
  ['C+', 67], ['C', 64], ['C-', 60], ['D+', 57], ['D', 54], ['D-', 50], ['F', 0],
] as const

function letterOf(pct: number): string {
  const rounded = Math.round(pct)
  return LETTER_ROWS.find(([, min]) => rounded >= min)?.[0] ?? 'F'
}

function studentsByLetterTable(r: ReportRow, pal: Palette) {
  const students = r.gradeStudents ?? []
  const head = ['Grade', 'Count'].map((t, i) => ({
    text: t.toUpperCase(), fontSize: 6.6, bold: true, color: pal.mute,
    alignment: i === 0 ? 'left' as const : 'right' as const, characterSpacing: 0.5,
  }))
  const rows = LETTER_ROWS.flatMap(([letter]) => {
    const members = students
      .filter(s => s.pct !== null && letterOf(s.pct) === letter)
      .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
    return members.length ? [[
      { text: letter, fontSize: 8.6, bold: true, color: pal.ink },
      { text: String(members.length), fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
    ]] : []
  })
  return {
    table: { headerRows: 1, widths: [46, '*'], body: [head, ...rows] },
    layout: {
      hLineWidth: (i: number) => i === 0 ? 0 : (i === 1 ? 0.6 : 0.3),
      vLineWidth: () => 0, hLineColor: (i: number) => i === 1 ? pal.accent : pal.line,
      paddingTop: () => 1.2, paddingBottom: () => 1.2, paddingLeft: () => 0, paddingRight: () => 0,
    },
  }
}

function gradeLetterDonut(r: ReportRow, pal: Palette) {
  const letters = LETTER_ROWS.map(([letter]) => letter)
  const counts = LETTER_ROWS.map(([letter]) =>
    (r.gradeStudents ?? []).filter(s => s.pct !== null && letterOf(s.pct) === letter).length)
  const total = counts.reduce((a, n) => a + n, 0)
  const colors = ['#4d6a1f', '#5f7e2a', '#7d9a3a', '#a3b94c', '#cbc450', '#e0bd55',
    '#e8a94a', '#e39a52', '#d9803a', '#c9602f', '#b84a3a', '#a8345a', '#6e1530']
  const N = 20
  const raw = counts.map(count => total > 0 ? count * N / total : 0)
  const cnt = raw.map(Math.floor)
  let left = N - cnt.reduce((a, n) => a + n, 0)
  raw.map((n, i) => ({ i, f: n - Math.floor(n) })).sort((a, b) => b.f - a.f).forEach(x => {
    if (left > 0 && counts[x.i] > 0) { cnt[x.i]++; left-- }
  })
  const own: number[] = []
  cnt.forEach((n, i) => { for (let k = 0; k < n; k++) own.push(i) })
  const point = (r: number, a: number) => `${(70 + r * Math.cos(a)).toFixed(2)} ${(70 + r * Math.sin(a)).toFixed(2)}`
  const arc = (r0: number, r1: number, a0: number, a1: number) =>
    `M${point(r1, a0)} A${r1} ${r1} 0 0 1 ${point(r1, a1)} L${point(r0, a1)} A${r0} ${r0} 0 0 0 ${point(r0, a0)} Z`
  const segments = Array.from({ length: N }, (_, i) => {
    const a0 = i / N * 2 * Math.PI - Math.PI / 2
    const a1 = (i + 1) / N * 2 * Math.PI - Math.PI / 2 - 0.06
    const letterIndex = own[i]
    if (letterIndex === undefined) {
      return `<path d="${arc(55, 68, a0, a1)}" fill="${pal.track}"/><path d="${arc(46, 54, a0, a1)}" fill="${pal.track}"/>`
    }
    return `<path d="${arc(55, 68, a0, a1)}" fill="${colors[letterIndex]}"/><path d="${arc(46, 54, a0, a1)}" fill="${colors[letterIndex]}"/>`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140">${segments}<text x="70" y="76" text-anchor="middle" font-family="Cairo, Arial" font-size="28" font-weight="700" fill="${pal.ink}">${total}</text></svg>`
  const legend = letters.flatMap((letter, i) => counts[i] > 0 ? [{
    columns: [
      { width: 8, canvas: [{ type: 'rect', x: 0, y: 2, w: 8, h: 8, color: colors[i] }] },
      { width: 34, text: letter, fontSize: 8.2, bold: true, color: pal.ink },
      { width: '*', text: `${counts[i]} (${one(total ? 100 * counts[i] / total : 0)}%)`, fontSize: 8.2, color: pal.ink, alignment: 'right' as const },
    ],
    margin: [0, 1.5, 0, 1.5] as [number, number, number, number],
  }] : [])
  return {
    columns: [
      { width: 150, svg, fit: [150, 150] as [number, number] },
      { width: '*', stack: legend },
    ],
  }
}

function gradeDistributionMatch(r: ReportRow, pal: Palette) {
  const counts = BAND_ROWS.map(([, lo, hi]) => r.pcts.filter(v => v >= lo && v < hi).length)
  const max = Math.max(1, ...counts)
  const bars = BAND_ROWS.map(([label], i) => ({
    columns: [
      { width: 58, text: label, fontSize: 8.2, color: pal.ink },
      { width: '*', canvas: [
        { type: 'rect', x: 0, y: 2, w: 420, h: 5.5, color: pal.track },
        ...(counts[i] > 0 ? [{ type: 'rect', x: 0, y: 2, w: Math.max(1.2, 420 * counts[i] / max), h: 5.5, color: pal.accent }] : []),
      ] },
      { width: 58, text: counts[i] + ' · ' + one(r.pcts.length ? 100 * counts[i] / r.pcts.length : 0) + '%', fontSize: 8.2, color: pal.ink, alignment: 'right' as const },
    ],
    margin: [0, 0, 0, 0] as [number, number, number, number],
  }))
  const q = quart(r.pcts)
  const quartileNames = ['Q4 (top)', 'Q3', 'Q2', 'Q1 (bottom)']
  const quartileCounts = [
    r.pcts.filter(v => q !== null && v >= q.q3).length,
    r.pcts.filter(v => q !== null && v >= q.med && v < q.q3).length,
    r.pcts.filter(v => q !== null && v >= q.q1 && v < q.med).length,
    r.pcts.filter(v => q !== null && v < q.q1).length,
  ]
  const quartileTotal = quartileCounts.reduce((a, n) => a + n, 0)
  const quartileColors = ['#7d9a3a', '#e0bd55', '#e39a52', '#a8345a']
  const qRaw = quartileCounts.map(n => quartileTotal > 0 ? n * 20 / quartileTotal : 0)
  const qCnt = qRaw.map(Math.floor)
  let qLeft = 20 - qCnt.reduce((a, n) => a + n, 0)
  qRaw.map((n, i) => ({ i, f: n - Math.floor(n) })).sort((a, b) => b.f - a.f).forEach(x => {
    if (qLeft > 0 && quartileCounts[x.i] > 0) { qCnt[x.i]++; qLeft-- }
  })
  const qOwn: number[] = []
  qCnt.forEach((n, i) => { for (let k = 0; k < n; k++) qOwn.push(i) })
  const qPoint = (r: number, a: number) => `${(70 + r * Math.cos(a)).toFixed(2)} ${(70 + r * Math.sin(a)).toFixed(2)}`
  const qArc = (r0: number, r1: number, a0: number, a1: number) =>
    `M${qPoint(r1, a0)} A${r1} ${r1} 0 0 1 ${qPoint(r1, a1)} L${qPoint(r0, a1)} A${r0} ${r0} 0 0 0 ${qPoint(r0, a0)} Z`
  const qSegments = Array.from({ length: 20 }, (_, i) => {
    const a0 = i / 20 * 2 * Math.PI - Math.PI / 2
    const a1 = (i + 1) / 20 * 2 * Math.PI - Math.PI / 2 - 0.06
    const idx = qOwn[i]
    if (idx === undefined) return `<path d="${qArc(55, 68, a0, a1)}" fill="${pal.track}"/><path d="${qArc(46, 54, a0, a1)}" fill="${pal.track}"/>`
    return `<path d="${qArc(55, 68, a0, a1)}" fill="${quartileColors[idx]}"/><path d="${qArc(46, 54, a0, a1)}" fill="${quartileColors[idx]}"/>`
  }).join('')
  const qSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140">${qSegments}<text x="70" y="76" text-anchor="middle" font-family="Cairo, Arial" font-size="28" font-weight="700" fill="${pal.ink}">${quartileTotal}</text></svg>`
  const qLegend = quartileNames.flatMap((name, i) => quartileCounts[i] > 0 ? [{
    columns: [
      { width: 8, canvas: [{ type: 'rect', x: 0, y: 2, w: 8, h: 8, color: quartileColors[i] }] },
      { width: 58, text: name, fontSize: 8.2, bold: true, color: pal.ink },
      { width: '*', text: `${quartileCounts[i]} (${one(quartileTotal ? 100 * quartileCounts[i] / quartileTotal : 0)}%)`, fontSize: 8.2, color: pal.ink, alignment: 'right' as const },
    ],
    margin: [0, 1.5, 0, 1.5] as [number, number, number, number],
  }] : [])
  return {
    stack: [
      {
        columns: [
          { width: '*', stack: [SECT('Students by letter', pal), gradeLetterDonut(r, pal)] },
          { width: '*', stack: [
            SECT('Students by quartile', pal),
            { columns: [{ width: 150, svg: qSvg, fit: [150, 150] as [number, number] }, { width: '*', stack: qLegend }] },
          ] },
        ],
        columnGap: 12,
      },
      SECT('How the class is spread', pal),
      ...bars,
    ]
  }
}

function itemsTable(r: ReportRow, pal: Palette, s = 1) {
  const items = r.items ?? []
  const head = ['Item', 'Weight', 'Submitted', 'Rate', 'Average', 'Discrimination'].map((t, i) => ({
    text: t.toUpperCase(), fontSize: 6.6 * s, bold: true, color: pal.mute,
    alignment: i === 0 ? 'left' as const : 'right' as const, characterSpacing: 0.5,
  }))
  const rows = items.map(i => {
    const rate = r.students ? (100 * i.graded) / r.students : 0
    return [
      { text: i.name, fontSize: 8.6 * s, color: pal.ink },
      { text: i.bonus ? 'bonus' : i.weight ? one(i.weight) + '%' : '-', fontSize: 8.6 * s, alignment: 'right' as const, color: i.bonus ? pal.mute : pal.ink },
      { text: i.graded + ' of ' + r.students, fontSize: 8.6 * s, alignment: 'right' as const, color: pal.ink },
      { text: one(rate) + '%', fontSize: 8.6 * s, alignment: 'right' as const, color: pal.ink },
      { text: i.mean === null ? '-' : one(i.mean) + '%', fontSize: 8.6 * s, alignment: 'right' as const, color: pal.ink },
      { text: i.disc === null || i.disc === undefined ? '\u2013' : i.disc.toFixed(1), fontSize: 8.6 * s, alignment: 'right' as const, color: pal.ink },
    ]
  })
  const totalW = items.filter(i => !i.bonus).reduce((a, i) => a + (i.weight || 0), 0)
  const avgGraded = items.length ? Math.round(items.reduce((a, i) => a + i.graded, 0) / items.length) : 0
  const avgRate = items.length ? items.reduce((a, i) => a + (r.students ? (100 * i.graded) / r.students : 0), 0) / items.length : 0
  const total = [
    { text: 'Course', fontSize: 8.8 * s, bold: true, color: pal.accent },
    { text: totalW ? '100%' : '-', fontSize: 8.8 * s, bold: true, alignment: 'right' as const, color: pal.accent },
    { text: avgGraded + ' of ' + r.students + ' avg', fontSize: 8.8 * s, bold: true, alignment: 'right' as const, color: pal.accent },
    { text: one(avgRate) + '%', fontSize: 8.8 * s, bold: true, alignment: 'right' as const, color: pal.accent },
    { text: pctTxt(r.mean), fontSize: 8.8 * s, bold: true, alignment: 'right' as const, color: pal.accent },
    // the course as a whole is not an item: the figure has no meaning on this row
    { text: '\u2013', fontSize: 8.8 * s, bold: true, alignment: 'right' as const, color: pal.accent },
  ]
  return {
    table: { headerRows: 1, widths: ['*', 50, 66, 40, 40, 58], body: [head, ...rows, total] },
    layout: {
      hLineWidth: (i: number) => i === 0 ? 0 : (i === 1 ? 0.6 : 0.3),
      vLineWidth: () => 0, hLineColor: (i: number) => i === 1 ? pal.accent : pal.line,
      paddingTop: () => 1.2 * s, paddingBottom: () => 1.2 * s, paddingLeft: () => 0, paddingRight: () => 0,
    },
  }
}

const SURVEY_W = 250

function contentAndSurvey(r: ReportRow, pal: Palette) {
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
  const rows: Record<string, unknown>[] = []
  for (let i = 0; i < pairs.length; i += 2) {
    rows.push({
      columns: [
        { width: '*', text: pairs[i][0], fontSize: 8.4, color: pal.mute },
        { width: 34, text: pairs[i][1], fontSize: 8.8, bold: true, color: pal.ink, alignment: 'right' },
        { width: 12, text: '' },
        ...(pairs[i + 1] ? [
          { width: '*', text: pairs[i + 1][0], fontSize: 8.4, color: pal.mute },
          { width: 34, text: pairs[i + 1][1], fontSize: 8.8, bold: true, color: pal.ink, alignment: 'right' },
        ] : [{ width: '*', text: '' }, { width: 34, text: '' }]),
      ],
      margin: [0, 2.5, 0, 2.5] as [number, number, number, number],
    })
  }
  const left: Record<string, unknown> = {
    stack: [
      SECT('Content and engagement', pal),
      ...rows,
      {
        text: 'Lectures held and attendance come from what you entered; the export has no attendance column. Every other figure is computed from the export.',
        fontSize: 6.8, color: pal.mute, margin: [0, 6, 0, 0] as [number, number, number, number],
      },
    ],
  }

  const s = r.survey
  const right: Record<string, unknown> = { stack: [] as Record<string, unknown>[] }
  const stack = right.stack as Record<string, unknown>[]
  stack.push(SECT('Course Evaluation', pal))
  if (!s) {
    stack.push({ text: 'No evaluation file uploaded for this course.', fontSize: 8.4, color: pal.mute })
  } else {
    const scaleTxt = s.scale === 5 ? 'out of 5' : 'out of 100'
    const when = s.released ? ' · released ' + new Date(s.released).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : ''
    stack.push({
      columns: [
        { width: 'auto', text: evalTxt(s.overall, s.scale).replace(' / 5', '').replace('%', ''), fontSize: 24, bold: true, color: pal.accent },
        { width: '*', text: scaleTxt + when, fontSize: 7.4, color: pal.mute, margin: [7, 13, 0, 0] as [number, number, number, number] },
      ],
      margin: [0, 0, 0, 5] as [number, number, number, number],
    })
    // the two secondary ratings sit in their own cards under the hero, not as a line of text at the foot
    const card = (label: string, val: string) => ({
      stack: [
        { text: label.toUpperCase(), fontSize: 5.9, bold: true, color: pal.mute, characterSpacing: 0.3 },
        { text: val, fontSize: 11.5, bold: true, color: pal.accent, margin: [0, 2, 0, 0] as [number, number, number, number] },
      ],
    })
    stack.push({
      table: {
        widths: ['*', '*'],
        body: [[
          card('Instructor questions', evalTxt(s.instructorMean, s.scale)),
          card('Course average', evalTxt(s.courseMean, s.scale)),
        ]],
      },
      layout: {
        hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => pal.line, vLineColor: () => pal.line,
        paddingTop: () => 4, paddingBottom: () => 4, paddingLeft: () => 5, paddingRight: () => 5,
      },
      margin: [0, 0, 0, 6] as [number, number, number, number],
    })
    // a survey stored before the spread was kept still draws: rebuild it from the raw ratings
    const stored = (s.overallDist ?? []).filter(d => d && Number.isFinite(d.v) && Number.isFinite(d.n))
    const dist = stored.length && stored.some(d => d.n > 0) ? stored : distFromValues(s.respValues, s.scale)
    const counts = new Map(dist.map(d => [d.v, d.n]))
    const values = s.scale === 5 ? [5, 4, 3, 2, 1] : dist.map(d => d.v)
    const max = Math.max(1, ...values.map(v => counts.get(v) ?? 0))
    const TRACK = SURVEY_W - 14 - 22 - 6
    if (!dist.length) stack.push({
      text: 'The file this was read from does not carry the per-rating spread. Upload the evaluation file again to show it.',
      fontSize: 7.4, color: pal.mute, margin: [0, 4, 0, 0] as [number, number, number, number],
    })
    for (const v of (dist.length ? values : [])) {
      const n = counts.get(v) ?? 0
      stack.push({
        columns: [
          { width: 12, text: String(v), fontSize: 7.8, color: pal.mute },
          { width: TRACK + 6, canvas: [
            { type: 'rect', x: 0, y: 2, w: TRACK, h: 5.5, color: pal.track },
            ...(n > 0 ? [{ type: 'rect', x: 0, y: 2, w: Math.max(1.2, (TRACK * n) / max), h: 5.5, color: pal.accent }] : []),
          ] },
          { width: 22, text: String(n), fontSize: 7.8, color: pal.ink, alignment: 'right' as const },
        ],
        margin: [0, 1.6, 0, 1.6] as [number, number, number, number],
      })
    }
    // the class size is named whenever there is one to name: a file that holds more responses than
    // this course has students says so rather than printing a rate above 100%
    const resp = s.responses ?? null
    const line = resp === null
      ? 'Responses are not in the file · ' + r.students + ' students on the course.'
      : resp > r.students
        ? resp + ' responses in the file · ' + r.students + ' students on the course.'
        : resp + ' responses of ' + r.students + ' students, ' + one(r.students ? (100 * resp) / r.students : 0) + '% response rate.'
    stack.push({
      text: line,
      fontSize: 7.4, color: pal.mute, margin: [0, 5, 0, 0] as [number, number, number, number],
    })
  }

  return { table: { widths: ['*', SURVEY_W], body: [[left, right]] }, layout: 'noBorders' }
}

function horizontalHistogram(pcts: number[], pal: Palette) {
  const counts = BAND_ROWS.map(([, lo, hi]) => pcts.filter(v => v >= lo && v < hi).length)
  const max = Math.max(1, ...counts)
  return {
    stack: [
      ...BAND_ROWS.map(([label], i) => ({
        columns: [
          { width: 40, text: label, fontSize: 7.1, color: pal.ink },
          { width: 130, canvas: [
            { type: 'rect', x: 0, y: 2, w: 130, h: 5.5, color: pal.track },
            ...(counts[i] > 0 ? [{ type: 'rect', x: 0, y: 2, w: Math.max(2, 130 * counts[i] / max), h: 5.5, color: pal.accent }] : []),
          ] },
        ],
        margin: [0, 1.2, 0, 1.2] as [number, number, number, number],
      })),
    ]
  }
}

function gradeDistributionSideBySide(r: ReportRow, pal: Palette) {
  return {
    columns: [
      { width: 170, stack: [horizontalHistogram(r.pcts, pal)] },
      { width: 104, stack: [
        { text: 'STUDENTS BY GRADE', fontSize: 6.6, bold: true, color: pal.mute, characterSpacing: 0.5, margin: [0, 0, 0, 4] as [number, number, number, number] },
        studentsByLetterTable(r, pal),
      ] },
    ],
    columnGap: 28,
  }
}


// The class average on each graded assessment, drawn the same way on the page and on the sheet:
// every item gets a point and its own name on the axis, rotated so a course with a dozen items
// still shows all of them.
function LevelChart({ items }: { items: { name: string; mean: number | null }[] }) {
  const pts = items.filter((i): i is { name: string; mean: number } => i.mean !== null)
  if (pts.length < 2) return <p className="muted">Not enough graded items to plot.</p>
  const W = 380, H = 210, padL = 36, padR = 12, padT = 18, padB = 70
  const iw = W - padL - padR, ih = H - padT - padB
  const px = (i: number) => padL + (iw * i) / (pts.length - 1)
  const py = (v: number) => padT + ih * (1 - Math.max(0, Math.min(100, v)) / 100)
  const fs = Math.max(7.8, Math.min(11, 190 / pts.length))
  const line = pts.map((it, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)} ${py(it.mean).toFixed(1)}`).join(' ')
  return <svg className="lvlchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Class average on each graded assessment">
    {[0, 25, 50, 75, 100].map(v => <g key={v}>
      <line x1={padL} y1={py(v)} x2={padL + iw} y2={py(v)} stroke="var(--line)" strokeWidth="0.7" />
      <text x={padL - 5} y={py(v) + 3} textAnchor="end" fontSize="8" fill="var(--mute)">{v}</text>
    </g>)}
    <path d={line} fill="none" stroke="var(--or)" strokeWidth="1.8" strokeLinejoin="round" />
    {pts.map((it, i) => <g key={it.name + i}>
      <circle cx={px(i)} cy={py(it.mean)} r="2.6" fill="var(--or)" />
      <text x={px(i)} y={py(it.mean) - 7} textAnchor="middle" fontSize="8" fontWeight="700" fill="var(--ink)">{Math.round(it.mean)}</text>
      <text x={px(i)} y={H - padB + 8} transform={`rotate(-60 ${px(i)} ${H - padB + 8})`} textAnchor="end" fontSize={fs} fill="var(--mute)">{it.name}</text>
    </g>)}
  </svg>
}

// ---------- the sheet ----------
// A donut drawn as twenty segments, the same shape the screen draws, small enough to sit beside
// its legend on one sheet.
function donutSvg(total: number, slices: { n: number; color: string }[], pal: Palette, size: number) {
  const N = 20
  const raw = slices.map(sl => total > 0 ? sl.n * N / total : 0)
  const cnt = raw.map(Math.floor)
  let left = N - cnt.reduce((a, n) => a + n, 0)
  raw.map((n, i) => ({ i, f: n - Math.floor(n) })).sort((a, b) => b.f - a.f).forEach(x => {
    if (left > 0 && slices[x.i].n > 0) { cnt[x.i]++; left-- }
  })
  const own: number[] = []
  cnt.forEach((n, i) => { for (let k = 0; k < n; k++) own.push(i) })
  const point = (r: number, a: number) => `${(70 + r * Math.cos(a)).toFixed(2)} ${(70 + r * Math.sin(a)).toFixed(2)}`
  const arc = (r0: number, r1: number, a0: number, a1: number) =>
    `M${point(r1, a0)} A${r1} ${r1} 0 0 1 ${point(r1, a1)} L${point(r0, a1)} A${r0} ${r0} 0 0 0 ${point(r0, a0)} Z`
  const segments = Array.from({ length: N }, (_, i) => {
    const a0 = i / N * 2 * Math.PI - Math.PI / 2
    const a1 = (i + 1) / N * 2 * Math.PI - Math.PI / 2 - 0.06
    const idx = own[i]
    const c = idx === undefined ? pal.track : slices[idx].color
    return `<path d="${arc(55, 68, a0, a1)}" fill="${c}"/><path d="${arc(46, 54, a0, a1)}" fill="${c}"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 140 140">${segments}<text x="70" y="76" text-anchor="middle" font-family="Cairo, Arial" font-size="28" font-weight="700" fill="${pal.ink}">${total}</text></svg>`
}

// The legend hugs its donut and the number follows the name, the way the screen draws it, instead
// of being pushed out to the edge of the sheet.
const legendRow = (color: string, name: string, value: string, pal: Palette) => ({
  columns: [
    { width: 6, canvas: [{ type: 'rect', x: 0, y: 1.4, w: 6, h: 6, color }] },
    // name and count are one line so a narrow column can never push the number onto its own row
    { width: '*', text: name + '  ' + value, fontSize: 6.1, color: pal.ink },
  ],
  columnGap: 3,
  margin: [0, 1.2, 0, 1.2] as [number, number, number, number],
})

const pieBlock = (title: string, svg: string, legend: unknown[], pal: Palette) => ({
  stack: [
    { text: title.toUpperCase(), fontSize: 6.6, bold: true, color: pal.mute, characterSpacing: 0.5, margin: [0, 0, 0, 3] as [number, number, number, number] },
    { columns: [
      { width: '*', text: '' },
      { width: 54, svg, fit: [54, 54] as [number, number] },
      { width: 'auto', stack: legend },
      { width: '*', text: '' },
    ], columnGap: 4 },
  ],
})


// The class average on each graded assessment, drawn as a line the same way the screen draws it:
// one point per item, the value above it, the item's name under the axis.
function levelChartSvg(items: ReportItem[], pal: Palette, w: number, h: number) {
  const pts = items.filter(i => i.mean !== null)
  if (pts.length < 2) return ''
  const padL = 30, padR = 12, padT = 18, padB = 40
  const iw = w - padL - padR, ih = h - padT - padB
  const px = (i: number) => padL + (iw * i) / (pts.length - 1)
  const py = (v: number) => padT + ih * (1 - Math.max(0, Math.min(100, v)) / 100)
  const grid = [0, 25, 50, 75, 100].map(v => `<line x1="${padL}" y1="${py(v).toFixed(1)}" x2="${padL + iw}" y2="${py(v).toFixed(1)}" stroke="${pal.line}" stroke-width="0.6"/><text x="${padL - 3}" y="${(py(v) + 2.4).toFixed(1)}" text-anchor="end" font-family="Cairo, Arial" font-size="6" fill="${pal.mute}">${v}</text>`).join('')
  const line = pts.map((it, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)} ${py(it.mean as number).toFixed(1)}`).join(' ')
  // the first and last labels are anchored inward so they never sit on the axis
  const dots = pts.map((it, i) => {
    const anchor = i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'
    const dx = i === 0 ? 3 : i === pts.length - 1 ? -3 : 0
    return `<circle cx="${px(i).toFixed(1)}" cy="${py(it.mean as number).toFixed(1)}" r="2.1" fill="${pal.accent}"/><text x="${(px(i) + dx).toFixed(1)}" y="${(py(it.mean as number) - 5).toFixed(1)}" text-anchor="${anchor}" font-family="Cairo, Arial" font-size="5.6" font-weight="700" fill="${pal.ink}">${Math.round(it.mean as number)}</text>`
  }).join('')
  const labels = pts.map((it, i) => {
    // every item keeps its whole name: the label is rotated and the font shrinks as the count grows
    const name = it.name
    const fs = Math.max(4.6, Math.min(6.6, 160 / pts.length))
    return `<text x="${px(i).toFixed(1)}" y="${h - padB + 7}" transform="rotate(-60 ${px(i).toFixed(1)} ${h - padB + 7})" text-anchor="end" font-family="Cairo, Arial" font-size="${fs.toFixed(1)}" fill="${pal.mute}">${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${grid}<path d="${line}" fill="none" stroke="${pal.accent}" stroke-width="1.4" stroke-linejoin="round"/>${dots}${labels}</svg>`
}

const levelBlock = (items: ReportItem[], pal: Palette, w: number) => ({
  stack: [
    { text: 'LEVEL ACROSS ASSESSMENTS', fontSize: 6.6, bold: true, color: pal.mute, characterSpacing: 0.5, margin: [0, 0, 0, 1] as [number, number, number, number] },
    { text: 'Class average (%) on each graded assessment.', fontSize: 5.8, color: pal.mute, margin: [0, 0, 0, 1] as [number, number, number, number] },
    { svg: levelChartSvg(items, pal, w, 100), fit: [w, 100] as [number, number] },
  ],
})

// One A4 page: masthead, title, a one-line summary, the six key figures, the two distributions
// side by side with their full legends, and the spread underneath. Nothing else is printed, so the
// sheet stays a single page whatever the course holds.
function pageOf(r: ReportRow, pal: Palette): unknown[] {
  const q = quart(r.pcts)
  const prepared = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
  const right: Record<string, unknown>[] = [{ text: r.term || 'No term', fontSize: 9.5, bold: true, color: pal.ink, alignment: 'right' }]
  right.push({ text: 'Prepared ' + prepared, fontSize: 7.6, color: pal.mute, alignment: 'right', margin: [0, 2, 0, 0] as [number, number, number, number] })
  const meta = [r.students + ' students', (r.items ?? []).length + ' assessments']
  right.push({ text: meta.join('  ·  '), fontSize: 7.6, color: pal.mute, alignment: 'right', margin: [0, 2, 0, 0] as [number, number, number, number] })

  const out: unknown[] = [
    {
      columns: [
        { width: '*', stack: [
          { text: 'SCHOOL OF MATHEMATICAL AND COMPUTATIONAL SCIENCES', fontSize: 7, bold: true, color: pal.accent, characterSpacing: 1.1 },
          { text: 'Course Report', fontSize: 24, bold: true, color: pal.ink, margin: [0, 2, 0, 1] as [number, number, number, number] },
          { text: (r.code + '  ·  ' + r.name).trim(), fontSize: 11.5, bold: true, color: pal.ink },
        ] },
        { width: 150, stack: right },
      ],
    },
    rule(pal, 1.1, 8, 2),
  ]


  // the six figures the screen leads with, printed the same way
  const items = r.items ?? []
  const gradedMax = items.filter(i => !i.bonus && i.graded > 0).reduce((t, i) => t + (i.weight || 0), 0)
  const n = r.pcts.length
  const atPass = r.pcts.filter(v => v >= 50).length
  const ptsOf = (v: number | null) => v === null || gradedMax <= 0 ? 'no grades yet' : one(v * gradedMax / 100) + ' of ' + one(gradedMax) + ' pts'
  const figs: [string, string, string][] = [
    ['Class size', String(r.students), 'students enrolled'],
    ['Assessments', String(items.filter(i => !i.bonus).length), 'items in this course'],
    ['Average', pctTxt(r.mean), ptsOf(r.mean)],
    ['Lowest', q ? one(q.min) + '%' : '-', ptsOf(q ? q.min : null)],
    ['Highest', q ? one(q.max) + '%' : '-', ptsOf(q ? q.max : null)],
    ['Pass rate', pctTxt(r.pass), n ? atPass + ' of ' + n + ' at 50%+' : 'no grades yet'],
  ]
  const figCell = ([label, value, note]: [string, string, string]) => ({
    stack: [
      { text: label, fontSize: 6.4, bold: true, color: pal.mute, characterSpacing: 0.3 },
      { text: value, fontSize: 11, bold: true, color: pal.ink, margin: [0, 2, 0, 0] as [number, number, number, number] },
      { text: note, fontSize: 6.4, color: pal.mute, margin: [0, 1, 0, 0] as [number, number, number, number] },
    ],
    margin: [5, 4, 5, 4] as [number, number, number, number],
  })
  out.push(SECT('Key figures', pal), {
    table: { widths: ['*', '*', '*', '*', '*', '*'], body: [figs.map(figCell)] },
    layout: {
      hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => pal.line, vLineColor: () => pal.line,
      paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0,
    },
  })

  // the two distributions, side by side, each with its legend inside its own half
  const LETTERS = LETTER_ROWS.map(([l]) => l)
  const letterCounts = LETTERS.map(l => (r.gradeStudents ?? []).filter(s => s.pct !== null && letterOf(s.pct) === l).length)
  const letterTotal = letterCounts.reduce((a, b) => a + b, 0)
  const letterColors = LETTERS.map((_, i) => pal.letters[i] ?? pal.letters[pal.letters.length - 1])
  const letterLegend = LETTERS.flatMap((l, i) => letterCounts[i] > 0
    ? [legendRow(letterColors[i], l, letterCounts[i] + ' (' + one(letterTotal ? 100 * letterCounts[i] / letterTotal : 0) + '%)', pal)]
    : [])

  const qNames = ['Q4 (top)', 'Q3', 'Q2', 'Q1 (bottom)']
  const qCounts = q === null ? [0, 0, 0, 0] : [
    r.pcts.filter(v => v >= q.q3).length,
    r.pcts.filter(v => v >= q.med && v < q.q3).length,
    r.pcts.filter(v => v >= q.q1 && v < q.med).length,
    r.pcts.filter(v => v < q.q1).length,
  ]
  const qTotal = qCounts.reduce((a, b) => a + b, 0)
  const qColors = [pal.series[0], pal.series[1], pal.series[2], pal.series[3]]
  const qLegend = qNames.flatMap((name, i) => qCounts[i] > 0
    ? [legendRow(qColors[i], name, qCounts[i] + ' (' + one(qTotal ? 100 * qCounts[i] / qTotal : 0) + '%)', pal)]
    : [])

  out.push(SECT('Grade distribution', pal))
  out.push({
    columns: [
      { width: 148, ...pieBlock('Students by letter', donutSvg(letterTotal, letterCounts.map((n2, i) => ({ n: n2, color: letterColors[i] })), pal, 54), letterLegend, pal) },
      { width: 148, ...pieBlock('Students by quartile', donutSvg(qTotal, qCounts.map((n2, i) => ({ n: n2, color: qColors[i] })), pal, 54), qLegend, pal) },
      { width: 198, ...levelBlock(items.filter(i => !i.bonus), pal, 198) },
    ],
    columnGap: 8,
  })

  // the spread: ten bands, full width, each with its count and share on the right
  out.push(SECT('How the class is spread', pal))
  const counts = BAND_ROWS.map(([, lo, hi]) => r.pcts.filter(v => v >= lo && v < hi).length)
  const max = Math.max(1, ...counts)
  const TRACK = 379
  BAND_ROWS.forEach(([label], i) => {
    out.push({
      columns: [
        { width: 46, text: label, fontSize: 8, color: pal.ink },
        { width: TRACK, canvas: [
          { type: 'rect', x: 0, y: 2, w: TRACK, h: 6, color: pal.track },
          ...(counts[i] > 0 ? [{ type: 'rect', x: 0, y: 2, w: Math.max(1.2, (TRACK * counts[i]) / max), h: 6, color: pal.accent }] : []),
        ] },
        { width: 24, text: String(counts[i]), fontSize: 8, color: pal.ink, alignment: 'right' as const },
        { width: 40, text: one(n ? (100 * counts[i]) / n : 0) + '%', fontSize: 8, color: pal.ink, alignment: 'right' as const },
      ],
      columnGap: 6,
      margin: [0, 1.1, 0, 1.1] as [number, number, number, number],
    })
  })

  // the sections the sheet has always carried, printed smaller so they share the one page
  if (items.length) out.push(SECT('Assessments and submission', pal), itemsTable(r, pal, 0.72))
  out.push({ ...(contentAndSurvey(r, pal) as Record<string, unknown>), margin: [0, 14.17, 0, 0] })

  return out
}

const footerFor = (label: string, pal: Palette) => (current: number, total: number) => ({
  margin: [42, 0, 42, 0],
  stack: [
    { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 511, y2: 0, lineWidth: 0.5, lineColor: pal.accent }] },
    {
      columns: [
        { text: label, fontSize: 7, color: pal.mute },
        { text: 'Page ' + current + ' of ' + total, fontSize: 7, color: pal.mute, alignment: 'right' },
      ],
      margin: [0, 4, 0, 0] as [number, number, number, number],
    },
  ],
})

export function reportDocDef(rows: ReportRow[], pal: Palette = themePalette()) {
  const content: unknown[] = []
  rows.forEach((r, i) => {
    if (i) content.push({ text: '', pageBreak: 'before' })
    content.push(...pageOf(r, pal))
  })
  const first = rows[0]
  return {
    pageSize: 'A4',
    pageMargins: [42, 40, 42, 36],
    defaultStyle: { font: 'PTSerif', fontSize: 10, color: pal.ink },
    footer: footerFor(first ? ['Course Report', [first.code, first.name].filter(Boolean).join(' '), first.term].filter(Boolean).join('  ·  ') : 'Course Report', pal),
    content,
  }
}

export type SavedPdf = { url: string; name: string; kb: number }

// Build the bytes first, then hand them to the browser as a download, the same way the
// dashboard's own generator does. The link that comes back is the way out on a phone whose
// browser ignores the download attribute: it opens the same file where it can be saved.
async function saveDef(def: unknown, filename: string): Promise<SavedPdf> {
  const pdf = await ensurePdf()
  const printer = pdf.createPdf(def)
  const buffer = await new Promise<PdfBuffer>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The PDF took too long to build. Try again.')), 30000)
    try {
      const pending = printer.getBuffer(
        (b: PdfBuffer) => { clearTimeout(timer); resolve(b) },
        (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error('The PDF could not be built.')) },
      )
      if (pending && typeof (pending as Promise<PdfBuffer>).then === 'function') (pending as Promise<PdfBuffer>).then(b => { clearTimeout(timer); resolve(b) }, e => { clearTimeout(timer); reject(e) })
    } catch (e) { clearTimeout(timer); reject(e as Error) }
  })
  const size = (buffer as ArrayBuffer).byteLength ?? (buffer as Uint8Array).length ?? 0
  if (!size) throw new Error('The PDF came back empty.')
  const blob = new Blob([buffer as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  return { url, name: filename, kb: Math.round(size / 1024) }
}

async function download(rows: ReportRow[], filename: string): Promise<SavedPdf> {
  return saveDef(reportDocDef(rows), filename)
}

// ---------- shared bits ----------
function FigureCard({ label, value, unit, manual, exportValue, onEdit }: {
  label: string; value: number | null; unit?: string; manual: boolean; exportValue: number | null; onEdit: () => void
}) {
  const note = exportValue === null
    ? 'No figure in the export'
    : manual ? 'Export says ' + one(exportValue) + (unit || '') : 'From the export'
  return <button type="button" className={'rptfig' + (manual ? ' is-manual' : '')} onClick={onEdit} aria-label={label + ' ' + (manual ? 'Manual ' : '') + (value === null ? 'not set' : one(value) + (unit || '')) + '. ' + note}>
    <span className="rptfig-h"><span>{label}</span>{manual && <i className="rptchip">Manual</i>}<svg className="rptpen" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20h4L20 8l-4-4L4 16z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg></span>
    <b>{value === null ? '-' : one(value)}<em>{value === null ? '' : (unit || '')}</em></b>
    <small>{note}</small>
  </button>
}

function SurveyCard({ survey, onParsed, onClear }: { survey: Survey | null; onParsed: (s: Survey) => void; onClear: () => void }) {
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const take = async (f: File) => {
    setErr(''); setBusy(true)
    try { const s = await readEvaluation(await f.arrayBuffer()); onParsed({ ...s, file: f.name }) }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return <div className="surv">
    <div className="survhead"><h3>Course Evaluation</h3>{survey ? <span className="muted">{survey.file}</span> : <span className="rptchip quiet">No file yet</span>}</div>
    {!survey ? <>
      <label className="survdrop">
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => { const f = e.target.files?.[0]; if (f) void take(f) }} />
        <b>{busy ? 'Reading the file...' : 'Upload the course evaluation'}</b>
        <span className="muted">The evaluation export from the university system, Sheet1. The report reads the question means and the response count from it.</span>
        <span className="small">Choose file</span>
      </label>
      {err && <p className="err">{err}</p>}
    </> : <>
      <div className="survgrid">
        <div><small>Overall instructor</small><b>{evalTxt(survey.overall, survey.scale)}</b></div>
        <div><small>Instructor questions</small><b>{evalTxt(survey.instructorMean, survey.scale)}</b></div>
        <div><small>Course average</small><b>{evalTxt(survey.courseMean, survey.scale)}</b></div>
        <div><small>Responses</small><b>{survey.responses ?? '-'}</b></div>
      </div>
      <div className="survfoot">
        {survey.questions.length > 0 && <button className="small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'View details'}</button>}
        <button className="small ghost" onClick={onClear}>Remove the file</button>
      </div>
      {open && <ul className="survq">{survey.questions.map((q, i) => <li key={i}><span>{q.q}</span><b>{evalTxt(q.mean, survey.scale)}</b></li>)}</ul>}
    </>}
  </div>
}

// ---------- the course report ----------
export function CourseReport({ id, onBack }: { id: number; onBack: () => void }) {
  const [course, setCourse] = useState<CourseRow | undefined>()
  const [terms, setTerms] = useState<string[]>([])
  const [term, setTerm] = useState<string>('')
  const [o, setO] = useState<Overview | null>(null)
  const [items, setItems] = useState<Assessment[] | null>(null)
  const [instructor, setInstructor] = useState('')
  const [saved, setSaved] = useState<Saved>({ manual: {} })
  // item-total correlation per assessment, read from the same api.itemStats the item page uses
  const [stats, setStats] = useState<Record<number, number | null>>({})
  useEffect(() => {
    api.teacherCourses().then(l => {
      const c = l.find(x => x.id === id)
      setCourse(c)
      setTerms(Array.from(new Set(l.map(x => x.term).filter(Boolean))))
      // the report belongs to this course: its own term, or none, never the previous course's
      setTerm(c?.term || '')
    }).catch(() => {})
    api.teacherOverview(id).then(ov => {
      setO(ov)
      const first = ov.students[0]
      if (first) api.teacherViewAs(id, first.student_id).then(v => { setItems(v.assessments); setInstructor(v.course.instructor || '') }).catch(() => setItems([]))
      else setItems([])
    }).catch(() => setO({ q1: 0, median: 0, q3: 0, students: [] }))
  }, [id])

  useEffect(() => { if (term) setSaved(readSaved(id, term)) }, [id, term])

  useEffect(() => {
    if (!items || !items.length) return
    let live = true
    Promise.all(items.map(a => api.itemStats(id, a.id).then(st => [a.id, st.corr] as const).catch(() => [a.id, null] as const)))
      .then(pairs => { if (live) setStats(Object.fromEntries(pairs)) })
    return () => { live = false }
  }, [id, items])
  const f = useMemo(() => figuresOf(o), [o])
  const ov = o
  const store = (next: Saved) => { setSaved(next); writeSaved(id, term, next) }
  const value = (k: FigureKey): number | null => saved.manual[k] ?? (k === 'mean' ? f.mean : k === 'pass' ? f.pass : k === 'attendance' ? f.attendance : f.lectures)
  const mean = value('mean'), pass = value('pass'), attendance = value('attendance'), lectures = value('lectures')
  const summary = [
    f.students + ' students',
    'mean ' + pctTxt(mean),
    'pass rate ' + pctTxt(pass),
  ].join(', ') + (attendance !== null && lectures !== null ? '. Attendance ' + one(attendance) + '% over ' + lectures + ' lectures.' : attendance !== null ? '. Attendance ' + one(attendance) + '%.' : '.')

  // The six figures the course page leads with, worked out from the course as it stands: the class
  // size and the number of items come from the course itself, the three grade figures from the
  // students' own percentages, and every "of N pts" line from what the graded items add up to.
  const courseItems = (items ?? []).filter(i => !i.is_bonus)
  const gradedMax = courseItems.filter(i => i.graded_count > 0).reduce((t, i) => t + i.max_points, 0)
  const pcts = f.pcts
  const lowest = pcts.length ? Math.min(...pcts) : null
  const highest = pcts.length ? Math.max(...pcts) : null
  const atPass = pcts.filter(v => v >= 50).length
  const ptsOf = (v: number | null) => v === null || gradedMax <= 0 ? 'No grades yet' : pts2(v * gradedMax / 100) + ' of ' + pts2(gradedMax) + ' pts'
  const keyFigures = [
    { title: 'Class size', value: String(f.students), note: 'students enrolled' },
    { title: 'Assessments', value: String(courseItems.length), note: 'items in this course' },
    { title: 'Average', value: pctTxt(mean), note: ptsOf(mean) },
    { title: 'Lowest', value: pctTxt(lowest), note: ptsOf(lowest) },
    { title: 'Highest', value: pctTxt(highest), note: ptsOf(highest) },
    { title: 'Pass rate', value: pctTxt(pass), note: pcts.length ? atPass + ' of ' + pcts.length + ' at 50%+' : 'No grades yet' },
  ]

  const row = (): ReportRow => ({
    code: course?.code ?? '', name: course?.name ?? '', term, instructor,
    students: f.students, graded: f.graded, mean, pass, attendance, lectures,
    manual: (Object.keys(saved.manual) as FigureKey[]).filter(k => saved.manual[k] !== null && saved.manual[k] !== undefined),
    pcts: f.pcts,
    adjusted: (o?.students ?? []).some(s => s.adjusted === true),
    gradeStudents: (o?.students ?? []).map(s => ({
      name: s.name,
      email: s.email,
      pct: s.percent_so_far,
    })),
    items: (items ?? []).map(i => ({
      name: i.name,
      weight: i.max_points,
      bonus: i.is_bonus,
      graded: i.graded_count,
      mean: i.class_average_points !== null && i.max_points ? (100 * i.class_average_points) / i.max_points : null,
      // the item-total correlation the course already computes for the item page, not a new measure
      disc: stats[i.id] ?? null,
    })),
    survey: saved.survey ?? null,
  })
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfLink, setPdfLink] = useState<SavedPdf | null>(null)
  const [msg, setMsg] = useState('')
  const getPdf = async () => {
    setPdfBusy(true); setMsg('')
    try { setPdfLink(await download([row()], 'Course report ' + (course?.code ?? '') + ' ' + (term || 'no term') + '.pdf')) }
    catch (e) { setMsg((e as Error).message); setPdfLink(null) } finally { setPdfBusy(false) }
  }

  return <main className="wide rpt">
    <button className="link" onClick={onBack}>← {course ? course.code : 'Course'}</button>
    <div className="rpthead">
      <h1>{course?.name ?? 'Course'}</h1>
      {course && <span className="rptcode">{course.code}</span>}
      <span className="expbadge">Experimental</span>
      <p className="muted">{[term, instructor, f.students ? f.students + ' students' : ''].filter(Boolean).join(' · ')}</p>
    </div>
    <div className="rptctl">
      <select aria-label="Term" value={term} onChange={e => setTerm(e.target.value)}>
        {[term, ...terms.filter(t => t !== term)].map(t => <option key={t} value={t}>{t || 'No term'}</option>)}
      </select>
      <button className="primary rptpdf" disabled={pdfBusy} onClick={() => void getPdf()}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 19h16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        {pdfBusy ? 'Preparing...' : 'Download PDF'}
      </button>
    </div>
    {msg && <p className="err" role="alert">{msg}</p>}
    {pdfLink && <p className="rptdl muted">The PDF is ready ({pdfLink.kb} KB). If your phone did not save it, <a href={pdfLink.url} download={pdfLink.name} target="_blank" rel="noopener">open the PDF</a> and save it from there.</p>}

    <section className="panel rptsum">
      <div className="rpth"><h2>Summary</h2><span className="muted">Generated {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</span></div>
      <p>{summary}</p>
    </section>

    <section className="panel">
      <div className="rpth"><h3>Key figures</h3></div>
      <div className="figgrid six">
        {keyFigures.map(k => <div className="rptfig static" key={k.title}>
          <span className="rptfig-h">{k.title}</span>
          <b>{k.value}</b>
          <small>{k.note}</small>
        </div>)}
      </div>
    </section>

    <section className="panel">
      <div className="rpth"><h3>Grade distribution</h3><span className="muted">Percent so far</span></div>
      {f.graded === 0 ? <p className="muted">No grades in this course yet.</p> : <>
        <div className="rptpiegrid">
          <GradeDonut scores={(ov?.students ?? []).map(s => s.percent_so_far).filter((v): v is number => v !== null)} mine={null} />
          {ov && (
          <section className="panel gcard">
            <h3>Students by quartile</h3>
            <div className="ringrow">
              <SegQuart
                label="Share of students in each quartile group"
                parts={[
                  { v: ov.students.filter(s => s.bucket === 'above Q3').length, c: 'var(--rq1)', d: 'var(--rq2)', name: 'Q4 (top)' },
                  { v: ov.students.filter(s => s.bucket === 'Q2 to Q3').length, c: 'var(--rq3)', d: 'var(--rq4)', name: 'Q3' },
                  { v: ov.students.filter(s => s.bucket === 'Q1 to Q2').length, c: 'var(--rq5)', d: 'var(--rq6)', name: 'Q2' },
                  { v: ov.students.filter(s => s.bucket === 'below Q1').length, c: 'var(--rq7)', d: 'var(--rq8)', name: 'Q1 (bottom)' },
                ]}
                center={String(ov.students.filter(s => s.bucket !== 'no scores').length)}
              />
              <ul className="dlegend glegend">
                {[
                  ['Q4 (top)', 'above Q3', 'var(--rq1)', ov.q3],
                  ['Q3', 'Q2 to Q3', 'var(--rq3)', ov.median],
                  ['Q2', 'Q1 to Q2', 'var(--rq5)', ov.q1],
                  ['Q1 (bottom)', 'below Q1', 'var(--rq7)', null],
                ].map(([name, bucket, color]) => {
                  const n = ov.students.filter(s => s.bucket === bucket).length
                  const total = ov.students.filter(s => s.bucket !== 'no scores').length
                  return <li key={String(bucket)}><i style={{ background: String(color) }} />{String(name)}<b>{n} ({one(total ? 100 * n / total : 0)}%)</b></li>
                })}
              </ul>
            </div>
          </section>
          )}
          <section className="panel gcard">
            <h3>Level across assessments</h3>
            <p className="muted lvlnote">Class average (%) on each graded assessment.</p>
            <LevelChart items={(items ?? []).filter(i => !i.is_bonus).map(i => ({ name: i.name, mean: i.class_average_points !== null && i.max_points ? (100 * i.class_average_points) / i.max_points : null }))} />
          </section>
        </div>
        <section className="panel rptHistogramBlock">
          <div className="rpth"><h3>How the class is spread</h3><span className="muted">Percent so far</span></div>
        <ul className="subs">{BAND_ROWS.map(([label, lo, hi]) => {
          const n = (o?.students ?? []).filter(s => s.percent_so_far !== null && s.percent_so_far >= lo && s.percent_so_far < hi).length
          const share = f.students ? (100 * n) / f.students : 0
          return <li key={label}><span className="subs-n">{label}</span><span className="subs-t"><i style={{ width: share + '%' }} /></span><em>{n} · {one(share)}%</em></li>
        })}</ul>
        </section>
      </>}
    </section>

    <section className="panel">
      <div className="rpth"><h3>Submission rates</h3><span className="muted">{subTitle(items, f.students)}</span></div>
      {items === null ? <p className="muted">Loading...</p> : items.filter(i => !i.is_bonus).length === 0 ? <p className="muted">No assessments in this course.</p> :
        <ul className="subs">{items.filter(i => !i.is_bonus).map(i => {
          const pct = f.students ? Math.round((1000 * i.graded_count) / f.students) / 10 : 0
          return <li key={i.id}>
            <span className="subs-n">{i.name}</span>
            <span className="subs-t"><i style={{ width: Math.max(0, Math.min(100, pct)) + '%' }} /></span>
            <em>{one(pct)}% · {i.graded_count} of {f.students}</em>
          </li>
        })}</ul>}
    </section>

    <section className="panel">
      <SurveyCard survey={saved.survey ?? null} onParsed={s => store({ ...saved, survey: s })}
        onClear={() => store({ ...saved, survey: undefined })} />
    </section>
  </main>
}

function subTitle(items: Assessment[] | null, students: number) {
  if (!items) return ''
  const reg = items.filter(i => !i.is_bonus)
  if (!reg.length || !students) return ''
  const avg = reg.reduce((t, i) => t + i.graded_count, 0) / (reg.length * students) * 100
  return reg.length + (reg.length === 1 ? ' item · ' : ' items · ') + one(avg) + '% average'
}

// ---------- term reports ----------
export function TermReports({ onBack }: { onBack: () => void }) {
  const [courses, setCourses] = useState<CourseRow[] | null>(null)
  const [term, setTerm] = useState('')
  const [data, setData] = useState<Record<number, Figures>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    api.teacherCourses().then(l => {
      setCourses(l)
      const terms = sortTerms(l.map(c => c.term)).filter(Boolean)
      setTerm(t => t || terms[0] || '')
    }).catch(() => setCourses([]))
  }, [])

  // a file whose name carries no term is its own group: it is never listed under another term, and
  // it stays reachable from the picker as "No term" instead of disappearing
  const termOptions = useMemo(() => {
    const real = sortTerms((courses ?? []).map(c => c.term)).filter(Boolean)
    return (courses ?? []).some(c => !c.term) ? [...real, ''] : real
  }, [courses])
  const inTerm = useMemo(() => (courses ?? []).filter(c => (c.term || '') === term), [courses, term])
  useEffect(() => {
    let live = true
    if (!inTerm.length) { setData({}); return }
    setBusy(true)
    Promise.all(inTerm.map(c => api.teacherOverview(c.id).then(ov => [c.id, figuresOf(ov)] as const).catch(() => [c.id, figuresOf(null)] as const)))
      .then(pairs => { if (live) { setData(Object.fromEntries(pairs)); setBusy(false) } })
    return () => { live = false }
  }, [inTerm])

  const rows = (): ReportRow[] => inTerm.map(c => {
    const f = data[c.id] ?? figuresOf(null)
    const saved = readSaved(c.id, term)
    return {
      code: c.code, name: c.name, term: c.term, instructor: '', students: f.students, graded: f.graded,
      mean: saved.manual.mean ?? f.mean, pass: saved.manual.pass ?? f.pass,
      attendance: saved.manual.attendance ?? null, lectures: saved.manual.lectures ?? null,
      manual: (Object.keys(saved.manual) as FigureKey[]).filter(k => saved.manual[k] !== null && saved.manual[k] !== undefined),
      pcts: f.pcts,
      items: null,
      survey: saved.survey ?? null,
    }
  })

  const [pdfLink, setPdfLink] = useState<SavedPdf | null>(null)
  const get = async (one?: ReportRow) => {
    setBusy(true); setMsg('')
    try {
      const list = one ? [one] : rows()
      if (!list.length) { setMsg('No courses in this term.'); return }
      setPdfLink(await download(list, (one ? 'Course report ' : 'Term reports ') + (term || 'no term') + '.pdf'))
    } catch (e) { setMsg((e as Error).message); setPdfLink(null) } finally { setBusy(false) }
  }

  return <main className="wide rpt">
    <button className="link" onClick={onBack}>← Courses</button>
    <div className="rpthead"><h1>Term Reports</h1><p className="muted">Every course you teach this term, with the figures the report prints.</p></div>
    <div className="rptctl">
      <select aria-label="Term" value={term} onChange={e => setTerm(e.target.value)}>
        {termOptions.map(t => <option key={t} value={t}>{t || 'No term'}</option>)}
      </select>
      <button className="primary rptpdf" disabled={busy || !inTerm.length} onClick={() => void get()}>{busy ? 'Preparing...' : 'Download all (PDF)'}</button>
    </div>
    {msg && <p className="err" role="alert">{msg}</p>}
    {pdfLink && <p className="rptdl muted">The PDF is ready ({pdfLink.kb} KB). If your phone did not save it, <a href={pdfLink.url} download={pdfLink.name} target="_blank" rel="noopener">open the PDF</a> and save it from there.</p>}
    {courses === null ? <p className="muted">Loading...</p> : inTerm.length === 0 ? <p className="muted">No courses in this term.</p> :
      <section className="panel"><table className="rpttable">
        <thead><tr><th>Course</th><th>Students</th><th>Average</th><th>Pass rate</th><th>Attendance</th><th>Lectures</th><th /></tr></thead>
        <tbody>{inTerm.map(c => {
          const f = data[c.id] ?? figuresOf(null)
          const saved = readSaved(c.id, term)
          const mean = saved.manual.mean ?? f.mean, pass = saved.manual.pass ?? f.pass
          const att = saved.manual.attendance ?? null, lec = saved.manual.lectures ?? null
          return <tr key={c.id}>
            <td><b>{c.code}</b> <span className="muted">{c.name}</span></td>
            <td>{f.students}</td>
            <td>{pctTxt(mean)}</td>
            <td>{pctTxt(pass)}</td>
            <td>{att === null ? '-' : one(att) + '%'}</td>
            <td>{lec === null ? '-' : lec}</td>
            <td><button className="small ghost" onClick={() => void get({ code: c.code, name: c.name, term: c.term, instructor: '', students: f.students, graded: f.graded, mean, pass, attendance: att, lectures: lec, manual: (Object.keys(saved.manual) as FigureKey[]).filter(k => saved.manual[k] !== null && saved.manual[k] !== undefined), pcts: f.pcts, items: null, survey: saved.survey ?? null })}>PDF</button></td>
          </tr>
        })}</tbody>
      </table>
      {msg && <p className="err">{msg}</p>}
      </section>}
  </main>
}

// ---------- the semester report ----------
// One page for the whole term: the same design language as the course report, with the figures
// pooled across every course in the term and the change against the term before it.
export type SemCourse = { id: number; code: string; name: string; students: number; mean: number | null; pass: number | null; evalMean: number | null; adjusted: boolean; row: ReportRow }
export type SemData = { term: string; courses: SemCourse[]; pcts: number[]; students: number; mean: number | null; pass: number | null; evalMean: number | null }

export async function semesterData(term: string, all: CourseRow[]): Promise<SemData> {
  const list = all.filter(c => c.term === term)
  const ovs = await Promise.all(list.map(c => api.teacherOverview(c.id).catch(() => null)))
  // the course pages in the bundle print the assessments, so each course also needs its items
  const views = await Promise.all(list.map((c, i) => {
    const first = ovs[i]?.students?.[0]
    return first ? api.teacherViewAs(c.id, first.student_id).catch(() => null) : Promise.resolve(null)
  }))
  const courses: SemCourse[] = list.map((c, i) => {
    const f = figuresOf(ovs[i])
    const saved = readSaved(c.id, term)
    const sv = saved.survey
    const assessments = (views[i]?.assessments ?? []).filter(a => !a.is_bonus)
    const row: ReportRow = {
      code: c.code, name: c.name, term: c.term, instructor: views[i]?.course.instructor || '',
      students: f.students, graded: f.graded,
      mean: saved.manual.mean ?? f.mean, pass: saved.manual.pass ?? f.pass,
      attendance: saved.manual.attendance ?? null, lectures: saved.manual.lectures ?? null,
      manual: (Object.keys(saved.manual) as FigureKey[]).filter(k => saved.manual[k] !== null && saved.manual[k] !== undefined),
      pcts: f.pcts,
      adjusted: (ovs[i]?.students ?? []).some(s => s.adjusted === true),
      items: assessments.map(a => ({
        name: a.name,
        weight: a.max_points,
        graded: a.graded_count,
        mean: a.class_average_points !== null && a.max_points ? (100 * a.class_average_points) / a.max_points : null,
      })),
      survey: sv ?? null,
    }
    return { id: c.id, code: c.code, name: c.name, students: f.students, mean: f.mean, pass: f.pass, evalMean: sv?.overall ?? null, adjusted: (ovs[i]?.students ?? []).some(s => s.adjusted === true), row }
  })
  const pcts = ovs.flatMap(o => (o?.students ?? []).map(x => x.percent_so_far).filter((v): v is number => v !== null))
  const evals = courses.map(c => c.evalMean).filter((v): v is number => v !== null)
  return {
    term, courses, pcts,
    students: courses.reduce((a, c) => a + c.students, 0),
    mean: meanOf(pcts),
    pass: pcts.length ? (100 * pcts.filter(v => v >= 50).length) / pcts.length : null,
    evalMean: meanOf(evals),
  }
}

export const delta = (now: number | null, before: number | null | undefined): number | null =>
  now === null || before === null || before === undefined ? null : now - before

function arrowCell(change: number | null, suffix: string, pal: Palette) {
  if (change === null) return { text: 'first term', fontSize: 6.6, color: pal.mute }
  const up = change >= 0
  // the arrow is drawn, not typed: the report font carries no triangle glyphs and
  // pdfMake's polygon canvas does not print, so the triangle is a stack of thin rects
  const W = 6.4
  const H = 5.2
  const steps = 6
  const sh = H / steps
  const sw = W / steps
  const rects = []
  for (let i = 0; i < steps; i++) {
    const w = up ? sw * (i + 1) : sw * (steps - i)
    rects.push({ type: 'rect', x: (W - w) / 2, y: i * sh, w, h: sh + 0.12, color: pal.accent })
  }
  return {
    columns: [
      { width: 8, canvas: rects },
      { text: (up ? '+' : '-') + one(Math.abs(change)) + suffix, fontSize: 6.6, color: pal.accent },
    ],
  }
}

// What "percent so far" means under the figures. A file with no adjusted column reads the grade over
// the weight graded to date; a course whose final grade has been adjusted reads the adjusted grade.
// One sentence for both cases, and the same one in the PDF and in the Word report.
export const percentLegend = (adjusted: boolean, oneCourse = false): string => adjusted
  ? (oneCourse
    ? 'This course\'s final grade has been adjusted, so percent so far is the adjusted grade.'
    : 'Where a course\'s final grade has been adjusted, percent so far is the adjusted grade; elsewhere it is the grade over the weight graded to date.')
  : 'Percent so far is the grade over the weight graded to date.'

function semesterPage(d: SemData, prev: SemData | null, pal: Palette): unknown[] {
  const prepared = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
  const q = quart(d.pcts)
  const out: unknown[] = [
    {
      columns: [
        { width: '*', stack: [
          { text: 'SCHOOL OF MATHEMATICAL AND COMPUTATIONAL SCIENCES', fontSize: 7, bold: true, color: pal.accent, characterSpacing: 1.1 },
          { text: 'Semester Report', fontSize: 24, bold: true, color: pal.ink, margin: [0, 2, 0, 1] as [number, number, number, number] },
          { text: d.term, fontSize: 11.5, bold: true, color: pal.ink },
        ] },
        { width: 150, stack: [
          { text: 'Prepared ' + prepared, fontSize: 8.4, color: pal.mute, alignment: 'right' },
          { text: d.courses.length + (d.courses.length === 1 ? ' course · ' : ' courses · ') + d.students + ' students', fontSize: 8.4, color: pal.mute, alignment: 'right', margin: [0, 2, 0, 0] as [number, number, number, number] },
        ] },
      ],
    },
    rule(pal, 1.1, 8, 2),
  ]

  const parts: string[] = []
  const lead = sentence(d.students) + ' across ' + d.courses.length + (d.courses.length === 1 ? ' course' : ' courses') + ', with a term mean of ' + pctTxt(d.mean) + (q ? ' and a median of ' + one(q.med) + '%' : '') + '.'
  parts.push(lead.charAt(0).toUpperCase() + lead.slice(1))
  if (d.pass !== null) parts.push(one(d.pass) + '% passed at 50% or above.')
  if (d.evalMean !== null) parts.push('Courses scored ' + evalTxt(d.evalMean, 5) + ' on the student evaluation.')
  if (prev) parts.push('Against ' + prev.term + ', the term mean is ' + (delta(d.mean, prev.mean) !== null ? (delta(d.mean, prev.mean)! >= 0 ? 'up ' : 'down ') + one(Math.abs(delta(d.mean, prev.mean)!)) + ' points' : 'not comparable') + '.')
  out.push(SECT('Summary', pal), { text: parts.join(' '), fontSize: 8.8, color: pal.ink, alignment: 'justify', lineHeight: 1.25 })

  // one row of four figures, each with its change against the term before
  const figs: [string, string, number | null, string][] = [
    ['Courses', String(d.courses.length), prev ? d.courses.length - prev.courses.length : null, ''],
    ['Students', String(d.students), delta(d.students, prev?.students), ''],
    ['Term mean', pctTxt(d.mean), delta(d.mean, prev?.mean ?? null), ' pts'],
    ['Pass rate', pctTxt(d.pass), delta(d.pass, prev?.pass ?? null), ' pts'],
  ]
  const figCell = (label: string, value: string, change: number | null, suffix: string) => ({
    stack: [
      { text: label.toUpperCase(), fontSize: 6.2, bold: true, color: pal.mute, characterSpacing: 0.3 },
      { text: value, fontSize: 12.5, bold: true, color: pal.ink, margin: [0, 2, 0, 1] as [number, number, number, number] },
      arrowCell(change, suffix, pal),
    ],
    margin: [5, 4, 5, 4] as [number, number, number, number],
  })
  out.push(SECT('Key figures', pal), {
    table: { widths: ['*', '*', '*', '*'], body: [figs.map(f => figCell(f[0], f[1], f[2], f[3]))] },
    layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => pal.line, vLineColor: () => pal.line, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 },
  })

  // courses
  const head = ['Course', 'Students', 'Average', 'Pass rate', 'Evaluation'].map((t, i) => ({
    text: t.toUpperCase(), fontSize: 6.6, bold: true, color: pal.mute, alignment: i === 0 ? 'left' as const : 'right' as const, characterSpacing: 0.5,
  }))
  const rows = d.courses.map(c => [
    { text: [{ text: c.code + '  ', bold: true, color: pal.ink }, { text: c.name, color: pal.ink }], fontSize: 8.6 },
    { text: String(c.students), fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
    { text: pctTxt(c.mean), fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
    { text: pctTxt(c.pass), fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
    { text: c.evalMean === null ? '-' : evalTxt(c.evalMean, 5), fontSize: 8.6, alignment: 'right' as const, color: pal.ink },
  ])
  const total = [
    { text: 'Term', fontSize: 8.8, bold: true, color: pal.accent },
    { text: String(d.students), fontSize: 8.8, bold: true, alignment: 'right' as const, color: pal.accent },
    { text: pctTxt(d.mean), fontSize: 8.8, bold: true, alignment: 'right' as const, color: pal.accent },
    { text: pctTxt(d.pass), fontSize: 8.8, bold: true, alignment: 'right' as const, color: pal.accent },
    { text: d.evalMean === null ? '-' : evalTxt(d.evalMean, 5), fontSize: 8.8, bold: true, alignment: 'right' as const, color: pal.accent },
  ]
  out.push(SECT('Courses', pal), {
    table: { headerRows: 1, widths: ['*', 54, 46, 54, 62], body: [head, ...rows, total] },
    layout: { hLineWidth: (i: number) => i === 0 ? 0 : (i === 1 ? 0.6 : 0.3), vLineWidth: () => 0, hLineColor: (i: number) => i === 1 ? pal.accent : pal.line, paddingTop: () => 1.8, paddingBottom: () => 1.8, paddingLeft: () => 0, paddingRight: () => 0 },
  })

  // one distribution for the whole term
  out.push(SECT('Grade distribution', pal), distributionTable({ ...({ pcts: d.pcts } as unknown as ReportRow) }, pal, 9.4))
  const qq = quart(d.pcts)
  out.push({
    text: 'Percent so far · ' + d.pcts.length + ' of ' + d.students + ' students graded' + (qq ? ' · Q1 ' + one(qq.q1) + ' · median ' + one(qq.med) + ' · Q3 ' + one(qq.q3) : ''),
    fontSize: 7.5, color: pal.mute, margin: [0, 4, 0, 0] as [number, number, number, number],
  })

  // closing line: the two ends of the term and the change on the one before
  const withMean = d.courses.filter(c => c.mean !== null).sort((a, b) => (b.mean as number) - (a.mean as number))
  const closing: string[] = []
  if (withMean.length) {
    const hi = withMean[0], lo = withMean[withMean.length - 1]
    closing.push('Highest mean: ' + hi.code + ' ' + hi.name + ' at ' + pctTxt(hi.mean) + '.')
    if (withMean.length > 1) closing.push('Lowest: ' + lo.code + ' ' + lo.name + ' at ' + pctTxt(lo.mean) + '.')
  }
  const dm = delta(d.mean, prev?.mean ?? null)
  if (dm !== null) closing.push('The term mean is ' + (dm >= 0 ? 'up ' : 'down ') + one(Math.abs(dm)) + ' points on ' + prev!.term + '.')
  else if (prev) closing.push('No term mean to compare with ' + prev.term + '.')
  if (closing.length) out.push(rule(pal, 0.5, 9, 4), { text: closing.join(' '), fontSize: 8.2, color: pal.ink })

  out.push({
    text: 'Pass is 50% or above. ' + percentLegend(d.courses.some(c => c.adjusted)) + ' The evaluation column is the overall rating from each course\'s uploaded evaluation file.',
    fontSize: 6.8, color: pal.mute, margin: [0, 8, 0, 0] as [number, number, number, number],
  })
  return out
}

export function semesterDocDef(d: SemData, prev: SemData | null, rows: ReportRow[], pal: Palette = themePalette()) {
  const content: unknown[] = semesterPage(d, prev, pal)
  for (const r of rows) {
    content.push({ text: '', pageBreak: 'before' })
    content.push(...pageOf(r, pal))
  }
  return {
    pageSize: 'A4',
    pageMargins: [42, 40, 42, 36],
    defaultStyle: { font: 'PTSerif', fontSize: 10, color: pal.ink },
    footer: footerFor(['Semester Report', d.term].join('  ·  '), pal),
    content,
  }
}

export function SemesterReport({ onBack, onCourse }: { onBack: () => void; onCourse: (id: number) => void }) {
  const [courses, setCourses] = useState<CourseRow[] | null>(null)
  const [terms, setTerms] = useState<string[]>([])
  const [term, setTerm] = useState('')
  const [data, setData] = useState<SemData | null>(null)
  const [prev, setPrev] = useState<SemData | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [link, setLink] = useState<SavedPdf | null>(null)
  const [oneBusy, setOneBusy] = useState<number | null>(null)
  const [oneLink, setOneLink] = useState<SavedPdf | null>(null)

  useEffect(() => {
    api.teacherCourses().then(l => {
      setCourses(l)
      const real = sortTerms(l.map(c => c.term)).filter(Boolean)
      const ts = l.some(c => !c.term) ? [...real, ''] : real
      setTerms(ts)
      setTerm(t => t || ts[0] || '')
    }).catch(() => setCourses([]))
  }, [])

  useEffect(() => {
    let live = true
    if (!courses) return
    setBusy(true)
    const i = terms.indexOf(term)
    Promise.all([semesterData(term, courses), i >= 0 && terms[i + 1] ? semesterData(terms[i + 1], courses) : Promise.resolve(null)])
      .then(([now, before]) => { if (live) { setData(now); setPrev(before) } })
      .catch(() => { if (live) { setData(null); setPrev(null) } })
      .finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [courses, term, terms])

  const get = async () => {
    if (!data) return
    setBusy(true); setMsg('')
    try { setLink(await saveDef(semesterDocDef(data, prev, data.courses.map(c => c.row)), 'Semester report ' + (data.term || 'no term') + '.pdf')) }
    catch (e) { setMsg((e as Error).message); setLink(null) } finally { setBusy(false) }
  }

  // one course on its own, straight out of the term: the same page the bundle prints for it
  const oneCourse = async (c: SemCourse) => {
    setOneBusy(c.id); setMsg(''); setOneLink(null)
    try { setOneLink(await saveDef(reportDocDef([c.row]), 'Course report ' + c.code + '.pdf')) }
    catch (e) { setMsg((e as Error).message) } finally { setOneBusy(null) }
  }

  const d = data
  const dm = d ? delta(d.mean, prev?.mean ?? null) : null
  const arrow = (v: number | null) => v === null ? '' : (v >= 0 ? '▲ ' : '▼ ') + one(Math.abs(v))

  return <main className="wide rpt">
    <button className="link" onClick={onBack}>← Courses</button>
    <div className="rpthead"><h1>Semester Report</h1>{d && <span className="rptcode">{d.term}</span>}
      <p className="muted">{d ? d.courses.length + (d.courses.length === 1 ? ' course' : ' courses') + ' · ' + d.students + ' students' : ' '}</p>
    </div>
    <div className="rptctl">
      <select aria-label="Term" value={term} onChange={e => setTerm(e.target.value)}>
        {terms.map(t => <option key={t} value={t}>{t || 'No term'}</option>)}
      </select>
      <button className="primary rptpdf" disabled={busy || !d} onClick={() => void get()}>
        {busy ? 'Preparing...' : 'Download PDF'}
      </button>
    </div>
    {link && <p className="rptdl muted">The PDF is ready ({link.kb} KB). If your phone did not save it, <a href={link.url} download={link.name} target="_blank" rel="noopener">open the PDF</a> and save it from there.</p>}
    {msg && <p className="err">{msg}</p>}
    {!d ? <p className="muted">Loading...</p> : <>
      <section className="panel">
        <div className="rpth"><h2>Summary</h2>{prev && <span className="muted">against {prev.term}</span>}</div>
        <p>{sentence(d.students)} across {d.courses.length} {d.courses.length === 1 ? 'course' : 'courses'}, with a term mean of {pctTxt(d.mean)}{d.pass !== null ? ' and ' + one(d.pass) + '% passing at 50% or above' : ''}.{dm !== null ? ' The term mean is ' + (dm >= 0 ? 'up ' : 'down ') + one(Math.abs(dm)) + ' points on ' + (prev?.term ?? '') + '.' : ''}</p>
      </section>
      <section className="panel">
        <div className="rpth"><h3>Key figures</h3></div>
        <div className="figgrid">
          <div className="rptfig"><span className="rptfig-h"><span>Courses</span></span><b>{d.courses.length}</b><small>{prev ? arrow(d.courses.length - prev.courses.length) : 'first term'}</small></div>
          <div className="rptfig"><span className="rptfig-h"><span>Students</span></span><b>{d.students}</b><small>{arrow(delta(d.students, prev?.students))}</small></div>
          <div className="rptfig"><span className="rptfig-h"><span>Term mean</span></span><b>{pctTxt(d.mean)}</b><small>{arrow(dm)}</small></div>
          <div className="rptfig"><span className="rptfig-h"><span>Pass rate</span></span><b>{pctTxt(d.pass)}</b><small>{arrow(delta(d.pass, prev?.pass ?? null))}</small></div>
        </div>
      </section>
      <section className="panel">
        <div className="rpth"><h3>Courses</h3><span className="muted">{d.term}</span></div>
        <table className="rpttable">
          <thead><tr><th>Course</th><th>Students</th><th>Average</th><th>Pass rate</th><th>Evaluation</th></tr></thead>
          <tbody>
            {d.courses.map(c => <tr key={c.id}>
              <td><b>{c.code}</b> <span className="muted">{c.name}</span></td>
              <td>{c.students}</td>
              <td>{pctTxt(c.mean)}</td>
              <td>{pctTxt(c.pass)}</td>
              <td>{c.evalMean === null ? '-' : evalTxt(c.evalMean, 5)}</td>
            </tr>)}
            <tr><td><b>Term</b></td><td><b>{d.students}</b></td><td><b>{pctTxt(d.mean)}</b></td><td><b>{pctTxt(d.pass)}</b></td><td><b>{d.evalMean === null ? '-' : evalTxt(d.evalMean, 5)}</b></td></tr>
          </tbody>
        </table>
      </section>
      <section className="panel">
        <div className="rpth"><h3>Grade distribution</h3><span className="muted">{d.pcts.length} of {d.students} graded</span></div>
        <ul className="subs">{BAND_ROWS.map(([label, lo, hi]) => {
          const n = d.pcts.filter(v => v >= lo && v < hi).length
          const share = d.pcts.length ? (100 * n) / d.pcts.length : 0
          return <li key={label}><span className="subs-n">{label}</span><span className="subs-t"><i style={{ width: share + '%' }} /></span><em>{n} · {one(share)}%</em></li>
        })}</ul>
      </section>
      <section className="panel">
        <div className="rpth"><h3>Term</h3></div>
        <p>{(() => {
          const m = d.courses.filter(c => c.mean !== null).sort((a, b) => (b.mean as number) - (a.mean as number))
          if (!m.length) return 'No course means yet.'
          const hi = m[0], lo = m[m.length - 1]
          return 'Highest mean: ' + hi.code + ' ' + hi.name + ' at ' + pctTxt(hi.mean) + '.' + (m.length > 1 ? ' Lowest: ' + lo.code + ' ' + lo.name + ' at ' + pctTxt(lo.mean) + '.' : '') + (dm !== null ? ' The term mean is ' + (dm >= 0 ? 'up ' : 'down ') + one(Math.abs(dm)) + ' points on ' + (prev?.term ?? '') + '.' : '')
        })()}</p>
      </section>
      <section className="panel">
        <div className="rpth"><h3>One course at a time</h3><span className="muted">{d.term}</span></div>
        <table className="rpttable">
          <thead><tr><th>Course</th><th>Students</th><th>PDF</th></tr></thead>
          <tbody>
            {d.courses.map(c => <tr key={c.id}>
              <td><button className="link courselink" onClick={() => onCourse(c.id)} title={'Open the ' + c.code + ' course report'}><b>{c.code}</b> <span className="muted">{c.name}</span></button></td>
              <td>{c.students}</td>
              <td style={{ textAlign: 'right' }}>
                <button className="small" disabled={oneBusy !== null} onClick={() => void oneCourse(c)}>
                  {oneBusy === c.id ? 'Preparing...' : 'Download'}
                </button>
              </td>
            </tr>)}
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>Each one is that course's own Course Report page, without the rest of the term.</p>
        {oneLink && <p className="rptdl muted">The PDF is ready ({oneLink.kb} KB). If your phone did not save it, <a href={oneLink.url} download={oneLink.name} target="_blank" rel="noopener">open the PDF</a> and save it from there.</p>}
      </section>
    </>}
  </main>
}
