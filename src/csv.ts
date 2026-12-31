// Reading a grade file in the browser: the same rules as scripts/build-data.mjs, widened so the
// several shapes a Brightspace (D2L) export comes in are all read the same way.
//
// One file is one course. Two families are understood:
//  1. a Brightspace export: it has the student block (Org Defined ID / Username / First Name /
//     Last Name / Email in any order and any spelling) and one column per graded item. An item
//     column may carry its maximum in the header ("Midterm Points Grade <Numeric MaxPoints:20>"),
//     in brackets ("Midterm (20)"), in a sibling "Midterm Max Points" column, or not at all;
//  2. a plain sheet: the first column is the student, every other column an assessment.
// Anything malformed throws with the file name and line, the way the data build fails.

export type ParsedItem = { col: number; name: string; max_points: number; category: string | null; is_bonus: boolean; weight?: number; cat_weight?: number; guessedCat?: boolean }
export type ParsedStudent = { email: string; full_name: string; group: string | null; scores: Record<string, number>; adj?: { num: number | null; den: number | null } | null }
export type ParsedCourse = {
  file: string
  name: string
  code: string
  term: string
  instructor: string
  max_total: number
  cap_total: boolean
  credit_hours: number | null
  weighted: boolean
  items: ParsedItem[]
  students: ParsedStudent[]
  // items whose maximum was not in the file and had to default to 100
  guessed_max: string[]
  // columns that held names or IDs rather than marks, ignored instead of read as assessments
  skipped_text: string[]
  // the dashboard's own settings, when the file is a dashboard copy
  settings?: DashboardSettings | null
}

// Header names are compared after this: "Org Defined ID", "OrgDefinedId" and "org_defined_id" are
// one key. Case, spaces, underscores and punctuation never matter.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

// Columns that identify a student rather than hold a mark.
const META_KEYS = new Set([
  'orgdefinedid', 'orgid', 'username', 'userid', 'firstname', 'lastname', 'email', 'e-mail',
  'student', 'studentname', 'studentid', 'name', 'fullname', 'section', 'group', 'role',
  'enrollment', 'id', 'campus', 'program', 'gradelevel', 'status',
])
const isMeta = (h: string) => META_KEYS.has(norm(h))

