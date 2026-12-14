// The local writer: the only part of this app that changes files.
//
// A file-based dashboard has no database, so an edit has to land in the source files:
// the course's meta file for its name, code and credit hours; the course's CSV for a student;
// data/courses/ itself for a course being added or removed. This runs as part of the Vite dev
// server (`npm run dev`) and is not part of a production build, so a built copy of the app has no
// writer at all and says so instead of pretending to save.
//
// Every write is: back the file up, change it, run the data build, and put the backup back if the
// build rejects the result. The response says what changed, or why nothing did.
import { existsSync, readFileSync, writeFileSync, copyFileSync, unlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const csvDir = join(root, 'data', 'courses')
const dataFile = join(root, 'src', 'data', 'courses.json')

const readData = () => JSON.parse(readFileSync(dataFile, 'utf8'))
const courseById = (data, id) => data.courses.find(c => c.id === Number(id))
const metaPathOf = course => join(csvDir, course.file.replace(/\.csv$/i, '') + '.meta.json')

// ---------- CSV text handling: rows stay exactly as they are ----------
function splitRows(text) {
  const rows = []
  let row = [], cell = '', q = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (c === '\r') { /* handled by \n */ }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}
const csvCell = v => {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}
const csvLine = cells => cells.map(csvCell).join(',')
const eolOf = text => (/\r\n/.test(text) ? '\r\n' : '\n')
const colIndex = (header, ...names) => {
  const low = header.map(h => h.trim().toLowerCase())
  for (const n of names) { const i = low.indexOf(n.toLowerCase()); if (i >= 0) return i }
  return -1
}

// ---------- the build, with rollback ----------
function runBuild() {
  execFileSync(process.execPath, [join(root, 'scripts', 'build-data.mjs')], { cwd: root, stdio: 'pipe' })
}
const buildError = e => String(e.stderr || e.message || e).trim().split('\n').filter(Boolean).pop() || 'the data build rejected the change'
function withRollback(file, change) {
  const existed = existsSync(file)
  const backup = file + '.bak-write'
  if (existed) copyFileSync(file, backup)
  try {
    change()
    runBuild()
  } catch (e) {
    if (existed) copyFileSync(backup, file)
    else { try { unlinkSync(file) } catch { /* it was never there */ } }
    try { runBuild() } catch { /* the file is back to what it was */ }
    if (existed) unlinkSync(backup)
    throw new Error('Nothing was saved: ' + buildError(e).replace(/^Error:\s*/, ''))
  }
  if (existed) unlinkSync(backup)
}

// Change one value in a hand-written meta file and leave the rest of the text exactly as it was:
// a file someone edited by hand should not come back reformatted after one save.
function setJsonField(raw, key, value) {
  const lit = JSON.stringify(value)
  // a value can be a string, a number, or an object written on one line (the item_due map), so the
  // object form is matched too; the rest of the file is left exactly as it was
  const re = new RegExp('("' + key + '"\\s*:\\s*)(\\{[^{}]*\\}|"(?:[^"\\\\]|\\\\.)*"|[^,\\s}]+)')
  if (re.test(raw)) return raw.replace(re, (m, p1) => p1 + lit)
  const indent = (raw.match(/\n(\s+)"/) || [, '  '])[1]
  return raw.replace(/\s*\}\s*$/, ',\n' + indent + '"' + key + '": ' + lit + '\n}\n')
}
function writeMeta(course, patch) {
  const metaPath = metaPathOf(course)
  const had = existsSync(metaPath)
  let raw = had ? readFileSync(metaPath, 'utf8') : JSON.stringify({
    code: course.code, name: course.name, term: course.term, instructor: course.instructor,
    max_total: course.max_total, credit_hours: course.credit_hours ?? null,
  }, null, 1) + '\n'
  for (const [k, v] of Object.entries(patch)) raw = setJsonField(raw, k, v)
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new Error('The course\'s meta file would not be valid JSON after that change, so nothing was saved.') }
  for (const [k, v] of Object.entries(patch)) {
    if (parsed[k] !== v) throw new Error('The ' + k + ' did not go into the meta file, so nothing was saved.')
  }
  withRollback(metaPath, () => { writeFileSync(metaPath, raw) })
}

// ---------- the writes ----------
function saveCreditHours({ courseId, value }) {
  const data = readData()
  const course = courseById(data, courseId)
  if (!course) throw new Error('That course is not in data/courses/.')
  const n = value === null || value === '' ? null : Number(value)
  if (n !== null && !(n > 0 && n <= 12)) throw new Error('Credit hours must be between 0.5 and 12, or empty.')
  writeMeta(course, { credit_hours: n })
  return { message: n === null ? 'Credit hours cleared for ' + course.code + '.' : 'Credit hours set to ' + n + ' for ' + course.code + '.' }
}

// The course a page is talking about: by name when the name matches exactly one course, otherwise by
// the id the page holds. The browser numbers the courses it was given, the data build numbers them by
// file name, so the name is the steadier handle of the two.
function courseFor(data, { courseId, courseName }) {
  const name = String(courseName ?? '').trim().toLowerCase()
  if (name) {
    const byName = data.courses.filter(c => c.name.trim().toLowerCase() === name)
    if (byName.length === 1) return byName[0]
  }
  return courseById(data, courseId)
}

// What the course's meta file says: the due dates this dashboard keeps, and the credit hours. The page
// reads this back so a saved date shows up again after a reload; a built copy has no such route and
// gets nothing, which is why the tile can say the date is not in the file.
function readMeta(query) {
  const data = readData()
  const course = courseFor(data, { courseId: query.courseId, courseName: query.course })
  if (!course) return { item_due: {}, credit_hours: null }
  const metaPath = metaPathOf(course)
  let meta = {}
  if (existsSync(metaPath)) {
    try { meta = JSON.parse(readFileSync(metaPath, 'utf8')) } catch { meta = {} }
  }
  const map = meta.item_due && typeof meta.item_due === 'object' && !Array.isArray(meta.item_due) ? meta.item_due : {}
  const drops = meta.drop_lowest && typeof meta.drop_lowest === 'object' && !Array.isArray(meta.drop_lowest) ? meta.drop_lowest : {}
  const high = meta.drop_highest && typeof meta.drop_highest === 'object' && !Array.isArray(meta.drop_highest) ? meta.drop_highest : {}
  const cats = meta.item_category && typeof meta.item_category === 'object' && !Array.isArray(meta.item_category) ? meta.item_category : {}
  return { item_due: map, item_category: cats, credit_hours: meta.credit_hours ?? null, drop_lowest: drops, drop_highest: high }
}

// One item's due date, in the course's meta file. This is the dashboard's own date: no grade export
// carries one and nothing here talks to D2L, so the page says as much and the file is the record.
function saveItemDue({ courseId, courseName, item, date }) {
  const data = readData()
  const course = courseFor(data, { courseId, courseName })
  if (!course) throw new Error('That course is not in data/courses/.')
  const name = String(item ?? '').trim()
  const found = data.assessments.find(a => a.course_id === Number(courseId) && a.name === name)
  if (!found) throw new Error('That assessment is not in ' + course.code + ' any more, so nothing was saved.')
  const d = date === null || date === undefined || date === '' ? null : String(date).trim()
  if (d !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)))) throw new Error('"' + d + '" is not a date like 2026-04-20, so nothing was saved.')
  const metaPath = metaPathOf(course)
  let raw = existsSync(metaPath) ? readFileSync(metaPath, 'utf8') : JSON.stringify({
    code: course.code, name: course.name, term: course.term, instructor: course.instructor,
    max_total: course.max_total, credit_hours: course.credit_hours ?? null,
  }, null, 1) + '\n'
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new Error('The course\'s meta file is not valid JSON, so nothing was saved.') }
  const map = parsed.item_due && typeof parsed.item_due === 'object' && !Array.isArray(parsed.item_due) ? { ...parsed.item_due } : {}
  if (d === null) delete map[name]
  else map[name] = d
  raw = setJsonField(raw, 'item_due', map)
  let after
  try { after = JSON.parse(raw) } catch { throw new Error('The course\'s meta file would not be valid JSON after that change, so nothing was saved.') }
  const want = JSON.stringify(map), got = JSON.stringify(after.item_due ?? {})
  if (want !== got) throw new Error('The due date did not go into the meta file, so nothing was saved.')
  withRollback(metaPath, () => { writeFileSync(metaPath, raw) })
  return { message: d === null ? 'Due date cleared for ' + name + '.' : name + ' is due ' + d + '.' }
}

