// SAMPLE DATA ONLY. This build has no database: the demo copy reads whatever is stored in this
// browser (localdb.ts), which starts empty and fills up when someone adds a course.
import type { Api, CourseView, CourseRow, Overview, LoginActivity } from './types'
import * as db from './localdb'

const delay = <T,>(v: T) => new Promise<T>(r => setTimeout(() => r(v), 60))
const asView = (v: CourseView) => v

export const fakeApi: Api = {
  signIn: async () => { await delay(0) },
  myCourses: () => delay(db.rows()),
  myCourseSummary: (id: number) => delay(asView(db.view(id))),
  teacherCourses: () => delay(db.rows() as CourseRow[]),
  teacherOverview: (id: number) => delay(db.overview(id) as Overview),
  teacherViewAs: (id: number, s: string) => delay(asView(db.view(id, s))),
  itemBins: () => delay([]),
  itemRank: () => delay([]),
  courseScores: (id: number) => {
    const c = db.course(id)
    if (!c) return delay(null)
    const sc = c.students.map(s => db.percent(c, s).pct).filter((v): v is number => v !== null)
    return delay(sc.length ? { rank: 1, n: sc.length, mean: Math.round(sc.reduce((a, b) => a + b, 0) / sc.length * 100) / 100, scores: sc } : null)
  },
  teacherLoginActivity: () => delay({ students: [], days: [], hours: [], recent: [] } as LoginActivity),
  isFaculty: () => delay(true),
  facultyData: () => delay({ courses: [], students: 0, bins: [], items: {}, letters: [], quartiles: [], spread: [] } as any),
  generatorReport: () => delay([]),
}

export function renameSampleCourse(id: number, name: string, code: string) { db.renameCourse(id, name, code) }
