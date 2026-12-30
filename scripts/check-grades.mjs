// The grade maths as rules, not as examples: forty generated gradebooks must all obey the same
// invariants. A wrong percentage or a wrong rank is the one bug a teacher cannot see for himself, so
// this is where the check earns its keep.
// Run with `npm run check:grades`.
import { check, eq, ok, done, rng, shuffle, loadApi, fixture, gradeCols } from './lib/testkit.mjs'
import { parseCourseFile } from '../src/csv.ts'
import { gradeOf, GRADE_SCALE } from '../src/data/grade-scale.ts'

const CASES = 40
const SEED = 20261230

const api = await loadApi('grades')
const { head, rows } = fixture()
const base = parseCourseFile('base.csv', [head, ...rows].join('\r\n'))
const cols = gradeCols(head, base.items)
const cats = [...new Set(base.items.map(i => i.category).filter(Boolean))]

// A gradebook of the same shape as the real export: a random set of students, a random score or a
// blank in every column, and sometimes the same score across a group so ties are actually exercised.
function generate(rand, i) {
  const n = 2 + Math.floor(rand() * 15)
  const keep = shuffle(rows, rand).slice(0, n)
  const density = 0.35 + rand() * 0.65
  const tie = rand() < 0.35
  const body = keep.map(line => {
    const cells = line.split(',')
    base.items.forEach((it, k) => {
      if (rand() > density) { cells[cols[k]] = ''; return }
      const v = tie && rand() < 0.6 ? Math.round(it.max_points / 2) : Math.round(rand() * it.max_points * 4) / 4
      cells[cols[k]] = String(Math.min(v, it.max_points))
    })
    return cells.join(',')
  })
  return { name: `SYN-${i}.csv`, text: [head, ...body].join('\r\n') }
}

const cases = []
for (let i = 0; i < CASES; i++) {
  const rand = rng(SEED + i * 7919)
  const file = generate(rand, i)
  const res = await api.addCourses([{ name: file.name, text: file.text }])
  if (!res.ids?.length) throw new Error(`case ${i} (seed ${SEED + i * 7919}) was refused: ${JSON.stringify(res.failed)}`)
  cases.push({ i, seed: SEED + i * 7919, id: res.ids[0] })
}

const pcts = async id => (await api.teacherOverview(id)).students.map(s => ({ id: s.student_id, pct: s.percent_so_far, rank: s.rank }))
const byStudent = list => new Map(list.map(s => [s.id, s]))
const walk = (value, at, fn) => {
  if (value === null || typeof value !== 'object') return fn(value, at)
  for (const [k, v] of Object.entries(value)) walk(v, at + '.' + k, fn)
}

console.log(`generated ${CASES} gradebooks (seed ${SEED})`)

await check('P1 a percentage is always between 0 and 100, or empty when nothing is graded', async () => {
  for (const c of cases) {
    const rows = (await await_overview(c.id))
    for (const s of rows.students) {
      ok(s.percent_so_far === null || (s.percent_so_far >= 0 && s.percent_so_far <= 100), `case ${c.i}: ${s.name} has ${s.percent_so_far}`)
      ok(s.points >= 0, `case ${c.i}: ${s.name} has ${s.points} points`)
    }
  }
})

await check('P2 a higher percentage never gets a worse rank, and equal percentages share one', async () => {
  for (const c of cases) {
    const rows = (await await_overview(c.id)).students
    for (const a of rows) for (const b of rows) {
      if (a.percent_so_far === null || b.percent_so_far === null) continue
      if (a.percent_so_far > b.percent_so_far) ok(a.rank < b.rank, `case ${c.i}: ${a.percent_so_far} ranks ${a.rank}, ${b.percent_so_far} ranks ${b.rank}`)
      if (a.percent_so_far === b.percent_so_far) ok(a.rank === b.rank, `case ${c.i}: a tie at ${a.percent_so_far} ranks ${a.rank} and ${b.rank}`)
    }
  }
})

await check('P3 a rank starts at 1 and never runs past the class', async () => {
  for (const c of cases) {
    const rows = (await await_overview(c.id)).students
    for (const s of rows) ok(s.rank >= 1 && s.rank <= rows.length, `case ${c.i}: ${s.name} ranks ${s.rank} of ${rows.length}`)
  }
})

await check('P4 the quartiles are in order and sit inside the class', async () => {
  for (const c of cases) {
    const ov = (await await_overview(c.id))
    const live = ov.students.map(s => s.percent_so_far).filter(p => p !== null)
    ok(ov.q1 <= ov.median && ov.median <= ov.q3, `case ${c.i}: q1 ${ov.q1}, median ${ov.median}, q3 ${ov.q3}`)
    if (!live.length) continue
    ok(ov.q1 >= Math.min(...live) && ov.q3 <= Math.max(...live), `case ${c.i}: quartiles ${ov.q1}/${ov.q3} outside ${Math.min(...live)}/${Math.max(...live)}`)
  }
})

