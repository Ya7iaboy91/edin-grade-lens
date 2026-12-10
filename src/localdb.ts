// Sample build only: everything the demo copy knows lives here, in this browser. It starts empty
// and fills up when someone adds a course. Nothing here talks to a server.
import type { Bucket, CourseRow, CourseView, Overview, TeacherRow, LoginActivity } from './types'

export type LItem = { id: number; name: string; category: string; max: number }
export type LStudent = { id: string; name: string; email: string; group: string | null; scores: Record<number, number | null> }
export type LCourse = {
  id: number; code: string; name: string; term: string; instructor: string
  max_total: number; credit_hours: number | null; items: LItem[]; students: LStudent[]
}
export type LState = { courses: LCourse[]; nextId: number }

const KEY = 'edin-demo-v1'
const EMPTY: LState = { courses: [], nextId: 1 }

export function load(): LState {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...EMPTY, courses: [] }
    const s = JSON.parse(raw) as LState
    if (!s || !Array.isArray(s.courses)) return { ...EMPTY, courses: [] }
    return { courses: s.courses, nextId: s.nextId || s.courses.length + 1 }
  } catch { return { ...EMPTY, courses: [] } }
}
export function save(s: LState) { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* full or blocked: the session still works */ } }
export function update(f: (s: LState) => void): LState { const s = load(); f(s); save(s); return s }

export function course(id: number): LCourse | null { return load().courses.find(c => c.id === id) ?? null }

export function percent(c: LCourse, st: LStudent): { pts: number; mx: number; pct: number | null } {
  let pts = 0, mx = 0
  for (const it of c.items) {
    const v = st.scores[it.id]
    if (v === null || v === undefined) continue
    pts += v; mx += it.max
  }
  return { pts: Math.round(pts * 100) / 100, mx, pct: mx ? Math.min(100, Math.round(pts / mx * 10000) / 100) : null }
}

export const SCALE: [number, string, number, string][] = [[91, 'A+', 4.3, 'Exceptional'], [85, 'A', 4.0, 'Excellent'], [80, 'A-', 3.7, 'Extremely good'], [77, 'B+', 3.3, 'Very good'], [74, 'B', 3.0, 'Good'], [70, 'B-', 2.7, 'Above average'], [67, 'C+', 2.3, 'Satisfactory'], [64, 'C', 2.0, 'Acceptable'], [60, 'C-', 1.7, 'Below average'], [57, 'D+', 1.3, 'Poor'], [54, 'D', 1.0, 'Poor'], [50, 'D-', 0.7, 'Marginal'], [0, 'F', 0, 'Fail']]
export function gradeOf(p: number | null) {
  if (p === null) return null
  const r = SCALE.find(x => Math.round(p) >= x[0])!
  return { letter: r[1], gp: r[2], descriptor: r[3] }
}

const q = (a: number[], p: number) => {
  if (!a.length) return 0
  const b = [...a].sort((x, y) => x - y), h = (b.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h)
  return Math.round((b[lo] + (b[hi] - b[lo]) * (h - lo)) * 100) / 100
}

export function rows(): CourseRow[] {
  return load().courses.map(c => {
    const ps = c.students.map(s => percent(c, s).pct).filter((v): v is number => v !== null)
    return { id: c.id, code: c.code, name: c.name, term: c.term, percent_so_far: ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length * 100) / 100 : null, rank: 0, class_size: c.students.length }
  })
}

export function view(id: number, studentId?: string): CourseView {
  const c = course(id)
  if (!c) throw new Error('That course is not here.')
  const st = studentId ? c.students.find(s => s.id === studentId) ?? c.students[0] : c.students[0]
  const all = c.students.map(s => ({ s, ...percent(c, s) }))
  const ps = all.map(x => x.pct).filter((v): v is number => v !== null)
  const sorted = [...all].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1))
  const me = st ? percent(c, st) : { pts: 0, mx: 0, pct: null }
  const avg = ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length * 100) / 100 : null
  return {
    course: { id: c.id, name: c.name, code: c.code, term: c.term, instructor: c.instructor, max_total: c.max_total, credit_hours: c.credit_hours },
    points: me.pts, graded_max: me.mx, percent_so_far: me.pct, grade: gradeOf(me.pct),
    rank: st ? sorted.findIndex(x => x.s.id === st.id) + 1 : 0, class_size: c.students.length,
    class_average_percent: avg,
    class_average_rank_position: avg === null ? null : 1 + ps.filter(x => x > avg).length,
    assessments: c.items.map(it => {
      const vals = c.students.map(s => s.scores[it.id]).filter((v): v is number => v !== null && v !== undefined)
      return {
        id: it.id, name: it.name, category: it.category, max_points: it.max, is_bonus: false,
        my_points: st ? (st.scores[it.id] ?? null) : null,
        class_average_points: vals.length >= 3 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 100) / 100 : null,
        graded_count: vals.length,
      }
    }),
  }
}