// Columns a gradebook computes itself: read, never counted, the totals are recomputed from the items.
const IGNORED = /^(total|total \(|totals|average|avg|mean|final grade|grade|overall|subtotal|.* subtotal.*|end-of-line indicator)$/i
const IGNORED_NORM = /(^total$|^totals$|^average$|^avg$|^mean$|^grade$|^overall$|^subtotal$|finalcalculatedgrade|finaladjustedgrade|calculatedgrade|adjustedgrade|finalgrade|endofcline|endofline)/
const isIgnored = (h: string) => IGNORED.test(h.trim()) || IGNORED_NORM.test(norm(h))

// A D2L item column carries its settings inside the header's angle brackets, in no fixed order and
// mixed with settings this app does not use: "Quiz 1 Points Grade <Numeric MaxPoints:7.5 Weight:50
// Category:Quizzes CategoryWeight:15>". They are read one at a time instead of matching the whole
// header, so an item that leaves its category out still gives up its maximum and its weight.
const BS_ITEM = /^(.+?)\s+Points Grade\s*<([^>]*)>$/i
const BS_POINTS = /^(.+?)\s+Points Grade\b/i
const PLAIN_MAX = /^(.*?)\s*\((\d+(?:\.\d+)?)\)$/

function readItemAttrs(inside: string) {
  const num = (re: RegExp) => { const m = re.exec(inside); const v = m ? Number(m[1]) : NaN; return Number.isFinite(v) ? v : null }
  const max = num(/MaxPoints\s*:\s*([\d.]+)/i)
  const catWeight = num(/CategoryWeight\s*:\s*([\d.]+)/i)
  // the category name runs to the next setting or the end, and may hold spaces ("Final Exam")
  const catM = /(?:^|\s)Category\s*:\s*(.+?)(?=\s+(?:CategoryWeight|Weight|MaxPoints)\s*:|$)/i.exec(inside)
  const weightM = /(?:^|\s)Weight\s*:\s*([\d.]+)/i.exec(inside.replace(/CategoryWeight\s*:\s*[\d.]+/ig, ' '))
  const weight = weightM ? Number(weightM[1]) : NaN
  return { max, weight: Number.isFinite(weight) ? weight : null, catWeight, category: catM ? catM[1].trim() : '' }
}

// Two names are the same category when they read the same once case and punctuation are gone, or
// when one is the other with a plural on the end: "Quiz 3" fits "Quizzes", "Assignment" fits
// "Assignments", "Midterm Exam" fits "Midterm".
const catKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
function categoryMatch(name: string, category: string): number {
  const cat = catKey(category)
  if (!cat) return 0
  const whole = catKey(name)
  if (whole && whole === cat) return 1000 + cat.length
  const first = catKey((name.match(/[A-Za-z0-9]+/) ?? [''])[0])
  if (!first) return 0
  const tail = cat.startsWith(first) ? cat.slice(first.length) : first.startsWith(cat) ? first.slice(cat.length) : null
  return tail !== null && tail.length <= 3 ? cat.length : 0
}

// D2L's weights describe a shape, not a total. A category's CategoryWeight says how much of the
// course it is worth and its items split that between them by their own Weight, but an export can
// leave a category out or write weights that add up to more than 100. The course has to add up to
// exactly 100 either way, so the category weights are rescaled to 100 - a bonus item stays outside
// them, on top - and every item takes its share of its own category.
function applyCategoryWeights(items: ParsedItem[]): boolean {
  if (!items.some(it => it.cat_weight !== undefined || it.weight !== undefined)) return false
  const cats = new Map<string, { weight: number; items: ParsedItem[] }>()
  for (const it of items) {
    if (it.is_bonus || !it.category) continue
    const k = catKey(it.category)
    const c = cats.get(k) ?? { weight: 0, items: [] }
    c.items.push(it)
    if (it.cat_weight !== undefined && it.cat_weight > c.weight) c.weight = it.cat_weight
    cats.set(k, c)
  }
  for (const c of cats.values()) {
    if (c.weight > 0) continue
    // a category the file gave no weight of its own is worth what its items say, or what they are out of
    const byItem = c.items.reduce((t, it) => t + (it.weight ?? 0), 0)
    c.weight = byItem > 0 ? byItem : c.items.reduce((t, it) => t + it.max_points, 0)
  }
  const total = [...cats.values()].reduce((t, c) => t + c.weight, 0)
  if (!(total > 0)) return false
  for (const c of cats.values()) {
    c.weight = 100 * c.weight / total
    const everyWeighed = c.items.every(it => it.weight !== undefined)
    const sumW = c.items.reduce((t, it) => t + (it.weight ?? 0), 0)
    for (const it of c.items) {
      it.weight = c.items.length === 1 ? c.weight
        : everyWeighed && sumW > 0 ? c.weight * (it.weight as number) / sumW
        : c.weight / c.items.length
    }
  }
  return true
}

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
    if (ch === '\r') { if (text[i + 1] === '\n') i++; endRow(); continue }   // CRLF and a lone CR both end a row
    if (ch === '\n') { endRow(); continue }
    field += ch
  }
  if (quoted) fail(`${file}: a quoted field is never closed (opened before line ${line})`)
  if (field !== '' || row.length) { row.push(field); rows.push({ cells: row, line }) }
  return rows.filter(r => r.cells.some(c => c.trim() !== ''))
}

