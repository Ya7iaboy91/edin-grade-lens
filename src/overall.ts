// Teacher-scope overall analysis: the same aggregate-only shape as the Faculty page,
// but computed over only the courses the signed-in teacher/TA teaches.
// Each student counts once, at their average percent across those courses, so the pooled
// charts read "as if it were one course". No student rows, names or emails leave this module.
import { sb } from './supa'
import type { Api } from './types'
import type { FCourse, FacultyData } from './faculty'

export type TeacherOverall = FacultyData & { pooledBins: number[]; items: Record<number, { graded: number; total: number }> }

// same rule as the database: linear interpolation between closest ranks (percentile_cont)
function pctCont(sorted: number[], q: number): number {
  if (!sorted.length) return 0
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export async function teacherOverallData(api: Api): Promise<TeacherOverall> {
  const courses = await api.teacherCourses()
  // No database in this build: an empty scale leaves the app's own letters in charge.
  const scale = await (async (): Promise<{ letter: string; min_percent: number }[]> => {
    try { const gs = await sb.from('grade_scale').select('letter,min_percent,sort_order'); return ((gs.data as { letter: string; min_percent: number }[] | null) ?? []).sort((a, b) => b.min_percent - a.min_percent) }
    catch { return [] }
  })()
  const letterOf = (pct: number) => { const r = Math.floor(pct + 0.5); return scale.find(s => s.min_percent <= r)?.letter ?? 'F' }

  const perStudent = new Map<string, number[]>()
  const items: Record<number, { graded: number; total: number }> = {}
  const rows: FCourse[] = []

  // Two waves instead of a serial chain: every course overview at once, then the one sample
  // student per course at once. Previously each course waited for the one before it.
  const overviews = await Promise.all(courses.map(c => api.teacherOverview(c.id).catch(() => null)))
  const views = await Promise.all(overviews.map((o, i) => {
    const first = o?.students?.[0]
    return first ? api.teacherViewAs(courses[i].id, first.student_id).catch(() => null) : Promise.resolve(null)
  }))

  for (let ci = 0; ci < courses.length; ci++) {
    const c = courses[ci]
    const o = overviews[ci]
    const studs = o?.students ?? []
    for (const s of studs) {
      if (s.percent_so_far === null) continue
      const arr = perStudent.get(s.student_id) ?? []
      arr.push(s.percent_so_far); perStudent.set(s.student_id, arr)
    }
    const pcts = studs.map(s => s.percent_so_far).filter((v): v is number => v !== null).sort((a, b) => a - b)
    const n = pcts.length
    let graded_pct = 0, pending = 0
    const levels: { name: string; avg: number }[] = []
    if (studs.length) {
      const v = views[ci]
      const a = (v?.assessments ?? []).filter(x => !x.is_bonus)
      const tot = a.reduce((t, x) => t + x.max_points, 0)
      const done = a.filter(x => x.graded_count > 0).reduce((t, x) => t + x.max_points, 0)
      graded_pct = tot > 0 ? Math.round(1000 * done / tot) / 10 : 0
      pending = a.filter(x => x.graded_count === 0).length
      items[c.id] = { graded: a.filter(x => x.graded_count > 0).length, total: a.length }
      // class average on each graded assessment, same rule as the course page: at least 3 students graded
      for (const x of a) {
        if (x.graded_count < 3 || x.class_average_points === null || !x.max_points) continue
        levels.push({ name: x.name, avg: Math.round(1000 * x.class_average_points / x.max_points) / 10 })
      }
    }
    const mean = n ? pcts.reduce((a, b) => a + b, 0) / n : 0
    const sd = n > 1 ? Math.sqrt(pcts.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1)) : 0
    const bins = Array.from({ length: 10 }, (_, i) => pcts.filter(p => Math.min(9, Math.floor(p / 10)) === i).length)
    rows.push({
      id: c.id, code: c.code, name: c.name, instructor: null, n,
      mean, median: pctCont(pcts, 0.5), sd, min: pcts[0] ?? 0, max: pcts[n - 1] ?? 0,
      q1: pctCont(pcts, 0.25), q3: pctCont(pcts, 0.75),
      pass_n: pcts.filter(p => p >= 50).length, below50_n: pcts.filter(p => p < 50).length, below25_n: pcts.filter(p => p < 25).length,
      graded_pct, pending, bins, levels, cats: [], weeks: [],
    })
  }

  // one pooled percent per student across the teacher's courses
  const pooled = [...perStudent.values()].map(a => a.reduce((x, y) => x + y, 0) / a.length).sort((a, b) => a - b)
  const letters: Record<string, number> = {}
  for (const s of scale) letters[s.letter] = 0
  for (const p of pooled) { const L = letterOf(p); letters[L] = (letters[L] || 0) + 1 }
  const q1 = pctCont(pooled, 0.25), med = pctCont(pooled, 0.5), q3 = pctCont(pooled, 0.75)
  const quartiles = [0, 0, 0, 0]
  for (const p of pooled) quartiles[p >= q3 ? 0 : p >= med ? 1 : p >= q1 ? 2 : 3]++
  const pooledBins = Array.from({ length: 10 }, (_, i) => pooled.filter(p => Math.min(9, Math.floor(p / 10)) === i).length)

  return { courses: rows, letters, quartiles, enrolled: pooled.length, active_week: 0, active_month: 0, pooledBins, items, qcuts: pooled.length ? { min: pooled[0], q1, med, q3, max: pooled[pooled.length - 1] } : undefined }
}