// How many of a student's lowest items in one category do not count. Kept per category, in the
// course's meta file, next to the credit hours.
function saveDropLowest({ courseId, courseName, category, count }) {
  const data = readData()
  const course = courseFor(data, { courseId, courseName })
  if (!course) throw new Error('That course is not in data/courses/.')
  const cat = String(category ?? '').trim()
  if (!cat) throw new Error('A category is needed.')
  const items = data.assessments.filter(a => a.course_id === course.id && !a.is_bonus)
  if (!items.some(a => (a.category ?? '') === cat)) throw new Error('No assessment in ' + course.code + ' is in the category "' + cat + '".')
  const n = Math.max(0, Math.min(9, Math.floor(Number(count) || 0)))
  const metaPath = metaPathOf(course)
  let raw = existsSync(metaPath) ? readFileSync(metaPath, 'utf8') : JSON.stringify({
    code: course.code, name: course.name, term: course.term, instructor: course.instructor,
    max_total: course.max_total, credit_hours: course.credit_hours ?? null,
  }, null, 1) + '\n'
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new Error('The course\'s meta file is not valid JSON, so nothing was saved.') }
  const map = parsed.drop_lowest && typeof parsed.drop_lowest === 'object' && !Array.isArray(parsed.drop_lowest) ? { ...parsed.drop_lowest } : {}
  const high = parsed.drop_highest && typeof parsed.drop_highest === 'object' && !Array.isArray(parsed.drop_highest) ? { ...parsed.drop_highest } : {}
  if (n) map[cat] = n
  else delete map[cat]
  delete high[cat]
  raw = setJsonField(raw, 'drop_lowest', map)
  raw = setJsonField(raw, 'drop_highest', high)
  let after
  try { after = JSON.parse(raw) } catch { throw new Error('The course\'s meta file would not be valid JSON after that change, so nothing was saved.') }
  if (JSON.stringify(after.drop_lowest ?? {}) !== JSON.stringify(map)) throw new Error('The drop rule did not go into the meta file, so nothing was saved.')
  withRollback(metaPath, () => { writeFileSync(metaPath, raw) })
  return { message: n ? 'Drop lowest ' + n + ' in ' + cat + ' saved for ' + course.code + '.' : 'Drop rule cleared for ' + cat + ' in ' + course.code + '.' }
}

