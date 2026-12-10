import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SAMPLE_MODE } from './config'
import type { Api, CourseScores, CourseRow, CourseView, ItemBins, ItemRank, LoginActivity, Overview, Role } from './types'

// The sample build must never reach the real project. Point the client at a dead local address
// so an accidental call fails instead of returning real rows.
export const sb = createClient(SAMPLE_MODE ? 'http://127.0.0.1:9' : SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)

// Short-lived request memo: the teacher picker asks for the same course overview and the same
// sample-student view from two places (each course card and the overall analysis). Sharing the
// in-flight promise halves the aggregate RPCs and stops the duplicate round trips.
const memo = new Map<string, { at: number; p: Promise<unknown> }>()
const MEMO_MS = 30000
function memoCall<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const now = Date.now(); const hit = memo.get(key)
  if (hit && now - hit.at < MEMO_MS) return hit.p as Promise<T>
  const p = fn(); memo.set(key, { at: now, p })
  p.catch(() => { const cur = memo.get(key); if (cur && cur.p === p) memo.delete(key) })
  return p
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export async function currentRole(): Promise<Role | null> {
  const { data } = await sb.auth.getSession()
  if (!data.session) return null
  const r = await myRole()
  return r === 'instructor' || r === 'ta' ? 'teacher' : r === 'student' ? 'student' : null
}
export async function myRole(): Promise<'instructor' | 'ta' | 'student' | null> {
  return memoCall('my_role', async () => {
    const { data } = await sb.rpc('my_role')
    return (data as 'instructor' | 'ta' | 'student' | null) ?? null
  })
}
export function logLogin() { void sb.rpc('log_login').then(() => {}, () => {}) }
export function logVisit(course: number) { void sb.rpc('log_visit', { p_course: course }).then(() => {}, () => {}) }
// Sign-in lockout, counted in the database and enforced here: after 5 wrong passwords on the same
// email, the page refuses to try again for 15 minutes, a correct password included, until the
// teacher clears it. Supabase's hook that would enforce this inside the auth server is on the Teams
// plan only, so anyone calling the sign-in endpoint directly skips this.
export type LockState = { locked: boolean; minutes: number; fails: number }
const NOT_LOCKED: LockState = { locked: false, minutes: 0, fails: 0 }
export const lockMessage = (minutes: number) =>
  `Too many wrong passwords. Sign-in is locked for ${minutes} more minute${minutes === 1 ? '' : 's'}.`
