export type CourseRow = { id: number; code: string; name: string; term: string; percent_so_far: number | null; rank: number; class_size: number }
export type Assessment = { id: number; name: string; category: string; max_points: number; is_bonus: boolean; my_points: number | null; class_average_points: number | null; graded_count: number }
export type CourseView = {
  course: { id: number; name: string; code: string; term: string; instructor: string; max_total: number; credit_hours?: number | null }
  points: number; graded_max: number; percent_so_far: number | null; rank: number; class_size: number
  grade: { letter: string; gp: number; descriptor: string } | null
  class_average_percent: number | null; class_average_rank_position: number | null
  assessments: Assessment[]
}
export type Bucket = 'below Q1' | 'Q1 to Q2' | 'Q2 to Q3' | 'above Q3' | 'no scores'
export type TeacherRow = { student_id: string; name: string; email: string; group: string | null; points: number; percent_so_far: number | null; rank: number; bucket: Bucket }
export type Overview = { q1: number; median: number; q3: number; students: TeacherRow[] }
export type ItemRank = { assessment_id: number; rank: number; n: number; mean: number; scores: number[] }
export type CourseScores = { rank: number; n: number; mean: number; scores: number[] }
export type ItemBins = { assessment_id: number; n: number; bins: number[]; mean: number; median: number }
export type Role = 'student' | 'teacher'
// What the pages call. One person, no server: every method reads src/data/courses.json.
export interface Api {
  teacherCourses(): Promise<CourseRow[]>
  teacherOverview(id: number): Promise<Overview>
  teacherViewAs(id: number, student: string): Promise<CourseView>
  itemBins(id: number, student?: string): Promise<ItemBins[]>
  itemRank(id: number, student?: string): Promise<ItemRank[]>
  courseScores(id: number, student?: string): Promise<CourseScores | null>
  isFaculty(): Promise<boolean>
}