// The course name a grade file produces: the parser and the add flow both use this, so a term set
// while adding is stored against the same name the course will carry.
export function courseNameFromFile(file: string): string {
  let s = file.replace(/\.csv$/i, '')
  // the course's own name, not the export's file name: drop the term ("Fall2026", "Fall 2026"), the
  // export's word ("GradesExport", "Grades"), and the stamp it puts at the end ("2026 12 13 12 34",
  // "2026-12-13", with D2L's trailing hash), then tidy the separators
  s = s.replace(/(fall|winter|spring|summer)[\s_.-]*\d{4}(?![0-9a-z])/ig, ' ')
  s = s.replace(/(grades?[\s_.-]*export|grades?)(?![0-9a-z])/ig, ' ')
  s = s.replace(/[\s_-]*\d{4}([\s_-]\d{1,2}){2,5}([\s_-][0-9a-f]{6,})?\s*$/i, ' ')
  s = s.replace(/[\s_-]*\d{4}-\d{2}-\d{2}([T\s_]\d{2}[-:]\d{2}([-:]\d{2})?)?\s*$/i, ' ')
  s = s.replace(/[_-]+/g, ' ')
  s = s.replace(/\b(lec|lab|sec|tut)\s*(\d)/ig, '$1 $2')
  s = s.replace(/\s+/g, ' ').trim()
  s = s.replace(/^[\s.,:-]+|[\s.,:-]+$/g, '').trim()
  return s || file.replace(/\.csv$/i, '').trim()
}

// The term lives in the file name, exactly as the dashboard build reads it: a season word, with the
// year either joined to it ("Fall2026") or the next word ("Fall 2026"). No term word, no term.
const TERM_WORD = /^(fall|winter|spring|summer)(\d{4})?$/i
function termFromFileName(stem: string): string {
  const words = stem.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const at = words.findIndex(w => TERM_WORD.test(w))
  if (at < 0) return ''
  const m = TERM_WORD.exec(words[at])!
  const year = m[2] ?? (/^\d{4}$/.test(words[at + 1] ?? '') ? words[at + 1] : '')
  return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + (year ? ' ' + year : '')
}

function guessCategory(name: string): string | null {
  const n = name.toLowerCase()
  for (const [k, v] of [['quiz', 'Quizzes'], ['assignment', 'Assignments'], ['midterm', 'Exams'], ['final', 'Exams'], ['exam', 'Exams'], ['project', 'Project'], ['participation', 'Participation'], ['lab', 'Labs'], ['reflection', 'Class work'], ['attendance', 'Class work']] as [string, string][]) if (n.includes(k)) return v
  return null
}

// ---------- the dashboard's own settings block ----------
// A copy exported from the dashboard keeps D2L's file exactly as it was and appends a block after the
// last grade row, between two separator lines, every line starting with # so nothing in it can be read
// as a grade. This reads that block back and takes it out of the text before the rows are parsed.
export type DashboardSettings = {
  course?: { name?: string; code?: string; term?: string; credit_hours?: number | null }
  item_category?: Record<string, string>
  drop_lowest?: Record<string, number>
  drop_highest?: Record<string, boolean>
  item_due?: Record<string, string>
}
const BLOCK_START = '# ===== DASHBOARD SETTINGS'
const BLOCK_END = '# ===== END DASHBOARD SETTINGS'
export function splitSettingsBlock(text: string): { text: string; settings: DashboardSettings | null; block: string[] } {
  const at = text.indexOf(BLOCK_START)
  if (at < 0) return { text, settings: null, block: [] }
  const endAt = text.indexOf(BLOCK_END, at)
  const block = text.slice(at, endAt < 0 ? undefined : endAt)
  // the lines as they were written, separators included, so a merge can put them back untouched
  const blockLines = text.slice(at, endAt < 0 ? text.length : endAt + BLOCK_END.length).split(/\r?\n/).filter(l => l.trim() !== '')
  const clean = text.slice(0, at).replace(/[\r\n]+$/, '') + (text.includes('\r\n') ? '\r\n' : '\n')
  const settings: DashboardSettings = {}
  for (const line of block.split(/\r?\n/)) {
    const m = /^#\s*(course|item_category|drop_lowest|drop_highest|item_due)\s*:\s*(.+)$/.exec(line.trim())
    if (!m) continue
    try {
      const value = JSON.parse(m[2])
      if (m[1] === 'course') settings.course = value
      else settings[m[1] as 'item_category' | 'drop_lowest' | 'drop_highest' | 'item_due'] = value
    } catch { /* a line that will not parse is ignored rather than failing the import */ }
  }
  return { text: clean, settings, block: blockLines }
}

