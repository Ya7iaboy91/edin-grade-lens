// The pages added today were written against the dashboard's database module. In the Lens the
// same calls are served by ./api, which reads the grade files this browser holds.
//
// One difference: the Lens keeps no term on a course, because the native screens never needed
// one. The appraisal form and the semester report are written per term, so this wrapper reads a
// term out of the course name (which the file name gives it) for those pages only. Nothing the
// native screens read changes.
import { api } from './api'
import type { CourseRow } from './types'

const TERM_WORD = /^(fall|winter|spring|summer)(\d{4})?$/i

export function termFromName(name: string): string {
  const words = (name || '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ')
  const at = words.findIndex(w => TERM_WORD.test(w))
  if (at < 0) return ''
  const m = TERM_WORD.exec(words[at])!
  const year = m[2] ?? (/^\d{4}$/.test(words[at + 1] ?? '') ? words[at + 1] : '')
  return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + (year ? ' ' + year : '')
}

// A term the teacher sets by hand on a course, kept per grade file. It wins over the file name,
// which stays the convenience route; the native screens read the same value the reports do.
const TERM_KEY = 'sd-course-term-v1'
export function readTermOverrides(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(TERM_KEY) || '{}') as Record<string, string> } catch { return {} }
}
export function setTermOverride(file: string, term: string) {
  try {
    const all = readTermOverrides()
    if (term) all[file] = term
    else delete all[file]
    localStorage.setItem(TERM_KEY, JSON.stringify(all))
  } catch { /* private mode: the term simply is not remembered */ }
}

export const realApi = {
  ...api,
  teacherCourses: async (): Promise<CourseRow[]> => {
    const rows = await api.teacherCourses()
    const over = readTermOverrides()
    return rows.map(c => {
      const set = over[c.name] ?? ''
      if (set) return { ...c, term: set }
      return c.term ? c : { ...c, term: termFromName(c.name) }
    })
  },
}
