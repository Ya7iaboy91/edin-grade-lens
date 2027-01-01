// The whole data layer: no server, no keys, no network.
//
// The courses are read in this browser. A CSV added on the course list is parsed by ./csv, the
// same rules scripts/build-data.mjs uses, and the result is kept in memory for this tab. The
// dev-server build still reads src/data/courses.json written by `npm run data`; this copy starts
// empty and fills as files are added, so nothing has to be installed or built to use it.
//
// Everything the database used to compute in SQL is computed here instead, in the same
// order and with the same rounding, so the pages read the same numbers they always did:
// points and percent so far, rank with ties, class average, quartiles and buckets, the
// letter grade, per-item mean / median / histogram / scores, and the course distribution.
//
// Two ways of turning a course into a percentage:
//   - no weights in the file: points earned over the points available on what has been
//     graded (each point counts the same, a 20 point item is worth four 5 point items);
//   - weights in the file (they must add up to 100): the weighted average of each graded
//     assessment's percentage, renormalised over the assessments that have a score yet.
import { parseCourseFile, readTable, mergeTable, type MergeMode } from './csv'
import { gradeOf } from './data/grade-scale'
import type { Assessment, CourseRow, CourseScores, CourseView, ItemBins, ItemRank, ItemScored, Overview, TeacherRow } from './types'

type Course = { id: number; file: string; code: string; name: string; term: string; instructor: string; max_total: number; cap_total: boolean; credit_hours: number | null; weighted: boolean; drop_lowest?: Record<string, number>; drop_highest?: Record<string, boolean> }
type Item = { id: number; course_id: number; name: string; category: string | null; max_points: number; is_bonus: boolean; weight: number | null; due_date?: string | null; sort_order: number }
type Student = { id: string; email: string; full_name: string }
type Enrol = { student_id: string; course_id: number; group_name: string | null; adj?: { num: number | null; den: number | null } | null }
type Score = { assessment_id: number; student_id: string; points: number }
type Dataset = { generated: string; courses: Course[]; assessments: Item[]; students: Student[]; enrollments: Enrol[]; scores: Score[] }

// A tab starts with no courses: the course list shows the way in, and a file fills it.
const EMPTY: Dataset = { generated: new Date(0).toISOString(), courses: [], assessments: [], students: [], enrollments: [], scores: [] }

let data: Dataset = EMPTY

const byId = new Map<string, Student>()
const itemsOf = new Map<number, Item[]>()
const enrolled = new Map<number, string[]>()
const groupOf = new Map<string, string | null>()
const adjOf = new Map<string, { num: number | null; den: number | null }>()
// score lookup: course -> item -> student -> points
const scoreOf = new Map<string, number>()

// Every index is rebuilt from `data`, so adding or removing a course is one assignment away.
function reindex() {
  byId.clear(); itemsOf.clear(); enrolled.clear(); groupOf.clear(); adjOf.clear(); scoreOf.clear()
  for (const s of data.students) byId.set(s.id, s)
  for (const a of data.assessments) { const l = itemsOf.get(a.course_id) ?? []; l.push(a); itemsOf.set(a.course_id, l) }
  for (const l of itemsOf.values()) l.sort((a, b) => a.sort_order - b.sort_order)
  for (const e of data.enrollments) { const l = enrolled.get(e.course_id) ?? []; l.push(e.student_id); enrolled.set(e.course_id, l); groupOf.set(e.course_id + ':' + e.student_id, e.group_name); if (e.adj) adjOf.set(e.course_id + ':' + e.student_id, e.adj) }
  for (const s of data.scores) scoreOf.set(s.assessment_id + ':' + s.student_id, s.points)
}
reindex()

const scoresFor = (item: number) => data.scores.filter(s => s.assessment_id === item)

const round = (v: number, dp = 2) => { const f = 10 ** dp; return Math.round(v * f) / f }
// percentile_cont: linear interpolation between the closest ranks, the same rule the database used
function percentile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