export function overview(id: number): Overview {
  const c = course(id)
  if (!c) return { q1: 0, median: 0, q3: 0, students: [] }
  const all = c.students.map(s => ({ s, ...percent(c, s) }))
  const ps = all.map(x => x.pct).filter((v): v is number => v !== null)
  const q1 = q(ps, .25), q2 = q(ps, .5), q3 = q(ps, .75)
  const sorted = [...all].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1))
  const students: TeacherRow[] = sorted.map((x, i) => ({
    student_id: x.s.id, name: x.s.name, email: x.s.email, group: x.s.group,
    points: x.pts, percent_so_far: x.pct, rank: i + 1,
    bucket: (x.pct === null ? 'no scores' : x.pct < q1 ? 'below Q1' : x.pct < q2 ? 'Q1 to Q2' : x.pct < q3 ? 'Q2 to Q3' : 'above Q3') as Bucket,
  }))
  return { q1, median: q2, q3, students }
}

export const emptyLogin: LoginActivity = { students: [], days: [], hours: [], recent: [] }

export function addCourse(p: { course: { code: string; name: string; term: string | null; max_total: number }; assessments: { name: string; category: string | null; max_points: number; is_bonus: boolean; sort_order: number }[]; students: { email: string; name: string | null; group: string | null }[]; scores: { email: string; assessment: string; points: number }[] }) {
  let out = { course_id: 0, code: p.course.code, name: p.course.name, created: false, mode: 'merge', students_new: 0, students_seen: 0, enrolled_new: 0, items_new: 0, items_updated: 0, scores_set: 0, scores_cleared: 0 }
  update(s => {
    let c = s.courses.find(x => x.code.toLowerCase() === p.course.code.toLowerCase())
    if (!c) {
      c = { id: s.nextId++, code: p.course.code, name: p.course.name, term: p.course.term ?? '', instructor: 'Demo copy', max_total: p.course.max_total || 100, credit_hours: null, items: [], students: [] }
      s.courses.push(c); out.created = true
    }
    for (const a of p.assessments) {
      const hit = c.items.find(i => i.name.toLowerCase() === a.name.toLowerCase())
      if (hit) { hit.max = a.max_points; out.items_updated++ }
      else { c.items.push({ id: c.items.length + 1, name: a.name, category: a.category ?? 'Other', max: a.max_points }); out.items_new++ }
    }
    for (const st of p.students) {
      const key = st.email.trim().toLowerCase()
      if (!key) continue
      let hit = c.students.find(x => x.email.toLowerCase() === key)
      if (!hit) { hit = { id: 's' + (c.students.length + 1), name: st.name || key, email: key, group: st.group, scores: {} }; c.students.push(hit); out.students_new++ }
      out.students_seen++
    }
    for (const sc of p.scores) {
      const st = c.students.find(x => x.email.toLowerCase() === sc.email.trim().toLowerCase())
      const it = c.items.find(i => i.name.toLowerCase() === sc.assessment.toLowerCase())
      if (st && it) { st.scores[it.id] = sc.points; out.scores_set++ }
    }
    out.course_id = c.id
  })
  return out
}

export function removeCourse(id: number) {
  let info = { code: '', students: 0, items: 0, scores: 0 }
  update(s => {
    const c = s.courses.find(x => x.id === id)
    if (!c) return
    info = { code: c.code, students: c.students.length, items: c.items.length, scores: c.students.reduce((a, st) => a + Object.keys(st.scores).length, 0) }
    s.courses = s.courses.filter(x => x.id !== id)
  })
  return info
}

export function reorder(ids: number[]) {
  update(s => { s.courses.sort((a, b) => { const i = ids.indexOf(a.id), j = ids.indexOf(b.id); return (i < 0 ? 999 : i) - (j < 0 ? 999 : j) }) })
}

export function renameCourse(id: number, name: string, code: string) {
  update(s => { const c = s.courses.find(x => x.id === id); if (c) { c.name = name; c.code = code } })
}

export function counts(id: number) {
  const c = course(id)
  if (!c) return { students: 0, items: 0, scores: 0, graded: 0 }
  return { students: c.students.length, items: c.items.length, scores: c.students.reduce((a, st) => a + Object.values(st.scores).filter(v => v !== null && v !== undefined).length, 0), graded: c.items.length }
}

export function codes(id: number) {
  const c = course(id)
  if (!c) return []
  return c.students.map(st => ({ email: st.email, name: st.name, code: 'DEMO-ONLY', signed_up: false }))
}