// Highest only for one category: the category keeps its best item. Exclusive with the number, so
// writing one clears the other in the same file.
function saveDropHighest({ courseId, courseName, category, on }) {
  const data = readData()
  const course = courseFor(data, { courseId, courseName })
  if (!course) throw new Error('That course is not in data/courses/.')
  const cat = String(category ?? '').trim()
  if (!cat) throw new Error('A category is needed.')
  const items = data.assessments.filter(a => a.course_id === course.id && !a.is_bonus)
  if (!items.some(a => (a.category ?? '') === cat)) throw new Error('No assessment in ' + course.code + ' is in the category "' + cat + '".')
  const metaPath = metaPathOf(course)
  let raw = existsSync(metaPath) ? readFileSync(metaPath, 'utf8') : JSON.stringify({
    code: course.code, name: course.name, term: course.term, instructor: course.instructor,
    max_total: course.max_total, credit_hours: course.credit_hours ?? null,
  }, null, 1) + '\n'
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new Error('The course\'s meta file is not valid JSON, so nothing was saved.') }
  const high = parsed.drop_highest && typeof parsed.drop_highest === 'object' && !Array.isArray(parsed.drop_highest) ? { ...parsed.drop_highest } : {}
  const nums = parsed.drop_lowest && typeof parsed.drop_lowest === 'object' && !Array.isArray(parsed.drop_lowest) ? { ...parsed.drop_lowest } : {}
  if (on) high[cat] = true
  else delete high[cat]
  delete nums[cat]
  raw = setJsonField(raw, 'drop_highest', high)
  raw = setJsonField(raw, 'drop_lowest', nums)
  let after
  try { after = JSON.parse(raw) } catch { throw new Error('The course\'s meta file would not be valid JSON after that change, so nothing was saved.') }
  if (JSON.stringify(after.drop_highest ?? {}) !== JSON.stringify(high)) throw new Error('Highest only did not go into the meta file, so nothing was saved.')
  withRollback(metaPath, () => { writeFileSync(metaPath, raw) })
  return { message: on ? cat + ' keeps only its highest item in ' + course.code + '.' : 'Highest only cleared for ' + cat + ' in ' + course.code + '.' }
}

