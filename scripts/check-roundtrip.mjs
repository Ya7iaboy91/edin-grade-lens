// The whole file journey, as one sequence: a grade file goes in, the teacher sets the things that
// live beside it (drop rules, credit hours, term, a due date, a category), the dashboard copy comes
// out, and that copy is opened on a machine that has never seen the course. Every number and every
// setting has to come back, and the marks half of the file has to stay byte for byte the export.
// Run with `npm run check:roundtrip`.
import { check, eq, ok, done, fixture, loadApi } from './lib/testkit.mjs'
import { parseCourseFile } from '../src/csv.ts'

const { text: original, head } = fixture()
const FILE = 'STAT2240_Fall2026_grades_rebuild_REDACTED.csv'

const first = await loadApi('roundtrip-a', { fresh: true })
const added = await first.addCourses([{ name: FILE, text: original }])
const id = added.ids[0]
const courseName = added.added[0]
const body = original.replace(/[\r\n]+$/, '')

const numbers = async api => (await api.teacherOverview(id)).students.map(s => ({ name: s.name, pct: s.percent_so_far, rank: s.rank, bucket: s.bucket }))
const before = await numbers(first)

await check('the file goes in: 17 students, 13 items', async () => {
  ok(id, 'the file was refused: ' + JSON.stringify(added.failed))
  const view = await first.teacherViewAs(id, (await first.teacherOverview(id)).students[0].student_id)
  eq(view.assessments.length, 13, 'items')
  eq(view.class_size, 17, 'students')
})

await check('the settings that live beside the file are all set', async () => {
  await first.setDropLowest(id, 'Assignments', 1)
  await first.setDropHighest(id, 'Quizzes', true)
  await first.saveCreditHours(id, 3)
  await first.saveCourseTerm(id, 'Fall 2026')
  await first.saveItemDue(id, courseName, 'Midterm', '2026-11-20')
  await first.setItemCategory(id, 'Participation', 'Assignments')
  const info = first.categoryInfo(id)
  const assign = info.find(c => c.name === 'Assignments')
  ok(assign, 'no Assignments category')
  ok(info.some(c => c.highest), 'keeping the best item is not on')
  eq((await first.teacherViewAs(id, (await first.teacherOverview(id)).students[0].student_id)).course.credit_hours, 3, 'credit hours')
})

const settings = await first.categoryInfo(id)
const after = await numbers(first)
const exported = await first.exportCourse(id)

await check('the dashboard copy carries the settings block and leaves the export untouched', async () => {
  ok(exported.text.includes('# ===== DASHBOARD SETTINGS'), 'no settings block')
  ok(exported.text.includes('# ===== END DASHBOARD SETTINGS ====='), 'the settings block never closes')
  ok(exported.text.startsWith(body), 'the D2L export is no longer byte for byte what came in')
  const parsed = parseCourseFile(exported.name, exported.text)
  eq(parsed.students.length, 17, 'students in the copy')
  eq(parsed.items.length, 13, 'items in the copy')
  ok(parsed.settings, 'the copy did not parse its own settings')
  eq(parsed.settings.drop_lowest, { Assignments: 1 }, 'drop lowest in the copy')
  eq(parsed.settings.drop_highest, { Quizzes: true }, 'keep the best in the copy')
  eq(parsed.settings.item_due, { Midterm: '2026-11-20' }, 'due date in the copy')
  eq(parsed.settings.item_category, { Participation: 'Assignments' }, 'category in the copy')
  eq(parsed.settings.course.term, 'Fall 2026', 'term in the copy')
  eq(parsed.settings.course.credit_hours, 3, 'credit hours in the copy')
})

await check('exporting twice gives the same file', async () => {
  eq((await first.exportCourse(id)).text, exported.text, 'second export')
})

// A machine that has never opened the course: new module, empty storage, only the file.
const second = await loadApi('roundtrip-b', { fresh: true })
const readded = await second.addCourses([{ name: exported.name, text: exported.text }])
const secondId = () => second.teacherCourses().then(list => list[0].id)
const snapshot = async api => (await api.teacherOverview(await secondId())).students.map(s => ({ name: s.name, pct: s.percent_so_far, rank: s.rank, bucket: s.bucket }))

