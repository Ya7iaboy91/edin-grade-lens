export type CourseRow = { id: number; code: string; name: string; term: string; percent_so_far: number | null; rank: number; class_size: number }
export type Assessment = { id: number; name: string; category: string; max_points: number; is_bonus: boolean; my_points: number | null; class_average_points: number | null; graded_count: number; weight: number | null; due_date?: string | null }
export type CourseView = {
  course: { id: number; name: string; code: string; term: string; instructor: string; max_total: number; credit_hours?: number | null }
  points: number; graded_max: number; percent_so_far: number | null; rank: number; class_size: number
  // true when the file carries an adjusted final grade, so percent_so_far is that grade and not the
  // percent of the graded items; the course-level arithmetic follows the percentage either way
  adjusted: boolean
  grade: { letter: string; gp: number; descriptor: string } | null
  class_average_percent: number | null; class_average_rank_position: number | null
  assessments: Assessment[]
}
export type Bucket = 'below Q1' | 'Q1 to Q2' | 'Q2 to Q3' | 'above Q3' | 'no scores'
export type TeacherRow = { student_id: string; name: string; email: string; group: string | null; points: number; percent_so_far: number | null; rank: number; bucket: Bucket; adjusted?: boolean }
export type Overview = { q1: number; median: number; q3: number; students: TeacherRow[] }
export type ItemRank = { assessment_id: number; rank: number; n: number; mean: number; scores: number[] }
export type CourseScores = { rank: number; n: number; mean: number; scores: number[] }
export type ItemBins = { assessment_id: number; n: number; bins: number[]; mean: number; median: number }
export type ItemMissing = { student_id: string; name: string; email: string }
export type ItemScored = { student_id: string; name: string; email: string; points: number }
export type ItemStats = { n: number; mean: number | null; sd: number | null; mode: { value: number; count: number; ways: number } | null; skew: number | null; disc: number | null; discK: number; corr: number | null; corrN: number; max: number }
export type Role = 'student' | 'teacher'
// What the pages call. One person, no server: every method reads src/data/courses.json.
export interface Api {
  teacherCourses(): Promise<CourseRow[]>
  teacherOverview(id: number): Promise<Overview>
  teacherViewAs(id: number, student: string): Promise<CourseView>
  itemBins(id: number, student?: string): Promise<ItemBins[]>
  itemScores(assessment: number): Promise<number[]>
  itemMissing(course: number, assessment: number): Promise<ItemMissing[]>
  itemScored(assessment: number): Promise<ItemScored[]>
  itemQuantiles(assessment: number): Promise<{ p25: number | null; p50: number | null; p75: number | null }>
  itemStats(course: number, assessment: number): Promise<ItemStats>
  itemRank(id: number, student?: string): Promise<ItemRank[]>
  courseScores(id: number, student?: string): Promise<CourseScores | null>
  isFaculty(): Promise<boolean>
}
