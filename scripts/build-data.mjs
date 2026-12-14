#!/usr/bin/env node
// Reads every grade file in data/courses/ and writes src/data/courses.json.
//
//   npm run data
//
// Each file is parsed on its own header row, so files never have to share column
// counts or column names. Two shapes are understood:
//
//  1. A Brightspace export ("... Points Grade <Numeric MaxPoints:20 Category:Exams>",
//     with the OrgDefinedId / Username / Last Name / First Name / Email block).
//     Subtotal and final-grade columns are ignored and recomputed.
//
//  2. A plain sheet: the first column is the student (a name or an ID), every other
//     column is an assessment. A max is read from the header when it is written
//     "Project (20)"; with no max the assessment is out of 100. Columns named Email,
//     Group, Section or ID are student details, not assessments. Columns named
//     Total, Average, Mean, Grade or Overall are ignored and recomputed.
//
// Optional sidecar files next to a CSV, same name with .meta.json / .weights.json,
// add the course fields a sheet does not carry and, if needed, the weights.
//
// Anything malformed stops the whole run with the file and line number: a course is
// never silently skipped.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const csvDir = join(root, 'data', 'courses')
const outFile = join(root, 'src', 'data', 'courses.json')

const fail = (msg) => { console.error('\nData build failed: ' + msg + '\n'); process.exit(1) }

const META_COLS = /^(email|e-?mail|group|section|id|orgdefinedid|username)$/i
const IGNORED_COLS = /^(total|total \(|totals|average|avg|mean|final grade|grade|overall|subtotal|.* subtotal.*|end-of-line indicator)$/i
const BS_ITEM = /^(.+?) Points Grade <Numeric MaxPoints:([\d.]+)(?: Category:([^>]+))?>$/
const PLAIN_MAX = /^(.*?)\s*\((\d+(?:\.\d+)?)\)$/

// ---------- CSV ----------
// CRLF, an optional BOM, and quoted fields containing commas are all handled.
function parseCsv(text, file) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows = []
  let field = '', row = [], quoted = false, line = 1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else { if (ch === '\n') line++; field += ch }
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === ',') { row.push(field); field = ''; continue }
    if (ch === '\r') continue
    if (ch === '\n') { row.push(field); rows.push({ cells: row, line }); row = []; field = ''; line++; continue }
    field += ch
  }
  if (quoted) fail(`${file}: a quoted field is never closed (opened before line ${line})`)
  if (field !== '' || row.length) { row.push(field); rows.push({ cells: row, line }) }
  return rows.filter(r => r.cells.some(c => c.trim() !== ''))
}

function guessCategory(name) {
  const n = name.toLowerCase()
  for (const [k, v] of [['quiz', 'Quizzes'], ['assignment', 'Assignments'], ['midterm', 'Exams'], ['final', 'Exams'], ['exam', 'Exams'], ['project', 'Project'], ['participation', 'Participation'], ['lab', 'Labs'], ['reflection', 'Class work'], ['attendance', 'Class work']]) if (n.includes(k)) return v
  return null
}