// The counting functions arrive with migration_017. Before that, or if the network drops, sign-in
// keeps working without the lock instead of failing.
async function lockCall<T>(fn: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  try { const { data, error } = await sb.rpc(fn, args); return error ? fallback : ((data ?? fallback) as T) }
  catch { return fallback }
}
const loginLockState = (email: string) => lockCall<LockState>('login_lock_state', { p_email: email }, NOT_LOCKED)
const loginFailed = (email: string) => lockCall<LockState>('login_failed', { p_email: email }, NOT_LOCKED)
const loginOk = (email: string) => { void lockCall<null>('login_ok', { p_email: email }, null) }
async function refuseWhenLocked(mail: string) {
  const st = await loginLockState(mail)
  if (st.locked) throw new Error(lockMessage(st.minutes))
}
async function failedMessage(mail: string) {
  const after = await loginFailed(mail)
  return after.locked ? lockMessage(after.minutes) : 'Wrong email or password.'
}
export const realApi: Api & { signUp(role: Role, email: string, password: string, code: string): Promise<void>; signInAuto(email: string, password: string): Promise<Role>; signOut(): Promise<void> } = {
  async signIn(role, email, password) {
    memo.clear()
    const mail = email.trim().toLowerCase()
    await refuseWhenLocked(mail)
    const { error } = await sb.auth.signInWithPassword({ email: mail, password })
    if (error) throw new Error(await failedMessage(mail))
    if ((await currentRole()) !== role) { await sb.auth.signOut(); throw new Error(role === 'teacher' ? 'This account is not a teacher account.' : 'This is the teacher account. Use the Teacher card.') }
    loginOk(mail)
    logLogin()
  },
  async signUp(role, email, password, code) {
    const { error } = await sb.auth.signUp({ email: email.trim().toLowerCase(), password, options: { data: { invite_code: code.trim() } } })
    if (error) throw new Error('Could not create the account. Check your email, your invite code, or whether you already created an account.')
    if ((await currentRole()) !== role) { await sb.auth.signOut(); throw new Error('This account is not a ' + role + ' account.') }
    logLogin()
  },
  async signInAuto(email: string, password: string): Promise<Role> {
    memo.clear()
    const mail = email.trim().toLowerCase()
    await refuseWhenLocked(mail)
    const { error } = await sb.auth.signInWithPassword({ email: mail, password })
    if (error) throw new Error(await failedMessage(mail))
    const r = await currentRole()
    if (!r) { await sb.auth.signOut(); throw new Error('This account has no access yet. Ask your teacher.') }
    loginOk(mail)
    logLogin(); return r
  },
  async signOut() { memo.clear(); await sb.auth.signOut() },
  myCourses: () => rpc<CourseRow[]>('my_courses'),
  myCourseSummary: id => rpc<CourseView>('my_course_summary', { p_course: id }),
  teacherCourses: () => memoCall('staff_courses', async () => {
    const data = await rpc<{ id: number; code: string; name: string; term: string | null }[]>('staff_courses')
    return data.map(c => ({ ...c, term: c.term ?? '', percent_so_far: null, rank: 0, class_size: 0 }))
  }),
  teacherOverview: id => memoCall('overview:' + id, () => rpc<Overview>('teacher_course_overview', { p_course: id })),
  courseScores: (id, student) => (student ? rpc<CourseScores | null>('teacher_course_scores', { p_course: id, p_student: student }) : rpc<CourseScores | null>('my_course_scores', { p_course: id })).catch(() => null),
  itemRank: (id, student) => (student ? rpc<ItemRank[]>('teacher_item_rank', { p_course: id, p_student: student }) : rpc<ItemRank[]>('my_item_rank', { p_course: id })).catch(() => [] as ItemRank[]),
  itemBins: (id, student) => (student ? rpc<ItemBins[]>('teacher_item_bins', { p_course: id, p_student: student }) : rpc<ItemBins[]>('my_item_bins', { p_course: id })).catch(() => [] as ItemBins[]),
  teacherViewAs: (id, student) => memoCall('viewas:' + id + ':' + student, () => rpc<CourseView>('teacher_view_as', { p_course: id, p_student: student })),
  teacherLoginActivity: id => rpc<LoginActivity>('teacher_login_activity', { p_course: id }),
  isFaculty: () => memoCall('is_faculty', async () => { const { data, error } = await sb.rpc('is_faculty'); return !error && data === true }),
  facultyData: () => rpc<import('./faculty').FacultyData>('faculty_data'),
  generatorReport: (days: number) => rpc<{ hour: string; metric: string; label: string; n: number }[]>('generator_report', { p_days: days }),
}