// One item's category, set by hand. Kept by item name in the course's meta file, so re-importing the
// same grade file keeps the teacher's choice, and the teacher's word wins over the file's column.
function saveItemCategory({ courseId, courseName, item, category }) {
  const data = readData()
  const course = courseFor(data, { courseId, courseName })
  if (!course) throw new Error('That course is not in data/courses/.')
  const name = String(item ?? '').trim()
  const found = data.assessments.find(a => a.course_id === course.id && a.name === name)
  if (!found) throw new Error('That assessment is not in ' + course.code + ' any more, so nothing was saved.')
  const cat = String(category ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
  const metaPath = metaPathOf(course)
  let raw = existsSync(metaPath) ? readFileSync(metaPath, 'utf8') : JSON.stringify({
    code: course.code, name: course.name, term: course.term, instructor: course.instructor,
    max_total: course.max_total, credit_hours: course.credit_hours ?? null,
  }, null, 1) + '\n'
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new Error('The course\'s meta file is not valid JSON, so nothing was saved.') }
  const map = parsed.item_category && typeof parsed.item_category === 'object' && !Array.isArray(parsed.item_category) ? { ...parsed.item_category } : {}
  if (cat) map[name] = cat
  else delete map[name]
  raw = setJsonField(raw, 'item_category', map)
  let after
  try { after = JSON.parse(raw) } catch { throw new Error('The course\'s meta file would not be valid JSON after that change, so nothing was saved.') }
  if (JSON.stringify(after.item_category ?? {}) !== JSON.stringify(map)) throw new Error('The category did not go into the meta file, so nothing was saved.')
  withRollback(metaPath, () => { writeFileSync(metaPath, raw) })
  return { message: cat ? name + ' is in ' + cat + '.' : name + ' has no category now.' }
}

function saveCourseName({ courseId, name, code }) {
  const data = readData()
  const course = courseById(data, courseId)
  if (!course) throw new Error('That course is not in data/courses/.')
  const nm = String(name ?? '').trim().replace(/\s+/g, ' ')
  const cd = String(code ?? '').trim()
  if (!nm) throw new Error('The course needs a name.')
  if (nm.length > 90) throw new Error('That name is too long: 90 characters at most.')
  if (!cd) throw new Error('The course needs a short code.')
  if (cd.length > 12) throw new Error('The short code can be at most 12 characters.')
  if (nm === course.name && cd === course.code) throw new Error('Nothing changed.')
  writeMeta(course, { name: nm, code: cd })
  return { message: 'Course renamed to ' + nm + ' (' + cd + ').', name: nm, code: cd }
}