// ---------- the drop-lowest rule ----------
// One number per category: how many of a student's lowest-scoring items in that category do not count.
// Items are ranked by percentage, so a 20 point quiz and a 5 point quiz are compared fairly. Only an
// item the student actually has a score on can be dropped, and the last item standing is never
// dropped: a category with nothing left has no score to compute.
const DROP_KEY = 'sd-drop-lowest-v1'
let dropRules: Record<string, Record<string, number>> = (() => {
  try { const v = JSON.parse(localStorage.getItem(DROP_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, Record<string, number>> : {} } catch { return {} }
})()
function keepDropStore() { try { localStorage.setItem(DROP_KEY, JSON.stringify(dropRules)) } catch { /* the course file is still the record */ } }
// The second mode: a category keeps only its best item. It and the number are exclusive, so a category
// can never be both.
// Manual category assignments: the teacher's own word beats the file's, and because it is kept by
// course and item name it survives re-importing the same grade file.
// due dates: the course file is the record, and this browser keeps a copy so a date also travels
// inside an exported dashboard file and shows up on a machine with no writer
const DUE_KEY = 'sd-item-due-v1'
let dueStore: Record<string, Record<string, string>> = (() => {
  try { const v = JSON.parse(localStorage.getItem(DUE_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, Record<string, string>> : {} } catch { return {} }
})()
function keepDueStore() { try { localStorage.setItem(DUE_KEY, JSON.stringify(dueStore)) } catch { /* the course file is still the record */ } }
const CAT_KEY = 'sd-item-cat-v1'
let catRules: Record<string, Record<string, string>> = (() => {
  try { const v = JSON.parse(localStorage.getItem(CAT_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, Record<string, string>> : {} } catch { return {} }
})()
function keepCatStore() { try { localStorage.setItem(CAT_KEY, JSON.stringify(catRules)) } catch { /* the course file is still the record */ } }
const HIGH_KEY = 'sd-drop-highest-v1'
let highRules: Record<string, Record<string, boolean>> = (() => {
  try { const v = JSON.parse(localStorage.getItem(HIGH_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, Record<string, boolean>> : {} } catch { return {} }
})()
function keepHighStore() { try { localStorage.setItem(HIGH_KEY, JSON.stringify(highRules)) } catch { /* the course file is still the record */ } }
const cleanCount = (n: unknown) => Math.max(0, Math.min(9, Math.floor(Number(n) || 0)))
// the items this student loses, by id, given the course's rule
function droppedFor(course: Course, items: Item[], studentId: string): Set<number> {
  const out = new Set<number>()
  const rules = course.drop_lowest ?? {}
  const highest = course.drop_highest ?? {}
  for (const cat of Object.keys(highest)) {
    if (!highest[cat]) continue
    const scored = items
      .filter(it => (it.category ?? '') === cat && !it.is_bonus && scoreOf.get(it.id + ':' + studentId) !== undefined)
      .map(it => ({ id: it.id, pct: it.max_points > 0 ? (scoreOf.get(it.id + ':' + studentId) as number) / it.max_points : 0 }))
      .sort((a, b) => b.pct - a.pct || a.id - b.id)
    for (const c of scored.slice(1)) out.add(c.id)
  }
  for (const [cat, raw] of Object.entries(rules)) {
    if (highest[cat]) continue
    const n = cleanCount(raw)
    if (!n) continue
    const scored = items
      .filter(it => (it.category ?? '') === cat && !it.is_bonus && scoreOf.get(it.id + ':' + studentId) !== undefined)
      .map(it => ({ id: it.id, pct: it.max_points > 0 ? (scoreOf.get(it.id + ':' + studentId) as number) / it.max_points : 0 }))
      .sort((a, b) => a.pct - b.pct || a.id - b.id)
    for (const c of scored.slice(0, Math.min(n, Math.max(0, scored.length - 1)))) out.add(c.id)
  }
  return out
}

type Standing = { student_id: string; points: number; graded_max: number; pct: number | null; rank: number; adjusted: boolean }

function adjustedPercent(adj: { num: number | null; den: number | null } | undefined): number | null {
  if (!adj || adj.num === null || adj.den === null || adj.den <= 0 || adj.num < 0) return null
  return round(Math.max(0, Math.min(100, 100 * adj.num / adj.den)))
}

function standing(courseId: number): Standing[] {
  const course = data.courses.find(c => c.id === courseId)
  if (!course) return []
  const items = itemsOf.get(courseId) ?? []
  const rows = (enrolled.get(courseId) ?? []).map(student_id => {
    const dropped = droppedFor(course, items, student_id)
    // Per category: what the student earned on the items that still count, the maximum of those items,
    // and the maximum of every item the student has a score on, dropped ones included. A category that
    // drops an item keeps its full maximum and the remaining score is scaled up into it, so the
    // denominators stay comparable between categories and across courses.
    type Cat = { pts: number; keptMax: number; fullMax: number; wsum: number; wgraded: number }
    const cats = new Map<string, Cat>()
    let bonusPts = 0, wsumAll = 0, wgradedAll = 0
    for (const it of items) {
      const v = scoreOf.get(it.id + ':' + student_id)
      if (v === undefined) continue                        // blank = no score, not a zero
      const key = it.category ?? ''
      const c = cats.get(key) ?? { pts: 0, keptMax: 0, fullMax: 0, wsum: 0, wgraded: 0 }
      const isDropped = dropped.has(it.id)
      if (it.is_bonus) { if (!isDropped) bonusPts += v; cats.set(key, c); continue }
      c.fullMax += it.max_points
      if (!isDropped) {
        c.pts += v
        c.keptMax += it.max_points
        if (course.weighted && it.weight) { c.wsum += it.weight * (it.max_points > 0 ? v / it.max_points : 0); c.wgraded += it.weight }
      }
      if (course.weighted && it.weight && !isDropped) { wsumAll += it.weight * (it.max_points > 0 ? v / it.max_points : 0); wgradedAll += it.weight }
      cats.set(key, c)
    }
    let pts = bonusPts, fullMax = 0
    for (const c of cats.values()) {
      if (c.keptMax <= 0) continue
      pts += c.pts * (c.fullMax / c.keptMax)
      fullMax += c.fullMax
    }
    let pct: number | null
    if (course.weighted) pct = wgradedAll > 0 ? round(Math.min(100, 100 * wsumAll / wgradedAll)) : null
    else pct = fullMax > 0 ? round(Math.min(100, pts / fullMax * 100)) : null
    // The adjusted final grade becomes the course-level percentage for every class/letter/rank
    // analysis. The item and category figures above remain the raw values from their assessments.
    const adjPct = adjustedPercent(adjOf.get(courseId + ':' + student_id))
    const adjusted = adjPct !== null
    if (adjPct !== null) pct = adjPct
    let points = course.cap_total ? Math.min(pts, course.max_total) : pts
    // the points printed beside a percentage follow that percentage, so "20 of 100" never sits next to 19.5
    if (adjusted && pct !== null && fullMax > 0) points = pct * fullMax / 100
    return { student_id, points: round(points, 2), graded_max: round(fullMax, 2), pct, rank: 0, adjusted }
  })
  // rank(): ties share a rank, students with no score go last
  for (const r of rows) r.rank = 1 + rows.filter(o => o.pct !== null && (r.pct === null || o.pct > r.pct)).length
  return rows
}

function courseView(courseId: number, studentId: string): CourseView {
  const course = data.courses.find(c => c.id === courseId)
  if (!course) throw new Error('No such course.')
  if (!(enrolled.get(courseId) ?? []).includes(studentId)) throw new Error('That student is not enrolled in this course.')
  const st = standing(courseId)
  const me = st.find(s => s.student_id === studentId)!
  const pcts = st.map(s => s.pct).filter((p): p is number => p !== null)
  const avg = pcts.length ? round(pcts.reduce((t, p) => t + p, 0) / pcts.length) : null
  const avgPos = avg === null ? null : 1 + pcts.filter(p => p > avg).length
  const items = itemsOf.get(courseId) ?? []
  const assessments: Assessment[] = items.map(it => {
    const vals = scoresFor(it.id)
    const mine = scoreOf.get(it.id + ':' + studentId)
    return {
      id: it.id, name: it.name, category: it.category ?? '', max_points: it.max_points, is_bonus: it.is_bonus,
      my_points: mine === undefined ? null : mine,
      class_average_points: vals.length >= 3 ? round(vals.reduce((t, s) => t + s.points, 0) / vals.length) : null,
      graded_count: vals.length,
      weight: it.weight,
      due_date: it.due_date ?? null,
    }
  })
  return {
    course: { id: course.id, name: shownName(course), code: shownCode(course), term: course.term, instructor: course.instructor, max_total: course.max_total, credit_hours: course.credit_hours },
    points: me.points, graded_max: me.graded_max, percent_so_far: me.pct, rank: me.rank, class_size: st.length, adjusted: me.adjusted,
    grade: gradeOf(me.pct),
    class_average_percent: avg, class_average_rank_position: avgPos,
    assessments,
  }
}

function overview(courseId: number): Overview {
  const st = standing(courseId)
  const sortedPct = st.map(s => s.pct).filter((p): p is number => p !== null).sort((a, b) => a - b)
  const q1 = percentile(sortedPct, 0.25), q2 = percentile(sortedPct, 0.5), q3 = percentile(sortedPct, 0.75)
  const bucket = (p: number | null): TeacherRow['bucket'] =>
    p === null ? 'no scores' : q1 === null ? 'no scores' : p < q1 ? 'below Q1' : p < q2! ? 'Q1 to Q2' : p < q3! ? 'Q2 to Q3' : 'above Q3'
  const rows: TeacherRow[] = st
    .map(s => {
      const stu = byId.get(s.student_id)
      return {
        student_id: s.student_id, name: stu?.full_name ?? '', email: stu?.email ?? '',
        group: groupOf.get(courseId + ':' + s.student_id) ?? null,
        points: s.points, percent_so_far: s.pct, rank: s.rank, bucket: bucket(s.pct), adjusted: s.adjusted,
      }
    })
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
  return { q1: q1 ?? 0, median: q2 ?? 0, q3: q3 ?? 0, students: rows }
}

// Only items the student has a score on and at least 3 students are graded on, same rule as before.
function itemRank(courseId: number, studentId: string): ItemRank[] {
  return (itemsOf.get(courseId) ?? []).flatMap(it => {
    const mine = scoreOf.get(it.id + ':' + studentId)
    if (mine === undefined) return []
    const vals = scoresFor(it.id)
    if (vals.length < 3) return []
    const scores = vals.map(s => s.points).sort((a, b) => b - a)
    return [{ assessment_id: it.id, rank: 1 + vals.filter(s => s.points > mine).length, n: vals.length, mean: vals.reduce((t, s) => t + s.points, 0) / vals.length, scores }]
  })
}

function itemBins(courseId: number, studentId: string): ItemBins[] {
  return (itemsOf.get(courseId) ?? []).flatMap(it => {
    if (scoreOf.get(it.id + ':' + studentId) === undefined) return []
    const vals = scoresFor(it.id)
    if (vals.length < 3) return []
    const bins = new Array(10).fill(0) as number[]
    for (const s of vals) bins[Math.min(9, Math.max(0, Math.floor((it.max_points > 0 ? s.points / it.max_points : 0) * 10)))]++
    const points = vals.map(s => s.points).sort((a, b) => a - b)
    return [{ assessment_id: it.id, n: vals.length, bins, mean: round(vals.reduce((t, s) => t + s.points, 0) / vals.length, 4) ?? 0, median: round(percentile(points, 0.5) ?? 0, 4) }]
  })
}

function courseScores(courseId: number, studentId: string): CourseScores | null {
  const st = standing(courseId)
  const me = st.find(s => s.student_id === studentId)
  const pcts = st.map(s => s.pct).filter((p): p is number => p !== null)
  if (!me || me.pct === null || pcts.length < 3) return null
  return { rank: me.rank, n: pcts.length, mean: round(pcts.reduce((t, p) => t + p, 0) / pcts.length) ?? 0, scores: [...pcts].sort((a, b) => b - a) }
}

// ---------- reading files in this tab ----------
// A stable student id from the email, so one person in two courses keeps one record. Not a
// cryptographic hash: it only has to be the same every time inside this tab.
function hash12(s: string) {
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 + c, 2246822519) >>> 0 }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12)
}

const announce = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('sd-data')) }

// ---------- keeping the added files on the device ----------
// The CSV text a colleague adds is kept in this browser's local storage, so a reload (or closing the
// tab and coming back) still shows their courses. Nothing leaves the device. If the browser refuses
// storage - some setups block it for file:// pages - the courses still work, they just do not survive
// a reload, and the page says so instead of pretending.
const STORE_KEY = 'sd-course-files-v1'
const CREDIT_KEY = 'sd-preview-course-credits-v1'
function previewCredits(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(CREDIT_KEY) || '{}') || {} } catch { return {} }
}

let storedFiles: { name: string; text: string }[] = []
let storageOK = true

function storageAvailable() {
  try { const k = STORE_KEY + '-probe'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return true } catch { return false }
}
// The revision this tab last saw. A second tab writing the same store moves it on, and this tab then
// knows the list it remembers is stale and must not overwrite what the other tab added.
let storeRev = 0

function readStoreRaw(): { files: { name: string; text: string }[]; rev: number } {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return { files: [], rev: 0 }
    const v = JSON.parse(raw) as unknown
    // the first version of this store was a bare array of files, with no revision on it
    const list: unknown[] = Array.isArray(v) ? v : Array.isArray((v as { files?: unknown[] })?.files) ? (v as { files: unknown[] }).files : []
    const rev = Array.isArray(v) ? 0 : Math.max(0, Math.floor(Number((v as { rev?: number })?.rev) || 0))
    const files = list.filter((f): f is { name: string; text: string } =>
      !!f && typeof (f as { name?: unknown }).name === 'string' && typeof (f as { text?: unknown }).text === 'string')
    return { files, rev }
  } catch { return { files: [], rev: 0 } }
}
function writeStore(files: { name: string; text: string }[]) {
  try {
    const live = readStoreRaw()
    let next = files
    if (live.rev !== storeRev) {
      // Another tab wrote since this one last looked, so the list in hand is a memory, not the store.
      // What this tab meant to do is applied to the live list instead: the names it dropped go, the
      // files it added or changed are written over, and everything the other tab added is left alone.
      const was = new Map(storedFiles.map(f => [f.name, f.text]))
      const now = new Map(files.map(f => [f.name, f.text]))
      const dropped = new Set([...was.keys()].filter(n => !now.has(n)))
      const upsert = files.filter(f => was.get(f.name) !== f.text)
      const kept = live.files.filter(f => !dropped.has(f.name))
      for (const f of upsert) {
        const at = kept.findIndex(k => k.name === f.name)
        if (at >= 0) kept[at] = f
        else kept.push(f)
      }
      next = kept
    }
    const rev = live.rev + 1
    localStorage.setItem(STORE_KEY, JSON.stringify({ rev, files: next }))
    storedFiles = next
    storeRev = rev
    return true
  } catch { return false }
}

