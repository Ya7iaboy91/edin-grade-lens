// The university grade scale, in the app instead of a database table.
// Same values the database held: letter, the lowest whole percent that earns it
// (the percent is rounded half up first, so 90.5 -> 91 -> A+), grade points and
// the descriptor shown next to the letter.
export type GradeRow = { letter: string; min_percent: number; gp: number; descriptor: string; sort_order: number }

export const GRADE_SCALE: GradeRow[] = [
  { letter: 'A+', min_percent: 91, gp: 4.3, descriptor: 'Exceptional', sort_order: 1 },
  { letter: 'A', min_percent: 85, gp: 4.0, descriptor: 'Excellent', sort_order: 2 },
  { letter: 'A-', min_percent: 80, gp: 3.7, descriptor: 'Extremely good', sort_order: 3 },
  { letter: 'B+', min_percent: 77, gp: 3.3, descriptor: 'Very good', sort_order: 4 },
  { letter: 'B', min_percent: 74, gp: 3.0, descriptor: 'Good', sort_order: 5 },
  { letter: 'B-', min_percent: 70, gp: 2.7, descriptor: 'Fairly good', sort_order: 6 },
  { letter: 'C+', min_percent: 67, gp: 2.3, descriptor: 'More than adequate', sort_order: 7 },
  { letter: 'C', min_percent: 64, gp: 2.0, descriptor: 'Adequate', sort_order: 8 },
  { letter: 'C-', min_percent: 60, gp: 1.7, descriptor: 'Minimum for good Academic standing', sort_order: 9 },
  { letter: 'D+', min_percent: 57, gp: 1.3, descriptor: 'Below good standing', sort_order: 10 },
  { letter: 'D', min_percent: 54, gp: 1.0, descriptor: 'Minimally acceptable', sort_order: 11 },
  { letter: 'D-', min_percent: 50, gp: 0.7, descriptor: 'Barely acceptable', sort_order: 12 },
  { letter: 'F', min_percent: 0, gp: 0, descriptor: 'Below university requirements', sort_order: 13 },
]

// The letter for a percent: the highest letter whose minimum the rounded percent reaches.
export function gradeOf(pct: number | null): { letter: string; gp: number; descriptor: string } | null {
  if (pct === null || !Number.isFinite(pct)) return null
  const r = Math.round(pct)
  const row = [...GRADE_SCALE].sort((a, b) => b.min_percent - a.min_percent).find(x => r >= x.min_percent)
  return row ? { letter: row.letter, gp: row.gp, descriptor: row.descriptor } : null
}