export async function changePassword(newPassword: string) {
  const { error } = await sb.auth.updateUser({ password: newPassword })
  if (error) throw new Error(error.message.toLowerCase().includes('different') ? 'Choose a password different from your current one.' : 'Could not change the password. Try again, or sign in again first.')
}
export async function sendResetEmail(email: string) {
  const { error } = await sb.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: window.location.origin })
  if (error) throw new Error('Could not send the email right now. Ask your teacher to reset your account.')
}
export async function teacherResetStudent(studentId: string) {
  const { error } = await sb.rpc('teacher_reset_student', { p_student: studentId })
  if (error) throw new Error(error.message)
}
// Is this student's sign-in locked right now, and for how many more minutes?
export async function teacherLockState(studentId: string): Promise<LockState> {
  const { data, error } = await sb.rpc('teacher_lock_state', { p_student: studentId })
  if (error) throw new Error(error.message)
  return data as LockState
}
// Clear a student's wrong-password count and any running lock, so he can sign in again now.
export async function teacherUnlock(studentId: string) {
  const { error } = await sb.rpc('teacher_unlock_student', { p_student: studentId })
  if (error) throw new Error(error.message)
}
export async function teacherNewCode(studentId: string): Promise<string> {
  const { data, error } = await sb.rpc('teacher_new_invite_code', { p_student: studentId })
  if (error) throw new Error(error.message)
  return data as string
}
export type Staff = { email: string; name: string | null; role: 'instructor' | 'ta'; code: string | null; signed_up: boolean; courses: number[] }
export type StudentCode = { email: string; name: string | null; code: string; signed_up: boolean }
const call = async <T,>(fn: string, args: Record<string, unknown> = {}) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data as T }
export const staffList = () => call<Staff[]>('staff_list')
export const staffSave = (email: string, name: string, courses: number[]) => call<string>('staff_save', { p_email: email, p_name: name, p_courses: courses })
export const staffNewCode = (email: string) => call<string>('staff_new_code', { p_email: email })
export const staffReset = (email: string) => call<void>('staff_reset', { p_email: email })
export const staffRemove = (email: string) => call<void>('staff_remove', { p_email: email })
export const studentCodes = () => call<StudentCode[]>('teacher_invite_codes')
export type EnrollRow = { email: string; name: string | null; status: 'new' | 'added' | 'already' | 'invalid' | 'duplicate' | 'staff'; code: string | null; signed_up: boolean }
export async function removeFromCourse(course: number, studentIds: string[]) {
  if (studentIds.length === 0) return
  const { error } = await sb.from('enrollments').delete().eq('course_id', course).in('student_id', studentIds)
  if (error) throw new Error('Could not remove them. Try again.')
}
export const enrollStudents = (course: number, rows: { email: string; name: string }[]) => call<EnrollRow[]>('enroll_students', { p_course: course, p_rows: rows })
export type CourseCode = { email: string; name: string | null; code: string | null; signed_up: boolean }
// In-flight sharing only: a second identical request started while the first is still open reuses it,
// and nothing is cached once it settles, so a refresh after enrolling or removing a student never
// reads a stale list. The course page was asking for the same code list twice on every open.
const inflight = new Map<string, Promise<unknown>>()
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = inflight.get(key); if (hit) return hit as Promise<T>
  const p = fn(); inflight.set(key, p)
  const done = () => { if (inflight.get(key) === p) inflight.delete(key) }
  p.then(done, done)
  return p
}
export const courseStudentCodes = (course: number) => once('codes:' + course, () => call<CourseCode[]>('course_student_codes', { p_course: course }))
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
export type Found = { id: string; name: string | null; email: string }
export type Profile = { id: string; name: string | null; email: string; signed_up: boolean; code: string | null; courses: import('./types').CourseView[] }
export const searchStudents = (q: string) => call<Found[]>('staff_search_students', { p_q: q })
export const studentProfile = (id: string) => call<Profile>('staff_student_profile', { p_student: id })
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