// Drop one course out of a working copy of the dataset.
function dropCourse(work: { courses: Course[]; assessments: Item[]; students: Student[]; enrollments: Enrol[]; scores: Score[] }, id: number) {
  const gone = new Set(work.assessments.filter(a => a.course_id === id).map(a => a.id))
  work.courses = work.courses.filter(c => c.id !== id)
  work.assessments = work.assessments.filter(a => a.course_id !== id)
  work.enrollments = work.enrollments.filter(e => e.course_id !== id)
  work.scores = work.scores.filter(s => !gone.has(s.assessment_id))
}

// The course a file belongs to: the code first, then the name, then a name long enough to be the same
// course spelled a little differently - the same order the student dashboard matches by.
const normKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
// A file's own name and code are read from its file name: the "code" is only the initials of the
// words, so two different courses can land on the same four letters, and one course name can sit
// inside another. Matching on either alone called a new file "already here". The file is the same
// course when the code a dashboard copy carries is the same, or when the names are the same once
// the section marker is off ("LEC 02" vs "LEC 01"). Nothing looser than that.
const courseNameKey = (s: string) => normKey(s).replace(/(lec|lab|sec|tut)\d*$/, '').replace(/\d+$/, '')
// What the file says it is: its settings block wins over the file name, the same way the import reads it.
function identityOf(parsed: { code: string; name: string; settings?: { course?: { name?: string; code?: string } } | null }) {
  return { code: parsed.settings?.course?.code || parsed.code || '', name: parsed.settings?.course?.name || parsed.name || '', fromSettings: !!parsed.settings?.course?.code }
}
function matchCourse(parsed: { code: string; name: string; settings?: { course?: { name?: string; code?: string } } | null }) {
  const id = identityOf(parsed)
  const code = normKey(id.code)
  // a code that came from a dashboard copy is the real course code, so it is the strongest match
  if (id.fromSettings && code) {
    const byCode = data.courses.find(c => normKey(c.code) === code)
    if (byCode) return byCode
  }
  const name = courseNameKey(id.name)
  if (!name) return undefined
  return data.courses.find(c => courseNameKey(c.name) === name)
}

