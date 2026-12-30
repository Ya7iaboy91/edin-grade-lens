// Two versions of the app, one grade file, every number compared. The lens is a copy of the teacher
// dashboard, and the danger in a copy is that the maths quietly drifts while both sides still look
// right. This runs the same gradebook through the base ref and through the working tree and prints
// every difference it finds.
//
//   npm run check:diff                  base is origin/preview
//   npm run check:diff -- --base main   any ref works
//
// The base is read from a throwaway git worktree, so nothing is checked out under your feet and the
// working tree is never touched.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, FIXTURE, memoryStorage } from './lib/testkit.mjs'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = args.indexOf('--' + name)
  return at >= 0 ? args[at + 1] : fallback
}
const base = flag('base', 'origin/preview')
const keep = args.includes('--keep')

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim()
const resolves = ref => { try { git('rev-parse', '--verify', '--quiet', ref); return true } catch { return false } }
// 'origin/preview' is the deployed branch, but a fresh clone may only know 'preview' or 'origin/main'.
const resolved = [base, 'origin/' + base, base.replace(/^origin\//, '')].find(resolves)
if (!resolved) {
  console.error(`no such ref: ${base}\nknown branches:\n${git('branch', '-a')}`)
  process.exit(2)
}
const baseSha = git('rev-parse', '--short', resolved)
const headSha = git('rev-parse', '--short', 'HEAD')
const worktree = mkdtempSync(join(tmpdir(), 'lens-base-'))

const FILE = 'STAT2240_Fall2026_grades_rebuild_REDACTED.csv'
const text = readFileSync(FIXTURE, 'utf8')

// The same script of actions for both versions, so a difference is the code's and not the setup's.
async function snapshot(dir, tag) {
  globalThis.localStorage = memoryStorage()
  const api = (await import(pathToFileURL(join(dir, 'src', 'api.ts')).href + '?diff=' + tag)).api
  const added = await api.addCourses([{ name: FILE, text }])
  if (!added.ids?.length) throw new Error(tag + ' refused the grade file: ' + JSON.stringify(added.failed))
  const id = added.ids[0]
  await api.setDropLowest(id, 'Assignments', 1)
  await api.setDropHighest(id, 'Quizzes', true)
  await api.saveCreditHours(id, 3)
  await api.saveCourseTerm(id, 'Fall 2026')
  await api.setItemCategory(id, 'Participation', 'Assignments')
  const overview = await api.teacherOverview(id)
  // keyed and sorted by student, not by position: a rank change reorders the class list, and a diff
  // that compares by position would bury one moved student under twenty false ones
  const students = []
  for (const s of overview.students.slice().sort((a, b) => a.student_id.localeCompare(b.student_id))) {
    const v = await api.teacherViewAs(id, s.student_id)
    students.push({
      id: s.student_id, name: s.name, pct: s.percent_so_far, rank: s.rank, bucket: s.bucket,
      grade: v.grade?.letter ?? null, points: v.points, graded_max: v.graded_max, average: v.class_average_percent,
      items: Object.fromEntries(v.assessments.map(a => [a.name, { my: a.my_points, avg: a.class_average_points, graded: a.graded_count }])),
    })
  }
  const items = {}
  for (const a of overview.students.length ? (await api.teacherViewAs(id, overview.students[0].student_id)).assessments : []) {
    items[a.name] = { stats: await api.itemStats(id, a.id), bins: await api.itemBins(id, a.id), dropCount: api.itemDropCount(id, a.id) }
  }
  return {
    courses: await api.teacherCourses(),
    overview: { q1: overview.q1, median: overview.median, q3: overview.q3 },
    students,
    items,
    categories: api.categoryInfo(id),
    // the load time is the one thing that is meant to differ
    dataset: { ...api.dataset(), generated: 'ignored' },
    exported: (await api.exportCourse(id)).text,
  }
}

// Every leaf that differs, by path, so the report says where and not just that.
function differences(a, b, at = '', out = []) {
  if (out.length > 40) return out
  if (a === b) return out
  const kind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
  if (kind(a) !== kind(b) || typeof a !== 'object' || a === null || b === null) {
    out.push(`${at || '(root)'}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`)
    return out
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[k], b[k], at ? at + '.' + k : k, out)
  return out
}

let failed = false
try {
  git('worktree', 'add', '--detach', worktree, resolved)
  const before = await snapshot(worktree, 'base')
  const after = await snapshot(ROOT, 'head')
  const diff = differences(before, after)
  console.log(`base ${resolved} (${baseSha}) vs working tree (${headSha})`)
  console.log(`${before.students.length} students, ${Object.keys(before.items).length} items, ${before.dataset.scores} scores, ${before.exported.length} bytes exported`)
  if (diff.length) {
    failed = true
    console.log(`\n${diff.length} difference(s):`)
    for (const d of diff.slice(0, 40)) console.log('  ' + d)
  } else {
    console.log('\nno difference: the same file gives the same numbers in both')
  }
} finally {
  if (!keep) { try { git('worktree', 'remove', '--force', worktree) } catch { rmSync(worktree, { recursive: true, force: true }) } }
  else console.log('kept the base worktree at ' + worktree)
}
process.exit(failed ? 1 : 0)