// ---------- one file ----------
export function parseCourseFile(file: string, rawText: string): ParsedCourse {
  // a dashboard copy carries its settings after the grades: take them out before the rows are read
  const split = splitSettingsBlock(rawText)
  const text = split.text
  const rows = parseCsv(text, file)
  if (rows.length < 2) {
    fail(`${file}: no data rows (a course needs a header and at least one student). If the file came from a spreadsheet, save it again as CSV UTF-8.`)
  }
  const head = rows[0].cells.map(h => h.trim())
  const keys = head.map(norm)

  // A Brightspace export is recognised by its student block, not by one exact spelling and not by
  // the shape of the item headers: his exports carry "Org Defined ID", the docs say "OrgDefinedId".
  const hasKey = (...k: string[]) => k.every(x => keys.includes(x))
  const isBrightspace = hasKey('orgdefinedid') || hasKey('orgid') || hasKey('username') || hasKey('studentid') ||
    (hasKey('firstname') && hasKey('lastname')) || (hasKey('lastname') && hasKey('firstname'))

  // Where the student's own fields live.
  const colOf = (...names: string[]) => { for (const n of names) { const i = keys.indexOf(n); if (i >= 0) return i } return -1 }
  const cFirst = colOf('firstname'), cLast = colOf('lastname'), cEmail = colOf('email')
  const cFull = colOf('studentname', 'fullname', 'student', 'name'), cId = colOf('orgdefinedid', 'orgid', 'studentid', 'username')
  // The gradebook's own adjusted final grade. These two columns are never items - isIgnored() already
  // drops them - but they are the grade the doctor corrected, so they are read per student.
  const cAdjNum = head.findIndex(h => { const n = norm(h); return n.includes('adjusted') && n.includes('numerator') })
  const cAdjDen = head.findIndex(h => { const n = norm(h); return n.includes('adjusted') && n.includes('denominator') })
  const cAdjSingle = cAdjNum >= 0 || cAdjDen >= 0 ? -1
    : head.findIndex(h => { const n = norm(h); return n.includes('adjusted') && (n.includes('grade') || n.includes('percent')) })
  // the group column: "Group", "Section", or the Brightspace name "Project Groups"
  const cGroup = colOf('group', 'projectgroups', 'groupname', 'section')

  // A "Midterm Max Points" column carries the maximum for the item column beside it.
  const maxColOf = (name: string) => {
    const want = norm(name) + 'maxpoints'
    const i = keys.indexOf(want)
    if (i >= 0) return i
    const j = keys.indexOf(norm(name) + 'max')
    return j
  }

  const items: ParsedItem[] = []
  const guessed: string[] = []
  const skipped: string[] = []
  let firstDataRow = 1
  // weights: a row whose first cell is "Weight"
  const weightRow = rows.find(r => /^weights?( %)?$/i.test((r.cells[0] || '').trim()))
  let derivedWeights = false

  if (isBrightspace) {
    // A column of names or IDs is never an assessment, even when its header is one we do not know.
    const dataRows = rows.slice(1).filter(r => !/^weights?( %)?$/i.test((r.cells[0] || '').trim()))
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
    for (let i = 0; i < head.length; i++) {
      const h = head[i]
      if (!h) continue
      if (isMeta(h)) continue
      if (i === cAdjNum || i === cAdjDen || i === cAdjSingle) continue
      if (isIgnored(h)) continue
      let name = '', max: number | null = null, category: string | null = null
      let catWeight: number | null = null, itemWeight: number | null = null
      const m = BS_ITEM.exec(h)
      if (m) {
        name = m[1].trim()
        const a = readItemAttrs(m[2])
        max = a.max
        category = a.category || null
        catWeight = a.catWeight
        itemWeight = a.weight
      } else {
        const p = BS_POINTS.exec(h)
        if (p) {
          // "... Points Grade" with the maximum written somewhere else, or nowhere
          name = p[1].trim()
          const mi = maxColOf(name)
          if (mi >= 0 && Number.isFinite(Number((rows[1]?.cells[mi] ?? '').trim()))) max = Number((rows[1].cells[mi] || '').trim())
        } else {
          const b = PLAIN_MAX.exec(h)
          if (!b && colIsText(i)) { skipped.push(h); continue }
          name = (b ? b[1] : h).trim()
          if (b) max = Number(b[2])
        }
      }
      if (!name) continue
      if (max === null) {
        const mi = maxColOf(name)
        const v = mi >= 0 ? Number((rows[1]?.cells[mi] ?? '').trim()) : NaN
        max = Number.isFinite(v) && v > 0 ? v : 100
        if (!(Number.isFinite(v) && v > 0)) guessed.push(name)
      }
      if (!Number.isFinite(max) || max <= 0) fail(`${file}: item "${name}" has max points "${max}", which is not a positive number`)
      items.push({ col: i, name, max_points: max, category, is_bonus: /bonus/i.test(name), weight: itemWeight ?? undefined, cat_weight: catWeight ?? undefined, guessedCat: false })
    }
    // An export is not always clean: an item can carry a weight and no category at all. Rather than
    // refuse the file or leave the item outside every category, file it where the file itself says it
    // belongs - under a category of this same file whose name fits the item ("Assignment" under
    // "Assignments", "Quiz 3" under "Quizzes"), and failing that under a category of its own named
    // after the item, carrying the item's weight. A bonus item is never filed: it sits on top of the
    // 100, not inside it.
    const declared = new Map<string, string>()
    for (const it of items) if (it.category && !it.is_bonus && !declared.has(catKey(it.category))) declared.set(catKey(it.category), it.category)
    for (const it of items) {
      if (it.is_bonus) { it.category = null; continue }
      if (it.category) continue
      let best: { name: string; score: number } | null = null
      for (const c of declared.values()) {
        const score = categoryMatch(it.name, c)
        if (score > 0 && (!best || score > best.score)) best = { name: c, score }
      }
      it.category = best ? best.name : (guessCategory(it.name) ?? it.name)
    }
    // a bonus item sits on top of the 100, so it never carries a weight inside it
    for (const it of items) if (it.is_bonus) it.weight = undefined
    // the file's own category weights, rescaled to 100; a Weight row, if the file has one, wins
    if (!weightRow) derivedWeights = applyCategoryWeights(items)
    if (!items.length) fail(`${file}: no graded item columns were found after the student columns (${head.filter(h => !isMeta(h)).join(', ') || 'none'})`)
  } else {
    // plain sheet: first column is the student, the rest are assessments
    for (let i = 1; i < head.length; i++) {
      const h = head[i]
      if (!h) fail(`${file}: column ${i + 1} has no header`)
      if (isMeta(h)) continue
      if (i === cAdjNum || i === cAdjDen || i === cAdjSingle) continue
      const m = PLAIN_MAX.exec(h)
      const name = (m ? m[1] : h).trim()
      if (isIgnored(name) || isIgnored(h)) continue
      const max = m ? Number(m[2]) : 100
      if (!Number.isFinite(max) || max <= 0) fail(`${file}: assessment "${h}" has a max points value of "${m ? m[2] : ''}", which is not a positive number`)
      if (!name) fail(`${file}: column ${i + 1} has a max but no name ("${h}")`)
      items.push({ col: i, name, max_points: max, category: guessCategory(name), is_bonus: /bonus|extra credit/i.test(name) })
    }
    if (!items.length) fail(`${file}: no assessment columns after the student column`)
    firstDataRow = 1
  }

  // duplicate assessment names in one file
  const seenName = new Map<string, number>()
  for (const it of items) {
    const k = it.name.toLowerCase()
    if (seenName.has(k)) fail(`${file}: the assessment "${it.name}" appears twice (columns ${seenName.get(k)! + 1} and ${it.col + 1}). Rename one of them.`)
    seenName.set(k, it.col)
  }

  // A Weight row says how much each item is worth. Whatever it adds up to, the course is rescaled to
  // 100 rather than refused: the file's own total is not something the app has to trust.
  let weights: Record<string, number> | null = null
  if (weightRow) {
    weights = {}
    for (const it of items) {
      const raw = (weightRow.cells[it.col] || '').trim()
      const v = raw === '' ? 0 : Number(raw)
      if (!Number.isFinite(v) || v < 0) fail(`${file}: the Weight row has "${raw}" for "${it.name}", which is not a number of 0 or more`)
      weights[it.name] = v
    }
    const totalW = Object.values(weights).reduce((t, v) => t + v, 0)
    if (totalW > 0) for (const it of items) it.weight = 100 * weights[it.name] / totalW
  }

  // who a row belongs to
  const idOf = (cells: string[]): { email: string; name: string; group: string | null } => {
    const group = cGroup >= 0 ? ((cells[cGroup] || '').trim() || null) : null
    if (isBrightspace) {
      const first = cFirst >= 0 ? (cells[cFirst] || '').trim() : ''
      const last = cLast >= 0 ? (cells[cLast] || '').trim() : ''
      const full = cFull >= 0 ? (cells[cFull] || '').trim() : ''
      const name = [first, last].filter(Boolean).join(' ').trim() || full || (cId >= 0 ? (cells[cId] || '').trim() : '')
      const email = cEmail >= 0 ? (cells[cEmail] || '').trim().toLowerCase() : ''
      return { email, name, group }
    }
    const id = (cells[0] || '').trim()
    if (!id) fail(`${file}: a row has an empty student column`)
    return { email: cEmail >= 0 ? (cells[cEmail] || '').trim().toLowerCase() : '', name: id, group }
  }

  // students and scores
  const students: ParsedStudent[] = []
  const seenEmail = new Map<string, number>()
  const adjustedDenominator = items.filter(i => !i.is_bonus).reduce((t, i) => t + i.max_points, 0)
  rows.slice(firstDataRow).forEach(({ cells, line }) => {
    if (cells[0] === undefined) return
    if (weightRow && cells === weightRow.cells) return
    if (cells.length !== head.length) fail(`${file}: line ${line} has ${cells.length} fields, the header has ${head.length}. The file is truncated or has a stray comma.`)
    const id = idOf(cells)
    // An export can lose its identity columns and keep the marks. The row is still a student, so it
    // is numbered rather than refused: the course imports and the marks stay readable.
    if (!id.name) id.name = `Student ${students.length + 1}`
    const email = id.email || id.name.toLowerCase().replace(/[^a-z0-9]+/g, '.') + '@example.test'
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(`${file}: line ${line} has "${id.email}", which is not an email address`)
    if (seenEmail.has(email)) fail(`${file}: ${email} appears twice (lines ${seenEmail.get(email)} and ${line})`)
    seenEmail.set(email, line)
    const scores: Record<string, number> = {}
    for (const it of items) {
      const raw = (cells[it.col] || '').trim()
      if (raw === '') continue                                   // blank = no score, not a zero
      const v = Number(raw)
      if (!Number.isFinite(v)) fail(`${file}: line ${line}, "${it.name}" has "${raw}", which is not a number`)
      if (v < 0) fail(`${file}: line ${line}, "${it.name}" is ${v}; a score cannot be negative`)
      if (v > it.max_points) {
        const looksLikeId = /^\d{6,}$/.test(raw)
        fail(`${file}: line ${line}, "${it.name}" is ${v} but the assessment is out of ${it.max_points}.` +
          (looksLikeId ? ` That value looks like a student ID, so the column "${it.name}" is probably a student detail this file's export did not label as one.` : ''))
      }
      scores[it.name] = v
    }
    const adjNumRaw = cAdjNum >= 0 ? (cells[cAdjNum] || '').trim().replace('%', '') : ''
    const adjDenRaw = cAdjDen >= 0 ? (cells[cAdjDen] || '').trim().replace('%', '') : ''
    let adjNum = adjNumRaw === '' ? NaN : Number(adjNumRaw)
    let adjDen = adjDenRaw === '' ? NaN : Number(adjDenRaw)
    if (cAdjNum < 0 && cAdjDen < 0 && cAdjSingle >= 0) {
      const raw = (cells[cAdjSingle] || '').trim()
      adjNum = raw === '' ? NaN : Number(raw.replace('%', ''))
      adjDen = raw.includes('%') ? 100 : adjustedDenominator
    }
    students.push({
      email, full_name: id.name, group: id.group, scores,
      adj: { num: Number.isFinite(adjNum) ? adjNum : null, den: Number.isFinite(adjDen) ? adjDen : null },
    })
  })
  if (!students.length) fail(`${file}: no students`)

  const total = items.filter(i => !i.is_bonus).reduce((t, i) => t + i.max_points, 0)
  if (total <= 0) fail(`${file}: the assessments add up to 0 points`)

  // course metadata from the file name, the same way the data build derives it
  const stem = file.replace(/\.csv$/i, '')
  const derivedName = courseNameFromFile(file)
  return {
    file,
    name: derivedName,
    // the short code is the initials of the name's words: a section marker ("LEC") or a bare number
    // ("01") is not a word of the course's name, so neither becomes a letter of the code
    code: derivedName.split(/\s+/).filter(w => w && !/^(lec|lab|sec|tut)$/i.test(w) && !/^\d+$/.test(w))
      .map(w => w[0]).join('').toUpperCase().slice(0, 4) || derivedName.split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 4),
    term: termFromFileName(stem),
    instructor: '',
    max_total: total,
    cap_total: true,
    credit_hours: null,
    weighted: !!weights || derivedWeights,
    items,
    students,
    guessed_max: guessed,
    skipped_text: skipped,
    settings: split.settings,
  }
}