function addCoursesFromFiles(files: { name: string; text: string }[], restore = false) {
  const added: string[] = []
  const ids: number[] = []
  const failed: { file: string; error: string }[] = []
  const guessed: string[] = []
  const skipped: string[] = []
  const work = { courses: [...data.courses], assessments: [...data.assessments], students: [...data.students], enrollments: [...data.enrollments], scores: [...data.scores] }
  const byEmail = new Map(work.students.map(s => [s.email, s]))
  let nextId = work.courses.reduce((m, c) => Math.max(m, c.id), 0) + 1
  for (const f of files) {
    if (!/\.csv$/i.test(f.name)) { failed.push({ file: f.name, error: 'Only .csv grade files can be added.' }); continue }
    let parsed
    try { parsed = parseCourseFile(f.name, f.text) } catch (e) { failed.push({ file: f.name, error: (e as Error).message }); continue }
    // the same file name replaces the course it made last time, so a corrected export does not double
    // up. It keeps its id and its place in the list: the id is the course's address in the page's hash,
    // and the order of this list is the order on screen, so a sync must not move the course to the end
    // and leave an open #/overview/<n> pointing at a different course.
    const existing = work.courses.find(c => c.file === parsed.file)
    const at = existing ? work.courses.findIndex(c => c.id === existing.id) : -1
    if (existing) dropCourse(work, existing.id)
    // A dashboard copy carries its settings in a block after the grades. The course's own name, code,
    // term and credit hours are applied to the parsed file BEFORE the course is built, so the record
    // itself carries them; otherwise the course kept the name read off the file name and the rules
    // below were filed under a name no course had.
    const st = parsed.settings
    if (st?.course) {
      if (st.course.name) parsed.name = st.course.name
      if (st.course.code) parsed.code = st.course.code
      if (st.course.term !== undefined) parsed.term = st.course.term ?? ''
      if (st.course.credit_hours !== undefined) parsed.credit_hours = st.course.credit_hours ?? null
    }
    // The file's own settings are read into the stores BEFORE the course is built, because the course
    // takes its drop rules from them. Reading them afterwards left a copy opened on a new machine with
    // the teacher's rules in the store but not on the course, so the class showed different numbers
    // until the same file was added a second time.
    if (st) {
      if (st.item_category) catRules[parsed.name] = { ...(catRules[parsed.name] ?? {}), ...st.item_category }
      if (st.drop_lowest) dropRules[parsed.name] = { ...st.drop_lowest }
      if (st.drop_highest) highRules[parsed.name] = { ...st.drop_highest }
      if (st.item_due) dueStore[parsed.name] = { ...(dueStore[parsed.name] ?? {}), ...st.item_due }
      keepCatStore(); keepDropStore(); keepHighStore(); keepDueStore()
    }
    const courseId = existing ? existing.id : nextId++
    const built: Course = { id: courseId, file: parsed.file, code: parsed.code, name: parsed.name, term: parsed.term, instructor: parsed.instructor, max_total: parsed.max_total, cap_total: parsed.cap_total, credit_hours: st?.course?.credit_hours !== undefined ? (st.course.credit_hours ?? null) : (previewCredits()[parsed.file] ?? parsed.credit_hours), weighted: parsed.weighted, drop_lowest: { ...(dropRules[parsed.name] ?? {}) }, drop_highest: { ...(highRules[parsed.name] ?? {}) } }
    if (at >= 0) work.courses.splice(at, 0, built)
    else work.courses.push(built)
    const over = catRules[parsed.name] ?? {}
    parsed.items.forEach((it, i) => work.assessments.push({ id: courseId * 1000 + i + 1, course_id: courseId, name: it.name, category: over[it.name] ?? it.category, max_points: it.max_points, is_bonus: it.is_bonus, weight: it.weight ?? null, sort_order: i }))
    for (const s of parsed.students) {
      let stu = byEmail.get(s.email)
      if (!stu) { stu = { id: 'st-' + hash12(s.email), email: s.email, full_name: s.full_name }; byEmail.set(s.email, stu); work.students.push(stu) }
      work.enrollments.push({ student_id: stu.id, course_id: courseId, group_name: s.group, adj: s.adj })
      parsed.items.forEach((it, i) => { if (it.name in s.scores) work.scores.push({ assessment_id: courseId * 1000 + i + 1, student_id: stu!.id, points: s.scores[it.name] }) })
    }
    added.push(parsed.name)
    ids.push(courseId)
    if (parsed.guessed_max.length) guessed.push(`${parsed.name}: ${parsed.guessed_max.join(', ')}`)
    for (const c of parsed.skipped_text) if (!skipped.includes(c)) skipped.push(c)
  }
  if (added.length) {
    const keep = work.enrollments
    data = {
      generated: new Date().toISOString(),
      courses: work.courses, assessments: work.assessments, enrollments: keep, scores: work.scores,
      students: work.students.filter(s => keep.some(e => e.student_id === s.id)).sort((a, b) => a.email.localeCompare(b.email)),
    }
    reindex()
    if (!restore) {
      const incoming = files.filter(f => /\.csv$/i.test(f.name))
      const byName = new Map(incoming.map(f => [f.name, f]))
      // a file that was already here is written over in its own place, so the list keeps its order on
      // the next load too; only a file new to this browser joins at the end
      const replaced = storedFiles.map(s => byName.get(s.name) ?? s)
      const fresh = incoming.filter(f => !storedFiles.some(s => s.name === f.name))
      writeStore(replaced.concat(fresh))
    }
    void hydrateFromFile()
    announce()
  }
  const notes: string[] = []
  if (guessed.length) notes.push(`No maximum was given in the file for ${guessed.join('; ')}, so each of those was counted out of 100.`)
  if (skipped.length) notes.push(`Ignored ${skipped.join(', ')}, which ${skipped.length === 1 ? 'holds a name or an ID' : 'hold names or IDs'} rather than marks.`)
  const note = notes.length ? ' ' + notes.join(' ') : ''
  const message = added.length
    ? `${added.length === 1 ? 'Course' : added.length + ' courses'} added: ${added.join(', ')}.${note}`
    : 'Nothing was added.'
  return { added, ids, failed, message }
}

function removeCourseLocal(id: number) {
  const course = data.courses.find(c => c.id === id)
  if (!course) throw new Error('No such course.')
  const work = { courses: [...data.courses], assessments: [...data.assessments], students: [...data.students], enrollments: [...data.enrollments], scores: [...data.scores] }
  dropCourse(work, id)
  const keep = work.enrollments
  data = {
    generated: new Date().toISOString(),
    courses: work.courses, assessments: work.assessments, enrollments: keep, scores: work.scores,
    students: work.students.filter(s => keep.some(e => e.student_id === s.id)),
  }
  reindex()
  writeStore(storedFiles.filter(f => f.name !== course.file))
  announce()
  return { ok: true, message: `${course.name} removed.` }
}

// Restore what this browser kept from an earlier visit.
// declared here, above the first call, so the guard is initialised before it is read
let hydrating = false
storageOK = storageAvailable()
{
  const held = readStoreRaw()
  storedFiles = held.files
  storeRev = held.rev
}
if (storedFiles.length) addCoursesFromFiles(storedFiles, true)
// Another tab wrote the store: take its version, so the next write from here rebases on it instead of
// overwriting it. Nothing on screen moves by itself; the page re-reads when it next asks.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: Event) => {
    const key = (e as StorageEvent).key
    if (key && key !== STORE_KEY) return
    const held = readStoreRaw()
    storedFiles = held.files
    storeRev = held.rev
  })
}
// and then take the categories and rules from the course file, which is the record
void hydrateFromFile()

