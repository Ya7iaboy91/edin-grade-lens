// Sample build only. Vite aliases './supa' to this file when VITE_SAMPLE=1, so this bundle
// imports no database client, no project URL, no key, and contains no sign-in code. The data
// comes from fake.ts. Everything below is inert: it returns empty values or throws, and it
// never touches the network. Used for the design-review copy of the app.

export type LockState = { locked: boolean; minutes: number; fails: number }
export type Staff = { email: string; name: string | null; role: 'instructor' | 'ta'; code: string | null; signed_up: boolean; courses: number[] }
export type StudentCode = { email: string; name: string | null; code: string; signed_up: boolean }
export type EnrollRow = { email: string; name: string | null; status: 'new' | 'added' | 'already' | 'invalid' | 'duplicate' | 'staff'; code: string | null; signed_up: boolean }
export type CourseCode = { email: string; name: string | null; code: string | null; signed_up: boolean }
export type Found = { id: string; name: string | null; email: string }
export type Profile = { id: string; name: string | null; email: string; signed_up: boolean; code: string | null; courses: import('./types').CourseView[] }
export type Prof = { uid: string; name: string; photo: string | null }
export type CourseCounts = { students: number; items: number; scores: number; graded: number }
export type ImportItem = { name: string; category: string | null; max_points: number; is_bonus: boolean; sort_order: number }
export type ImportStudent = { email: string; name: string | null; group: string | null }
export type ImportScore = { email: string; assessment: string; points: number }
export type ImportPayload = {
  course: { code: string; name: string; term: string | null; max_total: number }
  mode: 'merge' | 'replace'
  assessments: ImportItem[]
  students: ImportStudent[]
  scores: ImportScore[]
}
export type ImportResult = {
  course_id: number; code: string; name: string; created: boolean; mode: string
  students_new: number; students_seen: number; enrolled_new: number
  items_new: number; items_updated: number; scores_set: number; scores_cleared: number
}
export type ImportSnapshot = {
  id: string; at: string; by: string | null; mode: string; label: string | null
  counts: { items?: number; grades?: number; students?: number } | null
  restored_at: string | null
}
export type ChangeLogEntry = { at: string; by: string | null; action: 'remove_item' | 'grade_change' | 'import' | 'restore' | string; detail: Record<string, unknown> }
export type LoggedImport = ImportPayload & { file?: string; remove_item_ids?: number[]; log_mode?: 'merge' | 'replace' | 'sync' }
export type LoggedImportResult = ImportResult & {
  snapshot: string | null; grades_changed: number; grades_added: number; grades_cleared: number
}

import { fakeApi } from './fake'
import * as db from './localdb'
const OFF = () => Promise.reject(new Error('The sample build has no database.'))
// A stand-in for the client: any property is a function that throws, so a stray call fails loudly
// instead of reaching anything.
export const sb: any = new Proxy({}, { get: () => () => { throw new Error('The sample build has no database.') } })
export const realApi: any = fakeApi

export const lockMessage = (minutes: number) =>
  `Too many wrong passwords. Sign-in is locked for ${minutes} more minute${minutes === 1 ? '' : 's'}.`

export async function currentRole(): Promise<import('./types').Role | null> { return null }
export async function myRole(): Promise<'instructor' | 'ta' | 'student' | null> { return null }
export function logLogin() {}
export function logVisit(_course: number) {}
export async function changePassword(_newPassword: string) { throw new Error('The sample build has no accounts.') }
export async function sendResetEmail(_email: string) { throw new Error('The sample build has no accounts.') }
export async function teacherResetStudent(_studentId: string) { throw new Error('The sample build has no accounts.') }
export async function teacherLockState(_studentId: string): Promise<LockState> { return { locked: false, minutes: 0, fails: 0 } }
export async function teacherUnlock(_studentId: string) {}
export async function teacherNewCode(_studentId: string): Promise<string> { return '' }
export const staffList = () => Promise.resolve([] as Staff[])
export const staffSave = (_email: string, _name: string, _courses: number[]) => Promise.resolve('')
export const staffNewCode = (_email: string) => Promise.resolve('')
export const staffReset = (_email: string) => Promise.resolve()
export const staffRemove = (_email: string) => Promise.resolve()
export const studentCodes = () => Promise.resolve([] as StudentCode[])
export async function removeFromCourse(_course: number, _studentIds: string[]) {}
export const enrollStudents = (_course: number, _rows: { email: string; name: string }[]) => Promise.resolve([] as EnrollRow[])
export const courseStudentCodes = (course: number) => Promise.resolve(db.codes(course) as CourseCode[])
export const searchStudents = (_q: string) => Promise.resolve([] as Found[])
export const studentProfile = (_id: string) => Promise.resolve(null as unknown as Profile)
export async function myProfile(): Promise<Prof | null> { return { uid: 'sample', name: 'Sample User', photo: null } }
export async function saveMyName(_name: string) {}
export async function resizePhoto(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file); const s = Math.min(bmp.width, bmp.height), N = 320
  const c = document.createElement('canvas'); c.width = N; c.height = N
  c.getContext('2d')!.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, N, N)
  return await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not read this picture.')), 'image/jpeg', 0.85))
}
export async function savePhoto(_blob: Blob) { throw new Error('The sample build has no accounts.') }
export async function removePhoto() {}
export async function saveCourseNames(id: number, name: string, code: string): Promise<void> { db.renameCourse(id, name, code) }
export const courseCounts = (course: number) => Promise.resolve(db.counts(course) as CourseCounts)
export const importCourse = (p: ImportPayload) => Promise.resolve(db.addCourse(p) as unknown as ImportResult)
export const importCourseLogged = (p: LoggedImport) => Promise.resolve({ ...db.addCourse(p), snapshot: null, grades_changed: 0, grades_added: 0, grades_cleared: 0 } as unknown as LoggedImportResult)
  .then(r => { try { if (p.file) { const log = JSON.parse(localStorage.getItem('edin-demo-log') || '[]'); log.unshift({ at: new Date().toISOString(), file: p.file, course_id: r.course_id }); localStorage.setItem('edin-demo-log', JSON.stringify(log.slice(0, 20))) } } catch { /* log is optional */ } return r })