await check('P5 the student page and the class page agree on every number, and the letter follows the percent', async () => {
  for (const c of cases) {
    const ov = (await await_overview(c.id))
    for (const s of ov.students) {
      const v = await api.teacherViewAs(c.id, s.student_id)
      eq(v.percent_so_far, s.percent_so_far, `case ${c.i}: ${s.name} percent`)
      eq(v.rank, s.rank, `case ${c.i}: ${s.name} rank`)
      eq(v.class_size, ov.students.length, `case ${c.i}: ${s.name} class size`)
      eq(v.grade?.letter ?? null, gradeOf(s.percent_so_far)?.letter ?? null, `case ${c.i}: ${s.name} letter`)
      if (s.percent_so_far !== null && ov.students.some(o => o.percent_so_far !== null)) {
        const live = ov.students.map(o => o.percent_so_far).filter(p => p !== null)
        ok(v.class_average_percent >= Math.min(...live) && v.class_average_percent <= Math.max(...live), `case ${c.i}: average ${v.class_average_percent} outside the class`)
      }
    }
  }
})

await check('P6 no number anywhere is NaN or Infinity', async () => {
  for (const c of cases) {
    const dump = JSON.stringify({ ov: (await await_overview(c.id)), view: await api.teacherViewAs(c.id, (await api.teacherOverview(c.id)).students[0].student_id) })
    const bad = dump.match(/.{0,40}(NaN|Infinity).{0,40}/)
    ok(!bad, `case ${c.i}: ${bad && bad[0]}`)
  }
})

await check('P7 dropping the lowest item never lowers a percentage, and setting it back restores every number', async () => {
  let moved = 0
  for (const c of cases.slice(0, 14)) {
    for (const cat of cats) {
      const before = await pcts(c.id)
      const b = byStudent(before)
      await api.setDropLowest(c.id, cat, 1)
      const after1 = await pcts(c.id)
      for (const s of after1) {
        const was = b.get(s.id).pct
        if (was === null) continue
        ok(s.pct >= was - 1e-9, `case ${c.i} ${cat}: dropping the lowest took ${s.pct} below ${was}`)
        if (s.pct > was) moved++
      }
      await api.setDropLowest(c.id, cat, 2)
      const after2 = byStudent(await pcts(c.id))
      for (const s of after2.values()) {
        const was = b.get(s.id).pct
        if (was === null) continue
        ok(s.pct >= was - 1e-9, `case ${c.i} ${cat}: dropping two took ${s.pct} below ${was}`)
      }
      await api.setDropLowest(c.id, cat, 0)
      eq(await pcts(c.id), before, `case ${c.i} ${cat}: clearing the rule did not restore the numbers`)
    }
  }
  ok(moved > 0, 'the rule never moved a percentage, so the check proved nothing')
})

await check('P8 keeping only the best item never lowers a percentage, and switching it off restores every number', async () => {
  let moved = 0
  for (const c of cases.slice(0, 14)) {
    for (const cat of cats) {
      const before = await pcts(c.id)
      const b = byStudent(before)
      await api.setDropHighest(c.id, cat, true)
      for (const s of await pcts(c.id)) {
        const was = b.get(s.id).pct
        if (was === null) continue
        ok(s.pct >= was - 1e-9, `case ${c.i} ${cat}: keeping the best took ${s.pct} below ${was}`)
        if (s.pct > was) moved++
      }
      await api.setDropHighest(c.id, cat, false)
      eq(await pcts(c.id), before, `case ${c.i} ${cat}: switching it off did not restore the numbers`)
    }
  }
  ok(moved > 0, 'the rule never moved a percentage, so the check proved nothing')
})

await check('P9 the letter is monotone in the percent and lands on the scale at each boundary', async () => {
  let last = -1
  for (let p = 0; p <= 100; p += 0.5) {
    const gp = gradeOf(p).gp
    ok(gp >= last, `the grade points fell from ${last} to ${gp} at ${p}%`)
    last = gp
  }
  for (const row of GRADE_SCALE) eq(gradeOf(row.min_percent).letter, row.letter, `${row.min_percent}%`)
  eq(gradeOf(90.5).letter, 'A+', '90.5 rounds half up')
  eq(gradeOf(84.5).letter, 'A', '84.5 rounds half up')
  eq(gradeOf(null), null, 'no score has no letter')
})

await check('P10 a percentage is already rounded to two places, so rounding it again changes nothing', async () => {
  const round = (v, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp
  for (const c of cases) for (const s of (await await_overview(c.id)).students) {
    if (s.percent_so_far === null) continue
    eq(round(s.percent_so_far), s.percent_so_far, `case ${c.i}: ${s.name}`)
  }
})

// The check above has to be able to fail, or it proves nothing: the same rank rule, run against a
// ranking that ignores ties, must report a violation on a case that actually has one.
await check('P11 negative control: the rank rule catches a ranking that ignores ties', async () => {
  let tieCase = null
  for (const c of cases) {
    const list = (await await_overview(c.id)).students.map(s => s.percent_so_far).filter(p => p !== null)
    if (new Set(list).size < list.length) { tieCase = c; break }
  }
  ok(tieCase, 'no generated gradebook had a tie to test the control with')
  const rows = (await await_overview(tieCase.id)).students
  const broken = rows.map((s, i) => ({ ...s, rank: i + 1 }))
  let caught = false
  for (const a of broken) for (const b of broken) {
    if (a.percent_so_far !== null && a.percent_so_far === b.percent_so_far && a.rank !== b.rank) caught = true
  }
  ok(caught, 'a ranking that ignores ties passed the rule')
})

function await_overview(id) {
  return api.teacherOverview(id)
}

done('grade maths')
