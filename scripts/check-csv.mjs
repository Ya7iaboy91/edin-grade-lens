// Checks the CSV reader against the shapes a grade export comes in, without a browser.
// Run with `npm run check:csv`. It parses the fixture in tests/fixtures and a set of files built
// from it in memory: a header written with the other spellings, no MaxPoints block, an extra
// student column, UTF-16, lone-CR line endings, and a plain two-column sheet.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { parseCourseFile, decodeCsvBytes } from '../src/csv.ts'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = join(here, '..', 'tests', 'fixtures', 'STAT2240_Fall2026_grades_rebuild_REDACTED.csv')

let failures = 0
const check = (label, fn) => {
  try { fn(); console.log('ok   ' + label) }
  catch (e) { failures++; console.log('FAIL ' + label + ' :: ' + e.message) }
}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
}
const throws = (fn, re, what) => {
  try { fn() } catch (e) { if (re.test(e.message)) return; throw new Error(`${what}: wrong error: ${e.message}`) }
  throw new Error(`${what}: it did not fail`)
}

const text = readFileSync(fixture, 'utf8')
const lines = text.split(/\r?\n/).filter(l => l.trim() !== '')
const FILE = 'STAT2240_Fall2026_grades_rebuild_REDACTED.csv'

check('the fixture reads: 17 students, 13 items, out of 100', () => {
  const p = parseCourseFile(FILE, text)
  eq(p.students.length, 17, 'students')
  eq(p.items.length, 13, 'items')
  eq(p.max_total, 100, 'max_total')
  eq(p.items.map(i => i.max_points), [4, 4, 4, 4, 4, 5, 5, 20, 30, 5, 5, 5, 5], 'item maxima')
  eq(p.guessed_max, [], 'no guessed maxima')
  eq(p.skipped_text, [], 'no skipped columns')
  eq(p.students[0].full_name, 'Firstname01 Lastname01', 'first student name')
  eq(p.students[0].scores, { 'Assignment 1': 4, 'Assignment 2': 4, 'Assignment 3': 4, 'Quiz 1': 2.85, 'Quiz 2': 0, Midterm: 3.5 }, 'first student scores')
  eq(p.students[0].scores['Final Exam'], undefined, 'an ungraded item is left out, not read as a zero')
})

check('every student total equals the sum of that row in the file', () => {
  const p = parseCourseFile(FILE, text)
  const head = lines[0].split(',')
  const cols = p.items.map(i => head.indexOf(head.find(h => h.startsWith(i.name) && h.includes('Points Grade'))))
  lines.slice(1).forEach((line, n) => {
    const cells = line.split(',')
    const fromFile = p.items.reduce((t, it, k) => t + (cells[cols[k]] ? Number(cells[cols[k]]) : 0), 0)
    const fromParser = p.items.reduce((t, it) => t + (p.students[n].scores[it.name] ?? 0), 0)
    if (Math.abs(fromFile - fromParser) > 1e-9) throw new Error(`row ${n + 2}: file ${fromFile}, parsed ${fromParser}`)
  })
})

check('the header spellings are one key: OrgDefinedId, org_defined_id, ORG DEFINED ID', () => {
  for (const spelling of ['OrgDefinedId', 'org_defined_id', 'ORG DEFINED ID', 'orgdefinedid']) {
    const t = [lines[0].replace('Org Defined ID', spelling), ...lines.slice(1)].join('\r\n')
    const p = parseCourseFile('x.csv', t)
    eq(p.students.length, 17, spelling + ' students')
    eq(p.max_total, 100, spelling + ' max_total')
  }
})

check('a file with no MaxPoints block is still recognised, and says so', () => {
  const head = lines[0].replace(/ Points Grade <Numeric MaxPoints:[\d.]+(?: Category:[^>]+)?>/g, ' Points Grade')
  const p = parseCourseFile('MATH-1910-LEC01-Winter2026.csv', [head, ...lines.slice(1)].join('\r\n'))
  eq(p.items.length, 13, 'items')
  eq(p.guessed_max.length, 13, 'every maximum is reported as guessed')
})

