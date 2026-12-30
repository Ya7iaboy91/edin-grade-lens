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

await check('the copy opens on a fresh machine: the marks, the name, the term, the credit hours, the due date and the categories', async () => {
  ok(readded.ids?.length, 'the copy was refused: ' + JSON.stringify(readded.failed))
  const rows = await snapshot(second)
  eq(rows.length, 17, 'students')
  const view = await second.teacherViewAs(await secondId(), (await second.teacherOverview(await secondId())).students[0].student_id)
  eq(view.assessments.length, 13, 'items')
  eq(view.course.name, courseName, 'the course name')
  eq(view.course.term, 'Fall 2026', 'the term')
  eq(view.course.credit_hours, 3, 'the credit hours')
  eq(await second.itemDue(await secondId(), courseName, 'Midterm'), '2026-11-20', 'the due date')
  eq(second.categoryInfo(await secondId()).map(c => c.name), settings.map(c => c.name), 'the categories')
  ok(view.assessments.some(a => a.name === 'Participation' && a.category === 'Assignments'), 'the category the teacher set did not come back')
})

// Found while writing this check, 30 December 2026, and reported rather than fixed: addCoursesFromFiles
// takes the course's drop rules from the store BEFORE the file's own settings block is read into it, so
// the rules travel in the file but the first open of the copy does not apply them. The dashboard recovers
// through its writer (hydrateFromFile reads the meta file); the lens has no writer, so a colleague opening
// the copy sees the marks without the teacher's rule. This check pins today's behaviour so the gap is
// visible. When the fix lands, the last line turns into: eq(await snapshot(second), after, 'the rules').
await check('KNOWN BUG: a dashboard copy does not apply its drop rules on the first open (no writer)', async () => {
  eq(await snapshot(second), before, 'the rules were applied: flip this check to compare with `after`')
  eq(second.categoryInfo(await secondId()).map(c => [c.name, c.drop, c.highest]), settings.map(c => [c.name, 0, false]), 'a rule survived into the first open')
})

let synced = null
await check('re-uploading the plain export in sync mode keeps every student and item, and adds no marks of its own', async () => {
  const merged = await second.applyAdd(FILE, original, 'sync')
  synced = merged
  ok(merged.merged, 'the file was not recognised as the same course')
  const rows = await snapshot(second)
  eq(rows.length, 17, 'students')
  eq(second.categoryInfo(await secondId()).length, 5, 'categories')
  eq(rows, before, 'a sync of the same file moved the numbers')
})

// Found 30 December 2026, reported rather than fixed: the merge reads the file through the CSV reader,
// which strips the quotes inside the settings JSON, and writes the line back without them
// ('# course: {name:F,code:F,...}'). The block then no longer parses, so a sync drops the name, the code,
// the term and the credit hours that only lived in the file. The dashboard recovers through its writer;
// the lens has no writer. When the fix lands, this check turns into: ok(settings, 'the block parses').
await check('KNOWN BUG: a sync merge writes the settings block back unreadable', async () => {
  const line = synced.merged.text.split(/\r?\n/).find(l => l.startsWith('# course:'))
  ok(line, 'the settings block is gone from the merged file')
  ok(!line.includes('{"name"'), 'the block kept its quotes: flip this check to assert that it parses')
  ok(!parseCourseFile('x.csv', synced.merged.text).settings?.course, 'the course line parsed, so the bug is gone')
})

await check('replace is the file and nothing else: the marks are the file\'s and the rules go', async () => {
  await second.applyAdd(FILE, original, 'replace')
  eq(await snapshot(second), before, 'replace did not put the plain file back')
  for (const c of second.categoryInfo(await secondId())) ok(c.drop === 0 && c.highest === false, `${c.name} kept a rule through a replace`)
})

done('file round trip')