// Profile photo: one small JPEG per person in the public "avatars" bucket, named by user id.
export type Prof = { uid: string; name: string; photo: string | null }
export async function myProfile(): Promise<Prof | null> {
  const { data } = await sb.auth.getSession(); const uid = data.session?.user.id; if (!uid) return null
  let name = ''
  const um = (data.session?.user.user_metadata ?? {}) as { full_name?: string }
  if (typeof um.full_name === 'string' && um.full_name.trim()) name = um.full_name.trim()
  if (!name) for (const t of ['students', 'teachers']) {
    const r = await sb.from(t).select('full_name').eq('user_id', uid).maybeSingle()
    if (r.data && (r.data as { full_name?: string }).full_name) { name = (r.data as { full_name: string }).full_name; break }
  }
  const url = sb.storage.from('avatars').getPublicUrl(uid + '.jpg').data.publicUrl
  let photo: string | null = null
  try { const h = await fetch(url, { method: 'HEAD', cache: 'no-store' }); if (h.ok) photo = url + '?v=' + (h.headers.get('etag') || h.headers.get('last-modified') || '1') } catch { /* no photo */ }
  return { uid, name, photo }
}
export async function saveMyName(name: string) {
  const { error } = await sb.auth.updateUser({ data: { full_name: name.trim() } })
  if (error) throw new Error('Could not save the name.')
}
export async function resizePhoto(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file); const s = Math.min(bmp.width, bmp.height), N = 320
  const c = document.createElement('canvas'); c.width = N; c.height = N
  c.getContext('2d')!.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, N, N)
  return await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not read this picture.')), 'image/jpeg', 0.85))
}
export async function savePhoto(blob: Blob) {
  const { data } = await sb.auth.getSession(); const uid = data.session?.user.id; if (!uid) throw new Error('Sign in again.')
  const { error } = await sb.storage.from('avatars').upload(uid + '.jpg', blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '60' })
  if (error) throw new Error('Could not save the photo. Try again.')
}
export async function removePhoto() {
  const { data } = await sb.auth.getSession(); const uid = data.session?.user.id; if (!uid) return
  const { error } = await sb.storage.from('avatars').remove([uid + '.jpg']); if (error) throw new Error('Could not remove the photo.')
}

// Course options: the name and the short code of one course. Instructors can write the courses
// table (the teacher_all policy); a TA has no table access, so nothing is written for them.
export async function saveCourseNames(id: number, name: string, code: string): Promise<void> {
  const nm = name.trim().replace(/\s+/g, ' '), cd = code.trim()
  if (!nm) throw new Error('The course needs a name.')
  if (nm.length > 90) throw new Error('That name is too long: 90 characters at most.')
  if (!cd) throw new Error('The course needs a short code.')
  if (cd.length > 12) throw new Error('The short code can be at most 12 characters.')
  const { data, error } = await sb.from('courses').update({ name: nm, code: cd }).eq('id', id).select('id')
  if (error) throw new Error(error.code === '23505' ? 'Another course already uses that short code.' : 'Could not save: ' + error.message)
  if (!data || data.length === 0) throw new Error('Could not save: only an instructor can change course options.')
  memo.clear()
}

// ---------- Add / Remove Courses (instructor only; the database checks it as well) ----------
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
export const courseCounts = (course: number) => call<CourseCounts>('course_counts', { p_course: course })
export const importCourse = (p: ImportPayload) => call<ImportResult>('import_course', { p })

// ---------- upload safety net: snapshots, restore and the change log ----------
// The upload goes through import_course_logged: it copies the course's items and grades into a
// snapshot row before anything is deleted or overwritten, does the removals Sync asks for, then
// runs the same import_course as before. restore_import_snapshot puts a course back the way it was
// and never deletes anything.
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
export const importCourseLogged = (p: LoggedImport) => call<LoggedImportResult>('import_course_logged', { p })
export const courseImports = (course: number) => call<ImportSnapshot[]>('course_imports', { p_course: course })
export const courseChangeLog = (course: number, limit = 100) => call<ChangeLogEntry[]>('course_change_log', { p_course: course, p_limit: limit })
export const restoreImportSnapshot = (snapshot: string) =>
  call<{ items_restored: number; grades_restored: number; snapshot_at: string }>('restore_import_snapshot', { p_snapshot: snapshot })
export const saveCourseOrder = (ids: number[]) => call<void>('save_course_order', { p_ids: ids })
export const deleteCourse = (id: number, code: string) => call<{ code: string; students: number; items: number; scores: number }>('delete_course', { p_id: id, p_code: code })