// ---------- merging a new upload into a course that is already here ----------
// Three ways to take a second file for a course the dashboard already holds, worded the same way as
// the student dashboard: merge keeps everything and writes what the file carries, replace clears the
// grades first, and sync also drops the items the file no longer has. The merge is done on the table
// itself - the columns and rows of the two files - so the course keeps the exact format of the file it
// came from and only the cells the new file speaks about change.
export type MergeMode = 'merge' | 'replace' | 'sync'
// tail = the dashboard settings block the file carried, kept verbatim: it is not a gradebook row and
// must not be read as one, or the JSON inside it loses its quotes on the way back out.
export type CsvTable = { head: string[]; meta: string[] | null; rows: { id: string; cells: string[] }[]; tail?: string[] }

const EMAIL_HEAD = new Set(['email', 'e-mail', 'mail'])

export function readTable(text: string): CsvTable {
  const split = splitSettingsBlock(text)
  const rows = parseCsv(split.text, 'the file').map(r => r.cells)
  const head = (rows[0] ?? []).map(h => h.trim())
  let meta: string[] | null = null
  let body = rows.slice(1)
  // a Brightspace export carries the item maximums on the row under the header: numbers, not students
  if (body.length && body[0]) {
    const numbers = body[0].filter((c, i) => i > 0 && c.trim() !== '' && Number.isFinite(Number(c.trim()))).length
    const names = body[0].filter(c => /[a-z@]/i.test(c)).length
    if (numbers >= 2 && names === 0) { meta = body[0]; body = body.slice(1) }
  }
  const at = head.findIndex(h => EMAIL_HEAD.has(h.toLowerCase().trim()))
  const idOf = (cells: string[]) => {
    if (at >= 0 && (cells[at] ?? '').trim()) return cells[at].trim().toLowerCase()
    return cells.slice(0, 4).map(c => c.trim().toLowerCase()).join('|')
  }
  return { head, meta, rows: body.map(cells => ({ id: idOf(cells), cells })), tail: split.block }
}

