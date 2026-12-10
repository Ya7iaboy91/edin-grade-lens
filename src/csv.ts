// Reading a grade file in the browser, the way the several shapes a Brightspace (D2L) export
// comes in are all read: the student block (Org Defined ID / Username / First Name / Last Name /
// Email, in any order and any spelling), then one column per graded item. An item column may carry
// its maximum in the header ("Midterm Points Grade <Numeric MaxPoints:20>"), in brackets
// ("Midterm (20)"), in a sibling "Midterm Max Points" column, or not at all.
//
// A gradebook also writes columns that are not items: the group a student is in, the subtotal
// numerator/denominator pairs, the calculated and adjusted final grade, and the End-of-Line
// Indicator. Those are read and left out, never counted as assessments.
//
// A plain sheet (first column the student, every other column an assessment) still works.

export type Item = { name: string; category: string | null; max_points: number; is_bonus: boolean; sort_order: number }
export type Student = { email: string; name: string | null; group: string | null }
export type Score = { email: string; assessment: string; points: number }
export type Parsed = {
  code: string
  name: string
  term: string | null
  // false when the file name carried no course code, so the code is only a stand-in until the
  // teacher picks the course it belongs to
  code_from_file: boolean
  items: Item[]
  students: Student[]
  scores: Score[]
  ignored: string[]
  skipped: number
  blanks: number
  zeros: number
  weights: boolean
  guessed: string[]
}

// Header names are compared after this: "Org Defined ID", "OrgDefinedId" and "org_defined_id" are
// one key. Case, spaces, underscores and punctuation never matter.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

// Columns that identify a student rather than hold a mark.
const META_KEYS = new Set([
  'orgdefinedid', 'orgid', 'username', 'userid', 'firstname', 'lastname', 'email', 'emailaddress',
  'student', 'studentname', 'studentid', 'name', 'fullname', 'section', 'group', 'role',
  'enrollment', 'id', 'campus', 'program', 'gradelevel', 'status',
])
const isMeta = (h: string) => META_KEYS.has(norm(h))

// Columns the gradebook computes itself, and the End-of-Line marker: read, never counted.
const IGNORED = /^(total|total \(|totals|average|avg|mean|final grade|grade|overall|subtotal|.* subtotal.*|end-of-line indicator)$/i
const IGNORED_NORM = /(^total$|^totals$|^average$|^avg$|^mean$|^grade$|^overall$|^subtotal$|finalcalculatedgrade|finaladjustedgrade|calculatedgrade|adjustedgrade|finalgrade|endofline|endofcline)/
const isIgnored = (h: string) => IGNORED.test(h.trim()) || IGNORED_NORM.test(norm(h))

// A group column ("Project Groups", "Course Project") names the team, never a mark.
const isGroupHeader = (h: string) => /^(group|groups|projectgroups?|projectgroup|courseproject|groupmembership|section)$/.test(norm(h))

const BS_ITEM = /^(.+?) Points Grade <Numeric MaxPoints:([\d.]+)(?: Category:([^>]+))?>$/
const BS_POINTS = /^(.+?)\s+Points Grade\b/i
const PLAIN_MAX = /^(.*?)\s*\((\d+(?:\.\d+)?)\)$/
const EMAIL_RE = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/

const fail = (msg: string): never => { throw new Error(msg) }

// ---------- bytes to text ----------
// D2L exports turn up as UTF-8, UTF-8 with a BOM, and UTF-16 with or without a BOM. Read the bytes
// rather than trusting the browser's UTF-8 guess, which turns a UTF-16 file into one unreadable row.
export function decodeCsvBytes(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
  const utf8 = new TextDecoder('utf-8').decode(b)
  // No BOM but null bytes everywhere: it is UTF-16. Pick the byte order that yields more line breaks.
  if (utf8.indexOf('\u0000') >= 0 && b.length % 2 === 0) {
    const le = new TextDecoder('utf-16le').decode(b)
    const be = new TextDecoder('utf-16be').decode(b)
    const lines = (s: string) => s.split('\n').length
    const best = lines(le) >= lines(be) ? le : be
    if (lines(best) > lines(utf8)) return best
  }
  return utf8
}

// ---------- CSV ----------
// CRLF, CR alone, an optional BOM, and quoted fields containing commas are all handled.
function parseCsv(text: string, file: string) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows: { cells: string[]; line: number }[] = []
  let field = '', row: string[] = [], quoted = false, line = 1
  const endRow = () => { row.push(field); rows.push({ cells: row, line }); row = []; field = ''; line++ }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else { if (ch === '\n') line++; field += ch }
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === ',') { row.push(field); field = ''; continue }
    if (ch === '\r') { if (text[i + 1] === '\n') i++; endRow(); continue }
    if (ch === '\n') { endRow(); continue }
    field += ch
  }
  if (quoted) fail(`${file}: a quoted field is never closed (opened before line ${line})`)
  if (field !== '' || row.length) { row.push(field); rows.push({ cells: row, line }) }
  return rows.filter(r => r.cells.some(c => c.trim() !== ''))
}