function addStudent({ courseId, name, email, group }) {
  const nm = String(name || '').trim()
  const em = String(email || '').trim()
  if (!nm) throw new Error('A name is needed.')
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error('That email does not look like an email.')
  const data = readData()
  const course = courseById(data, courseId)
  if (!course) throw new Error('That course is not in data/courses/.')
  const path = join(csvDir, course.file)
  const text = readFileSync(path, 'utf8')
  const eol = eolOf(text)
  const rows = splitRows(text)
  const header = rows[0]
  const iFirst = colIndex(header, 'First Name'), iLast = colIndex(header, 'Last Name'), iEmail = colIndex(header, 'Email'), iGroup = colIndex(header, 'Group', 'Project Groups')
  const ident = r => {
    if (iEmail >= 0 && em) return (r[iEmail] || '').trim().toLowerCase() === em.toLowerCase()
    const n = iFirst >= 0 && iLast >= 0 ? [r[iFirst], r[iLast]].filter(Boolean).join(' ') : r[0]
    return String(n || '').trim().toLowerCase() === nm.toLowerCase()
  }
  if (rows.slice(1).some(r => r.length && r.some(c => c !== '') && ident(r))) throw new Error(nm + ' is already on this course list.')
  const cells = new Array(header.length).fill('')
  if (iFirst >= 0 && iLast >= 0) {
    const parts = nm.split(/\s+/)
    cells[iLast] = parts.length > 1 ? parts.pop() : ''
    cells[iFirst] = parts.join(' ')
  } else cells[0] = nm
  if (iEmail >= 0) cells[iEmail] = em
  if (iGroup >= 0 && group) cells[iGroup] = String(group).trim()
  withRollback(path, () => {
    const body = text.replace(/[\r\n]+$/, '')
    writeFileSync(path, body + eol + csvLine(cells) + eol)
  })
  return { message: nm + ' added to ' + course.code + '.' }
}

function removeStudents({ courseId, students }) {
  const ids = Array.isArray(students) ? students.map(String) : []
  if (!ids.length) throw new Error('Tick the students to remove first.')
  const data = readData()
  const course = courseById(data, courseId)
  if (!course) throw new Error('That course is not in data/courses/.')
  const path = join(csvDir, course.file)
  const text = readFileSync(path, 'utf8')
  const eol = eolOf(text)
  const rows = splitRows(text)
  const header = rows[0]
  const iEmail = colIndex(header, 'Email'), iFirst = colIndex(header, 'First Name'), iLast = colIndex(header, 'Last Name')
  const byId = new Map(data.students.map(s => [s.id, s]))
  const wanted = ids.map(id => byId.get(id)).filter(Boolean)
  if (!wanted.length) throw new Error('Those students are not in the data.')
  const names = new Set(wanted.map(s => s.full_name.trim().toLowerCase()))
  const emails = new Set(wanted.map(s => s.email.trim().toLowerCase()).filter(Boolean))
  const keep = [header]
  let removed = 0
  for (const r of rows.slice(1)) {
    if (!r.length || r.every(c => c === '')) { keep.push(r); continue }
    const em = iEmail >= 0 ? (r[iEmail] || '').trim().toLowerCase() : ''
    const nm = (iFirst >= 0 && iLast >= 0 ? [r[iFirst], r[iLast]].filter(Boolean).join(' ') : r[0] || '').trim().toLowerCase()
    const hit = (em && emails.has(em)) || (!em && names.has(nm))
    if (hit) { removed++; continue }
    keep.push(r)
  }
  if (!removed) throw new Error('No matching row was found in ' + course.file + ', so nothing was removed.')
  withRollback(path, () => {
    writeFileSync(path, keep.map(csvLine).join(eol) + eol)
  })
  return { message: removed + (removed === 1 ? ' student' : ' students') + ' removed from ' + course.code + '.' }
}

