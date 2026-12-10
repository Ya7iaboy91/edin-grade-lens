// What "Sync to file" would change, worked out before anything is written.
// The file is the truth: items it does not carry are removed, with the grades inside them;
// items it carries that the course does not have are added. Students are never removed here:
// a student who is not in the file keeps their place and their grades.

export type SyncItem = { id: number; name: string; max_points: number; graded_count: number }
export type FileItem = { name: string; max_points: number }

export type SyncPlan = {
  remove: SyncItem[]
  removeGrades: number
  addItems: FileItem[]
  addStudents: number
  studentsLeft: number
}

// Same item however it is spaced or capitalised: a double space must never look like a
// different item, or a sync would remove an item that is really in the file.
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export function planSync(p: {
  items: SyncItem[]
  fileItems: FileItem[]
  courseEmails: Iterable<string>
  fileEmails: Iterable<string>
}): SyncPlan {
  const fileNames = new Set(p.fileItems.map(i => key(i.name)))
  const haveNames = new Set(p.items.map(i => key(i.name)))
  const course = new Set(Array.from(p.courseEmails, key))
  const file = new Set(Array.from(p.fileEmails, key))

  const remove = p.items.filter(i => !fileNames.has(key(i.name)))
  const addItems = p.fileItems.filter(i => !haveNames.has(key(i.name)))
  let addStudents = 0
  for (const e of file) if (!course.has(e)) addStudents++
  let studentsLeft = 0
  for (const e of course) if (!file.has(e)) studentsLeft++

  return {
    remove,
    removeGrades: remove.reduce((t, i) => t + (i.graded_count || 0), 0),
    addItems,
    addStudents,
    studentsLeft,
  }
}