await check('the copy opens on a fresh machine with every number and every setting', async () => {
  ok(readded.ids?.length, 'the copy was refused: ' + JSON.stringify(readded.failed))
  const rows = await snapshot(second)
  eq(rows.length, 17, 'students')
  eq(rows, after, 'the class came back with different numbers')
  const view = await second.teacherViewAs(await secondId(), (await second.teacherOverview(await secondId())).students[0].student_id)
  eq(view.assessments.length, 13, 'items')
  eq(view.course.name, courseName, 'the course name')
  eq(view.course.term, 'Fall 2026', 'the term')
  eq(view.course.credit_hours, 3, 'the credit hours')
  eq(await second.itemDue(await secondId(), courseName, 'Midterm'), '2026-11-20', 'the due date')
  eq(second.categoryInfo(await secondId()).map(c => [c.name, c.drop, c.highest]), settings.map(c => [c.name, c.drop, c.highest]), 'the rules')
  ok(view.assessments.some(a => a.name === 'Participation' && a.category === 'Assignments'), 'the category the teacher set did not come back')
})

let synced = null
await check('re-uploading the plain export in sync mode keeps the students, the items, the rules and the numbers', async () => {
  const merged = await second.applyAdd(FILE, original, 'sync')
  synced = merged
  ok(merged.merged, 'the file was not recognised as the same course')
  const rows = await snapshot(second)
  eq(rows.length, 17, 'students')
  eq(rows, after, 'a sync of the same file moved the numbers')
  eq(second.categoryInfo(await secondId()).map(c => [c.name, c.drop, c.highest]), settings.map(c => [c.name, c.drop, c.highest]), 'the rules after a sync')
})

// The merge used to read the settings block through the CSV reader, which strips the quotes inside the
// JSON, so the block came back unreadable and a sync dropped the name, the code, the term and the
// credit hours that only lived in the file. The block is now carried verbatim.
await check('a sync keeps the settings block readable, quotes and all', async () => {
  const line = synced.merged.text.split(/\r?\n/).find(l => l.startsWith('# course:'))
  ok(line, 'the settings block is gone from the merged file')
  ok(line.includes('{"name"'), 'the JSON in the block lost its quotes: ' + line.slice(0, 80))
  ok(!/,\s*$/.test(line), 'the block line was padded like a grade row: ' + line.slice(0, 80))
  const parsed = parseCourseFile('x.csv', synced.merged.text)
  eq(parsed.settings?.course?.name, courseName, 'the name in the merged block')
  eq(parsed.settings?.course?.term, 'Fall 2026', 'the term in the merged block')
  eq(parsed.settings?.course?.credit_hours, 3, 'the credit hours in the merged block')
})

// The other direction of the same rule: a colleague's dashboard copy synced onto a plain course brings
// its settings with it, because the block belongs to the file just chosen.
await check('syncing a dashboard copy onto a plain course brings its settings along', async () => {
  const third = await loadApi('roundtrip-c', { fresh: true })
  const plain = await third.addCourses([{ name: FILE, text: original }])
  ok(plain.ids?.length, 'the plain file was refused')
  eq((await third.teacherOverview(plain.ids[0])).students.map(s => s.percent_so_far), before.map(s => s.pct), 'the plain course starts with the plain numbers')
  const merged = await third.applyAdd(exported.name, exported.text, 'sync')
  ok(merged.merged, 'the copy was not recognised as the same course')
  const id3 = (await third.teacherCourses())[0].id
  eq((await third.teacherOverview(id3)).students.map(s => ({ pct: s.percent_so_far, rank: s.rank })), after.map(s => ({ pct: s.pct, rank: s.rank })), 'the copy did not bring its rules')
  const view = await third.teacherViewAs(id3, (await third.teacherOverview(id3)).students[0].student_id)
  eq(view.course.term, 'Fall 2026', 'the term from the copy')
  eq(view.course.credit_hours, 3, 'the credit hours from the copy')
  eq(await third.itemDue(id3, courseName, 'Midterm'), '2026-11-20', 'the due date from the copy')
})

await check('replace is the file and nothing else: the marks are the file\'s, the rules go, the credit hours stay', async () => {
  await second.applyAdd(FILE, original, 'replace')
  eq(await snapshot(second), before, 'replace did not put the plain file back')
  for (const c of second.categoryInfo(await secondId())) ok(c.drop === 0 && c.highest === false, `${c.name} kept a rule through a replace`)
  const view = await second.teacherViewAs(await secondId(), (await second.teacherOverview(await secondId())).students[0].student_id)
  eq(view.course.credit_hours, 3, 'the credit hours are carried over')
})

done('file round trip')