function guessCategory(name: string): string | null {
  const n = name.toLowerCase()
  const table: [string, string][] = [['quiz', 'Quizzes'], ['assignment', 'Assignments'], ['midterm', 'Exams'],
    ['final', 'Exams'], ['exam', 'Exams'], ['project', 'Project'], ['participation', 'Participation'],
    ['lab', 'Labs'], ['reflection', 'Class work'], ['attendance', 'Class work']]
  for (const [k, v] of table) if (n.includes(k)) return v
  return null
}

// ---------- the course's name and code, from the file name ----------
// A Brightspace export writes the course into the file name and never into the file itself, so the
// name has to come from there: the file name with the export's own furniture taken off (the
// section code _LEC_01, "GradesExport", the date-and-hash tail). A course code written in the name
// (STAT2240, STAT 2240, AMS-1910) becomes the short code. When the name carries no code at all,
// the letters of the name stand in and code_from_file says it is a stand-in.
const EXPORT_TAIL = /(?:[_\-\s]+(?:LEC|LAB|SEC|SEM|TUT|GRP)[_\-\s]*\d*.*|grades?[_\-\s]*export.*|gradebook.*|grades?[_\-\s]*\d{4}.*)$/i
const CODE_JOINED = /^([A-Za-z]{2,6})-?(\d{2,5}[A-Za-z]?)$/
const CODE_SPLIT = /^[A-Za-z]{2,6}$/
const TERM_WORD = /^(fall|winter|spring|summer)(\d{4})?$/i
const FURNITURE = new Set(['grade', 'grades', 'gradebook', 'export', 'exports', 'report', 'reports', 'marks',
  'brightspace', 'd2l', 'course', 'courses', 'roster', 'csv', 'sheet', 'file', 'copy', 'rebuild',
  'redacted', 'all', 'students'])

export function courseFromFileName(file: string): { name: string; code: string; term: string | null; code_from_file: boolean } {
  const stem = file.replace(/\.csv$/i, '').trim()
  const words = (stem.split(EXPORT_TAIL)[0] || stem).replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  // a leading bare number is an index the name was saved with, never part of a course's name
  if (words.length > 1 && /^\d{1,3}$/.test(words[0])) words.shift()
  let code = ''
  const joined = words.findIndex(w => CODE_JOINED.test(w))
  if (joined >= 0) {
    const m = CODE_JOINED.exec(words[joined])!
    code = `${m[1].toUpperCase()} ${m[2].toUpperCase()}`
    words.splice(joined, 1)
  } else if (words.length > 1 && CODE_SPLIT.test(words[0]) && /^\d{2,5}[A-Za-z]?$/.test(words[1])) {
    code = `${words[0].toUpperCase()} ${words[1].toUpperCase()}`
    words.splice(0, 2)
  }
  let term: string | null = null
  const at = words.findIndex(w => TERM_WORD.test(w))
  if (at >= 0) {
    const m = TERM_WORD.exec(words[at])!
    const year = m[2] ?? (/^\d{4}$/.test(words[at + 1] ?? '') ? words[at + 1] : '')
    term = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + (year ? ' ' + year : '')
    words.splice(at, year && !m[2] ? 2 : 1)
  }
  const kept = words.filter(w => !FURNITURE.has(w.toLowerCase()) && !/^\d{3,}$/.test(w) && !/^[0-9a-f]{6,}$/i.test(w))
  const name = kept.join(' ') || code || stem
  return { name, code: code || name.split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 4), term, code_from_file: code !== '' }
}