// Adding courses: several CSVs at once. A file the data build rejects is taken back out and named,
// and the rest of the batch still lands, so one bad file never costs the others.
function addCourses({ files }) {
  const list = Array.isArray(files) ? files : []
  if (!list.length) throw new Error('No file was chosen.')
  const added = [], failed = []
  const taken = new Set(readData().courses.map(c => c.file.toLowerCase()))
  for (const f of list) {
    const name = basename(String(f?.name ?? '').trim())
    const text = String(f?.text ?? '')
    if (!name) { failed.push({ file: '(unnamed file)', error: 'The file has no name.' }); continue }
    if (!/\.csv$/i.test(name)) { failed.push({ file: name, error: 'Only .csv grade files can be added.' }); continue }
    if (!text.trim()) { failed.push({ file: name, error: 'The file is empty.' }); continue }
    if (taken.has(name.toLowerCase()) || existsSync(join(csvDir, name))) { failed.push({ file: name, error: 'A course file with that name is already in data/courses/.' }); continue }
    const path = join(csvDir, name)
    writeFileSync(path, text)
    try {
      runBuild()
      taken.add(name.toLowerCase())
      added.push(name)
    } catch (e) {
      try { unlinkSync(path) } catch { /* already gone */ }
      try { runBuild() } catch { /* back to the previous data */ }
      failed.push({ file: name, error: buildError(e).replace(/^Data build failed:\s*/i, '').replace(/^Error:\s*/, '') })
    }
  }
  try { runBuild() } catch { /* leave the last good data in place */ }
  const parts = []
  if (added.length) parts.push(added.length + (added.length === 1 ? ' course added: ' : ' courses added: ') + added.join(', ') + '.')
  if (failed.length) parts.push(failed.length + (failed.length === 1 ? ' file was not added: ' : ' files were not added: ') + failed.map(f => f.file + ' (' + f.error + ')').join('; ') + '.')
  return { added, failed, message: parts.join(' ') || 'Nothing was added.' }
}

// Removing a course takes its CSV and every sidecar file that belongs to it, so nothing is orphaned.
function removeCourse({ courseId }) {
  const data = readData()
  const course = courseById(data, courseId)
  if (!course) throw new Error('That course is not in data/courses/.')
  if (data.courses.length < 2) throw new Error('This is the only course left, so it cannot be removed.')
  const stem = course.file.replace(/\.csv$/i, '')
  const victims = [course.file, stem + '.meta.json', stem + '.weights.json', course.file + '.bak-write']
    .filter(f => existsSync(join(csvDir, f)))
  const saved = victims.map(f => [f, readFileSync(join(csvDir, f))])
  const putBack = () => { for (const [f, buf] of saved) { try { writeFileSync(join(csvDir, f), buf) } catch { /* best effort */ } } }
  for (const f of victims) { try { unlinkSync(join(csvDir, f)) } catch { /* best effort */ } }
  try {
    runBuild()
  } catch (e) {
    putBack()
    try { runBuild() } catch { /* restored files rebuild */ }
    throw new Error('Nothing was removed: ' + buildError(e).replace(/^Error:\s*/, ''))
  }
  return { message: course.name + ' removed. Deleted ' + victims.length + (victims.length === 1 ? ' file: ' : ' files: ') + victims.join(', ') + '.', deleted: victims }
}

// ---------- the dev-server plugin ----------
export function localWriter() {
  return {
    name: 'local-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api', (req, res, next) => {
        const route = (req.url || '').split('?')[0].replace(/^\//, '')
        const handlers = {
          'credit-hours': saveCreditHours,
          'item-due': saveItemDue,
          'drop-lowest': saveDropLowest,
          'drop-highest': saveDropHighest,
          'item-category': saveItemCategory,
          'course-rename': saveCourseName,
          'enroll': addStudent,
          'unenroll': removeStudents,
          'add-courses': addCourses,
          'remove-course': removeCourse,
        }
        const readers = { 'meta': readMeta }
        const read = readers[route]
        if (read) {
          if (req.method !== 'GET') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'GET only.' })) }
          const q = Object.fromEntries(new URLSearchParams((req.url || '').split('?')[1] || ''))
          res.setHeader('Content-Type', 'application/json')
          try { res.end(JSON.stringify({ ok: true, ...read(q) })) }
          catch (e) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: e.message })) }
          return
        }
        const fn = handlers[route]
        if (!fn) return next()
        if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'POST only.' })) }
        let body = ''
        req.on('data', c => { body += c; if (body.length > 8e6) req.destroy() })
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json')
          try {
            const out = fn(JSON.parse(body || '{}'))
            res.end(JSON.stringify({ ok: true, ...out }))
          } catch (e) {
            res.statusCode = 400
            res.end(JSON.stringify({ ok: false, error: e.message }))
          }
        })
      })
    }
  }
}