export const courseImports = (_course: number) => Promise.resolve([] as ImportSnapshot[])
export const courseChangeLog = (_course: number, _limit = 100) => Promise.resolve([] as ChangeLogEntry[])
export const restoreImportSnapshot = (_snapshot: string) => Promise.reject(new Error('The demo copy has no snapshots to restore.'))
export const saveCourseOrder = (ids: number[]) => Promise.resolve(db.reorder(ids))
export const deleteCourse = (id: number, _code: string) => Promise.resolve(db.removeCourse(id))

const SITE = 'https://edin-upei-student-dashboard.vercel.app'
// opens the phone's mail app with everything filled in (mailto works in Gmail, Outlook, Samsung Mail, Apple Mail)
export function inviteMailto(email: string, name: string | null, code: string, course?: string) {
  const subject = 'Your Student Dashboard invitation'
  const body = [
    `Dear ${name?.trim() || 'student'},`, '',
    `You have been added to the Student Dashboard${course ? ' for ' + course : ''}. There you can see your grades, your rank and the class average.`, '',
    'To create your account:',
    `1. Open ${SITE}`,
    '2. Click "Create Account", then choose "Student".',
    `3. Enter this university email: ${email}`,
    `4. Enter your invite code: ${code}`,
    '5. Choose a password and press Create account.', '',
    'Your code works once and only with this email address. Please do not share it.', '',
    'Best regards,'].join('\r\n')
  return `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
// The alert for a student under the pass line: it opens the teacher's own mail app with the message
// written, and the dashboard never sends anything. Same mailto route as the invitation above.
export function lowGradeMailto(o: { email: string; name: string | null; percent: number; points: number; gradedMax: number; courseName: string; courseCode: string; term?: string; instructor?: string; threshold?: number }) {
  const first = (o.name || '').trim().split(/\s+/)[0] || 'student'
  const course = o.courseCode && o.courseName ? `${o.courseName} (${o.courseCode}${o.term ? ', ' + o.term : ''})` : o.courseName || o.courseCode
  const pts = o.gradedMax > 0 ? ` (${Number(o.points.toFixed(2))} of ${Number(o.gradedMax.toFixed(2))} points graded so far)` : ''
  const lines = [
    `Dear ${first},`, '',
    `I am writing about your standing in ${course}.`, '',
    `Your grade so far is ${o.percent.toFixed(1)}%${pts}, which is ${o.threshold === 25 ? 'well below' : 'below'} the 50% pass line.`, '',
    'There is still time to turn this around. Please come to my office hours or reply to this email this week so we can go through what is costing you marks and agree on a plan for the rest of the term.', '',
    'Best regards,'
  ]
  if (o.instructor) lines.push(o.instructor)
  const subject = `${o.courseCode ? o.courseCode + ': ' : ''}your current grade in ${o.courseName}`
  return `mailto:${encodeURIComponent(o.email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\r\n'))}`
}
export function taInviteMailto(email: string, name: string | null, code: string, courses: string[]) {
  const subject = 'Your Student Dashboard invitation (Teaching Assistant)'
  const body = [
    `Dear ${name?.trim() || 'colleague'},`, '',
    `You have been invited to the Student Dashboard as a Teaching Assistant${courses.length ? ' for ' + courses.join(' and ') : ''}. You will see the grades and quartile groups of your own course${courses.length === 1 ? '' : 's'}.`, '',
    'To create your account:',
    `1. Open ${SITE}`,
    '2. Choose "Teacher", then "Set up the teacher or TA account".',
    `3. Enter this university email: ${email}`,
    `4. Enter your invite code: ${code}`,
    '5. Choose a password and press Create account.', '',
    'Your code works once and only with this email address. Please do not share it.', '',
    'Best regards,'].join('\r\n')
  return `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