// ---------- one file ----------
export function parseGradeFile(file: string, text: string): Parsed {
  const rows = parseCsv(text, file)
  if (rows.length < 2) fail('The file needs a header row and at least one student row.')
  const head = rows[0].cells.map(h => h.trim())
  const keys = head.map(norm)

  // A Brightspace export is recognised by its student block, not by one exact spelling and not by
  // the shape of the item headers: his exports carry "Org Defined ID", the docs say "OrgDefinedId".
  const hasKey = (...k: string[]) => k.every(x => keys.includes(x))
  const isBrightspace = hasKey('orgdefinedid') || hasKey('orgid') || hasKey('username') || hasKey('studentid') ||
    (hasKey('firstname') && hasKey('lastname')) || (hasKey('lastname') && hasKey('firstname'))

  const colOf = (...names: string[]) => { for (const n of names) { const i = keys.indexOf(n); if (i >= 0) return i } return -1 }
  const cFirst = colOf('firstname'), cLast = colOf('lastname')
  const cFull = colOf('studentname', 'fullname', 'student', 'name')
  const cId = colOf('orgdefinedid', 'orgid', 'studentid', 'username')
  const isWeightRow = (cells: string[]) => /^weights?( %)?$/i.test((cells[0] || '').trim())
  const weightRow = rows.find(r => isWeightRow(r.cells))
  const dataRows = rows.slice(1).filter(r => !isWeightRow(r.cells))

  // A column whose cells are words is a student detail (a group, a cohort), never a mark.
  const colIsText = (i: number) => {
    let text = 0
    for (const r of dataRows) {
      const v = (r.cells[i] ?? '').trim()
      if (v === '') continue
      if (Number.isFinite(Number(v))) return false
      text++
    }
    return text > 0
  }
  const colLooksLikeEmail = (i: number) => dataRows.some(r => EMAIL_RE.test((r.cells[i] ?? '').trim()))

  // The student's email: the Email column first, then any column that holds addresses, then a
  // Username or Org Defined ID that is one. Username is a handle ("#atkhattab"), not an address.
  const emailCols = keys.map((k, i) => ({ k, i })).filter(x => x.k === 'email' || x.k === 'emailaddress').map(x => x.i)
  const emailFallback = keys.map((k, i) => i).filter(i => !emailCols.includes(i) && colLooksLikeEmail(i))
  const emailOrder = [...emailCols, ...emailFallback]

  // The group column: the header says so, or the cells read "Group 3".
  let cGroup = colOf('group', 'section')
  if (cGroup < 0) {
    const g = keys.findIndex((k, i) => i > 0 && isGroupHeader(k) && colIsText(i))
    if (g >= 0) cGroup = g
  }

  const ignored: string[] = []
  const items: Item[] = []
  const itemCols: { col: number; item: Item }[] = []
  const guessed: string[] = []
  const seen = new Set<string>()

  if (isBrightspace) {
    // A "Midterm Max Points" column carries the maximum for the item column beside it.
    const maxColOf = (name: string) => {
      const i = keys.indexOf(norm(name) + 'maxpoints')
      return i >= 0 ? i : keys.indexOf(norm(name) + 'max')
    }
    for (let i = 0; i < head.length; i++) {
      const h = head[i]
      if (!h) { ignored.push('(an empty column)'); continue }
      if (i === cGroup || isMeta(h) || isIgnored(h)) { ignored.push(h); continue }
      let name = '', max: number | null = null, category: string | null = null
      const m = BS_ITEM.exec(h)
      const p = BS_POINTS.exec(h)
      if (m) {
        name = m[1].trim(); max = Number(m[2]); category = m[3] ? m[3].trim() : guessCategory(name)
      } else if (p) {
        name = p[1].trim()
        const mi = maxColOf(name)
        const v = mi >= 0 ? Number((rows[1]?.cells[mi] ?? '').trim()) : NaN
        if (Number.isFinite(v) && v > 0) max = v
        category = guessCategory(name)
      } else {
        const b = PLAIN_MAX.exec(h)
        // an unknown header whose cells are words is a detail column, not an assessment
        if (!b && colIsText(i)) { ignored.push(h); continue }
        name = (b ? b[1] : h).trim()
        if (b) max = Number(b[2])
        category = guessCategory(name)
      }
      if (!name) { ignored.push(h); continue }
      if (max === null) {
        const mi = maxColOf(name)
        const v = mi >= 0 ? Number((rows[1]?.cells[mi] ?? '').trim()) : NaN
        if (Number.isFinite(v) && v > 0) max = v
        else { max = 100; guessed.push(name) }
      }
      const key = name.toLowerCase()
      if (seen.has(key)) fail('The file has two columns named "' + name + '". Rename one of them and upload again.')
      seen.add(key)
      const item: Item = { name, category, max_points: max, is_bonus: /bonus|extra credit/i.test(name), sort_order: items.length + 1 }
      items.push(item)
      itemCols.push({ col: i, item })
    }
  } else {
    // plain sheet: the first column is the student, the rest are assessments
    for (let i = 1; i < head.length; i++) {
      const h = head[i]
      if (!h) { ignored.push('(an empty column)'); continue }
      if (i === cGroup || isMeta(h)) { ignored.push(h); continue }
      const m = PLAIN_MAX.exec(h)
      const name = (m ? m[1] : h).trim()
      if (isIgnored(h) || isIgnored(name)) { ignored.push(h); continue }
      if (!name) { ignored.push(h); continue }
      const max = m ? Number(m[2]) : 100
      if (!Number.isFinite(max) || max <= 0) fail('"' + h + '" has a max points value that is not a positive number.')
      const key = name.toLowerCase()
      if (seen.has(key)) fail('The file has two columns named "' + name + '". Rename one of them and upload again.')
      seen.add(key)
      const item: Item = { name, category: guessCategory(name), max_points: max, is_bonus: /bonus|extra credit/i.test(name), sort_order: items.length + 1 }
      items.push(item)
      itemCols.push({ col: i, item })
    }
  }
  if (items.length === 0) throw new Error('No grade columns were found. Every column after the student details should be an item with its full mark, like "Quiz 1 (20)" or "Quiz 1 Points Grade <Numeric MaxPoints:20>".')

  const students: Student[] = []
  const scores: Score[] = []
  const seenEmail = new Set<string>()
  let skipped = 0
  let blanks = 0
  let zeros = 0
  for (const { cells, line } of rows.slice(1)) {
    if (isWeightRow(cells)) continue
    let rawEmail = ''
    for (const i of emailOrder) { const v = (cells[i] ?? '').trim(); if (EMAIL_RE.test(v)) { rawEmail = v; break } }
    const email = rawEmail.toLowerCase()
    if (!EMAIL_RE.test(email)) { skipped++; continue }
    if (seenEmail.has(email)) continue
    seenEmail.add(email)
    const first = cFirst >= 0 ? (cells[cFirst] || '').trim() : ''
    const last = cLast >= 0 ? (cells[cLast] || '').trim() : ''
    const named = cFull >= 0 ? (cells[cFull] || '').trim() : ''
    const full = ([first, last].filter(Boolean).join(' ') || named || (cId >= 0 ? (cells[cId] || '').trim() : '')).trim()
    const group = cGroup >= 0 ? ((cells[cGroup] || '').trim() || null) : null
    students.push({ email, name: full || null, group })
    for (const ic of itemCols) {
      const cell = (cells[ic.col] || '').trim()
      if (cell === '') { blanks++; continue }
      const num = Number(cell.replace(/,/g, ''))
      if (!isFinite(num)) fail('"' + cell + '" in column "' + ic.item.name + '" is not a number (line ' + line + ').')
      if (num === 0) zeros++
      scores.push({ email, assessment: ic.item.name, points: num })
    }
  }
  if (students.length === 0) throw new Error('No student rows with an email address were found. The file needs an Email column.')

  const meta = courseFromFileName(file)
  return {
    code: meta.code, name: meta.name, term: meta.term, code_from_file: meta.code_from_file,
    items, students, scores, ignored, skipped, blanks, zeros,
    weights: !!weightRow, guessed,
  }
}