const quote = (v: string) => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v
const toCsv = (lines: string[][], eol: string) => lines.map(l => l.map(quote).join(',')).join(eol) + eol

export type MergeResult = {
  text: string
  addedColumns: string[]
  removedColumns: string[]
  newStudents: number
  gradesSet: number
}

// base = the course as it stands, add = the file just chosen
export function mergeTable(base: CsvTable, add: CsvTable, mode: MergeMode, eol: string): MergeResult {
  const addAt = new Map(add.head.map((h, i) => [h, i]))
  const baseAt = new Map(base.head.map((h, i) => [h, i]))
  const addOnly = add.head.filter(h => !baseAt.has(h))
  // sync drops the columns the file no longer carries; the student columns always stay
  const keep = (h: string) => mode !== 'sync' || addAt.has(h) || isMeta(h)
  const head = [...base.head.filter(keep), ...addOnly]
  const gradeCols = head.filter(h => !isMeta(h) && !isIgnored(h) && addAt.has(h))

  const metaOut = head.map(h => {
    const b = baseAt.has(h) ? (base.meta?.[baseAt.get(h)!] ?? '') : ''
    const a = addAt.has(h) ? (add.meta?.[addAt.get(h)!] ?? '') : ''
    return b !== '' ? b : a
  })

  const addById = new Map(add.rows.map(r => [r.id, r]))
  const seen = new Set<string>()
  const rows: string[][] = []
  let gradesSet = 0
  for (const r of base.rows) {
    const cells = head.map(h => {
      const bi = baseAt.get(h)
      return bi === undefined ? '' : (r.cells[bi] ?? '')
    })
    // replace clears the grades this course holds before the file is written, so a student the file
    // does not carry is left in the course with no grades rather than keeping the old ones
    if (mode === 'replace') head.forEach((h, i) => { if (gradeCols.includes(h)) cells[i] = '' })
    const a = addById.get(r.id)
    if (a) {
      seen.add(r.id)
      head.forEach((h, i) => {
        const ai = addAt.get(h)
        if (ai === undefined) return
        const v = (a.cells[ai] ?? '').trim()
        if (mode === 'replace' && gradeCols.includes(h)) { cells[i] = v; if (v !== '') gradesSet++; return }
        if (v !== '') { if (gradeCols.includes(h) && (r.cells[baseAt.get(h)!] ?? '').trim() !== v) gradesSet++; cells[i] = v }
      })
    }
    rows.push(cells)
  }
  let newStudents = 0
  for (const a of add.rows) {
    if (seen.has(a.id)) continue
    newStudents++
    rows.push(head.map(h => {
      const ai = addAt.get(h)
      const v = ai === undefined ? '' : (a.cells[ai] ?? '')
      if (v.trim() !== '' && gradeCols.includes(h)) gradesSet++
      return v
    }))
  }
  const removedColumns = base.head.filter(h => !keep(h))
  const lines = [head, ...(metaOut.some(v => v.trim() !== '') ? [metaOut] : []), ...rows]
  // the settings block is written back byte for byte. The file just chosen wins when it carries one,
  // because it is the newer word on the course; otherwise the course keeps the block it had.
  const tail = add.tail?.length ? add.tail : (base.tail ?? [])
  const body = toCsv(lines, eol)
  return { text: tail.length ? body + tail.join(eol) + eol : body, addedColumns: addOnly, removedColumns, newStudents, gradesSet }
}