// ---------- one file ----------
function readFile_(file) {
  const rows = parseCsv(readFileSync(join(csvDir, file), 'utf8'), file)
  if (rows.length < 2) fail(`${file}: no data rows (a course needs a header and at least one student)`)
  const head = rows[0].cells.map(h => h.trim())
  const isBrightspace = head.includes('OrgDefinedId') || head.some(h => BS_ITEM.test(h))

  let items, idOf, students, firstDataRow
  if (isBrightspace) {
    for (const col of ['First Name', 'Last Name', 'Email']) if (!head.includes(col)) fail(`${file}: a Brightspace export must have a "${col}" column`)
    const cFirst = head.indexOf('First Name'), cLast = head.indexOf('Last Name'), cEmail = head.indexOf('Email')
    const cGroup = cEmail + 1 < head.length && !BS_ITEM.test(head[cEmail + 1]) ? cEmail + 1 : -1
    items = []
    head.forEach((h, i) => {
      const m = BS_ITEM.exec(h)
      if (!m) return
      const max = Number(m[2])
      if (!Number.isFinite(max) || max <= 0) fail(`${file}: item "${m[1]}" has max points "${m[2]}", which is not a positive number`)
      items.push({ col: i, name: m[1].trim(), max_points: max, category: m[3] ? m[3].trim() : guessCategory(m[1]), is_bonus: /bonus/i.test(m[1]) })
    })
    if (!items.length) fail(`${file}: no graded item columns ("... Points Grade <Numeric MaxPoints:N>") were found`)
    idOf = (cells) => ({ email: (cells[cEmail] || '').trim().toLowerCase(), name: `${(cells[cFirst] || '').trim()} ${(cells[cLast] || '').trim()}`.trim(), group: cGroup >= 0 ? ((cells[cGroup] || '').trim() || null) : null })
    firstDataRow = 1
  } else {
    // plain sheet: first column is the student, the rest are assessments
    items = []
    for (let i = 1; i < head.length; i++) {
      const h = head[i]
      if (!h) fail(`${file}: column ${i + 1} has no header`)
      if (META_COLS.test(h)) continue
      const m = PLAIN_MAX.exec(h)
      const name = (m ? m[1] : h).trim()
      if (IGNORED_COLS.test(name) || IGNORED_COLS.test(h)) continue
      const max = m ? Number(m[2]) : 100
      if (!Number.isFinite(max) || max <= 0) fail(`${file}: assessment "${h}" has a max points value of "${m ? m[2] : ''}", which is not a positive number`)
      if (!name) fail(`${file}: column ${i + 1} has a max but no name ("${h}")`)
      items.push({ col: i, name, max_points: max, category: guessCategory(name), is_bonus: /bonus|extra credit/i.test(name) })
    }
    if (!items.length) fail(`${file}: no assessment columns after the student column`)
    const cEmail = head.findIndex(h => /^email$/i.test(h)), cGroup = head.findIndex(h => /^group$/i.test(h))
    idOf = (cells) => {
      const id = (cells[0] || '').trim()
      if (!id) fail(`${file}: a row has an empty student column`)
      return { email: cEmail >= 0 ? (cells[cEmail] || '').trim().toLowerCase() : '', name: id, group: cGroup >= 0 ? ((cells[cGroup] || '').trim() || null) : null }
    }
    firstDataRow = 1
  }

  // duplicate assessment names in one file
  const seenName = new Map()
  for (const it of items) {
    const k = it.name.toLowerCase()
    if (seenName.has(k)) fail(`${file}: the assessment "${it.name}" appears twice (columns ${seenName.get(k) + 1} and ${it.col + 1}). Rename one of them.`)
    seenName.set(k, it.col)
  }

  // weights: a row whose first cell is "Weight", and/or a sidecar file
  let weights = null
  const weightRow = rows.find(r => /^weights?( %)?$/i.test((r.cells[0] || '').trim()))
  const weightsFile = join(csvDir, file.replace(/\.csv$/i, '.weights.json'))
  if (weightRow && existsSync(weightsFile)) fail(`${file}: weights are given twice (a Weight row and ${basename(weightsFile)}). Keep one.`)
  if (weightRow) {
    weights = {}
    for (const it of items) {
      const raw = (weightRow.cells[it.col] || '').trim()
      if (raw === '') fail(`${file}: the Weight row has no weight for "${it.name}" (line ${weightRow.line})`)
      const v = Number(raw)
      if (!Number.isFinite(v) || v < 0) fail(`${file}: the Weight row has "${raw}" for "${it.name}", which is not a number of 0 or more`)
      weights[it.name] = v
    }
  }
  if (existsSync(weightsFile)) {
    let w
    try { w = JSON.parse(readFileSync(weightsFile, 'utf8')) } catch (e) { fail(`${basename(weightsFile)}: not valid JSON (${e.message})`) }
    weights = {}
    for (const it of items) {
      if (!(it.name in w)) fail(`${basename(weightsFile)}: no weight for "${it.name}"`)
      const v = Number(w[it.name])
      if (!Number.isFinite(v) || v < 0) fail(`${basename(weightsFile)}: "${w[it.name]}" is not a number of 0 or more for "${it.name}"`)
      weights[it.name] = v
    }
  }
  if (weights) {
    const total = Object.values(weights).reduce((t, v) => t + v, 0)
    if (Math.abs(total - 100) > 0.001) fail(`${file}: the weights add up to ${total}, not 100. Fix them, or remove them to weight by points.`)
    for (const it of items) it.weight = weights[it.name]
  }

  // students and scores
  students = []
  const seenEmail = new Map()
  rows.slice(firstDataRow).forEach(({ cells, line }) => {
    if (cells[0] === undefined) return
    if (weightRow && cells === weightRow.cells) return
    if (cells.length !== head.length) fail(`${file}: line ${line} has ${cells.length} fields, the header has ${head.length}. The file is truncated or has a stray comma.`)
    const id = idOf(cells)
    if (!id.name) fail(`${file}: line ${line} has no student name`)
    const email = id.email || id.name.toLowerCase().replace(/[^a-z0-9]+/g, '.') + '@example.test'
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(`${file}: line ${line} has "${id.email}", which is not an email address`)
    if (seenEmail.has(email)) fail(`${file}: ${email} appears twice (lines ${seenEmail.get(email)} and ${line})`)
    seenEmail.set(email, line)
    const scores = {}
    for (const it of items) {
      const raw = (cells[it.col] || '').trim()
      if (raw === '') continue                                   // blank = no score, not a zero
      const v = Number(raw)
      if (!Number.isFinite(v)) fail(`${file}: line ${line}, "${it.name}" has "${raw}", which is not a number`)
      if (v < 0) fail(`${file}: line ${line}, "${it.name}" is ${v}; a score cannot be negative`)
      if (v > it.max_points) fail(`${file}: line ${line}, "${it.name}" is ${v} but the assessment is out of ${it.max_points}`)
      scores[it.name] = v
    }
    students.push({ email, full_name: id.name, group: id.group, scores })
  })
  if (!students.length) fail(`${file}: no students`)

  const total = items.filter(i => !i.is_bonus).reduce((t, i) => t + i.max_points, 0)
  if (total <= 0) fail(`${file}: the assessments add up to 0 points`)

  // course metadata: from the file name, then a sidecar may override
  const stem = file.replace(/\.csv$/i, '')
  const derivedName = (stem.split(/_LEC_/i)[0] || stem).replace(/[_-]+/g, ' ').trim()
  const metaFile = join(csvDir, stem + '.meta.json')
  let meta = {}
  if (existsSync(metaFile)) {
    try { meta = JSON.parse(readFileSync(metaFile, 'utf8')) } catch (e) { fail(`${basename(metaFile)}: not valid JSON (${e.message})`) }
    const allowed = ['code', 'name', 'term', 'instructor', 'max_total', 'cap_total', 'credit_hours', 'item_due', 'drop_lowest', 'drop_highest', 'item_category']
    for (const k of Object.keys(meta)) if (!allowed.includes(k)) fail(`${basename(metaFile)}: unknown field "${k}". Allowed: ${allowed.join(', ')}`)
  }
  // due dates this dashboard keeps itself: one date per assessment, by the assessment's name, in the
  // course's meta file. Nothing reads a due date out of a D2L export and nothing writes one back, so
  // this is the only place the date lives and the page says so.
  const due = {}
  if (meta.item_due !== undefined) {
    if (typeof meta.item_due !== 'object' || meta.item_due === null || Array.isArray(meta.item_due)) fail(`${basename(metaFile)}: "item_due" must be an object of assessment name to date, like {"Final Exam": "2026-04-20"}`)
    const names = new Set(items.map(i => i.name))
    for (const [k, v] of Object.entries(meta.item_due)) {
      if (!names.has(k)) fail(`${basename(metaFile)}: "item_due" names "${k}", which is not an assessment in ${file}.`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(String(v)))) fail(`${basename(metaFile)}: "item_due" has "${v}" for "${k}", which is not a date like 2026-04-20.`)
      due[k] = String(v)
    }
  }
  // how many of a student's lowest items in a category do not count, per category name
  const dropLowest = {}
  if (meta.drop_lowest !== undefined) {
    if (typeof meta.drop_lowest !== 'object' || meta.drop_lowest === null || Array.isArray(meta.drop_lowest)) fail(`${basename(metaFile)}: "drop_lowest" must be an object of category name to a number, like {"Quizzes": 1}`)
    const cats = new Set(items.map(i => i.category).filter(Boolean))
    for (const [k, v] of Object.entries(meta.drop_lowest)) {
      if (!cats.has(k)) fail(`${basename(metaFile)}: "drop_lowest" names "${k}", which is not a category in ${file}.`)
      const n = Number(v)
      if (!Number.isInteger(n) || n < 0 || n > 9) fail(`${basename(metaFile)}: "drop_lowest" has "${v}" for "${k}", which is not a whole number from 0 to 9.`)
      if (n) dropLowest[k] = n
    }
  }
  const dropHighest = {}
  if (meta.drop_highest !== undefined) {
    if (typeof meta.drop_highest !== 'object' || meta.drop_highest === null || Array.isArray(meta.drop_highest)) fail(`${basename(metaFile)}: "drop_highest" must be an object of category name to true, like {"Quizzes": true}`)
    const cats = new Set(items.map(i => i.category).filter(Boolean))
    for (const [k, v] of Object.entries(meta.drop_highest)) {
      if (!cats.has(k)) fail(`${basename(metaFile)}: "drop_highest" names "${k}", which is not a category in ${file}.`)
      if (v) dropHighest[k] = true
    }
  }
  // the teacher's own category for an item, which wins over the file's column
  const itemCategory = {}
  if (meta.item_category !== undefined) {
    if (typeof meta.item_category !== 'object' || meta.item_category === null || Array.isArray(meta.item_category)) fail(`${basename(metaFile)}: "item_category" must be an object of item name to category, like {"Participation Points": "Participation"}`)
    const names = new Set(items.map(i => i.name))
    for (const [k, v] of Object.entries(meta.item_category)) {
      if (!names.has(k)) fail(`${basename(metaFile)}: "item_category" names "${k}", which is not an assessment in ${file}.`)
      itemCategory[k] = String(v)
    }
  }
  for (const it of items) if (itemCategory[it.name]) it.category = itemCategory[it.name]
  const course = {
    file,
    name: meta.name || derivedName,
    code: meta.code || derivedName.split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 4),
    term: meta.term || '',
    instructor: meta.instructor || '',
    max_total: meta.max_total ?? total,
    cap_total: meta.cap_total ?? true,
    credit_hours: meta.credit_hours ?? null,
    weighted: !!weights,
    drop_lowest: dropLowest,
    drop_highest: dropHighest,
  }
  return { course, items, students, due, header: rows[0].cells.join(',') }
}