// ---------- what the pages call ----------
export const api = {
  teacherCourses(): Promise<CourseRow[]> {
    // a term the teacher set by hand on the course page wins over whatever the file name gave,
    // so the course list, the reports and the appraisal all read the same term
    let over: Record<string, string> = {}
    try { over = JSON.parse(localStorage.getItem('sd-course-term-v1') || '{}') as Record<string, string> } catch { over = {} }
    return Promise.resolve(data.courses.map(c => ({
      id: c.id, code: shownCode(c), name: shownName(c), term: over[c.name] || over[shownName(c)] || c.term,
      percent_so_far: null, rank: 0, class_size: (enrolled.get(c.id) ?? []).length,
    })))
  },
  teacherOverview: (id: number) => Promise.resolve(overview(id)),
  teacherViewAs: (id: number, student: string) => Promise.resolve(courseView(id, student)),
  courseScores: (id: number, student?: string) => Promise.resolve(student ? courseScores(id, student) : null),
  itemRank: (id: number, student?: string) => Promise.resolve(student ? itemRank(id, student) : []),
  itemBins: (id: number, student?: string) => Promise.resolve(student ? itemBins(id, student) : []),
  // Every student's points on one item, highest first: what the item page's two charts read. Unlike
  // itemRank it needs no reference student and does not apply the three-student display rule.
  itemScores: (assessment: number) => Promise.resolve(scoresFor(assessment).map(s => s.points).sort((a, b) => b - a)),
  // Who is still ungraded on one item: the students enrolled in the course with no score on it, by
  // the name and email the course's own gradebook carries.
  itemMissing: (course: number, assessment: number) => Promise.resolve(
    (enrolled.get(course) ?? [])
      .filter(id => scoreOf.get(assessment + ':' + id) === undefined)
      .map(id => ({ student_id: id, name: byId.get(id)?.full_name ?? '', email: byId.get(id)?.email ?? '' })),
  ),
  // Everyone with a score on one item, lowest first: what the Below 25% and Below 50% cards list.
  itemScored: (assessment: number) => Promise.resolve(
    scoresFor(assessment)
      .map(s => ({ student_id: s.student_id, name: byId.get(s.student_id)?.full_name ?? '', email: byId.get(s.student_id)?.email ?? '', points: s.points }))
      .sort((a, b) => a.points - b.points),
  ),
  // The groups' own scores on one item, for the comparison at the foot of the item page: every group
  // the file carries, how many students sit in it, and the points of the ones who have a score on this
  // item. A group with nobody graded keeps its size and an empty list, and the page draws no card for it.
  itemGroupScores: (course: number, assessment: number) => {
    const byGroup = new Map<string, { name: string; size: number; scores: number[]; names: string[]; rows: { name: string; points: number | null }[] }>()
    // one lookup for the item's own scores, so a student without one is a null and never a zero
    const pts = new Map<string, number>()
    for (const sc of scoresFor(assessment)) pts.set(sc.student_id, sc.points)
    for (const id of enrolled.get(course) ?? []) {
      const g = (groupOf.get(course + ':' + id) ?? '').trim()
      if (!g) continue
      const cur = byGroup.get(g) ?? { name: g, size: 0, scores: [], names: [], rows: [] }
      cur.size += 1
      const name = byId.get(id)?.full_name || byId.get(id)?.email || String(id)
      cur.names.push(name)
      cur.rows.push({ name, points: pts.has(id) ? (pts.get(id) as number) : null })
      byGroup.set(g, cur)
    }
    for (const sc of scoresFor(assessment)) {
      const g = (groupOf.get(course + ':' + sc.student_id) ?? '').trim()
      const cur = g ? byGroup.get(g) : undefined
      if (cur) cur.scores.push(sc.points)
    }
    for (const g of byGroup.values()) {
      g.scores.sort((a, b) => a - b)
      g.names.sort((a, b) => a.localeCompare(b))
      g.rows.sort((a, b) => a.name.localeCompare(b.name))
    }
    return [...byGroup.values()].sort((a, b) => a.name.localeCompare(b.name))
  },
  // The item's 25th and 50th percentile, in the gradebook's points. Same rule as the course
  // quartiles above: percentile_cont, linear interpolation between the two closest ranks.
  itemQuantiles: (assessment: number) => Promise.resolve((() => {
    const pts = scoresFor(assessment).map(s => s.points).sort((a, b) => a - b)
    return { p25: percentile(pts, 0.25), p50: percentile(pts, 0.5), p75: percentile(pts, 0.75) }
  })()),
  // Everything the item page's statistics panel reads, computed once from the item's own scores.
  itemStats: (course: number, assessment: number) => Promise.resolve((() => {
    const it = data.assessments.find(a => a.id === assessment)
    const max = it?.max_points ?? 0
    const pts = scoresFor(assessment).map(s => s.points)
    const n = pts.length
    const mean = n ? pts.reduce((t, v) => t + v, 0) / n : null
    // sample standard deviation: the spread of these students, not of a population that includes them
    const sd = n > 1 && mean !== null ? Math.sqrt(pts.reduce((t, v) => t + (v - mean) ** 2, 0) / (n - 1)) : null
    // the score more than one student got; with per-item percentages that is often no score at all
    const counts = new Map<number, number>()
    for (const p of pts) counts.set(p, (counts.get(p) ?? 0) + 1)
    let mode: number | null = null, modeN = 0, modeWays = 0
    for (const [v, c] of counts) {
      if (c > modeN) { modeN = c; mode = v; modeWays = 1 } else if (c === modeN && c > 1) modeWays++
    }
    if (modeN < 2) { mode = null; modeN = 0; modeWays = 0 }
    // skewness: adjusted Fisher-Pearson, which is the safe one on a small class; needs three scores
    let skew: number | null = null
    if (n >= 3 && sd !== null && sd > 0 && mean !== null) {
      const g1 = pts.reduce((t, v) => t + ((v - mean) / sd) ** 3, 0) * n / ((n - 1) * (n - 2))
      skew = round(g1, 4)
    }
    // discrimination: the top and bottom 27% of the class, at least one student each side, over the max
    const desc = [...pts].sort((a, b) => b - a)
    const k = Math.max(1, Math.round(n * 0.27))
    const disc = n >= 2 * k && max > 0
      ? round((desc.slice(0, k).reduce((t, v) => t + v, 0) / k - desc.slice(-k).reduce((t, v) => t + v, 0) / k) / max, 4)
      : null
    // item-total correlation against the REST of the course, so the item is not correlated with itself
    const items = (itemsOf.get(course) ?? []).filter(x => x.id !== assessment && !x.is_bonus)
    const pairs = (enrolled.get(course) ?? []).flatMap(id => {
      const v = scoreOf.get(assessment + ':' + id)
      if (v === undefined) return []
      let got = 0, of = 0
      for (const x of items) { const q = scoreOf.get(x.id + ':' + id); if (q === undefined) continue; got += q; of += x.max_points }
      if (of <= 0) return []
      return [{ item: max > 0 ? 100 * v / max : 0, rest: 100 * got / of }]
    })
    let corr: number | null = null
    if (pairs.length >= 3) {
      const m1 = pairs.reduce((t, p) => t + p.item, 0) / pairs.length
      const m2 = pairs.reduce((t, p) => t + p.rest, 0) / pairs.length
      let sxy = 0, sxx = 0, syy = 0
      for (const p of pairs) { sxy += (p.item - m1) * (p.rest - m2); sxx += (p.item - m1) ** 2; syy += (p.rest - m2) ** 2 }
      if (sxx > 0 && syy > 0) corr = round(sxy / Math.sqrt(sxx * syy), 4)
    }
    return { n, mean: mean === null ? null : round(mean, 4), sd: sd === null ? null : round(sd, 4), mode: mode === null ? null : { value: mode, count: modeN, ways: modeWays }, skew, disc, discK: k, corr, corrN: pairs.length, max }
  })()),
  // the course record's own fields (credit hours), as set in its meta file
  // what the course's own file says about the credit hours, so the tile shows the saved value after a
  // reload instead of falling back to "not set yet"
  courseMetaFromFile: async (id: number, courseName: string): Promise<{ read: boolean; credit_hours: number | null }> => {
    const meta = await readMeta(id, canonName(courseName))
    return { read: meta.read, credit_hours: meta.credit_hours }
  },
  courseMeta: (id: number) => {
    const c = data.courses.find(x => x.id === id)
    return Promise.resolve({ credit_hours: c?.credit_hours ?? null, max_total: c?.max_total ?? 100 })
  },
  isFaculty: () => Promise.resolve(false),
  myRole: () => Promise.resolve('instructor' as const),

  searchStudents(q: string) {
    const s = q.trim().toLowerCase()
    if (!s) return Promise.resolve([])
    return Promise.resolve(data.students
      .filter(x => x.full_name.toLowerCase().includes(s) || x.email.toLowerCase().includes(s))
      .slice(0, 12)
      .map(x => ({ id: x.id, name: x.full_name, email: x.email })))
  },
  studentProfile(id: string) {
    const stu = byId.get(id)
    if (!stu) return Promise.reject(new Error('No such student.'))
    const courses = data.enrollments.filter(e => e.student_id === id).map(e => courseView(e.course_id, id))
    return Promise.resolve({ id: stu.id, name: stu.full_name, email: stu.email, signed_up: true, code: null, courses })
  },
  railItems: (id: number) => (itemsOf.get(id) ?? []).map(it => ({ name: it.name, category: it.category ?? '' })),
  keepPreviewCreditHours: (file: string, value: number) => {
    const c = data.courses.find(c => c.file === file)
    if (!c) throw new Error('That course is not loaded.')
    localStorage.setItem(CREDIT_KEY, JSON.stringify({ ...previewCredits(), [file]: value }))
    c.credit_hours = value
  },
  // The credit hours the Overview's Metadata tile shows: the course record's own value, the same one
  // the student side reads.
  creditHours: (id: number) => data.courses.find(c => c.id === id)?.credit_hours ?? null,
  // Kept in this browser first, keyed by the course's file, so the tile shows the value after a reload;
  // the course file takes it too when a writer is there to write it.
  saveCreditHours: async (id: number, value: number | null) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded any more.')
    const credits = previewCredits()
    if (value === null) delete credits[course.file]; else credits[course.file] = value
    try { localStorage.setItem(CREDIT_KEY, JSON.stringify(credits)) } catch { /* not kept */ }
    course.credit_hours = value
    try { await post('credit-hours', { courseId: id, value }); return { ok: true, message: 'Saved to the course file.' } }
    catch { return { ok: true, message: 'Saved in this browser.' } }
  },
  // the dashboard's own due date for one item: kept in the course's meta file beside the CSV, and
  // read back from that file so the tile still shows it after a reload. A built copy has no reader,
  // so the answer is null and the tile says the date is not in the file.
  // undefined means the file could not be read at all (a built copy), so the caller keeps what it has
  itemDue: async (id: number, courseName: string, item: string): Promise<string | null | undefined> => {
    courseName = canonName(courseName)
    const meta = await readMeta(id, courseName)
    if (meta.read && meta.item_due[item] !== undefined) return meta.item_due[item]
    const held = dueStore[courseName]?.[item]
    if (held) return held
    return meta.read ? null : undefined
  },
  saveItemDue: async (id: number, courseName: string, item: string, date: string | null) => {
    courseName = canonName(courseName)
    const map = { ...(dueStore[courseName] ?? {}) }
    if (date) map[item] = date
    else delete map[item]
    dueStore[courseName] = map
    keepDueStore()
    // one rule for every setting: the course file when there is a writer, this browser when there is
    // not, and the tile says which one is in play
    try {
      const r = await post('item-due', { courseId: id, courseName, item, date })
      return { message: date ? 'Saved to the course file.' : 'Cleared in the course file.', inFile: true, detail: r.message }
    } catch {
      return { message: 'Saved in this browser only.', inFile: false, detail: 'This copy cannot write the course file, so the date lives in this browser.' }
    }
  },
  // the drop rule for one course: kept in this browser at once, and written into the course's file
  // through the same writer the credit hours tile uses when one is there
  dropRules: (id: number) => {
    const course = data.courses.find(c => c.id === id)
    return { ...(course?.drop_lowest ?? {}) }
  },
  highRules: (id: number) => {
    const course = data.courses.find(c => c.id === id)
    return { ...(course?.drop_highest ?? {}) }
  },
  // highest only, and the number, are one choice: setting either clears the other in that category
  setDropHighest: async (id: number, category: string, on: boolean) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded.')
    const high = { ...(course.drop_highest ?? {}) }
    const nums = { ...(course.drop_lowest ?? {}) }
    if (on) high[category] = true
    else delete high[category]
    delete nums[category]
    course.drop_highest = high
    course.drop_lowest = nums
    highRules[course.name] = high
    dropRules[course.name] = nums
    keepHighStore(); keepDropStore()
    try {
      const r = await post('drop-highest', { courseId: course.id, courseName: course.name, category, on })
      return { message: r.message, inFile: true }
    } catch (e) {
      return { message: 'Kept in this browser only: ' + (e as Error).message, inFile: false }
    }
  },
  setDropLowest: async (id: number, category: string, count: number) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded.')
    const n = cleanCount(count)
    const map = { ...(course.drop_lowest ?? {}) }
    if (n) map[category] = n
    else delete map[category]
    const high = { ...(course.drop_highest ?? {}) }
    delete high[category]
    course.drop_lowest = map
    course.drop_highest = high
    dropRules[course.name] = map
    highRules[course.name] = high
    keepDropStore(); keepHighStore()
    try {
      const r = await post('drop-lowest', { courseId: course.id, courseName: course.name, category, count: n })
      return { message: r.message, map, inFile: true }
    } catch (e) {
      return { message: 'Kept in this browser only: ' + (e as Error).message, map, inFile: false }
    }
  },
  // what each category holds, so the control can say what the rule does there
  categoryInfo: (id: number) => {
    const course = data.courses.find(c => c.id === id)
    const items = (itemsOf.get(id) ?? []).filter(it => !it.is_bonus)
    const rules = course?.drop_lowest ?? {}
    const names = [...new Set(items.map(it => it.category ?? ''))].filter(Boolean)
    return names.map(name => {
      const mine = items.filter(it => (it.category ?? '') === name)
      const graded = mine.filter(it => scoresFor(it.id).length > 0).length
      const highest = !!(course?.drop_highest ?? {})[name]
      const drop = highest ? 0 : cleanCount(rules[name])
      const applied = highest ? Math.max(0, graded - 1) : Math.min(drop, Math.max(0, graded - 1))
      const remaining = graded - applied
      return {
        name, items: mine.length, graded, ungraded: mine.length - graded, drop, highest, applied, remaining,
        // "still open": the category has an item nobody has a score on, so its numbers can still move
        open: mine.length > graded,
        // "resting on one item": the rule took everything it could and one item is all that is left
        resting: (applied > 0 || highest) && remaining === 1 && graded > 0,
        idle: drop > 0 && applied === 0,
      }
    })
  },
  // One reading per category, computed the same way the course total is: each student's score on the
  // items that still count, as a percentage of those items' maximum, with the category's own rule
  // applied. A category with no scored item comes back with n = 0 and no figures, so the page can say
  // so rather than print a zero.
  categoryStats: (id: number) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) return []
    const items = itemsOf.get(id) ?? []
    const students = enrolled.get(id) ?? []
    const names = [...new Set(items.filter(it => !it.is_bonus).map(it => it.category ?? ''))].filter(Boolean)
    return names.map(name => {
      const mine = items.filter(it => !it.is_bonus && (it.category ?? '') === name)
      const pcts: number[] = []
      // the same figures with the student's name, for the Below tiles that list who they count
      const rows: { name: string; pct: number }[] = []
      for (const sid of students) {
        const dropped = droppedFor(course, items, sid)
        let pts = 0, kept = 0
        for (const it of mine) {
          const v = scoreOf.get(it.id + ':' + sid)
          if (v === undefined || dropped.has(it.id)) continue
          pts += v; kept += it.max_points
        }
        if (kept > 0) {
          const p = round(Math.min(100, 100 * pts / kept), 2)
          pcts.push(p)
          rows.push({ name: byId.get(sid)?.full_name || byId.get(sid)?.email || String(sid), pct: p })
        }
      }
      rows.sort((a, b) => a.pct - b.pct)
      return { name, items: mine.length, scored: mine.filter(it => scoresFor(it.id).length > 0).length, pcts, rows }
    })
  },
  // the categories as they stand for this course, in the order they first appear, and the items in each
  categoriesOf: (id: number) => {
    const items = (itemsOf.get(id) ?? []).filter(it => !it.is_bonus)
    const names: string[] = []
    for (const it of items) { const c = it.category ?? ''; if (c && !names.includes(c)) names.push(c) }
    return { names, items: items.map(it => ({ name: it.name, category: it.category ?? '' })) }
  },
  // one item's category, set by hand. Empty means it goes back to having none.
  setItemCategory: async (id: number, item: string, category: string) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded.')
    const cat = String(category ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    const it = (itemsOf.get(id) ?? []).find(x => x.name === item)
    if (!it) throw new Error('That item is not in this course any more.')
    it.category = cat || null
    const map = { ...(catRules[course.name] ?? {}) }
    if (cat) map[item] = cat
    else delete map[item]
    catRules[course.name] = map
    keepCatStore()
    try {
      const r = await post('item-category', { courseId: course.id, courseName: course.name, item, category: cat })
      return { message: r.message, inFile: true }
    } catch (e) {
      return { message: 'Kept in this browser only: ' + (e as Error).message, inFile: false }
    }
  },
  // The groups the file carries, with each student's own figures, so the Groups tab can compare them
  // without inventing anything: the group comes from the grade file's group column.
  // The class's own course average, in percent: the figure a group's course average is compared with
  // on the Groups tab. Every student with a standing counts, in a group or not.
  classCourseMean: (id: number) => {
    const p = standing(id).map(s => s.pct).filter((x): x is number => x !== null)
    return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null
  },
  groups: (id: number) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) return []
    const items = itemsOf.get(id) ?? []
    const st = standing(id)
    const cats = [...new Set(items.filter(it => !it.is_bonus).map(it => it.category ?? ''))].filter(Boolean)
    const byGroup = new Map<string, { name: string; students: { name: string; pct: number | null; cats: Record<string, number | null> }[] }>()
    for (const row of st) {
      const g = (groupOf.get(id + ':' + row.student_id) ?? '').trim()
      if (!g) continue
      const stu = byId.get(row.student_id)
      const dropped = droppedFor(course, items, row.student_id)
      const catPct: Record<string, number | null> = {}
      for (const c of cats) {
        let pts = 0, kept = 0
        for (const it of items) {
          if (it.is_bonus || (it.category ?? '') !== c) continue
          const v = scoreOf.get(it.id + ':' + row.student_id)
          if (v === undefined || dropped.has(it.id)) continue
          pts += v; kept += it.max_points
        }
        catPct[c] = kept > 0 ? round(Math.min(100, 100 * pts / kept), 2) : null
      }
      const g2 = byGroup.get(g) ?? { name: g, students: [] }
      g2.students.push({ name: stu?.full_name || stu?.email || row.student_id, pct: row.pct, cats: catPct })
      byGroup.set(g, g2)
    }
    return [...byGroup.values()].sort((a, b) => a.name.localeCompare(b.name))
  },
  // A copy of the grade file with the dashboard's settings appended, so his setup travels with the
  // grades. D2L's part is byte-for-byte what he exported; the block below it is ours.
  exportCourse: async (id: number) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded.')
    const held = storedFiles.find(f => f.name === course.file)
    if (!held) throw new Error('The grade file for this course is not in this browser any more, so there is nothing to export.')
    const meta = await readMeta(id, course.name)
    const eol = /\r\n/.test(held.text) ? '\r\n' : '\n'
    const body = held.text.replace(/[\r\n]+$/, '')
    const lines = [
      '# ===== DASHBOARD SETTINGS: read by the teacher dashboard, not by Brightspace =====',
      '# Not part of the D2L export. Delete this block before uploading the file to Brightspace.',
      '# course: ' + JSON.stringify({ name: course.name, code: course.code, term: course.term, credit_hours: meta.read ? meta.credit_hours : (course.credit_hours ?? null) }),
      '# item_category: ' + JSON.stringify({ ...(catRules[course.name] ?? {}) }),
      '# drop_lowest: ' + JSON.stringify({ ...(course.drop_lowest ?? {}) }),
      '# drop_highest: ' + JSON.stringify({ ...(course.drop_highest ?? {}) }),
      '# item_due: ' + JSON.stringify({ ...(dueStore[course.name] ?? {}) }),
      '# ===== END DASHBOARD SETTINGS =====',
    ]
    const stem = course.file.replace(/\.csv$/i, '')
    return { name: stem + ' - dashboard copy.csv', text: body + eol + lines.join(eol) + eol }
  },
  // how many students lose this item to the rule: the line the item page shows under its title
  itemDropCount: (id: number, assessmentId: number) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) return 0
    const items = itemsOf.get(id) ?? []
    return (enrolled.get(id) ?? []).filter(sid => droppedFor(course, items, sid).has(assessmentId)).length
  },
  // The term the teacher picks for a course, kept in this browser beside the name and the code; the
  // course list groups by it, so a course lands under the term it was filed against.
  saveCourseTerm: async (id: number, term: string) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded any more.')
    let over: Record<string, string> = {}
    try { over = JSON.parse(localStorage.getItem('sd-course-term-v1') || '{}') as Record<string, string> } catch { over = {} }
    over[course.name] = term
    try { localStorage.setItem('sd-course-term-v1', JSON.stringify(over)) } catch { /* not kept */ }
    course.term = term
    return { ok: true }
  },
  saveCourseName: async (id: number, name: string, code: string) => {
    const course = data.courses.find(c => c.id === id)
    if (!course) throw new Error('That course is not loaded any more.')
    const next = { name: name.trim() || course.name, code: (code.trim() || course.code).slice(0, 12) }
    nameStore = { ...nameStore, [course.name]: next }
    keepNameStore()
    // the file is the record when a writer exists; otherwise the name is still kept here, and the
    // message says so rather than failing and leaving the page on the old name
    try {
      const r = await post('course-rename', { courseId: id, name: next.name, code: next.code })
      return { ...r, message: r.message || 'Saved to the course file.' }
    } catch {
      return { ok: true, message: 'Saved in this browser.', inFile: false }
    }
  },
  addStudent: (id: number, name: string, email?: string, group?: string) => post('enroll', { courseId: id, name, email, group }),
  removeStudents: (id: number, students: string[]) => post('unenroll', { courseId: id, students }),
  // A file for a course that is already here: what the three ways would do, before anything changes.
  previewAdd: (name: string, text: string) => {
    const parsed = parseCourseFile(name, text)
    // What the panel shows is what the file says it is: a dashboard copy carries the course's own
    // name, code, term and credit hours, so those come from its settings block, not from the file name.
    const id = identityOf(parsed)
    const st = parsed.settings
    const info = {
      has: !!st,
      name: id.name, code: id.code,
      term: st?.course?.term !== undefined ? (st.course.term ?? '') : parsed.term,
      credits: st?.course?.credit_hours !== undefined ? (st.course.credit_hours ?? null) : parsed.credit_hours,
      categories: Object.keys(st?.item_category ?? {}).length,
      drops: Object.keys(st?.drop_lowest ?? {}).length + Object.keys(st?.drop_highest ?? {}).length,
      dues: Object.keys(st?.item_due ?? {}).length,
    }
    const hit = matchCourse(parsed)
    if (!hit) return { code: info.code, name: info.name, term: info.term, settings: info, students: parsed.students.length, items: parsed.items.length, match: null, graded: 0, gradedStudents: 0, remove: [] as { name: string; max_points: number; graded_count: number }[], add: parsed.items.length, newStudents: parsed.students.length, mineItems: 0, mineStudents: 0 }
    const mine = data.assessments.filter(a => a.course_id === hit.id)
    const ids = new Set(mine.map(a => a.id))
    const rows = data.scores.filter(x => ids.has(x.assessment_id))
    const graded = rows.filter(x => x.points !== null).length
    const gradedStudents = new Set(rows.map(x => x.student_id)).size
    const have = new Set(parsed.items.map(i => i.name.trim().toLowerCase()))
    const remove = mine.filter(a => !have.has(a.name.trim().toLowerCase())).map(a => ({
      name: a.name, max_points: a.max_points,
      graded_count: data.scores.filter(x => x.assessment_id === a.id && x.points !== null).length,
    }))
    const mineEmails = new Set(data.enrollments.filter(e => e.course_id === hit.id).map(e => data.students.find(s => s.id === e.student_id)?.email.toLowerCase() ?? ''))
    const fileEmails = new Set(parsed.students.map(s => s.email.toLowerCase()))
    const add = parsed.items.filter(i => !mine.some(a => a.name.trim().toLowerCase() === i.name.trim().toLowerCase())).length
    const newStudents = parsed.students.filter(s => !mineEmails.has(s.email.toLowerCase())).length
    return {
      code: info.code, name: info.name, term: info.term, settings: info, students: parsed.students.length, items: parsed.items.length,
      match: { id: hit.id, code: hit.code, name: hit.name, file: hit.file },
      graded, gradedStudents, remove, add, newStudents,
      keptStudents: [...mineEmails].filter(e => e && !fileEmails.has(e)).length,
      mineItems: mine.length, mineStudents: mineEmails.size,
    }
  },
  // take the file into the course it belongs to, the way the chosen option says
  applyAdd: async (name: string, text: string, mode: MergeMode) => {
    const parsed = parseCourseFile(name, text)
    const hit = matchCourse(parsed)
    if (!hit || mode === 'merge' && !hit) return { ...addCoursesFromFiles([{ name, text }]), merged: null as null | ReturnType<typeof mergeTable> }
    // Replace is the file and nothing else: the course is thrown away and the file becomes it, as if
    // it were added for the first time. Only what lives outside the file - the name, the short code,
    // the credit hours and the term - is carried over, so no item, student, group or setting of the
    // old file can survive into the new one.
    if (mode === 'replace') {
      const rawName = hit.name, keepTerm = hit.term
      const keepName = shownName(hit), keepCode = shownCode(hit)
      const credits = previewCredits()[hit.file] ?? hit.credit_hours
      const fileName = hit.file
      delete catRules[rawName]; delete dropRules[rawName]; delete highRules[rawName]; delete dueStore[rawName]
      keepCatStore(); keepDropStore(); keepHighStore(); keepDueStore()
      if (credits !== null && credits !== undefined) api.keepPreviewCreditHours(fileName, credits)
      const out = addCoursesFromFiles([{ name: fileName, text }])
      const id = out.ids?.[0]
      if (id) {
        await api.saveCourseName(id, keepName, keepCode)
        if (keepTerm) await api.saveCourseTerm(id, keepTerm)
      }
      return { ...out, merged: null as null | ReturnType<typeof mergeTable> }
    }
    const stored = storedFiles.find(f => f.name === hit.file)
    const baseText = stored ? stored.text : (await api.exportCourse(hit.id)).text
    const eol = /\r\n/.test(baseText) ? '\r\n' : '\n'
    const merged = mergeTable(readTable(baseText), readTable(text), mode, eol)
    const out = addCoursesFromFiles([{ name: hit.file, text: merged.text }])
    return { ...out, merged }
  },
  // read in this browser: the file never leaves the tab
  addCourses: (files: { name: string; text: string }[]) => Promise.resolve(addCoursesFromFiles(files)),
  removeCourse: (id: number) => Promise.resolve(removeCourseLocal(id)),
  // 'saved' = the added files are kept on this device and come back after a reload
  storageMode: () => (storageOK ? 'saved' : 'memory') as 'saved' | 'memory',
  // Every view reads the data layer again, the same way adding a file makes it re-read: the page stays
  // where it is, so a save shows its result without a document reload and without the page jumping back
  // to the top. The caches are dropped by the listener the app already keeps for this event.
  refresh: () => announce(),
  // the meta the app shows about the dataset itself
  dataset: () => ({ generated: data.generated, courses: data.courses.length, students: data.students.length, assessments: data.assessments.length, scores: data.scores.length }),
}

