// The courses a colleague adds live in this browser, and a browser can have the page open twice. Two
// tabs share one store, so a write from the tab that has been sitting there since the morning must not
// throw away what the other tab added a minute ago. Each module below is one tab: same storage, its own
// memory of what the storage held when it last looked.
// Run with `npm run check:store`.
import { check, eq, ok, done, memoryStorage, loadApi, fixture } from './lib/testkit.mjs'

const { text } = fixture()
const shared = memoryStorage()
globalThis.localStorage = shared
const tab = tag => loadApi(tag, { fresh: false })
const stored = () => {
  const raw = JSON.parse(globalThis.localStorage.getItem('sd-course-files-v1') || 'null')
  return Array.isArray(raw) ? raw.map(f => f.name) : (raw?.files ?? []).map(f => f.name)
}
const rev = () => {
  const raw = JSON.parse(globalThis.localStorage.getItem('sd-course-files-v1') || 'null')
  return Array.isArray(raw) ? 0 : (raw?.rev ?? 0)
}
const COURSES = ['STAT2240-Fall2026.csv', 'MATH1910-Fall2026.csv', 'PHYS1010-Fall2026.csv']

const a = await tab('tab-a')
await a.addCourses([{ name: COURSES[0], text }])
eq(stored(), [COURSES[0]], 'one tab, one file')

// The second tab opens the page and finds the first tab's file, then adds its own.
const b = await tab('tab-b')
await b.addCourses([{ name: COURSES[1], text }])
eq(stored(), [COURSES[0], COURSES[1]], 'two tabs, two files')

await check('a file added in one tab is not lost when the other tab adds one', async () => {
  await a.addCourses([{ name: COURSES[2], text }])
  eq(stored(), [COURSES[0], COURSES[1], COURSES[2]], 'the store after the first tab added a third file')
  const fresh = await tab('tab-check-1')
  eq((await fresh.teacherCourses()).length, 3, 'a newly opened tab sees the courses')
})

await check('a course removed in one tab does not take the other tab files with it', async () => {
  const c = await tab('tab-c')
  await c.addCourses([{ name: 'EXTRA-Fall2026.csv', text }])
  await a.removeCourse((await a.teacherCourses())[0].id)
  const names = stored()
  ok(names.includes('EXTRA-Fall2026.csv'), 'the other tab file was removed: ' + JSON.stringify(names))
  ok(!names.includes(COURSES[0]), 'the removal did not happen: ' + JSON.stringify(names))
})

await check('re-uploading a file in one tab replaces it and leaves the other tab files alone', async () => {
  const before = stored().length
  const edited = text.replace('Firstname01', 'Renamed01')
  await b.addCourses([{ name: COURSES[1], text: edited }])
  const names = stored()
  eq(names.length, before, 'the file count changed')
  eq(names.filter(n => n === COURSES[1]).length, 1, 'the file was duplicated')
  ok(names.includes('EXTRA-Fall2026.csv'), 'the other tab file went missing')
  const raw = globalThis.localStorage.getItem('sd-course-files-v1') || ''
  ok(raw.includes('Renamed01'), 'the new text did not land')
  const fresh = await tab('tab-check-2')
  eq((await fresh.teacherCourses()).length, names.length, 'a newly opened tab sees the courses')
})

await check('the store keeps a revision that moves forward, so a stale tab can tell', async () => {
  const seen = rev()
  ok(seen > 0, 'no revision on the store')
  const d = await tab('tab-d')
  await d.addCourses([{ name: 'NEW-Fall2026.csv', text }])
  ok(rev() > seen, `the revision did not move: ${seen} then ${rev()}`)
})

await check('a store written before the revision existed still loads', async () => {
  const legacy = memoryStorage({ 'sd-course-files-v1': JSON.stringify([{ name: 'LEGACY-Fall2026.csv', text }]) })
  globalThis.localStorage = legacy
  const old = await loadApi('tab-legacy', { fresh: false })
  const courses = await old.teacherCourses()
  eq(courses.length, 1, 'the old store did not load')
  eq(await old.storageMode(), 'saved', 'storage mode')
  globalThis.localStorage = shared
})

await check('syncing a course keeps its place in the list and the address it was opened at', async () => {
  globalThis.localStorage = memoryStorage()
  const t = await loadApi('tab-order', { fresh: false })
  await t.addCourses([{ name: COURSES[0], text }])
  await t.addCourses([{ name: COURSES[1], text }])
  const before = await t.teacherCourses()
  eq(before.length, 2, 'two courses to start with')
  eq(before.map(c => c.id), [1, 2], 'their addresses')
  const edited = text.replace('Firstname01', 'Renamed01')
  const merged = await t.applyAdd(COURSES[0], edited, 'sync')
  ok(merged.merged, 'the file was not recognised as the same course')
  const after = await t.teacherCourses()
  eq(after.map(c => c.id), before.map(c => c.id), 'the address of a course moved')
  eq(after.map(c => c.name), before.map(c => c.name), 'the order of the courses moved')
  eq(stored(), [COURSES[0], COURSES[1]], 'the order the store kept')
  const again = await loadApi('tab-order-2', { fresh: false })
  const reloaded = await again.teacherCourses()
  eq(reloaded.map(c => c.id), before.map(c => c.id), 'the address after a reload')
  eq(reloaded.map(c => c.name), before.map(c => c.name), 'the order after a reload')
  ok((await again.exportCourse(1)).text.includes('Renamed01'), 'the sync did not land')
})

// The store's shape changed when the revision went on it. Expand and contract: the new code reads the
// old shape, and the first write turns it into the new one without losing a file. A reader that only
// knew the old shape still finds what it expects inside it until it is taught otherwise.
await check('a store from the version before the revision is upgraded in place on the next write', async () => {
  const legacy = memoryStorage({ 'sd-course-files-v1': JSON.stringify([{ name: 'OLD1-Fall2026.csv', text }, { name: 'OLD2-Fall2026.csv', text }]) })
  globalThis.localStorage = legacy
  const t = await loadApi('tab-migrate', { fresh: false })
  eq((await t.teacherCourses()).length, 2, 'the old store loads')
  await t.addCourses([{ name: 'NEW-Fall2026.csv', text }])
  const raw = JSON.parse(globalThis.localStorage.getItem('sd-course-files-v1'))
  ok(!Array.isArray(raw), 'the store kept the old shape after a write')
  eq(raw.files.length, 3, 'files after the upgrade')
  ok(raw.rev > 0, 'the upgraded store carries a revision')
  eq(raw.files.map(f => f.name), ['OLD1-Fall2026.csv', 'OLD2-Fall2026.csv', 'NEW-Fall2026.csv'], 'the order after the upgrade')
  const again = await loadApi('tab-migrate-2', { fresh: false })
  eq((await again.teacherCourses()).length, 3, 'the upgraded store loads')
  globalThis.localStorage = shared
})

done('the browser store')