check('an ID column is never read as an assessment', () => {
  const head = lines[0].replace(/ Points Grade <Numeric MaxPoints:[\d.]+(?: Category:[^>]+)?>/g, ' Points Grade')
  const t = [['Student', head].join(','), ...lines.slice(1).map((l, i) => `Student${i + 1},${l}`)].join('\r\n')
  const p = parseCourseFile('2025SUMMER2-STAT-2240-LEC-1.csv', t)
  eq(p.students.length, 17, 'students')
  eq(p.students[0].full_name, 'Firstname01 Lastname01', 'the name comes from the name columns')
  if (p.items.some(i => /defined/i.test(i.name))) throw new Error('an ID column became an item')
})

check('a text column with an unknown header is skipped, not read as an assessment', () => {
  const t = [lines[0].replace('Username', 'Login Handle'), ...lines.slice(1)].join('\r\n')
  const p = parseCourseFile('x.csv', t)
  eq(p.skipped_text, ['Login Handle'], 'skipped')
  eq(p.items.length, 13, 'items')
})

check('UTF-16 with a BOM reads the same as UTF-8', () => {
  const utf8 = Buffer.from('\ufeff' + text, 'utf8')
  const utf16 = Buffer.from('\ufeff' + text, 'utf16le')
  const asBuf = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  const p = parseCourseFile(FILE, decodeCsvBytes(asBuf(utf16)))
  eq(p.students.length, 17, 'students')
  eq(p.max_total, 100, 'max_total')
  eq(p.students[0].scores, parseCourseFile(FILE, decodeCsvBytes(asBuf(utf8))).students[0].scores, 'scores')
})

check('lone CR line endings read the same as CRLF', () => {
  const p = parseCourseFile(FILE, lines.join('\r'))
  eq(p.students.length, 17, 'students')
  eq(p.max_total, 100, 'max_total')
})

check('a plain two-column sheet still reads', () => {
  const p = parseCourseFile('Plain.csv', 'Name,Project (20),Quiz (10)\nAda Lovelace,18,9\nAlan Turing,20,10\n')
  eq(p.items.map(i => [i.name, i.max_points]), [['Project', 20], ['Quiz', 10]], 'items')
  eq(p.students.map(s => s.full_name), ['Ada Lovelace', 'Alan Turing'], 'students')
  eq(p.max_total, 30, 'max_total')
})

check('adjusted numerator and denominator replace the final course percentage', () => {
  const p = parseCourseFile('Adjusted.csv', 'Name,Email,Quiz (10),Adjusted Numerator,Adjusted Denominator\nAda Lovelace,ada@example.edu,8,90,100\nAlan Turing,turing@example.edu,6,,\n')
  eq(p.students[0].adj, { num: 90, den: 100 }, 'adjusted student')
  eq(p.students[1].adj, { num: null, den: null }, 'missing adjusted values fall back')
})

check('a single final adjusted grade is read as course points or percent', () => {
  const p = parseCourseFile('Adjusted.csv', 'Name,Email,Quiz (10),Final Adjusted Grade\nAda Lovelace,ada@example.edu,8,9\nAlan Turing,turing@example.edu,6,75%\n')
  eq(p.students[0].adj, { num: 9, den: 10 }, 'adjusted points')
  eq(p.students[1].adj, { num: 75, den: 100 }, 'adjusted percent')
})

check('a score above the maximum is refused, and an ID is named as the likely cause', () => {
  const row = lines[1].split(',')
  row[5] = '900000001'          // a student ID dropped into the Participation column
  const t = [lines[0], row.join(','), ...lines.slice(2)].join('\r\n')
  throws(() => parseCourseFile('x.csv', t), /looks like a student ID/, 'a bare number in the first column')
})

check('a truncated row is refused with its line number', () => {
  const t = [lines[0], 'a,b,c', ...lines.slice(2)].join('\r\n')
  throws(() => parseCourseFile('x.csv', t), /line 2 has 3 fields, the header has 20/, 'short row')
})

check('a header with no data rows is refused', () => {
  throws(() => parseCourseFile('x.csv', lines[0] + '\r\n'), /no data rows/, 'header only')
})

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