// ---------- the course file is the authority ----------
// The categories and drop rules are written into the course's meta file through the writer, and this
// reads them back on load, so a cleared browser or another machine gets them from the file. Browser
// storage stays as the fallback for a copy with no writer (the preview), and the controls still say
// when a value lives only there. When the file holds something, it wins.
async function hydrateFromFile(): Promise<void> {
  if (hydrating || !data.courses.length) return
  hydrating = true
  let changed = false
  try {
    for (const c of data.courses) {
      const meta = await readMeta(c.id, c.name)
      if (!meta.read) continue
      const cats = meta.item_category ?? {}
      for (const it of itemsOf.get(c.id) ?? []) {
        const want = cats[it.name]
        if (want && it.category !== want) { it.category = want; changed = true }
      }
      if (Object.keys(cats).length) {
        const merged = { ...(catRules[c.name] ?? {}), ...cats }
        if (JSON.stringify(merged) !== JSON.stringify(catRules[c.name] ?? {})) { catRules[c.name] = merged; keepCatStore(); changed = true }
      }
      const dl = meta.drop_lowest ?? {}, dh = meta.drop_highest ?? {}
      if (Object.keys(dl).length || Object.keys(dh).length) {
        if (JSON.stringify(dl) !== JSON.stringify(c.drop_lowest ?? {})) { c.drop_lowest = dl; dropRules[c.name] = dl; keepDropStore(); changed = true }
        if (JSON.stringify(dh) !== JSON.stringify(c.drop_highest ?? {})) { c.drop_highest = dh; highRules[c.name] = dh; keepHighStore(); changed = true }
      }
    }
  } catch { /* no writer here: keep what the browser holds */ }
  hydrating = false
  if (changed) {
    // one reload so every screen is drawn from the file's values; the guard stops any loop
    try {
      const n = Number(sessionStorage.getItem('sd-file-hydrate') || '0')
      sessionStorage.setItem('sd-file-hydrate', String(n + 1))
      if (n < 3) location.reload()
    } catch { location.reload() }
  }
}