// ---------- all files ----------
if (!existsSync(csvDir)) fail(`data/courses/ does not exist (looked in ${csvDir})`)
const files = readdirSync(csvDir).filter(f => /\.csv$/i.test(f)).sort()
if (!files.length) fail('no .csv files in data/courses/. Drop a grade file in there and run this again.')

const courses = [], assessments = [], studentsById = new Map(), enrollments = [], scores = []
const headers = []
files.forEach((file, index) => {
  const { course, items, students, due, header } = readFile_(file)
  const courseId = index + 1
  courses.push({ id: courseId, ...course })
  items.forEach((it, i) => assessments.push({ id: courseId * 1000 + i + 1, course_id: courseId, name: it.name, category: it.category, max_points: it.max_points, is_bonus: it.is_bonus, weight: it.weight ?? null, due_date: due[it.name] ?? null, sort_order: i }))
  for (const s of students) {
    // one record per email across every file: a student in two courses keeps one id
    let stu = studentsById.get(s.email)
    if (!stu) { stu = { id: 'st-' + createHash('sha1').update(s.email).digest('hex').slice(0, 12), email: s.email, full_name: s.full_name }; studentsById.set(s.email, stu) }
    const sid = stu.id
    enrollments.push({ student_id: sid, course_id: courseId, group_name: s.group })
    for (const it of items) if (it.name in s.scores) scores.push({ assessment_id: courseId * 1000 + items.indexOf(it) + 1, student_id: sid, points: s.scores[it.name] })
  }
  headers.push({ file, header })
})

mkdirSync(dirname(outFile), { recursive: true })
const data = { generated: new Date().toISOString(), courses, assessments, students: [...studentsById.values()].sort((a, b) => a.email.localeCompare(b.email)), enrollments, scores }
writeFileSync(outFile, JSON.stringify(data, null, 1) + '\n')

console.log(`\n${courses.length} courses, ${data.students.length} students, ${assessments.length} assessments, ${scores.length} scores`)
for (const c of courses) {
  const n = enrollments.filter(e => e.course_id === c.id).length
  const its = assessments.filter(a => a.course_id === c.id)
  console.log(`  ${String(c.id).padStart(2)}  ${c.code.padEnd(9)} ${c.name}  ·  ${n} students, ${its.length} assessments, out of ${c.max_total}${c.weighted ? ', weighted' : ''}${c.term ? ', ' + c.term : ''}`)
}
console.log('\nheader line of each file:')
for (const h of headers) console.log(`  ${h.file}\n    ${h.header}`)
console.log(`\nwrote ${outFile}`)