// ---------- the local writer ----------
// These POST to the dev server (npm run dev), which changes the files in data/courses/ and rebuilds
// src/data/courses.json. This copy has no dev server: it reads the CSV files added here and keeps
// them in memory, so a change typed on screen cannot be written back, and the message says so.
const NO_WRITER = 'This copy keeps your courses in the browser and cannot write files, so this change is not saved. Add a CSV to change the courses.'
// What the course's meta file holds, when a dev server is there to read it. Never throws: a copy
// without a writer answers with nothing, and the page shows the date as not set rather than failing.
async function readMeta(id: number, courseName: string): Promise<{ read: boolean; item_due: Record<string, string>; item_category: Record<string, string>; credit_hours: number | null; drop_lowest: Record<string, number>; drop_highest: Record<string, boolean> }> {
  const empty = { read: false, item_due: {} as Record<string, string>, item_category: {} as Record<string, string>, credit_hours: null, drop_lowest: {} as Record<string, number>, drop_highest: {} as Record<string, boolean> }
  try {
    const res = await fetch('/api/meta?courseId=' + encodeURIComponent(String(id)) + '&course=' + encodeURIComponent(courseName))
    const text = await res.text()
    let json: any = null
    try { json = JSON.parse(text) } catch { return empty }
    if (!json || json.ok !== true) return empty
    const map = json.item_due && typeof json.item_due === 'object' && !Array.isArray(json.item_due) ? json.item_due as Record<string, string> : {}
    const drops = json.drop_lowest && typeof json.drop_lowest === 'object' && !Array.isArray(json.drop_lowest) ? json.drop_lowest as Record<string, number> : {}
    const high = json.drop_highest && typeof json.drop_highest === 'object' && !Array.isArray(json.drop_highest) ? json.drop_highest as Record<string, boolean> : {}
    const cats = json.item_category && typeof json.item_category === 'object' && !Array.isArray(json.item_category) ? json.item_category as Record<string, string> : {}
    return { read: true, item_due: map, item_category: cats, credit_hours: json.credit_hours ?? null, drop_lowest: drops, drop_highest: high }
  } catch { return empty }
}
// The teacher's own name and code for a course, kept in this browser the same way the term, the drop
// rules, the due dates and the categories are kept. Without a writer the rename had nowhere to go: the
// dialog posted to a route this copy does not have, the post threw, and the course came back from the
// file with its old name on the next load. Keyed by the name the file gave, so a second rename keeps
// updating the same entry and every name-keyed setting (due dates, rules) still finds its course.
const NAME_KEY = 'sd-course-name-v1'
type NameOverride = { name: string; code: string }
function readNameStore(): Record<string, NameOverride> {
  try { const v = JSON.parse(localStorage.getItem(NAME_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, NameOverride> : {} } catch { return {} }
}
function keepNameStore() { try { localStorage.setItem(NAME_KEY, JSON.stringify(nameStore)) } catch { /* the course file is still the record */ } }
let nameStore: Record<string, NameOverride> = readNameStore()
// what the page shows for a course, and the name the settings under it are filed against
function shownName(c: { name: string }) { return nameStore[c.name]?.name || c.name }
function shownCode(c: { name: string; code: string }) { return nameStore[c.name]?.code || c.code }
// a display name back to the name the file gave, so a due date or a rule still lands on its course
function canonName(name: string) {
  for (const k of Object.keys(nameStore)) if (nameStore[k].name === name) return k
  return name
}

async function post(route: string, body: unknown): Promise<any> {
  let res: Response
  try {
    res = await fetch('/api/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch { throw new Error(NO_WRITER) }
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { json = null }
  if (!json || typeof json.ok !== 'boolean') throw new Error(NO_WRITER)
  if (!json.ok) throw new Error(json.error || 'That did not save.')
  return json
}

export type LocalApi = typeof api
