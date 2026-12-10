import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { fakeApi, renameSampleCourse } from './fake'
import { realApi, currentRole, myRole, sb, changePassword, sendResetEmail, myProfile, saveMyName, resizePhoto, savePhoto, removePhoto, type Prof, teacherResetStudent, teacherNewCode, teacherUnlock, teacherLockState, type LockState, staffList, staffSave, staffNewCode, staffReset, staffRemove, enrollStudents, removeFromCourse, courseStudentCodes, inviteMailto, taInviteMailto, lowGradeMailto, searchStudents, studentProfile, logLogin, logVisit, saveCourseNames } from './supa'
import type { Staff, CourseCode, EnrollRow, Found, Profile } from './supa'
import { CourseAdmin } from './courseadmin'
import { SAMPLE_MODE } from './config'
import { useEdin } from './uselogo'
import { contentIn, expandIn, slideIndicator } from './spring'
import { attachSwipeBack, type SwipeBack } from './swipe'
import { useTabSwipe } from './tabswipe'
import { flushSync } from 'react-dom'
import { reduced } from './motion'
import { attachPull } from './pull'
import { SuccessMark } from './success'
import { WhatIf, HowItWorks, GradeDonut } from './whatif'
import { FacultyBody, SiteVisits, Overview as FacultyOverview, AssessmentLines, Legend, Table, Kpi, Hist, MIN, type FacultyData, type Series } from './faculty'
import { teacherOverallData, type TeacherOverall } from './overall'
import { Donut, SegRing, SegQuart, ClassTrend, DistChart, Bar, ItemPolygon, ItemsChart, ScoreLines, VBar, ItemRankDots, CourseDots, ItemHist, HistChart, TrendSpark } from './charts'
import type { Assessment, CourseScores, ItemBins, ItemRank, CourseRow, CourseView, LoginActivity, Overview, Role, TeacherRow } from './types'
let sampleWho: 'instructor' | 'student' | null = null
// Remember the role and the course list once known, so moving between screens does not blank the sidebar while it asks again.
let whoCache: 'instructor' | 'ta' | 'student' | null = null
let coursesCache: CourseRow[] | null = null
const statsCache = new Map<number, any>(); const ptsCache = new Map<number, string>(); let overallCache: TeacherOverall | null = null
const whoAmI = (): Promise<'instructor' | 'ta' | 'student' | null> => SAMPLE_MODE ? Promise.resolve(sampleWho) : whoCache ? Promise.resolve(whoCache) : myRole().then(r => { if (r) whoCache = r; return r })
const api: typeof realApi = SAMPLE_MODE ? { ...(fakeApi as any), signUp: async () => {}, signOut: async () => {} } : realApi
type Screen = { s: 'codes' } | { s: 'logins' } | { s: 'generator' } | { s: 'load' } | { s: 'profile'; id: string } | { s: 'password'; recovery: boolean } | { s: 'photo' } | { s: 'home'; choose?: boolean } | { s: 'signin'; role: Role; startUp?: boolean } | { s: 'picker'; role: Role } | { s: 'course'; role: Role; id: number; viewAs?: TeacherRow; fromProfile?: string; tab?: number; fromTab?: 'perf' | 'all' | 'res' } | { s: 'overview'; id: number; tab?: 'perf' | 'all' | 'res' } | { s: 'planner'; course?: number } | { s: 'faculty'; tab?: number }

// A stable key per screen so the content transition can tell one route from the next.
const routeKey = (sc: Screen) => {
  const id = 'id' in sc ? String(sc.id) : ''
  const tab = 'tab' in sc ? String(sc.tab ?? '') : ''
  const as = 'viewAs' in sc && sc.viewAs ? String(sc.viewAs.student_id) : ''
  return sc.s + '|' + id + '|' + tab + '|' + as
}
// Where a swipe back lands when there is no in-app history entry to step back to.
const backScreen = (s: Screen): Screen => {
  if (s.s === 'course') return s.viewAs ? (s.fromProfile ? { s: 'profile', id: s.fromProfile } : { s: 'overview', id: s.id, tab: s.fromTab }) : { s: 'picker', role: 'student' }
  return { s: 'picker', role: 'teacher' }
}
// Each screen has its own address (#/...), so Refresh stays on the page and Back steps through screens.
const toHash = (s: Screen): string => {
  switch (s.s) {
    case 'home': return s.choose ? '#/signup' : '#/'
    case 'signin': return (s.startUp ? '#/signup/' : '#/signin/') + s.role
    case 'picker': return '#/courses'
    case 'faculty': return '#/faculty' + (s.tab ? '/' + s.tab : '')
    case 'planner': return '#/planner' + (s.course ? '/' + s.course : '')
    case 'codes': return '#/codes'
    case 'logins': return '#/logins'
    case 'generator': return '#/generator'
    case 'load': return '#/load'
    case 'photo': return '#/photo'
    case 'password': return '#/password'
    case 'profile': return '#/student/' + s.id
    case 'overview': return '#/overview/' + s.id + (s.tab ? '/tab/' + s.tab : '')
    case 'course': {
      const t = s.tab ? '/tab/' + s.tab : ''
      if (s.viewAs) return (s.fromProfile ? '#/student/' + s.fromProfile + '/course/' + s.id : '#/overview/' + s.id) + '/view/' + s.viewAs.student_id + t
      return '#/course/' + s.id + t
    }
  }
}
const parseHash = (h: string, role: Role | null): Screen | null => {
  if (h === '#planner') h = '#/planner'; else if (h === '#password') h = '#/password'; else if (h === '#photo') h = '#/photo'; else if (h === '#codes') h = '#/codes'; else if (h === '#logins') h = '#/logins'; else if (h === '#generator') h = '#/generator'
  else if (h.startsWith('#course-')) h = (role === 'student' ? '#/course/' : '#/overview/') + h.slice(8)
  if (!h.startsWith('#/')) return null
  const p = h.slice(2).split('/').filter(Boolean); const num = (x?: string) => { const n = Number(x); return Number.isInteger(n) && n > 0 ? n : null }
  const k = p[0]; const staff = role === 'teacher'
  if (!role) {
    if (k === 'signup' && !p[1]) return { s: 'home', choose: true }
    if (k === 'signin' || k === 'signup') return SAMPLE_MODE ? { s: 'picker', role: 'teacher' } : p[1] === 'student' || p[1] === 'teacher' ? { s: 'signin', role: p[1], startUp: k === 'signup' } : { s: 'home' }
    return { s: 'home' }
  }
  const tabOf = (a: string[]) => { const i = a.indexOf('tab'); return i >= 0 ? (num(a[i + 1]) ?? 0) : 0 }
  if (k === 'photo') return { s: 'photo' }
  if (k === 'password') return { s: 'password', recovery: false }
  if (k === 'courses') return { s: 'picker', role }
  if (k === 'planner' && role) return { s: 'planner', course: num(p[1]) ?? undefined }
  if (k === 'course' && role === 'student' && num(p[1])) return { s: 'course', role: 'student', id: num(p[1])!, tab: tabOf(p) || undefined }
  if (k === 'course' && staff && num(p[1])) return { s: 'overview', id: num(p[1])! }
  if (!staff) return { s: 'picker', role }
  if (k === 'faculty') return { s: 'faculty', tab: Math.min(4, num(p[1]) ?? 0) || undefined }
  if (k === 'codes') return { s: 'codes' }
  if (k === 'logins') return { s: 'logins' }
  if (k === 'generator') return { s: 'generator' }
  if (k === 'load') return { s: 'load' }
  const vi = p.indexOf('view'); const ph = (sid: string): TeacherRow => ({ student_id: sid, name: '', email: '', group: null, points: 0, percent_so_far: null, rank: 0, bucket: 'mid' as any })
  if (k === 'overview' && num(p[1]) && vi === 2 && p[3]) return { s: 'course', role: 'teacher', id: num(p[1])!, viewAs: ph(p[3]), tab: tabOf(p) || undefined }
  if (k === 'student' && p[1] && p[2] === 'course' && num(p[3]) && p[4] === 'view' && p[5]) return { s: 'course', role: 'teacher', id: num(p[3])!, viewAs: ph(p[5]), fromProfile: p[1], tab: tabOf(p) || undefined }
  if (k === 'overview' && num(p[1])) return { s: 'overview', id: num(p[1])!, tab: p[2] === 'tab' && (p[3] === 'perf' || p[3] === 'all' || p[3] === 'res') ? p[3] : undefined }
  if (k === 'student' && p[1]) return { s: 'profile', id: p[1] }
  return { s: 'picker', role }
}

const n2 = (v: number) => String(Number(v.toFixed(2)))
// One rule for every number on screen: percentages always carry one decimal, points up to two.
const pct1 = (v: number | null | undefined) => {
  if (v === null || v === undefined) return '-'
  const r = Math.round(v * 10) / 10 // a whole number stays whole: 100%, 0%; anything fractional keeps one decimal
  return (Number.isInteger(r) ? String(r) : r.toFixed(1)) + '%'
}
const ptsOf = (pct: number | null, max: number) => pct === null ? '' : `${n2(pct * max / 100)} of ${n2(max)} pts`

// official course codes (shown instead of the short DB codes REG/DAI/IDS until migration_009 is applied)
const courseCode = (_name: string, code: string) => code
// Each course gets its own design, in course order: 1st = 4 (editorial), 2nd = 3 (gradient), 3rd = 5 (forest); then it repeats.
const themeOf = (courseId: number) => '6'

// One persistent frame (header + sidebar) for the staff/shared screens: it stays mounted while only the page content swaps.
const FrameCtx = createContext<{ known: boolean } | null>(null)
// The demo copy holds nothing of its own, so it does not shout about sample data; the empty
// state explains what it is instead.
function SampleBanner() { return null }
function Sample() { return useContext(FrameCtx) ? null : <SampleBanner /> }
function useClose(open: boolean, close: () => void, sel: string) {
  useEffect(() => { if (!open) return; const off = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest(sel)) close() }; document.addEventListener('click', off); return () => document.removeEventListener('click', off) }, [open, sel])
}
function UserChip() {
  if (SAMPLE_MODE) return <span className="uchipwrap"><span className="uchip"><span className="avatar noimg">{PersonIcon}</span><span className="uwho"><b>Teacher</b></span></span></span>
  const [p, setP] = useState<Prof | null>(SAMPLE_MODE ? { uid: 'sample', name: 'Sample User', photo: null } : null)
  const [open, setOpen] = useState(false)
  useEffect(() => { const load = () => { if (!SAMPLE_MODE) myProfile().then(setP).catch(() => setP(null)) }; load(); addEventListener('me-updated', load); return () => removeEventListener('me-updated', load) }, [])
  useClose(open, () => setOpen(false), '.uchipwrap')
  const go = (h: string) => { setOpen(false); location.hash = h }
  return <span className="uchipwrap"><button className="uchip" aria-label="Account" aria-expanded={open} onClick={() => setOpen(!open)}>
    {p?.photo ? <img className="avatar" src={p.photo} alt="" /> : <span className="avatar noimg">{PersonIcon}</span>}<span className="uwho"><b>{p?.name.split(/\s+/)[0] || ''}</b></span></button>
    {open && <div className="menu" role="menu">
      <button role="menuitem" onClick={() => go('photo')}>Profile photo</button>
      <button role="menuitem" onClick={() => go('password')}>Change password</button>
      <button role="menuitem" onClick={async () => { setOpen(false); await api.signOut(); if (!SAMPLE_MODE) location.href = '/' }}>Sign out</button></div>}</span>
}
const HomeIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /><path d="M10 19.5v-5h4v5" /></svg>
const HomeBtn = (_p: { onClick?: () => void }) => <button className="homebtn" onClick={() => { location.hash = '/courses' }}>{HomeIcon}<span>Home</span></button>
const ResourcesEmpty = () => <section className="panel resempty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></svg><h3>Resources</h3><p className="muted">Nothing here yet. Course resources will appear here soon.</p></section>
const PersonIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 20c1.6-3.2 4.6-5 8-5s6.4 1.8 8 5" /></svg>
const SearchIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="16.5" y1="16.5" x2="21" y2="21" /></svg>
function SearchButton({ who }: { who: 'instructor' | 'ta' | 'student' }) {
  const [open, setOpen] = useState(false); const [asStudent, setAsStudent] = useState(/\/view\//.test(location.hash))
  useEffect(() => { const hc = () => setAsStudent(/\/view\//.test(location.hash)); window.addEventListener('hashchange', hc); return () => window.removeEventListener('hashchange', hc) }, [])
  useClose(open, () => setOpen(false), '.searchwrap')
  if (who === 'student' || asStudent) return null
  return <span className="searchwrap"><span className={open ? 'spill open' : 'spill'}>
    {open && <StudentSearchBox inline onClose={() => setOpen(false)} onOpen={id => { setOpen(false); location.hash = '/student/' + id }} />}
    <button className="hicon circ" aria-label="Search" aria-expanded={open} onClick={() => setOpen(!open)}>{SearchIcon}</button></span></span>
}
// Theme choices: the live default, ivory, dark mode, glass, and the coral palette
// from the reel. The choice is stored in the same localStorage key the old
// dark-mode switch used, and each theme is one html attribute: data-mode="dark",
// data-ivory, data-glass, data-reel, data-edin. Glass is Coral plus the glass layer, so
// that choice sets both data-reel and data-glass; see
// themesFor() and canUse(), which are the only places that decide that.
type ThemeChoice = 'default' | 'ivory' | 'edin' | 'dark' | 'glass' | 'reel'
type Who = 'instructor' | 'ta' | 'student' | null
type ThemeMeta = { key: ThemeChoice; label: string; note: string; sw: string[] }
const THEMES: ThemeMeta[] = [
  { key: 'default', label: 'Default', note: 'Gold on cream', sw: ['#faf6f0', '#fffdf9', '#c9a53c'] },
  { key: 'ivory', label: 'Ivory', note: 'Warm ivory, olive type', sw: ['#F2EDE3', '#E9E2D5', '#4E5A2A'] },
  // Dark Mode is retired from the picker in favour of EDIN. Its tokens stay in
  // dark.css and data-mode="dark" still applies, so restoring the entry is this
  // one line, put back where the EDIN line is:
  // { key: 'dark', label: 'Dark Mode', note: 'Black with gold', sw: ['#08080A', '#161618', '#E6B93C'] },
  { key: 'edin', label: 'EDIN', note: 'Burgundy and navy, from My EDIN', sw: ['#EFEEFF', '#FFFFFF', '#8F0D40'] },
  { key: 'glass', label: 'Glass', note: 'Coral with frosted cards over a picture', sw: ['#F0E4D8', '#FFFFFF', '#C54825'] },
  { key: 'reel', label: 'Coral', note: 'Coral on cream, from the reel', sw: ['#FDFDF9', '#FFFFFF', '#C54825'] },
]
// Every theme is available to every role now.
const themesFor = () => THEMES
// Coral is the default theme. A stored choice wins: 'ivory', 'dark' (and the old
// 'dark-b'), 'glass', 'reel', and 'default' for the old gold theme once someone
// picks it from the picker. No value at all, the old 'light' value, or anything
// unrecognised falls back to Coral.
function currentTheme(): ThemeChoice {
  try {
    const m = localStorage.getItem('dmode')
    if (m === 'dark' || m === 'dark-b') return 'dark'
    if (m === 'ivory') return 'ivory'
    if (m === 'edin') return 'edin'
    if (m === 'glass') return 'glass'
    if (m === 'default') return 'default'
    if (m === 'reel') return 'reel'
  } catch { /* ignore */ }
  return 'reel'
}
function applyTheme(t: ThemeChoice) {
  const d = document.documentElement.dataset
  delete d.mode; delete d.dk; delete d.ivory; delete d.glass; delete d.reel; delete d.edin
  if (t === 'dark') d.mode = 'dark'
  if (t === 'ivory') d.ivory = '1'
  if (t === 'edin') d.edin = '1'
  if (t === 'glass') { d.reel = '1'; d.glass = '1' }
  if (t === 'reel') d.reel = '1'
  try { localStorage.setItem('dmode', t) } catch { /* ignore */ }
}
// The picker: one entry in the menu, this dialog on tap. It is a native <dialog>
// so it opens in the top layer - no ancestor transform or blur can trap it - while
// still inheriting the active theme's tokens from the page.
function ThemePicker({ theme, onPick, onClose }: { theme: ThemeChoice; onPick: (t: ThemeChoice) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null)
  useEffect(() => { const d = ref.current; if (!d) return; if (!d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '') } }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])
  return <dialog ref={ref} className="tpdialog" aria-label="Theme" onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="tpick">
      <div className="tphead"><b>Theme</b><button className="tpx" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="tpgrid">{themesFor().map(t => <button key={t.key} className={'tpcard' + (theme === t.key ? ' on' : '')} aria-pressed={theme === t.key} onClick={() => onPick(t.key)}>
        <span className="tpsw" aria-hidden="true">{t.sw.map((c, i) => <i key={i} style={{ background: c }} />)}</span>
        <span className="tplab"><b>{t.label}</b><small>{t.note}</small></span>
        <i className="tptick" aria-hidden="true">{theme === t.key ? '✓' : ''}</i>
      </button>)}</div>
    </div>
  </dialog>
}
function Top({ onHome, extra }: { onHome: () => void; extra?: React.ReactNode }) {
  const edin = useEdin()
  const [who, setWho] = useState<'instructor' | 'ta' | 'student' | null>(whoCache); const [menu, setMenu] = useState(false)
  const [fac, setFac] = useState(false)
  const [theme, setTheme] = useState<ThemeChoice>(currentTheme())
  const [picker, setPicker] = useState(false)
  const pickTheme = (t: ThemeChoice) => { setTheme(t); applyTheme(t); setPicker(false); setMenu(false) }
  useEffect(() => { whoAmI().then(setWho).catch(() => setWho(null)) }, [])
  useEffect(() => { if (!SAMPLE_MODE) api.isFaculty().then(setFac).catch(() => setFac(false)) }, [])
  const [onFac, setOnFac] = useState(/^#\/faculty/.test(location.hash))
  useEffect(() => { const f = () => setOnFac(/^#\/faculty/.test(location.hash)); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  useClose(menu, () => setMenu(false), '.gearwrap')
  const go = (h: string) => { setMenu(false); location.hash = h }
  const dashName = who === 'student' ? 'Student Dashboard' : 'Teacher Dashboard'
  return <header className="top"><button className="brand" onClick={onHome}><img className="bcrest" src={edin ? '/edin-logo.svg' : '/crest_cairo.jpg'} alt="" /><span>{dashName}</span></button>{extra}{who && <span className="topicons"><SearchButton who={who} /><span className="topadmin" id="topAdminSlot" /><span className="gearwrap"><button className="gear hicon" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>⚙</button>{menu && <div className="menu" role="menu">
    {fac && (who === 'instructor' || who === 'ta') && (onFac ? <button role="menuitem" onClick={() => go('/courses')}>Teacher Dashboard</button> : <button role="menuitem" onClick={() => go('/faculty')}>Faculty Dashboard</button>)}
    {(who === 'instructor' || who === 'ta') && <button role="menuitem" onClick={() => go('codes')}>Send invitations</button>}
    {(who === 'student' || who === 'instructor' || who === 'ta') && <button role="menuitem" onClick={() => go('planner')}>GPA Planner</button>}
    <button role="menuitem" onClick={e => { e.stopPropagation(); setMenu(false); setPicker(true) }}>Change theme</button>
    </div>}{picker && <ThemePicker theme={theme} onPick={pickTheme} onClose={() => setPicker(false)} />}</span><UserChip /></span>}</header>
}

// Sample build only (VITE_SAMPLE=1, invented data, design review): there is no sign-in to
// establish the role, so a link may open a staff screen directly. Production always boots on
// 'home' and lets the real session decide.
function sampleStart(): Screen {
  if (!SAMPLE_MODE) return { s: 'home' }
  // No sign-in in this build: the address opens on the teacher's course list.
  sampleWho = 'instructor'
  if (!location.hash.startsWith('#/')) return { s: 'picker', role: 'teacher' }
  const t = parseHash(location.hash, 'teacher')
  if (!t || t.s === 'home') return { s: 'picker', role: 'teacher' }
  return t
}

function AppInner() {
  const [sc, setSc] = useState<Screen>(sampleStart)
  const [booted, setBooted] = useState(SAMPLE_MODE)
  if (SAMPLE_MODE && sc.s === 'picker') sampleWho = sc.role === 'teacher' ? 'instructor' : 'student'
  const home = () => setSc({ s: 'home' })
  useEffect(() => { if (!SAMPLE_MODE) return; const f = () => { const r = sampleWho === 'instructor' ? 'teacher' : sampleWho === 'student' ? 'student' : null; const n = r ? parseHash(location.hash, r) : null; if (n) setSc(n) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  const ready = useRef(false); const fromHash = useRef(false); const prev = useRef<Screen | null>({ s: 'home' }); const first = useRef(true)
  useEffect(() => {
    if (SAMPLE_MODE) return
    let alive = true
    const apply = async (initial: boolean) => {
      // after the first load the role is already known: do not wait for the server before showing the next screen
      const r = !initial && whoCache ? (whoCache === 'student' ? 'student' : 'teacher') as Role : await currentRole().catch(() => null)
      if (!alive) return
      let n = parseHash(location.hash, r)
      if (initial && r) { logLogin(); if (!n || n.s === 'home') n = { s: 'picker', role: r } }
      if (!n && !initial) n = r ? { s: 'picker', role: r } : { s: 'home' }
      if (n) setSc(cur => { if (toHash(cur) === toHash(n!)) return cur; fromHash.current = !initial; return n! })
      ready.current = true; setBooted(true)
    }
    const { data } = sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') setSc({ s: 'password', recovery: true }) })
    const onHash = () => { apply(false) }
    sb.auth.getSession().then(({ data: d }) => { if (alive && !d.session && !location.hash.startsWith('#/sign')) setBooted(true) }).catch(() => setBooted(true))
    window.addEventListener('hashchange', onHash); apply(true)
    return () => { alive = false; data.subscription.unsubscribe(); window.removeEventListener('hashchange', onHash) }
  }, [])
  useEffect(() => {
    if (SAMPLE_MODE || !ready.current) return
    const h = toHash(sc); const was = prev.current; prev.current = sc; const isFirst = first.current && sc.s !== 'home'; first.current = false
    const st = (sc.s === 'course' || sc.s === 'overview') && sc.tab ? { tabbed: 1 } : null; const base = sc.s === 'course' || sc.s === 'overview' ? toHash({ ...sc, tab: undefined }) : h
    // d counts the in-app entries behind this one, so the swipe gesture can tell
    // whether Back has somewhere of ours to land, instead of leaving the app
    const depth = Number((history.state as { d?: number } | null)?.d) || 0
    // a page opened straight on an item tab gets an Overview entry underneath, so Back lands on Overview
    if (isFirst && st && !history.state?.tabbed) { history.replaceState({ d: depth }, '', base); history.pushState({ ...st, d: depth + 1 }, '', h); return }
    if (location.hash === h) { fromHash.current = false; if (st && !history.state?.tabbed) history.replaceState({ ...st, d: depth }, '', h); return }
    const sameCourse = was && was.s === 'course' && sc.s === 'course' && was.id === sc.id && was.viewAs?.student_id === sc.viewAs?.student_id
    const sameOther = was && was.s === sc.s && sc.s !== 'course' && !(sc.s === 'overview' && !(was as any).tab && !!sc.tab) && !(sc.s === 'home' && !!(was as any).choose !== !!sc.choose)
    // opening an item tab from Overview adds an entry (Back returns to Overview); switching between item tabs replaces it
    const enterTab = (sameCourse || (was?.s === 'overview' && sc.s === 'overview' && was.id === sc.id)) && !(was as any).tab && !!(sc as any).tab
    const rep = fromHash.current || isFirst || sameOther || (sameCourse && !enterTab); fromHash.current = false
    const next = { ...(st || {}), d: rep ? depth : depth + 1 }
    history[rep ? 'replaceState' : 'pushState'](next, '', h)
  }, [sc])
  // Swipe back walks the same history the Back button does, so the two agree.
  const swipeBack = () => {
    const d = Number((history.state as { d?: number } | null)?.d) || 0
    if (d > 0) history.back()
    else setSc(backScreen(sc))
  }
  if (!booted) return <div className="boot" aria-busy="true" />
  const renderScreen = (): React.ReactNode => {
  // This build has no accounts: the landing and sign-in screens have nothing to do here, so any
  // address that would reach them shows the course list instead.
  if (SAMPLE_MODE && (sc.s === 'home' || sc.s === 'signin')) return <Picker role="teacher" onHome={home} onOpen={id => setSc({ s: 'profile', id })} onCodes={() => setSc({ s: 'codes' })} onPick={id => setSc({ s: 'overview', id })} />
  if (sc.s === 'profile') return <ProfileScreen id={sc.id} onHome={home} onBack={() => setSc({ s: 'picker', role: 'teacher' })} onView={(cid, st) => setSc({ s: 'course', role: 'teacher', id: cid, viewAs: st, fromProfile: sc.id })} />
  if (sc.s === 'codes') return <CodesScreen onHome={home} onBack={() => setSc({ s: 'picker', role: 'teacher' })} />
  if (sc.s === 'logins') return <LoginsScreen onHome={home} onBack={() => setSc({ s: 'picker', role: 'teacher' })} />
  if (sc.s === 'generator') return <GeneratorScreen />
  if (sc.s === 'load') return <Shell onHome={home} tool="load"><h2>Load Analysis</h2><section className="panel resempty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg><h3>Load Analysis</h3><p className="muted">Coming soon. This is where Load Analysis will live.</p></section></Shell>
  if (sc.s === 'photo') return <PhotoScreen onHome={() => { home(); currentRole().then(r => r && setSc({ s: 'picker', role: r })) }} />
  if (sc.s === 'password') return <PasswordScreen recovery={sc.recovery} onHome={() => { history.replaceState(null, '', '/'); home(); currentRole().then(r => r && setSc({ s: 'picker', role: r })) }} />
  if (sc.s === 'home') return <><Sample /><LoginHome choose={!!sc.choose} onChoose={b => setSc({ s: 'home', choose: b })} onRole={r => setSc({ s: 'picker', role: r })} onSignUp={role => setSc({ s: 'signin', role, startUp: true })} /></>
  if (sc.s === 'signin') return <SignIn role={sc.role} startUp={sc.startUp} onHome={home} onDone={() => setSc({ s: 'picker', role: sc.role })} />
  if (sc.s === 'picker') return <Picker role={sc.role} onHome={home} onOpen={id => setSc({ s: 'profile', id })} onCodes={() => setSc({ s: 'codes' })} onPick={id => setSc(sc.role === 'student' ? { s: 'course', role: 'student', id } : { s: 'overview', id })} />
  if (sc.s === 'faculty') return <FacultyScreen tab={sc.tab ?? 0} onTab={t => setSc({ s: 'faculty', tab: t || undefined })} onHome={home} onBack={() => setSc({ s: 'picker', role: 'teacher' })} />
  if (sc.s === 'planner') return <PlannerScreen course={sc.course} onHome={home} />
  if (sc.s === 'overview') return <TeacherOverview id={sc.id} tab={sc.tab} onTab={t => setSc({ s: 'overview', id: sc.id, tab: t })} onHome={home} onBack={() => setSc({ s: 'picker', role: 'teacher' })} onView={st => setSc({ s: 'course', role: 'teacher', id: sc.id, viewAs: st, fromTab: sc.tab })} />
  return <CourseScreen sc={sc} onTab={i => setSc({ ...sc, tab: i })} onHome={home} onBack={() => setSc(sc.viewAs ? (sc.fromProfile ? { s: 'profile', id: sc.fromProfile } : { s: 'overview', id: sc.id, tab: sc.fromTab }) : { s: 'picker', role: 'student' })} />
  }
  return <Frame sc={sc} onHome={home} routeKey={routeKey(sc)} onSwipeBack={swipeBack}>{renderScreen()}</Frame>
}

function LoginHome({ onRole, onSignUp, choose, onChoose }: { onRole: (r: Role) => void; onSignUp: (r: Role) => void; choose: boolean; onChoose: (b: boolean) => void }) {
  // EDIN shows the crest as the gold mark on the page: the green marble card it sits in
  // in the other themes is a dark rectangle with a border and a shadow, which fights the
  // white login page. The EDIN asset is the same crest with the green cut away.
  const edin = useEdin()
  const view = choose ? 'choose' : 'in'; const setView = (v: 'in' | 'choose') => onChoose(v === 'choose'); const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [show, setShow] = useState(false)
  const [err, setErr] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setInfo(''); setBusy(true)
    try { const r: Role = SAMPLE_MODE ? 'student' : await realApi.signInAuto(email, pw); const vt = (document as any).startViewTransition; if (vt && !reduced()) vt.call(document, () => flushSync(() => onRole(r))); else onRole(r) } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return <div className="lx" data-lxbg="b"><div className="lx-card"><div className="lx-form">
    <div className="lx-logo"><img src="/edin-logo.svg" alt="EDIN, Education and Innovation Campus" /></div>
    <div className="lx-title">Academic Performance Dashboard</div>
    {view === 'in' ? <form onSubmit={submit}>
      <input className="lx-in" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="Email or username" aria-label="Email" autoComplete="username" />
      <div className="lx-pw"><input className="lx-in" type={show ? 'text' : 'password'} required value={pw} onChange={e => setPw(e.target.value)} placeholder="Password" aria-label="Password" autoComplete="current-password" />
        <button type="button" className="lx-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? '🙈' : '👁'}</button></div>
      {err && <p className="lx-err">{err}</p>}{info && <p className="lx-ok">{info}</p>}
      <button className="lx-btn" type="submit" disabled={busy}>{busy ? '...' : 'Login'}</button>
      <p className="lx-small"><a href="#" onClick={async e => { e.preventDefault(); setErr(''); setInfo(''); if (!email) { setErr('Type your email first, then press "Forgot password".'); return } try { await sendResetEmail(email); setInfo('If this email has an account, a reset link was sent. Check your inbox and spam. If nothing arrives, ask your teacher to reset your account.') } catch (x) { setErr((x as Error).message) } }}>Forgot password?</a></p>
      <p className="lx-small">Don't have an account? <a href="#" onClick={e => { e.preventDefault(); setErr(''); setInfo(''); setView('choose') }}>Create Account</a></p></form>
    : <div><p className="lx-ask">Create an account as:</p>
      <div className="lx-two"><button className="lx-btn" onClick={() => onSignUp('student')}>Student</button>
      <button className="lx-btn" onClick={() => onSignUp('teacher')}>Teacher</button></div>
      <p className="lx-small"><a href="#" onClick={e => { e.preventDefault(); setView('in') }}>Back to login</a></p></div>}
  </div><div className="lx-crest"><img src={edin ? '/crest-edin.webp' : '/crest_cairo.jpg'} alt="University of Prince Edward Island, Cairo Campus" /></div></div></div>
}

function SignIn({ role, onHome, onDone, startUp }: { role: Role; onHome: () => void; onDone: () => void; startUp?: boolean }) {
  const [mode, setMode] = useState<'in' | 'up'>(startUp ? 'up' : 'in'); const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [code, setCode] = useState('')
  const [err, setErr] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false)
  const teacher = role === 'teacher'
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { if (mode === 'in') await api.signIn(role, email, pw); else await api.signUp(role, email, pw, code); onDone() }
    catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return <><Sample /><Top onHome={onHome} /><main className="narrow"><h1>{teacher ? 'Teacher' : 'Student'} {mode === 'in' ? 'sign in' : teacher ? 'first-time setup' : 'create account'}</h1>
    <form className="panel" onSubmit={submit}>
      <label>University email<input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@uofcanada.edu.eg" /></label>
      {mode === 'up' && <label>Your invite code<input required value={code} onChange={e => setCode(e.target.value)} placeholder="XXXXX-XXXXX" autoComplete="off" /><small className="muted">The instructor gave you this code. It only works with your own email, once.</small></label>}
      <label>{mode === 'up' ? 'Choose a password (8 or more characters)' : 'Password'}<input type="password" required minLength={8} value={pw} onChange={e => setPw(e.target.value)} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} /></label>
      {err && <p className="err">{err}</p>}
      <button className="primary" type="submit" disabled={busy}>{busy ? '...' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
      <p className="muted">{mode === 'in' ? <>{teacher ? 'First time?' : 'First time?'} <a href="#" onClick={e => { e.preventDefault(); setErr(''); setMode('up') }}>{teacher ? 'Set up the teacher or TA account' : 'Create your account'}</a></> : <>Already have one? <a href="#" onClick={e => { e.preventDefault(); setErr(''); setMode('in') }}>Sign in</a></>}</p>
      {!teacher && mode === 'up' && <p className="muted">Only emails on your course list can sign up.</p>}
      {mode === 'in' && <p className="muted"><a href="#" onClick={async e => { e.preventDefault(); setErr(''); setInfo(''); if (!email) { setErr('Type your email first, then press "Forgot password".'); return } try { await sendResetEmail(email); setInfo('If this email has an account, a reset link was sent. Check your inbox and spam. If nothing arrives, ask your teacher to reset your account.') } catch (x) { setErr((x as Error).message) } }}>Forgot password?</a></p>}
      {info && <p className="ok">{info}</p>}
    </form></main></>
}

function Picker({ role, onHome, onPick, onCodes, onOpen }: { role: Role; onHome: () => void; onPick: (id: number) => void; onCodes: () => void; onOpen: (id: string) => void }) {
  // the sample build opens as the instructor, so the instructor-only course panel can be reviewed without a server
  const [cs, setCs] = useState<CourseRow[] | null>(coursesCache); const [inst, setInst] = useState(SAMPLE_MODE ? true : whoCache === 'instructor')
  const [listErr, setListErr] = useState(false); const [listTry, setListTry] = useState(0)
  const gridRef = useRef<HTMLDivElement | null>(null)
  // pull the course list down to read it again (the list moves 35% of the finger)
  useEffect(() => attachPull({ surface: () => gridRef.current, onRefresh: () => { setListTry(t => t + 1) } }).detach, [])
  useEffect(() => { if (!SAMPLE_MODE && role === 'teacher') whoAmI().then(r => setInst(r === 'instructor')) }, [role])
  useEffect(() => { setListErr(false); (role === 'student' ? api.myCourses() : api.teacherCourses()).then(c => { coursesCache = c; setCs(c) }).catch(() => { coursesCache = null; setCs(null); setListErr(true) }) }, [role, listTry])
  return <><Sample /><Shell onHome={onHome} home><div className="picktop" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><h1 style={{ margin: 0 }}>{role === 'student' ? 'Your courses' : 'Courses'}</h1>{role === 'teacher' && inst && <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><button className="cabtn" onClick={() => { location.href = '/survey' }}>Survey</button><CourseAdmin courses={cs ?? []} onDone={() => location.reload()} /></span>}</div>
    {listErr && <p className="err" role="status">Could not load your courses. <button className="small" onClick={() => { setCs(null); setListTry(t => t + 1) }}>Try again</button></p>}
    <div className="pullhost"><div className="grid" ref={gridRef}>{cs?.map(c => <button key={c.id} className="card course" onClick={() => onPick(c.id)}><small>{courseCode(c.name, c.code)} · {c.term}</small><h2>{c.name}</h2>
      {role === 'student' && <p>{c.percent_so_far === null ? 'No grades yet' : <><b>{pct1(c.percent_so_far)}</b> so far <StudentPts id={c.id} /> · rank {c.rank} of {c.class_size}</>}</p>}
      {role === 'teacher' && <CourseStats id={c.id} />}</button>)}</div></div>
    {SAMPLE_MODE && cs !== null && cs.length === 0 && <p className="muted" style={{ maxWidth: 560 }}>This copy has no data of its own. Use Add / Remove Courses to bring in a grade file and the dashboard fills in. Everything stays in this browser.</p>}
    {role === 'teacher' && <OverallAnalysis />}</Shell></>
}

// Teacher home: the same aggregate cards as the faculty overview, pooled over this teacher's own courses only.
function OverallAnalysis() {
  const [d, setD] = useState<TeacherOverall | null>(overallCache); const [err, setErr] = useState(false); const [tick, setTick] = useState(0)
  useEffect(() => { let off = false; teacherOverallData(api).then(x => { overallCache = x; if (!off) setD(x) }).catch(() => { if (!off) setErr(true) }); return () => { off = true } }, [tick])
  const slow = useSlowLoad(!d)
  if (err) return <section className="panel"><h2>Overall Analysis</h2><p className="err" role="status">This section could not load. <button className="small" onClick={() => { setErr(false); setD(null); setTick(t => t + 1) }}>Try again</button></p></section>
  if (!d) return <section className="panel"><h2>Overall Analysis</h2><p className="muted">{slow ? 'Overall analysis is taking longer than expected. Your data is still loading.' : 'Loading...'}</p></section>
  const vis = d.courses.filter(c => c.n >= MIN)
  if (!vis.length) return null
  const one = (x: number) => (Math.round(x * 10) / 10).toFixed(1)
  const share = (a: number, b: number) => pct1(b ? 100 * a / b : 0)
  const n = vis.reduce((a, c) => a + c.n, 0)
  const b25 = vis.reduce((a, c) => a + c.below25_n, 0), b50 = vis.reduce((a, c) => a + c.below50_n, 0), pass = vis.reduce((a, c) => a + c.pass_n, 0)
  const wmean = n ? vis.reduce((a, c) => a + c.mean * c.n, 0) / n : 0
  const it = (id: number) => d.items[id] ?? { graded: 0, total: 0 }
  const gradedAll = vis.reduce((a, c) => a + it(c.id).graded, 0), totalAll = vis.reduce((a, c) => a + it(c.id).total, 0)
  const series: Series[] = vis.map(c => ({ code: c.code, name: c.name, points: c.levels }))
  const head = ['Course', 'Students', 'Average', 'Lowest', 'Highest', 'Pass %', '<25%', '<50%', 'Items', '% done']
  const rows = [...vis.map(c => [c.code, c.n, pct1(c.mean), pct1(c.min), pct1(c.max), share(c.pass_n, c.n), share(c.below25_n, c.n), share(c.below50_n, c.n), it(c.id).graded + ' of ' + it(c.id).total, pct1(c.graded_pct)]),
    ['All courses', d.enrolled, pct1(wmean), pct1(Math.min(...vis.map(c => c.min))), pct1(Math.max(...vis.map(c => c.max))), share(pass, n), share(b25, n), share(b50, n), gradedAll + ' of ' + totalAll, pct1(vis.reduce((a, c) => a + c.graded_pct * c.n, 0) / n)]]
  return <div className="overall faculty"><FacultyOverview d={d} mine
    kpis={<Kpi l="Below 25%" v={share(b25, n)} e={b25 + (b25 === 1 ? ' student' : ' students')} warn />}
    donutExtra={<section className="panel"><h3>Spread across your courses</h3><div className="histwrap"><Hist bins={d.pooledBins} label="Histogram of percent so far across your courses" /></div></section>}
    aside={<section className="panel"><h3>Class average on each graded assessment</h3><p className="muted">One line per course. Only assessments with at least {MIN} students graded.</p><AssessmentLines series={series} /><Legend cs={vis} compact /></section>} />
    <section className="panel"><h3>Course statistics</h3><p className="muted">One row per course, plus all courses combined.</p><Table head={head} rows={rows} /></section></div>}

function StudentPts({ id }: { id: number }) {
  const [t, setT0] = useState(ptsCache.get(id) ?? ''); const setT = (x: string) => { ptsCache.set(id, x); setT0(x) }
  useEffect(() => { api.myCourseSummary(id).then(v => setT(v.graded_max > 0 ? `(${n2(v.points)} of ${n2(v.graded_max)} pts)` : '')).catch(() => {}) }, [id])
  return <span className="muted">{t}</span>
}

function useSlowLoad(active: boolean, ms = 20000) {
  const [slow, setSlow] = useState(false)
  useEffect(() => { setSlow(false); if (!active) return; const t = setTimeout(() => setSlow(true), ms); return () => clearTimeout(t) }, [active, ms])
  return slow
}

function CourseStats({ id }: { id: number }) {
  type CS = { n: number; done: number; total: number; share: number | null; groups: number; gm: number; tm: number }
  const [st, setSt0] = useState<CS | null>(statsCache.get(id) ?? null); const setSt = (x: CS | null) => { statsCache.set(id, x); setSt0(x) }
  const [failed, setFailed] = useState(false)
  useEffect(() => { let off = false; setFailed(false); (async () => { try {
    const o = await api.teacherOverview(id); const n = o.students.length; if (n === 0) { if (!off) setSt({ n, done: 0, total: 0, share: null, groups: 0, gm: 0, tm: 0 }); return }
    const groups = new Set(o.students.map(x => (x.group ?? '').trim()).filter(Boolean)).size
    const v = await api.teacherViewAs(id, o.students[0].student_id); const a = v.assessments.filter(x => !x.is_bonus)
    const g = a.filter(x => x.graded_count > 0); const tm = a.reduce((t, x) => t + x.max_points, 0); const gm = g.reduce((t, x) => t + x.max_points, 0)
    if (!off) setSt({ n, done: g.length, total: a.length, share: tm > 0 ? Math.round(100 * gm / tm) : null, groups, gm, tm }) } catch { if (!off) setFailed(true) } })(); return () => { off = true } }, [id])
  const slow = useSlowLoad(!st && !failed)
  if (failed && !st) return <p className="err cstats">Course stats could not load. Reopen the course to try again.</p>
  if (!st) return <p className="muted cstats">{slow ? 'Course stats are taking longer than expected.' : 'Loading...'}</p>
  return <p className="cstats"><span><b>{st.n}</b> students{st.groups > 0 && <> in <b>{st.groups}</b> groups</>}</span>{st.total > 0 && <span><b>{st.done}</b> of {st.total} items graded</span>}{st.share !== null && <span><b>{pct1(st.share)}</b> of the course graded ({n2(st.gm)} of {n2(st.tm)} pts)</span>}</p>
}

// Placeholder that mirrors the course page's title, stat row and first panel, so the page
// does not flash empty and then jump when the data lands.
function CourseSkeleton() {
  return <div className="skel" aria-hidden="true">
    <div className="skel-line w30" />
    <div className="skel-line w60 tall" />
    <div className="skel-cards">{[0, 1, 2, 3, 4, 5, 6, 7].map(i => <div key={i} className="skel-card" />)}</div>
    <div className="skel-line w100 big" />
    <span className="skel-sr">Loading this course.</span>
  </div>
}

function CourseScreen({ sc, onHome, onBack, onTab }: { sc: Extract<Screen, { s: 'course' }>; onHome: () => void; onBack: () => void; onTab: (i: number) => void }) {
  const [v, setV] = useState<CourseView | null>(null); const [vname, setVname] = useState(sc.viewAs?.name ?? ''); useEffect(() => { if (sc.viewAs && !vname) api.teacherOverview(sc.id).then(o => setVname(o.students.find(x => x.student_id === sc.viewAs!.student_id)?.name ?? '')).catch(() => {}) }, [sc.id, sc.viewAs?.student_id])
  const tab = sc.tab ?? 0; const setTab = (i: number) => onTab(i)
  // sideways swipe across the page moves to the next or previous tab
  const bodyRef = useRef<HTMLDivElement | null>(null); const tabCount = useRef(0)
  useTabSwipe({ surface: () => bodyRef.current, index: () => tab, count: () => tabCount.current, onChange: i => setTab(i) })
  const [ranks, setRanks] = useState<ItemBins[]>([]); const [rk, setRk] = useState<ItemRank[]>([]); const [cs, setCs] = useState<CourseScores | null>(null)
  const [vErr, setVErr] = useState(false); const [vTry, setVTry] = useState(0)
  useEffect(() => { setVErr(false); (sc.viewAs ? api.teacherViewAs(sc.id, sc.viewAs.student_id) : api.myCourseSummary(sc.id)).then(r => { const fin = (a: { name: string }) => /final/i.test(a.name) ? 1 : 0; setV({ ...r, assessments: [...r.assessments].sort((a, b) => fin(a) - fin(b)) }) }).catch(() => setVErr(true)) }, [sc.id, sc.viewAs?.student_id, vTry])
  useEffect(() => { if (!SAMPLE_MODE && sc.role === 'student' && !sc.viewAs) logVisit(sc.id) }, [sc.id, sc.viewAs?.student_id])
  useEffect(() => { if (sc.role === 'student' && !sc.viewAs) try { sessionStorage.setItem('lastCourse', String(sc.id)) } catch { /* ignore */ } }, [sc.id])
  useEffect(() => { api.courseScores(sc.id, sc.viewAs?.student_id).then(setCs).catch(() => setCs(null)) }, [sc.id, sc.viewAs?.student_id])
  useEffect(() => { api.itemRank(sc.id, sc.viewAs?.student_id).then(setRk).catch(() => setRk([])) }, [sc.id, sc.viewAs?.student_id])
  useEffect(() => { api.itemBins(sc.id, sc.viewAs?.student_id).then(setRanks).catch(() => setRanks([])) }, [sc.id, sc.viewAs?.student_id])
  if (!v) return <><Top onHome={onHome} /><main className="wide">{vErr ? <section className="panel"><p className="err" role="status">This course could not load. <button className="small" onClick={() => setVTry(t => t + 1)}>Try again</button></p></section> : <CourseSkeleton />}</main></>
  const tabs = ['Overview', ...v.assessments.map(a => a.name), 'Resources']
  tabCount.current = tabs.length
  return <div className="coursewrap" data-theme={themeOf(sc.id)}><Sample />
    {sc.viewAs && <div className="viewas">Viewing as {vname || 'student'}. Read only. This is exactly what the student sees. <button onClick={onBack}>Exit</button></div>}
    <Top onHome={onHome} /><main className="coursemain"><div className="clayout">
      <aside className="siden"><SideBrand />
        {tabs.map((t, i) => <button key={t} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{t}</button>)}{!sc.viewAs && <SideCourses />}</aside>
      <div className="cbody" ref={bodyRef}><button className="link" onClick={onBack}>← Back</button>
      <small className="muted">{courseCode(v.course.name, v.course.code)} · {v.course.term} · {v.course.instructor}</small><h1>{v.course.name}</h1>
      <nav className="tabs">{tabs.map((t, i) => <button key={t} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{t}</button>)}</nav>
      <div key={tab} className="tabfade">{tab === 0 ? <>
        {(() => {
          const mp = v.percent_so_far
          const gi = v.assessments.filter(a => a.my_points !== null)
          const ip = (a: Assessment) => (a.my_points ?? 0) / a.max_points * 100
          const best = gi.length ? gi.reduce((x, y) => ip(y) > ip(x) ? y : x) : null
          const worst = gi.length ? gi.reduce((x, y) => ip(y) < ip(x) ? y : x) : null
          const last2 = gi.slice(-2), prev = gi.slice(0, -2)
          const avgp = (l: Assessment[]) => l.reduce((t, a) => t + ip(a), 0) / l.length
          const tr = last2.length === 2 && prev.length >= 1 ? avgp(last2) - avgp(prev) : null
          const trendPts = v.assessments.filter(a => !a.is_bonus && a.my_points !== null && a.max_points > 0).map(a => 100 * (a.my_points as number) / a.max_points)
          const trendDir = trendPts.length < 2 ? null : trendPts[trendPts.length - 1] - trendPts[0] > 2 ? 'up' : trendPts[trendPts.length - 1] - trendPts[0] < -2 ? 'down' : 'flat'
          const avgPts = v.class_average_percent === null ? null : v.class_average_percent * v.graded_max / 100
          const diff = avgPts === null || mp === null ? null : v.points - avgPts
          const THR = [[91, 'A+'], [85, 'A'], [80, 'A-'], [77, 'B+'], [74, 'B'], [70, 'B-'], [67, 'C+'], [64, 'C'], [60, 'C-'], [57, 'D+'], [54, 'D'], [50, 'D-']] as const
          const above2 = mp === null ? [] : THR.filter(([t]) => t > Math.round(mp))
          const next = above2.length ? above2[above2.length - 1] : null
          const needPts = next && mp !== null ? Math.max(0, Math.ceil(((next[0] - 0.5) * v.graded_max / 100 - v.points) * 100) / 100) : null
          const beat = cs && mp !== null && cs.n > 1 ? Math.round(100 * cs.scores.filter(s => s < mp).length / (cs.n - 1)) : null
          return <>
            <div className="hero2">
              <div className="stats eight heroonly"><HeroCard v={v} mp={mp} /></div>
              <div className="hero2col">
                <div className="stat teal"><small>Class average</small><b>{avgPts === null ? '-' : n2(avgPts)} <span>of {n2(v.graded_max)} pts</span></b>{diff !== null && <em>you: {diff >= 0 ? '+' : ''}{n2(diff)}</em>}</div>
                <div className="stat"><small>Best item</small><b className="ism">{best ? best.name : '-'}</b>{best && <em>{pct1(ip(best))}</em>}</div>
                <div className="stat"><small>Weakest item</small><b className="ism">{worst ? worst.name : '-'}</b>{worst && <em>{pct1(ip(worst))}</em>}</div>
              </div>
            </div>
            <div className="stats fourcards">
                        <div className="stat trendcard"><small>Trend</small>{trendPts.length ? <>{trendDir && <span className={`dir ${trendDir}`} aria-hidden="true">{trendDir === 'down' ? '\u2212' : trendDir === 'up' ? '+' : '='}</span>}<TrendSpark values={trendPts} />{tr !== null && <em>{pct1(avgp(last2))} lately · {pct1(avgp(prev))} before</em>}</> : <><b>-</b><span className="note">not enough graded items yet</span></>}</div>
            <div className="stat"><small>Next grade</small><b>{next === null ? (mp === null ? '-' : 'A+ reached') : n2(needPts ?? 0) + ' pts'}</b>{next && <em>to reach {next[1]} ({pct1(next[0])})</em>}</div>
            <div className="stat"><small>Credit hours</small><b>{v.course.credit_hours ?? '-'}</b><em>{v.course.credit_hours ? 'set by your instructor' : 'not set yet'}</em></div>
            <div className="stat"><small>You beat</small><b>{pct1(beat)}</b>{beat !== null && <em>of the class</em>}</div>
            </div></> })()}
        {(() => { const reg = v.assessments.filter(a => !a.is_bonus); const tm = reg.reduce((t, a) => t + a.max_points, 0); const gm = reg.filter(a => a.graded_count > 0).reduce((t, a) => t + a.max_points, 0); if (tm <= 0) return null; const done = Math.round(100 * gm / tm)
          const qs = cs && cs.scores.length >= 3 ? stats(cs.scores) : null
          const qOf = (x: number) => !qs ? -1 : x < qs.q1 ? 3 : x < qs.med ? 2 : x < qs.q3 ? 1 : 0
          const QD = [['Q4 (top)', 'var(--rq1)', 'var(--rq2)'], ['Q3', 'var(--rq3)', 'var(--rq4)'], ['Q2', 'var(--rq5)', 'var(--rq6)'], ['Q1 (bottom)', 'var(--rq7)', 'var(--rq8)']] as const
          const qn = [0, 0, 0, 0]; if (qs && cs) cs.scores.forEach(x => { qn[qOf(x)]++ })
          const mine = qs && v.percent_so_far !== null ? qOf(v.percent_so_far) : -1
          return <div className="sumcharts sumdonuts"><section className="panel progress pcompact"><h3>Course progress</h3>
            <div className="ringrow"><SegRing pct={done} label={done + ' percent of the course is graded'} tip={n2(gm) + ' of ' + n2(tm) + ' points graded'} /><ul className="dlegend"><li><span><b>{pct1(done)}</b> of the course is done</span></li><li><span><b>{n2(gm)} of {n2(tm)}</b> points graded</span></li></ul></div></section>
            {qs && cs && <section className="panel"><h3>Students by quartile</h3><div className="ringrow"><SegQuart label="Share of students in each quartile group" parts={QD.map((q, i) => ({ v: qn[i], c: q[1], d: q[2], name: q[0] }))} center={String(cs.n)} hl={mine >= 0 ? mine : undefined} /><ul className="dlegend">{QD.map((q, i) => <li key={q[0]} className={mine === i ? 'me' : undefined}><i style={{ background: q[1] }} />{q[0]}{mine === i && <em className="youtag">you</em>}</li>)}</ul></div></section>}
            {cs && <GradeDonut scores={cs.scores} mine={v.percent_so_far} />}
          </div> })()}
        <section className="panel"><h3>Where you stand</h3>{cs && v.percent_so_far !== null ? <><div className="twocol"><CourseDots r={cs} myPct={v.percent_so_far} myPts={ptsOf(v.percent_so_far, v.graded_max)} avgPts={ptsOf(cs.mean, v.graded_max)} /><HistChart pct={cs.scores} mine={v.percent_so_far} xLabel="Overall score so far (%)" title="Overall class distribution" /></div></> : <p className="muted">{v.percent_so_far === null ? 'No grades for you yet.' : 'The class chart appears when 3 or more students have a grade.'}</p>}</section>
        <section className="panel"><h3>Every item</h3><ItemsChart items={v.assessments} stats={ranks} /></section>
        <section className="panel"><h3>Your score on each assessment vs the class average</h3><ScoreLines items={v.assessments} /></section></>
        : tab === tabs.length - 1 ? <ResourcesEmpty />
        : <section className="panel">{(() => { const a = v.assessments[tab - 1]; const r = rk.find(x => x.assessment_id === a.id)
          const tmAll = v.assessments.filter(x => !x.is_bonus).reduce((t, x) => t + x.max_points, 0)
          const mp = a.my_points === null ? null : a.my_points / a.max_points * 100
          const meanPts = r ? r.mean : null
          const hiPts = r && r.scores.length ? r.scores[0] : null, loPts = r && r.scores.length ? r.scores[r.scores.length - 1] : null
          const wPct = tmAll > 0 && !a.is_bonus ? 100 * a.max_points / tmAll : null
          const impact = a.my_points !== null && a.class_average_points !== null ? a.my_points - a.class_average_points : null
          const d = (x: number) => (x >= 0 ? '+' : '') + n2(x)
          return <>
            <div className="stats icards">
              <div className="stat"><small>Your score</small><b>{a.my_points === null ? '-' : n2(a.my_points)} <span>of {n2(a.max_points)} pts</span></b>{mp !== null && <em>{pct1(mp)}</em>}</div>
              <div className="stat teal"><small>Class average</small><b>{meanPts === null ? '-' : <>{n2(meanPts)} <span>of {n2(a.max_points)} pts</span></>}</b>{a.my_points !== null && meanPts !== null && <em>you: {d(a.my_points - meanPts)} pts</em>}</div>
              <div className="stat"><small>Highest · lowest</small><b>{hiPts === null || loPts === null ? '-' : <>{n2(hiPts)} · {n2(loPts)} <span>of {n2(a.max_points)} pts</span></>}</b>{r && <em>{r.n} graded</em>}</div>
              <div className="stat"><small>Weight in course</small><b>{a.is_bonus ? 'Bonus' : <>{n2(a.max_points)} <span>of {n2(tmAll)} pts</span></>}</b>{a.is_bonus ? <em>+{n2(a.max_points)} pts on top</em> : wPct !== null && <em>{pct1(wPct)} of course</em>}</div>
              <div className="stat"><small>Impact on your total</small><b>{impact === null ? '-' : d(impact) + ' pts'}</b>{impact !== null && <em>vs average</em>}</div>
            </div>
            {r ? <div className="itemrow"><VBar a={a} /><ItemRankDots a={a} r={r} /><ItemHist a={a} r={r} /></div> : <><div className="itemrow"><VBar a={a} /></div><p className="muted">{a.my_points === null ? 'Not graded for you yet.' : 'The class distribution appears when 3 or more students are graded on this item.'}</p></>}
          </> })()}</section>}</div>
      </div></div></main></div>
}

const pf = (n: number) => Number(n.toFixed(1)) + '%'
const qrange = (b: string, o: { q1: number; median: number; q3: number }) => b === 'above Q3' ? pf(o.q3) : b === 'Q2 to Q3' ? pf(o.median) + '-' + pf(o.q3) : b === 'Q1 to Q2' ? pf(o.q1) + '-' + pf(o.median) : pf(o.q1)
const QCOL: Record<string, string> = { 'above Q3': 'var(--rq1)', 'Q2 to Q3': 'var(--rq3)', 'Q1 to Q2': 'var(--rq5)', 'below Q1': 'var(--rq7)' }
const QNAME: Record<string, string> = { 'above Q3': 'Top group', 'Q2 to Q3': 'Upper-middle', 'Q1 to Q2': 'Lower-middle', 'below Q1': 'Bottom group' }
const qpts = (b: string, o: { q1: number; median: number; q3: number }, gm: number) => { const f = (p: number) => n2(p * gm / 100); return gm <= 0 ? '' : b === 'above Q3' ? 'above ' + f(o.q3) + ' pts' : b === 'Q2 to Q3' ? f(o.median) + ' to ' + f(o.q3) + ' pts' : b === 'Q1 to Q2' ? f(o.q1) + ' to ' + f(o.median) + ' pts' : 'below ' + f(o.q1) + ' pts' }
const order = ['above Q3', 'Q2 to Q3', 'Q1 to Q2', 'below Q1', 'no scores'] as const
// Summary thresholds: pass = 60% or more of the graded work so far; "low" = under 25% of the graded work so far.
const PASS_PCT = 50, LOW_PCT = 25
// One row of tabs with a single indicator that slides between them instead of jumping.
const BellIcon = () => <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path d="M12 2.75a5.25 5.25 0 0 0-5.25 5.25v3.3l-1.5 2.7a1 1 0 0 0 .87 1.5h11.76a1 1 0 0 0 .87-1.5l-1.5-2.7V8A5.25 5.25 0 0 0 12 2.75Zm0 18.5a2.75 2.75 0 0 0 2.63-1.95H9.37A2.75 2.75 0 0 0 12 21.25Z" fill="currentColor" /></svg>

const COURSE_TABS = [[undefined, 'Overview'], ['perf', 'Analytics'], ['all', 'Grades'], ['res', 'Resources']] as const
function SlideTabs({ tab, onTab }: { tab?: 'perf' | 'all' | 'res'; onTab: (t?: 'perf' | 'all' | 'res') => void }) {
  const box = useRef<HTMLDivElement | null>(null)
  const ind = useRef<HTMLSpanElement | null>(null)
  useEffect(() => { slideIndicator(box.current, ind.current, true) }, [tab])
  useEffect(() => {
    slideIndicator(box.current, ind.current, false)
    const ro = new ResizeObserver(() => slideIndicator(box.current, ind.current, false))
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  return <div className="ovtabs has-ind" role="tablist" ref={box}>
    <span className="tabind" ref={ind} aria-hidden="true" />
    {COURSE_TABS.map(([k, l]) => <button key={l} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => onTab(k)}>{l}</button>)}
  </div>
}

const sampleCredits: Record<number, number | null> = { 1: 3, 2: null }
function CreditCard({ id, canEdit }: { id: number; canEdit: boolean }) {
  const [val, setVal] = useState<number | null | undefined>(undefined); const [txt, setTxt] = useState(''); const [msg, setMsg] = useState('')
  useEffect(() => { if (SAMPLE_MODE) { setVal(sampleCredits[id] ?? null); setTxt(String(sampleCredits[id] ?? '')); return } sb.from('courses').select('credit_hours').eq('id', id).maybeSingle().then(({ data }) => { const c = (data as { credit_hours?: number | null } | null)?.credit_hours ?? null; setVal(c); setTxt(c === null ? '' : String(c)) }) }, [id])
  const save = async () => {
    const n = txt.trim() === '' ? null : Number(txt)
    if (n !== null && !(n > 0 && n <= 12)) { setMsg('Enter 0.5 to 12'); return }
    if (SAMPLE_MODE) sampleCredits[id] = n
    else { const { error } = await sb.from('courses').update({ credit_hours: n }).eq('id', id); if (error) { setMsg('Could not save'); return } }
    setVal(n); setMsg('Saved'); setTimeout(() => setMsg(''), 1800)
  }
  return <div className="kpi"><small>Credit hours</small>{canEdit ? <b className="chedit"><input inputMode="decimal" aria-label="Credit hours" value={txt} placeholder="3" onChange={e => { setTxt(e.target.value); setMsg('') }} /><button className="small" disabled={val === undefined || String(val ?? '') === txt.trim()} onClick={() => void save()}>Save</button></b> : <b>{val ?? '-'}</b>}<em role="status" aria-live="polite">{msg === 'Saved' ? <><SuccessMark />Saved</> : msg || (val === null ? 'not set, students enter it themselves' : 'students see this')}</em></div>
}
// Course options: a button at the far right of the tab row on a course page, opening a small
// popover with the name and the short code the sidebar shows. Both live in the course's meta file.
function CourseOptions({ id }: { id: number }) {
  const [inst, setInst] = useState(SAMPLE_MODE ? sampleWho === 'instructor' : false)
  useEffect(() => { if (!SAMPLE_MODE) myRole().then(r => setInst(r === 'instructor')) }, [])
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(''); const [code, setCode] = useState('')
  const [orig, setOrig] = useState<{ name: string; code: string } | null>(null)
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState('')
  useClose(open, () => setOpen(false), '.coptwrap')
  useEffect(() => {
    api.teacherCourses().then(l => { const c = l.find(x => x.id === id); if (!c) return; setOrig({ name: c.name, code: c.code }); setName(c.name); setCode(c.code) }).catch(() => {})
  }, [id])
  const save = async () => {
    setBusy(true); setErr(''); setMsg('')
    try { if (SAMPLE_MODE) renameSampleCourse(id, name.trim(), code.trim()); else await saveCourseNames(id, name, code); setMsg('Saved: ' + name.trim() + ' (' + code.trim() + ').'); setTimeout(() => location.reload(), 1200) }
    catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const changed = !!orig && (name.trim() !== orig.name || code.trim() !== orig.code)
  if (!inst) return null
  return <div className="coptwrap">
    <button className="coptbtn" aria-expanded={open} onClick={() => { setOpen(!open); setErr(''); setMsg('') }}>Course options</button>
    {open && <div className="coptpop" role="dialog" aria-label="Course options">
      <div className="copthead"><h3>Course options</h3><button className="small ghost" onClick={() => setOpen(false)}>Close</button></div>
      <label className="coptf">Course name<input value={name} onChange={e => { setName(e.target.value); setMsg(''); setErr('') }} /></label>
      <label className="coptf">Short code<input value={code} maxLength={12} onChange={e => { setCode(e.target.value); setMsg(''); setErr('') }} /></label>
      <div className="coptrow"><button className="small" disabled={busy || !changed} onClick={() => void save()}>{busy ? 'Saving...' : 'Save'}</button><button className="small ghost" disabled={busy || !orig} onClick={() => { if (orig) { setName(orig.name); setCode(orig.code); setErr(''); setMsg('') } }}>Reset</button></div>
      {msg && <p className="small okline" role="status">{/^Saved/.test(msg) && <SuccessMark size={15} />}{msg}</p>}
      {err && <p className="err small" role="alert">{err}</p>}
    </div>}
  </div>
}

function TeacherOverview({ id, tab, onTab, onHome, onBack, onView }: { id: number; tab?: 'perf' | 'all' | 'res'; onTab: (t?: 'perf' | 'all' | 'res') => void; onHome: () => void; onBack: () => void; onView: (s: TeacherRow) => void }) {
  const TABKEYS = [undefined, 'perf', 'all', 'res'] as const
  const mainRef = useRef<HTMLElement | null>(null)
  useTabSwipe({
    surface: () => mainRef.current,
    index: () => Math.max(0, TABKEYS.indexOf(tab as typeof TABKEYS[number])),
    count: () => TABKEYS.length,
    onChange: i => onTab(TABKEYS[i]),
    indicator: () => {
      const box = document.querySelector('.ovtabs') as HTMLElement | null
      const ind = box?.querySelector('.tabind') as HTMLElement | null
      return box && ind ? { box, ind } : null
    }
  })
  const [o, setO] = useState<Overview | null>(null); const [ta, setTa] = useState(false); const [enr, setEnr] = useState(false)
  useEffect(() => { if (!SAMPLE_MODE) myRole().then(r => setTa(r === 'ta')) }, [])
  const [course, setCourse] = useState<CourseRow | undefined>()
  useEffect(() => { api.teacherCourses().then(l => setCourse(l.find(c => c.id === id))) }, [id])
  // The Below 25% and Below 50% tiles open the same list at that line. Closed by default, and closed again
  // when the teacher moves to another course, so the Overview looks the same as before until it is asked for.
  const [lowTier, setLowTier] = useState<25 | 50 | null>(null)
  useEffect(() => { setLowTier(null) }, [id])
  const [codes, setCodes] = useState<Record<string, string>>({}); const [items, setItems] = useState<Assessment[] | null>(null); const [views, setViews] = useState<Record<string, CourseView> | null>(null); const [viewsAll, setViewsAll] = useState(false)
  // The Overview only needs one student's view: each assessment in it already carries the class-wide
  // graded count and class average. Fetching a view per student here made this page issue one request
  // per enrolled student before it could draw anything (17 on STAT 2240, one per head in a bigger class).
  useEffect(() => {
    setItems(null); setViews(null); setViewsAll(false)
    api.teacherOverview(id).then(ov => {
      const first = ov.students[0]
      if (!first) { setItems([]); setViews({}); setViewsAll(true); return }
      return api.teacherViewAs(id, first.student_id).then(v => { setItems(v.assessments); setViews({ [first.student_id]: v }) })
    }).catch(() => { setItems([]); setViews({}) })
  }, [id])
  // Analytics and All Students need every student's own item scores. They are fetched when one of
  // those tabs opens, not on the way to the Overview.
  useEffect(() => {
    if (viewsAll || !o || (tab !== 'perf' && tab !== 'all')) return
    let live = true
    Promise.all(o.students.map(s => api.teacherViewAs(id, s.student_id).then(v => [s.student_id, v] as const).catch(() => null)))
      .then(vs => { if (!live) return; setViews(Object.fromEntries(vs.filter((x): x is [string, CourseView] => x !== null))); setViewsAll(true) })
    return () => { live = false }
  }, [id, tab, o, viewsAll])
  const reload = () => { api.teacherOverview(id).then(setO); if (!SAMPLE_MODE) courseStudentCodes(id).then(l => setCodes(Object.fromEntries(l.filter(x => x.code).map(x => [x.email, x.code!])))).catch(() => {}) }
  useEffect(() => { reload() }, [id])
  if (!o) return <main className="wide" />
  const pcts = o.students.map(x => x.percent_so_far).filter((x): x is number => x !== null); const mn = pcts.length ? Math.min(...pcts) : null; const mx = pcts.length ? Math.max(...pcts) : null
  const reg = (items ?? []).filter(x => !x.is_bonus); const gItems = (items ?? []).filter(x => x.graded_count > 0); const pItems = (items ?? []).filter(x => x.graded_count === 0)
  const tm = reg.reduce((t, x) => t + x.max_points, 0); const gm = reg.filter(x => x.graded_count > 0).reduce((t, x) => t + x.max_points, 0); const done = tm > 0 ? Math.round(100 * gm / tm) : null
  const f1 = (v: number | null) => pct1(v)
  const avg = pcts.length ? pcts.reduce((t, v) => t + v, 0) / pcts.length : null; const passN = pcts.filter(v => v >= PASS_PCT).length; const lowN = pcts.filter(v => v < LOW_PCT).length; const halfN = pcts.filter(v => v < 50).length
  const gp = (pct: number | null) => pct === null || items === null || gm <= 0 ? '' : ptsOf(pct, gm)
  const sp = (x: TeacherRow) => x.percent_so_far === null ? '' : x.percent_so_far > 0 ? `${n2(x.points)} of ${n2(x.points * 100 / x.percent_so_far)} pts` : `0 of ${n2(gm)} pts`
  const lo = o.students.find(x => x.percent_so_far === mn); const hi = o.students.find(x => x.percent_so_far === mx)
  // under the chosen line, lowest first, so the student in real danger is the first name he reads
  const under = (t: number) => o.students.filter(x => x.percent_so_far !== null && x.percent_so_far < t).sort((a, b) => (a.percent_so_far as number) - (b.percent_so_far as number))
  const lowRows = lowTier === null ? [] : under(lowTier)
  const instr = (views && o.students[0] && views[o.students[0].student_id]?.course.instructor) || ''
  // the list opens inside the tile grid, right under the tile that opened it
  const lowPanel = lowTier === null ? null : <section className="panel lowlist" id="lowlist" aria-label={'Students below ' + lowTier + '%'}>
    <div className="lowhead"><h3>Students below {lowTier}% <span className="lowcount">{lowRows.length}</span></h3><div className="lowtools"><span className="lowtier" role="group" aria-label="Threshold"><button className={lowTier === LOW_PCT ? 'on' : ''} aria-pressed={lowTier === LOW_PCT} onClick={() => setLowTier(LOW_PCT)}>Below {LOW_PCT}%</button><button className={lowTier === 50 ? 'on' : ''} aria-pressed={lowTier === 50} onClick={() => setLowTier(50)}>Below 50%</button></span><button className="small ghost" onClick={() => setLowTier(null)}>Close</button></div></div>
    <p className="muted lownote">Lowest first. Send Alert opens the message in your own mail app, written and addressed, ready for you to send. Nothing is sent from here.</p>
    {lowRows.length === 0 ? <p className="muted">No student in this course is below {lowTier}%.</p> : <ul className="lowrows">{lowRows.map(s => <li key={s.student_id} className="lowrow">
      <div className="lowname"><b>{s.name || s.email}</b><small>{s.email}</small></div>
      <span className="lowpct">{pct1(s.percent_so_far)}</span>
      <a className="alertbtn" href={lowGradeMailto({ email: s.email, name: s.name, percent: s.percent_so_far as number, points: s.points, gradedMax: gm, courseName: course?.name ?? '', courseCode: course?.code ?? '', term: course?.term, instructor: instr, threshold: lowTier })} title={'Write the alert email to ' + (s.name || s.email)}><BellIcon />Send Alert</a>
    </li>)}</ul>}
  </section>
  return <main className="wide" ref={mainRef}><button className="link" onClick={onBack}>← Courses</button><div className="tabrow"><SlideTabs tab={tab} onTab={onTab} /><CourseOptions id={id} /></div>{ta && <p className="muted">TA view: this course only, read only.</p>}
    {tab === undefined ? <div className="ovgrid"><div className="ovmain">
    <section className="summary"><h2>Course Summary</h2>
    <div className="kpis">
      <div className="kpi"><small>Average</small><b>{avg === null ? '-' : pct1(avg)}</b><em>{avg !== null && gm > 0 ? n2(avg * gm / 100) + ' of ' + n2(gm) + ' pts' : 'class mean so far'}</em></div>
      <div className="kpi"><small>Lowest</small><b>{f1(mn)}</b><em>{lo && gm > 0 ? n2(lo.points) + ' of ' + n2(gm) + ' pts' : ''}</em></div>
      <div className="kpi"><small>Highest</small><b>{f1(mx)}</b><em>{hi && gm > 0 ? n2(hi.points) + ' of ' + n2(gm) + ' pts' : ''}</em></div>
      <div className="kpi"><small>Pass rate</small><b>{pcts.length ? pct1(100 * passN / pcts.length) : '-'}</b><em>{passN} of {pcts.length} at {PASS_PCT}% or more</em></div>
      <button type="button" className={'kpi warn kpibtn' + (lowTier === LOW_PCT ? ' on' : '')} aria-expanded={lowTier === LOW_PCT} aria-controls="lowlist" title={under(LOW_PCT).length ? 'Show the ' + under(LOW_PCT).length + ' student' + (under(LOW_PCT).length === 1 ? '' : 's') + ' below ' + LOW_PCT + '%' : 'No student is below ' + LOW_PCT + '%'} onClick={() => setLowTier(t => t === LOW_PCT ? null : LOW_PCT)}><span className="kpihead"><small>Below {LOW_PCT}%</small><i className="kpi-chev" aria-hidden="true">{lowTier === LOW_PCT ? '\u25B4' : '\u25BE'}</i></span><b>{lowN}</b><em>{pcts.length ? pct1(100 * lowN / pcts.length) : pct1(0)} of {pcts.length} students</em></button>
      {lowTier === LOW_PCT && lowPanel}
      <button type="button" className={'kpi warn kpibtn' + (lowTier === 50 ? ' on' : '')} aria-expanded={lowTier === 50} aria-controls="lowlist" title={under(50).length ? 'Show the ' + under(50).length + ' student' + (under(50).length === 1 ? '' : 's') + ' below 50%' : 'No student is below 50%'} onClick={() => setLowTier(t => t === 50 ? null : 50)}><span className="kpihead"><small>Below 50%</small><i className="kpi-chev" aria-hidden="true">{lowTier === 50 ? '\u25B4' : '\u25BE'}</i></span><b>{halfN}</b><em>{pcts.length ? pct1(100 * halfN / pcts.length) : pct1(0)} of {pcts.length} students</em></button>
      {lowTier === 50 && lowPanel}
      <CreditCard id={id} canEdit={!ta} />
    </div>
    </section>
    <div className="sumcharts sumdonuts">{done !== null && <section className="panel progress pcompact"><h3>Course progress</h3><div className="ringrow"><SegRing pct={done} label={done + ' percent of the course is graded'} tip={gItems.length + ' of ' + (items ?? []).length + ' items graded so far'} /><ul className="dlegend"><li><span><b>{pct1(done)}</b> of the course is done</span></li><li><span><b>{gItems.length} of {(items ?? []).length}</b> items graded</span></li></ul></div></section>}
      <section className="panel"><h3>Students by quartile</h3><div className="ringrow"><SegQuart label="Share of students in each quartile group" parts={[{ v: o.students.filter(x => x.bucket === 'above Q3').length, c: 'var(--rq1)', d: 'var(--rq2)', name: 'Q4 (top)', tip: o.students.filter(x => x.bucket === 'above Q3').map(x => x.name || x.email).join('\n') }, { v: o.students.filter(x => x.bucket === 'Q2 to Q3').length, c: 'var(--rq3)', d: 'var(--rq4)', name: 'Q3', tip: o.students.filter(x => x.bucket === 'Q2 to Q3').map(x => x.name || x.email).join('\n') }, { v: o.students.filter(x => x.bucket === 'Q1 to Q2').length, c: 'var(--rq5)', d: 'var(--rq6)', name: 'Q2', tip: o.students.filter(x => x.bucket === 'Q1 to Q2').map(x => x.name || x.email).join('\n') }, { v: o.students.filter(x => x.bucket === 'below Q1').length, c: 'var(--rq7)', d: 'var(--rq8)', name: 'Q1 (bottom)', tip: o.students.filter(x => x.bucket === 'below Q1').map(x => x.name || x.email).join('\n') }]} center={String(o.students.filter(x => x.bucket !== 'no scores').length)} /><ul className="dlegend">{[['Q4 (top)', 'above Q3', 'var(--rq1)'], ['Q3', 'Q2 to Q3', 'var(--rq3)'], ['Q2', 'Q1 to Q2', 'var(--rq5)'], ['Q1 (bottom)', 'below Q1', 'var(--rq7)']].map(([nm, bk, c], qi) => { const n = o.students.filter(x => x.bucket === bk).length, st = pcts.length ? stats(pcts) : null, top = st ? [st.max, st.q3, st.med, st.q1][qi] : null; return <li key={bk}><i style={{ background: c }} />{nm}<b>{top !== null ? `${pct1(top)} (${n} stu)` : n}</b></li> })}</ul></div></section>
      <GradeDonut scores={o.students.filter(x => x.percent_so_far !== null).map(x => x.percent_so_far as number)} /></div>
    <div className="sumcharts trendrow"><section className="panel sc-trend"><h3>Level across assessments</h3><p className="muted">Class average on each graded assessment.</p>{items === null ? <p className="muted">Loading...</p> : <ClassTrend items={items} />}</section>
      <section className="panel spreadcard"><h3>How the class is spread</h3><HistChart pct={pcts} mine={null} xLabel="Percent so far" title="" tall /></section></div>
    </div>
    <aside className="panel itemspanel itm"><h3>Items</h3>{items === null ? <p className="muted">Loading...</p> : <>
      <div className="itm-sec"><span>Graded</span><em>{gItems.length}</em></div>{gItems.length === 0 && <p className="muted itm-none">Nothing graded yet.</p>}{gItems.map(x => <div key={x.id} className="itm-row done"><i /><div className="itm-name"><span>{x.name}</span>{x.graded_count < o.students.length && <small>{x.graded_count} of {o.students.length} graded</small>}</div><b>{x.max_points} pts</b></div>)}
      <div className="itm-sec pend"><span>Pending</span><em>{pItems.length}</em></div>{pItems.length === 0 && <p className="muted itm-none">Nothing pending.</p>}{pItems.map(x => <div key={x.id} className="itm-row"><i /><div className="itm-name"><span>{x.name}</span></div><b>{x.max_points} pts</b></div>)}</>}</aside></div> : tab === 'perf' ? <><PerfDetails o={o} items={items} views={viewsAll ? views : null} />
    <p className="muted">Groups are based on percent so far (graded items only).</p>
    <div className="qgrid">{order.filter(b => b !== 'no scores').map(b => { const rows = o.students.filter(s => s.bucket === b)
      return <section key={b} className={'panel bucket qcard ' + b.replace(/ /g, '-')}><div className="qhead"><div className="qtitle"><i style={{ background: QCOL[b] }} /><b>{QNAME[b]}</b><span className="qbadge">{rows.length}</span></div><small>{qpts(b, o, gm)}</small></div>
        {rows.length === 0 ? <p className="muted">No students.</p> : <ul className="qlist">{rows.map(s => <li key={s.student_id}><div className="qrow"><span className="qname">{s.name || s.email}</span><b>{s.percent_so_far === null ? '-' : n2(s.points) + ' (' + pf(s.percent_so_far) + ')'}</b></div></li>)}</ul>}</section> })}</div>
    {o.students.some(s => s.bucket === 'no scores') && <section className="panel bucket"><h3>no scores <span>({o.students.filter(s => s.bucket === 'no scores').length})</span></h3><ul className="qlist">{o.students.filter(s => s.bucket === 'no scores').map(s => <li key={s.student_id}><div className="qrow"><span className="qname">{s.name || s.email}</span><b>-</b></div></li>)}</ul></section>}
</> : tab === 'res' ? <ResourcesEmpty /> : <AllStudents o={o} items={items} views={viewsAll ? views : null} onView={onView} course={id} courseName={course?.name} onChanged={reload} />}
  </main>
}

// emails from pasted text or a CSV: any separator; an optional name goes on the same line as ONE email
function parseEmails(text: string) {
  const out: { email: string; name: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const found = line.match(/[^\s,;"'<>()]+@[^\s,;"'<>()]+/g)
    if (found) { const name = found.length === 1 ? line.replace(found[0], '').replace(/["';<>()]/g, ' ').split(',').map(x => x.trim()).filter(Boolean).join(' ') : ''; found.forEach(e => out.push({ email: e, name })) }
    else if (/\S+@|@\S+/.test(line)) out.push({ email: line.trim(), name: '' })   // looks like an email but malformed: the server reports it
  }
  return out
}
function EnrollPanel({ course, courseName, onDone }: { course: number; courseName?: string; onDone: () => void }) {
  const [text, setText] = useState(''); const [res, setRes] = useState<EnrollRow[] | null>(null); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false)
  const rows = parseEmails(text)
  const go = async () => { setMsg(''); setBusy(true); try { setRes(await enrollStudents(course, rows)); setText(''); onDone() } catch (x) { setMsg((x as Error).message) } setBusy(false) }
  const count = (k: string) => res?.filter(r => r.status === k).length ?? 0
  const withCodes = res?.filter(r => r.code) ?? []
  const csv = () => { const t = 'email,name,invite code\r\n' + withCodes.map(r => [r.email, r.name ?? '', r.code].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + t], { type: 'text/csv' })); a.download = 'invite_codes.csv'; a.click() }
  return <section className="panel"><h3>Enroll students</h3>
    <p className="muted">Paste emails (one per line, or separated by commas), or choose a CSV file. A name can follow the email on the same line. Students already in another course are just added to this one.</p>
    <textarea rows={6} style={{ width: '100%' }} value={text} onChange={e => setText(e.target.value)} placeholder={'ali.hassan@uofcanada.edu.eg, Ali Hassan\nsara@uofcanada.edu.eg'} />
    <p><input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { const x = await f.text(); setText(t => (t ? t + '\n' : '') + x) } }} /></p>
    {msg && <p className="err" role="alert" aria-live="assertive">{msg}</p>}
    <button className="primary" disabled={busy || rows.length === 0} onClick={go}>{busy ? 'Working...' : `Enroll ${rows.length} email${rows.length === 1 ? '' : 's'}`}</button>
    {res && <><p className="ok">New: {count('new')} · Added to this course: {count('added')} · Already in it: {count('already')}{count('duplicate') > 0 && ` · Repeated in your list: ${count('duplicate')}`}{count('invalid') > 0 && ` · Bad email: ${count('invalid')}`}{count('staff') > 0 && ` · Staff email, skipped: ${count('staff')}`}</p>
      {res.some(r => ['invalid', 'duplicate', 'staff'].includes(r.status)) && <table><tbody>{res.filter(r => ['invalid', 'duplicate', 'staff'].includes(r.status)).map((r, i) => <tr key={i}><td>{r.email}</td><td>{r.status === 'invalid' ? 'not a valid email' : r.status === 'duplicate' ? 'repeated' : 'staff, skipped'}</td></tr>)}</tbody></table>}
      {withCodes.length > 0 && <><h3>Invite codes</h3>
        <table><tbody>{withCodes.map(r => <tr key={r.email}><td>{r.name}<br /><small className="muted">{r.email}</small></td><td><b>{r.code}</b>{r.status !== 'new' && <><br /><small className="muted">existing student</small></>}<br /><a className="small mailbtn" href={inviteMailto(r.email, r.name, r.code!, courseName)}>Send invitation</a></td></tr>)}</tbody></table>
        <button className="small" onClick={csv}>Download codes (CSV)</button> <button className="small" onClick={() => navigator.clipboard?.writeText(withCodes.map(r => `${r.email}\t${r.code}`).join('\n')).then(() => setMsg(''), () => {})}>Copy all</button></>}</>}
  </section>
}
export default function App() { return <AppInner /> }
function StudentSearchBox({ onOpen, inline, onClose }: { onOpen: (id: string) => void; inline?: boolean; onClose?: () => void }) {
  const [q, setQ] = useState(''); const [hits, setHits] = useState<Found[]>([]); const [err, setErr] = useState('')
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    let live = true; const t = setTimeout(() => (SAMPLE_MODE ? Promise.resolve([{ id: 'sample', name: 'Sample Student', email: 'student@sample.edu' }] as Found[]) : searchStudents(q.trim())).then(h => { if (live) { setHits(h); setErr('') } }).catch(x => live && setErr((x as Error).message)), 250)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  if (inline) return <div className="ssearch inline"><input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') onClose?.() }} placeholder="Find a student: type a name or email" aria-label="Find a student" autoComplete="off" />
    <div className="sresults">{err && <p className="err">{err}</p>}
    {q.trim().length >= 2 && hits.length === 0 && !err && <p className="muted nores">No student found.</p>}
    {hits.length > 0 && <ul className="hits">{hits.map(h => <li key={h.id}><button className="hit" onClick={() => onOpen(h.id)}>{h.name || h.email}<br /><small className="muted">{h.email}</small></button></li>)}</ul>}</div></div>
  return <div className="ssearch"><label>Find a student<input value={q} onChange={e => setQ(e.target.value)} placeholder="Type a name or email" autoComplete="off" /></label>
    {err && <p className="err">{err}</p>}
    {q.trim().length >= 2 && hits.length === 0 && !err && <p className="muted">No student found.</p>}
    {hits.length > 0 && <ul className="hits">{hits.map(h => <li key={h.id}><button className="hit" onClick={() => onOpen(h.id)}>{h.name || h.email}<br /><small className="muted">{h.email}</small></button></li>)}</ul>}</div>
}
function ProfileScreen({ id, onHome, onBack, onView }: { id: string; onHome: () => void; onBack: () => void; onView: (course: number, st: TeacherRow) => void }) {
  const [p, setP] = useState<Profile | null>(null); const [err, setErr] = useState('')
  const [lock, setLock] = useState<LockState | null>(null); const [unlocking, setUnlocking] = useState(false)
  const [unlockMsg, setUnlockMsg] = useState<{ ok: boolean; m: string } | null>(null)
  useEffect(() => { studentProfile(id).then(setP).catch(x => setErr((x as Error).message)) }, [id])
  useEffect(() => { if (!SAMPLE_MODE) teacherLockState(id).then(setLock).catch(() => setLock(null)) }, [id])
  const unlock = async () => {
    setUnlocking(true); setUnlockMsg(null)
    try { await teacherUnlock(id); setLock({ locked: false, minutes: 0, fails: 0 }); setUnlockMsg({ ok: true, m: 'Unlocked. This student can sign in again now.' }) }
    catch (x) { setUnlockMsg({ ok: false, m: (x as Error).message }) }
    finally { setUnlocking(false) }
  }
  if (err) return <Shell onHome={onHome} onBack={onBack}><button className="link" onClick={onBack}>← Back</button><p className="err">{err}</p></Shell>
  if (!p) return <Top onHome={onHome} />
  const one = p.courses.length === 1 ? p.courses[0].course.name : undefined
  return <Shell onHome={onHome} onBack={onBack}><button className="link" onClick={onBack}>← Back</button><h1>{p.name || p.email}</h1>
    <p className="muted">{p.email}</p>
    <section className="panel"><h3>Account</h3>{p.signed_up ? <p><b>Registered</b>: he has an account.</p> : <p>Not registered yet. Invite code: <b>{p.code}</b>{p.code && <><br /><a className="small mailbtn" href={inviteMailto(p.email, p.name, p.code, one)}>Send invitation</a></>}</p>}
      {p.signed_up && lock?.locked && <><p className="err" role="status">Sign-in locked for {lock.minutes} more minute{lock.minutes === 1 ? '' : 's'} after {lock.fails} wrong passwords in a row.</p>
        <p><button className="small" disabled={unlocking} onClick={unlock}>{unlocking ? 'Unlocking...' : 'Unlock sign-in'}</button></p></>}
      {unlockMsg && <p className={unlockMsg.ok ? 'ok' : 'err'} role="status">{unlockMsg.m}</p>}</section>
    {p.courses.length === 0 && <p className="muted">No courses you can see.</p>}
    {p.courses.map(v => <section className="panel" key={v.course.id}><h3>{v.course.name}</h3>
      <div className="stats"><div className="stat"><small>So far</small><b>{pct1(v.percent_so_far)}</b>{v.percent_so_far !== null && <em>{n2(v.points)} of {n2(v.graded_max)} pts</em>}{v.grade && <em><span className="lgrade">{v.grade.letter}</span> · GP {v.grade.gp.toFixed(1)}</em>}</div>
        <div className="stat"><small>Rank</small><b>{v.percent_so_far === null ? '-' : v.rank} <span>of {v.class_size}</span></b></div>
        <div className="stat teal"><small>Class average</small><b>{pct1(v.class_average_percent)}</b>{v.class_average_percent !== null && <em>{ptsOf(v.class_average_percent, v.graded_max)}</em>}</div></div>
      <table><tbody>{v.assessments.map(a => <tr key={a.id}><td>{a.name}<br /><small className="muted">{a.category}{a.is_bonus ? ' · bonus' : ''}</small></td><td><b>{a.my_points === null ? 'not graded' : a.my_points}</b> / {a.max_points}<br /><small className="muted">class avg {a.class_average_points === null ? '-' : a.class_average_points}</small></td></tr>)}</tbody></table>
      <p><button className="small" onClick={() => onView(v.course.id, { student_id: p.id, name: p.name || p.email, email: p.email, group: null, points: v.points, percent_so_far: v.percent_so_far, rank: v.rank, bucket: 'no scores' })}>View as student</button></p></section>)}
  </Shell>
}
function PasswordScreen({ recovery, onHome }: { recovery: boolean; onHome: () => void }) {
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState(''); const [done, setDone] = useState(false)
  return <><Sample /><Shell onHome={onHome} narrow><h1>{recovery ? 'Choose a new password' : 'Change password'}</h1>
    <form className="panel" onSubmit={async e => { e.preventDefault(); setErr(''); if (pw !== pw2) { setErr('The two passwords are not the same.'); return } try { await changePassword(pw); setDone(true) } catch (x) { setErr((x as Error).message) } }}>
      <label>New password (8 or more characters)<input type="password" required minLength={8} value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></label>
      <label>Type it again<input type="password" required minLength={8} value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" /></label>
      {err && <p className="err">{err}</p>}{done && <p className="ok">Password changed.</p>}
      <button className="primary" type="submit">Save password</button>
      <p className="muted"><a href="#" onClick={e => { e.preventDefault(); onHome() }}>{done ? 'Continue' : 'Cancel'}</a></p>
    </form></Shell></>
}

function CodesScreen({ onHome, onBack }: { onHome: () => void; onBack: () => void }) {
  const [staff, setStaff] = useState<Staff[]>([]); const [groups, setGroups] = useState<Record<number, CourseCode[]>>({}); const [open, setOpen] = useState<number | null>(null); const [courses, setCourses] = useState<CourseRow[]>([])
  const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [sel, setSel] = useState<number[]>([]); const [msg, setMsg] = useState(''); const [q, setQ] = useState('')
  const [isInst, setIsInst] = useState(false); useEffect(() => { myRole().then(r => setIsInst(r === 'instructor')) }, [])
  const load = () => { staffList().then(setStaff).catch(() => setStaff([])); api.teacherCourses().then(cs => { setCourses(cs); Promise.all(cs.map(c => courseStudentCodes(c.id).then(l => [c.id, l] as const))).then(r => setGroups(Object.fromEntries(r))) }) }
  useEffect(load, [])
  const run = async (f: () => Promise<unknown>, ok?: string) => { setMsg(''); try { await f(); if (ok) setMsg(ok); load() } catch (x) { setMsg((x as Error).message) } }
  const cname = (id: number) => courses.find(c => c.id === id)?.name ?? '#' + id
  const tas = staff.filter(s => s.role === 'ta')
  return <Shell onHome={onHome} onBack={onBack}><button className="link" onClick={onBack}>← Courses</button><h1>Codes</h1>
    <p className="muted">Private. Give each person only his own code. A code works once, with his own email.</p>
    {msg && <p className="ok" role="status" aria-live="polite">{msg}</p>}
    {isInst && <section className="panel"><h3>TAs</h3>
      {tas.length === 0 && <p className="muted">No TAs yet.</p>}
      <table><tbody>{tas.map(t => <tr key={t.email}><td>{t.name ?? ''}<br /><small className="muted">{t.email}</small><br /><small className="muted">{t.courses.map(cname).join(', ') || 'no course'}</small></td>
        <td><b>{t.signed_up ? 'Registered' : t.code}</b><br /><small className="muted">{t.signed_up ? 'has an account' : 'not registered yet'}</small></td>
        <td><div className="tacol">{!t.signed_up && t.code && <a className="small mailbtn" href={taInviteMailto(t.email, t.name, t.code, t.courses.map(cname))}>Send invitation</a>}
          {t.signed_up && <button className="small" onClick={() => confirm('Remove his login? He gets a NEW code and registers again.') && run(async () => { await staffReset(t.email); await staffNewCode(t.email) }, 'Login removed and a NEW code was made. Press Send invitation next to him.')}>Reset account</button>}
          
          <button className="link tiny" onClick={() => confirm('Remove this TA completely?') && run(() => staffRemove(t.email))}>Remove TA</button></div></td></tr>)}</tbody></table>
      <h3 style={{ marginTop: 18 }}>Add a TA</h3>
      <label>University email<input value={email} onChange={e => setEmail(e.target.value)} placeholder="name@uofcanada.edu.eg" /></label>
      <label>Name<input value={name} onChange={e => setName(e.target.value)} /></label>
      <p className="muted">Courses this TA can see:</p>
      {courses.map(c => <label key={c.id} className="chk"><input type="checkbox" checked={sel.includes(c.id)} onChange={e => setSel(e.target.checked ? [...sel, c.id] : sel.filter(x => x !== c.id))} /> {c.name}</label>)}
      <button className="primary" onClick={() => run(async () => { const c = await staffSave(email, name, sel); prompt('TA saved. His invite code (copy it and send it to him):', c); setEmail(''); setName(''); setSel([]) })}>Save TA and show his code</button>
    </section>}
    <section className="panel"><h3>Students by course</h3><label>Search<input value={q} onChange={e => setQ(e.target.value)} placeholder="name or email (searches every course)" /></label>
      {courses.map(c => { const all = groups[c.id] ?? []; const ql = q.trim().toLowerCase(); const list = all.filter(x => !ql || (x.name ?? '').toLowerCase().includes(ql) || x.email.includes(ql)); const reg = all.filter(x => x.signed_up).length; const isOpen = open === c.id || (ql !== '' && list.length > 0)
        return <div key={c.id} className="group"><button className="grouphead" onClick={() => setOpen(open === c.id ? null : c.id)}><span><b>{c.name}</b><br /><small className="muted">{all.length} students · {reg} registered · {all.length - reg} to invite</small></span><span>{isOpen ? '▲' : '▼'}</span></button>
          {isOpen && <table><tbody>{list.map(x => <tr key={x.email} className="crow"><td>{x.name || x.email}</td>
            <td>{!x.signed_up && x.code && <a className="small mailbtn" href={inviteMailto(x.email, x.name, x.code, c.name)}>Send invitation</a>}</td></tr>)}
            {list.length === 0 && <tr><td className="muted">No match.</td></tr>}</tbody></table>}</div> })}
      <p className="muted">A student in two courses appears in both groups. If someone forgot their password, press Reset account (course overview for students, TA table for TAs), then Send invitation.</p></section>
  </Shell>
}

function Bars({ vals, labels, every }: { vals: number[]; labels: string[]; every: number }) {
  const W = 640, H = 110, max = Math.max(1, ...vals), bw = W / vals.length
  return <svg viewBox={`0 0 ${W} ${H + 16}`} className="chart" role="img">
    {vals.map((v, i) => <g key={i}><rect x={i * bw + 1} y={H - v / max * (H - 8)} width={Math.max(1, bw - 2)} height={v > 0 ? Math.max(2, v / max * (H - 8)) : 0} rx={2} fill="var(--cv-232463)" />
      {i % every === 0 && <text x={i * bw + bw / 2} y={H + 12} textAnchor="middle" fontSize={12} fill="var(--cv-8a7a68)">{labels[i]}</text>}</g>)}
  </svg>
}

function LoginsScreen({ onHome, onBack }: { onHome: () => void; onBack: () => void }) {
  const [courses, setCourses] = useState<CourseRow[]>([]); const [cid, setCid] = useState<number | null>(null)
  const [a, setA] = useState<LoginActivity | null>(null); const [err, setErr] = useState('')
  const [fac, setFac] = useState(false)
  useEffect(() => { api.isFaculty().then(setFac).catch(() => setFac(false)) }, [])
  useEffect(() => { api.teacherCourses().then(cs => { setCourses(cs); setCid(cs[0]?.id ?? null) }).catch(e => setErr((e as Error).message)) }, [])
  useEffect(() => { if (cid === null) return; setA(null); setErr(''); api.teacherLoginActivity(cid).then(setA).catch(e => setErr((e as Error).message)) }, [cid])
  const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const days: { day: string; n: number }[] = []; const hours: { hour: number; n: number }[] = []
  if (a) {
    const dm = new Map(a.days.map(d => [d.day, d.n])), hm = new Map(a.hours.map(h => [h.hour, h.n]))
    for (let i = 29; i >= 0; i--) { const k = new Date(Date.now() - i * 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); days.push({ day: k, n: dm.get(k) ?? 0 }) }
    for (let h = 0; h < 24; h++) hours.push({ hour: h, n: hm.get(h) ?? 0 })
  }
  return <Shell onHome={onHome} onBack={onBack}><button className="link" onClick={onBack}>← Courses</button><h1>Statistics</h1>
    <p className="muted">Teachers only. Who signed in, how often, and when. Cairo time.</p>
    {err && <p className="muted">{err}</p>}
    <div className="chiprow">{courses.map(c => <button key={c.id} className={'chip' + (c.id === cid ? ' on' : '')} onClick={() => setCid(c.id)}>{courseCode(c.name, c.code)}</button>)}</div>
    {cid !== null && !a && !err && <p className="muted">Loading...</p>}
    {a && <>
      <div className="stats">
        <div className="stat"><small>This week</small><b>{a.students.filter(s => s.logins_7d > 0).length} <span>of {a.students.length}</span></b><em>students signed in</em></div>
        <div className="stat"><small>Last 30 days</small><b>{a.students.filter(s => s.logins_30d > 0).length} <span>of {a.students.length}</span></b><em>students signed in</em></div>
        <div className="stat"><small>Never</small><b>{a.students.filter(s => !s.last_login).length}</b><em>never signed in</em></div>
        <div className="stat"><small>Sign-ins</small><b>{a.students.reduce((t, s) => t + s.logins_30d, 0)}</b><em>in the last 30 days</em></div>
      </div>
      <section className="panel"><h3>Sign-ins per day, last 30 days</h3><Bars vals={days.map(d => d.n)} labels={days.map(d => d.day.slice(8))} every={5} /><p className="muted">Each bar counts the students who signed in that day.</p></section>
      <section className="panel"><h3>Time of day, last 30 days</h3><Bars vals={hours.map(h => h.n)} labels={hours.map(h => String(h.hour))} every={3} /></section>
      <section className="panel"><h3>Students</h3>
        <table className="lt"><tbody>{a.students.map(s => <tr key={s.name}><td>{s.name}</td><td>{s.last_login ? fmt(s.last_login) : 'never'}</td>
          <td>{s.logins_7d} this week<br /><small className="muted">{s.logins_30d} this month · {s.visits_30d} course opens</small></td></tr>)}</tbody></table></section>
      <section className="panel"><h3>Recent activity</h3>
        <table className="lt"><tbody>{a.recent.map((r, i) => <tr key={i}><td>{r.name}</td><td>{r.kind === 'visit' ? 'Opened the course' : 'Signed in'}</td><td>{fmt(r.at)}</td></tr>)}</tbody></table></section>
    </>}
    {fac && <SiteVisits report={api.generatorReport} />}
  </Shell>
}

function FacultyScreen({ tab, onTab, onHome, onBack }: { tab: number; onTab: (t: number) => void; onHome: () => void; onBack: () => void }) {
  const [d, setD] = useState<FacultyData | null>(null); const [err, setErr] = useState(false)
  useEffect(() => { api.facultyData().then(setD).catch(() => setErr(true)) }, [])
  return <div className="themed" data-theme={themeOf(0)}><Sample /><Top onHome={onHome} /><aside className="siden"><SideBrand /><HomeBtn onClick={onHome} /></aside>
    <main className="wide faculty">{err ? <><h1>Faculty Dashboard</h1><p className="muted">This page is not available for this account.</p></> : !d ? <p className="muted">Loading...</p> : <FacultyBody d={d} tab={tab} onTab={onTab} report={api.generatorReport} />}</main></div>
}
function GeneratorScreen() {
  const ref = useRef<HTMLIFrameElement>(null)
  const sync = () => {
    const doc = ref.current?.contentDocument
    if (!doc) return
    const on = document.documentElement.dataset.edin === '1'
    const have = doc.getElementById('edin-gen')
    if (on && !have) {
      const link = doc.createElement('link')
      link.id = 'edin-gen'
      link.rel = 'stylesheet'
      link.href = '/edin-generator.css'
      doc.head.appendChild(link)
    }
    if (!on && have) have.remove()
  }
  useEffect(() => {
    sync()
    const obs = new MutationObserver(sync)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-edin'] })
    return () => obs.disconnect()
  }, [])
  return <div className="genfull"><iframe ref={ref} className="genframe" src="/generator/?embed=1" title="Course Outline Generator" onLoad={sync} /></div>
}
function SideBrand() {
  const edin = useEdin()
  const [who, setWho] = useState<'instructor' | 'ta' | 'student' | null>(whoCache)
  const [fac, setFac] = useState(false)
  useEffect(() => { whoAmI().then(setWho).catch(() => setWho(null)) }, [])
  useEffect(() => { if (!SAMPLE_MODE) api.isFaculty().then(setFac).catch(() => setFac(false)) }, [])
  const dashName = who === 'student' ? 'Student Dashboard' : 'Teacher Dashboard'
  return <div className="sbrand slogo"><img className="fulllogo" src={edin ? '/edin-logo.svg' : '/crest_cairo.jpg'} alt={edin ? 'EDIN, Education and Innovation Campus' : 'University of Prince Edward Island, Cairo Campus'} /><span className="sname">{dashName}</span></div>
}
function PhotoCropper({ src, onCancel, onDone }: { src: { url: string; w: number; h: number }; onCancel: () => void; onDone: (b: Blob) => void }) {
  const SIZE = 240, MINZ = 1, MAXZ = 4
  const [zoom, setZoom] = useState(1)
  const [off, setOff] = useState({ x: 0, y: 0 })
  const stage = useRef<HTMLDivElement>(null)
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const gest = useRef<{ mode: 'drag' | 'pinch'; sx: number; sy: number; ox: number; oy: number; d0: number; z0: number } | null>(null)
  const base = SIZE / Math.min(src.w, src.h)
  const s = base * zoom
  const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v))
  const limX = Math.max(0, (src.w * s - SIZE) / 2), limY = Math.max(0, (src.h * s - SIZE) / 2)
  const x = clamp(off.x, limX), y = clamp(off.y, limY)
  const z = (v: number) => Math.max(MINZ, Math.min(MAXZ, v))
  const dist = () => { const a = [...pts.current.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) }
  useEffect(() => {
    const el = stage.current; if (!el) return
    const wheel = (e: WheelEvent) => { e.preventDefault(); setZoom(v => z(v - e.deltaY * 0.0015)) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.current.size === 1) gest.current = { mode: 'drag', sx: e.clientX, sy: e.clientY, ox: x, oy: y, d0: 0, z0: zoom }
    else if (pts.current.size === 2) gest.current = { mode: 'pinch', sx: 0, sy: 0, ox: 0, oy: 0, d0: dist(), z0: zoom }
  }
  const move = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gest.current; if (!g) return
    if (g.mode === 'drag' && pts.current.size === 1) setOff({ x: clamp(g.ox + e.clientX - g.sx, limX), y: clamp(g.oy + e.clientY - g.sy, limY) })
    else if (g.mode === 'pinch' && pts.current.size >= 2 && g.d0 > 0) setZoom(z(g.z0 * dist() / g.d0))
  }
  const up = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId)
    if (pts.current.size === 0) gest.current = null
    else if (pts.current.size === 1) { const [p] = [...pts.current.values()]; gest.current = { mode: 'drag', sx: p.x, sy: p.y, ox: x, oy: y, d0: 0, z0: zoom } }
  }
  const finish = async () => {
    const N = 320, side = SIZE / s
    const cx = src.w / 2 - x / s, cy = src.h / 2 - y / s
    const img = new Image(); img.src = src.url; await img.decode()
    const c = document.createElement('canvas'); c.width = N; c.height = N
    c.getContext('2d')!.drawImage(img, cx - side / 2, cy - side / 2, side, side, 0, 0, N, N)
    c.toBlob(b => { if (b) onDone(b) }, 'image/jpeg', 0.9)
  }
  return <div className="cropwrap">
    <div ref={stage} className="cropstage" style={{ width: SIZE, height: SIZE }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img src={src.url} alt="" draggable={false} style={{ width: src.w * s, height: src.h * s, left: (SIZE - src.w * s) / 2 + x, top: (SIZE - src.h * s) / 2 + y }} />
    </div>
    <input className="cropslider" type="range" min={MINZ} max={MAXZ} step={0.01} value={zoom} onChange={e => setZoom(z(Number(e.target.value)))} aria-label="Zoom" />
    <p className="crophint">Drag the picture to move it, use the slider or scroll to zoom.</p>
    <div className="cropacts"><button className="link" onClick={onCancel}>Cancel</button><button className="primary" onClick={finish}>Use this photo</button></div>
  </div>
}
function PhotoScreen({ onHome }: { onHome: () => void }) {
  const [p, setP] = useState<Prof | null>(null); const [pick, setPick] = useState<Blob | null>(null); const [prev, setPrev] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false)
  const [nm, setNm] = useState(''); const [nerr, setNerr] = useState(''); const [nmsg, setNmsg] = useState('')
  useEffect(() => { if (p) setNm(p.name) }, [p])
  const [crop, setCrop] = useState<{ url: string; w: number; h: number } | null>(null)
  const load = () => myProfile().then(setP).catch(() => {})
  useEffect(() => { load() }, [])
  const show = prev || p?.photo || ''
  return <><Sample /><Shell onHome={onHome} narrow><h1>Profile photo</h1>
    <div className="panel photobox">
      {crop ? <PhotoCropper src={crop} onCancel={() => { URL.revokeObjectURL(crop.url); setCrop(null) }} onDone={b => { URL.revokeObjectURL(crop.url); setCrop(null); setPick(b); setPrev(URL.createObjectURL(b)) }} />
        : <>{show ? <img className="avatar big" src={show} alt="" /> : <span className="avatar big noimg">{PersonIcon}</span>}
      <p className="muted">{show ? '' : 'No photo yet. A person icon shows instead.'}</p>
      <label className="filebtn">Choose a picture<input type="file" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; setErr(''); setMsg(''); try { const bmp = await createImageBitmap(f); setCrop({ url: URL.createObjectURL(f), w: bmp.width, h: bmp.height }) } catch (x) { setErr((x as Error).message) } }} /></label></>}
      {err && <p className="err" role="alert" aria-live="assertive">{err}</p>}{msg && <p className="ok" role="status" aria-live="polite">{msg}</p>}
      {pick && <button className="primary" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await savePhoto(pick); setPick(null); setPrev(''); setMsg('Photo saved.'); await load() } catch (x) { setErr((x as Error).message) } setBusy(false) }}>Save photo</button>}
      {p?.photo && !pick && <button className="link" onClick={async () => { setErr(''); try { await removePhoto(); setMsg('Photo removed.'); await load() } catch (x) { setErr((x as Error).message) } }}>Remove my photo</button>}
      <p className="muted"><a href="#" onClick={e => { e.preventDefault(); onHome() }}>Back</a></p>
    </div>
    <form className="panel" onSubmit={async e => { e.preventDefault(); setNerr(''); setNmsg(''); try { await saveMyName(nm); setNmsg('Name saved.'); dispatchEvent(new Event('me-updated')) } catch (x) { setNerr((x as Error).message) } }}>
      <label>Your name<input required maxLength={80} value={nm} onChange={e => setNm(e.target.value)} /></label>
      {nerr && <p className="err">{nerr}</p>}{nmsg && <p className="ok">{nmsg}</p>}
      <button className="primary" disabled={!nm.trim()}>Save name</button>
    </form></Shell></>
}

function PlannerScreen({ course, onHome }: { course?: number; onHome: () => void }) {
  const [staff, setStaff] = useState<boolean | null>(null)
  const [cs, setCs] = useState<CourseRow[] | null>(null); const [id, setId] = useState<number | null>(null); const [v, setV] = useState<CourseView | null>(null)
  const [studs, setStuds] = useState<TeacherRow[]>([]); const [stud, setStud] = useState<string | null>(null)
  useEffect(() => { whoAmI().then(r => setStaff(r === 'instructor' || r === 'ta')).catch(() => setStaff(false)) }, [])
  useEffect(() => {
    if (staff === null) return
    ;(staff ? api.teacherCourses() : api.myCourses()).then(l => {
      setCs(l)
      let last = course ?? Number((() => { try { return sessionStorage.getItem('lastCourse') } catch { return null } })())
      if (!l.some(c => c.id === last)) last = l[0]?.id
      setId(last ?? null)
    }).catch(() => setCs([]))
  }, [staff])
  // Staff plan on a chosen student's marks: the same data the course page already reads through view-as.
  useEffect(() => { if (!staff || id === null) return; setStuds([]); setStud(null); api.teacherOverview(id).then(o => setStuds(o.students)).catch(() => setStuds([])) }, [staff, id])
  useEffect(() => {
    if (id === null) return
    if (!staff) { setV(null); api.myCourseSummary(id).then(setV).catch(() => setV(null)); return }
    setV(null); if (!stud) return
    api.teacherViewAs(id, stud).then(setV).catch(() => setV(null))
  }, [id, staff, stud])
  return <><Sample /><Shell onHome={onHome} home><h1>GPA Planner</h1>
    {cs === null ? <p className="muted">Loading...</p> : cs.length === 0 ? <p className="muted">{staff ? 'You have no courses yet.' : 'You are not enrolled in a course yet.'}</p> : <>
      <div className="wi-pick"><label>Course <select value={id ?? ''} onChange={e => setId(Number(e.target.value))}>{cs.map(c => <option key={c.id} value={c.id}>{courseCode(c.name, c.code)} · {c.name}</option>)}</select></label>
        {staff && <label>Student <select value={stud ?? ''} onChange={e => setStud(e.target.value || null)}><option value="">Choose a student</option>{studs.map(x => <option key={x.student_id} value={x.student_id}>{x.name || x.email}</option>)}</select></label>}</div>
      {v ? <WhatIf key={v.course.id + ':' + (stud ?? '')} v={v} /> : <p className="muted">{staff ? (stud ? 'Loading...' : 'Choose a student to plan their grades.') : 'Loading...'}</p>}<HowItWorks /></>}
  </Shell></>
}

function frameCfg(sc: Screen): { theme: string; home?: boolean; current?: number; tool?: string } | null {
  switch (sc.s) {
    case 'picker': case 'planner': return { theme: '6', home: true }
    case 'load': return { theme: '6', tool: 'load' }
    case 'logins': return { theme: '6', tool: 'logins' }
    case 'profile': case 'codes': case 'photo': case 'password': return { theme: '6' }
    case 'overview': return { theme: themeOf(sc.id), current: sc.id }
    default: return null
  }
}
function Frame({ sc, onHome, routeKey, onSwipeBack, children }: { sc: Screen; onHome: () => void; routeKey: string; onSwipeBack: () => void; children: React.ReactNode }) {
  const cfg = frameCfg(sc)
  const box = useRef<HTMLDivElement | null>(null)
  const [who, setWho] = useState<string | null | undefined>(whoCache ?? undefined)
  useEffect(() => { if (who === undefined || !(who === 'instructor' || who === 'ta' || who === 'student')) whoAmI().then(setWho).catch(() => setWho(null)) }, [sc.s])
  // a course page is one step down from the course list, so it can be swiped away
  const swipeable = sc.s === 'course' || sc.s === 'overview'
  const swipeOn = useRef(swipeable); swipeOn.current = swipeable
  const backTo = useRef(onSwipeBack); backTo.current = onSwipeBack
  const swipe = useRef<SwipeBack | null>(null)
  const setEdge = useCallback((el: HTMLDivElement | null) => {
    swipe.current?.detach(); swipe.current = null
    if (!el) return
    swipe.current = attachSwipeBack({
      edge: () => el,
      // the framed screens keep their content in .themed > main; the student course
      // page has its own layout, and .cbody is the part that is not the sidebar
      panel: () => (box.current?.querySelector(':scope > main') as HTMLElement | null) || (document.querySelector('.coursewrap .cbody') as HTMLElement | null) || (document.querySelector('.coursewrap > main') as HTMLElement | null),
      enabled: () => swipeOn.current,
      onBack: () => backTo.current()
    })
  }, [])
  useEffect(() => {
    swipe.current?.reset()
    const target = (box.current?.querySelector(':scope > main') as HTMLElement | null) || (document.querySelector('.coursewrap .cbody') as HTMLElement | null)
    // opening a course card: the page expands in, fast then slowing, 350ms
    if (sc.s === 'course' || sc.s === 'overview') expandIn(target)
    else contentIn(target)
  }, [routeKey])
  const edge = <div className="swedge" ref={setEdge} aria-hidden="true" style={{ pointerEvents: swipeable ? 'auto' : 'none' }} />
  if (!cfg) return <>{children}{edge}</>
  const known = who === 'instructor' || who === 'ta' || who === 'student'
  if (!known) return <FrameCtx.Provider value={{ known: false }}><SampleBanner /><Top onHome={onHome} />{children}{edge}</FrameCtx.Provider>
  return <FrameCtx.Provider value={{ known: true }}><SampleBanner /><div className="themed" data-theme={cfg.theme} ref={box}><Top onHome={onHome} /><aside className="siden"><SideBrand />{!cfg.home && <HomeBtn onClick={onHome} />}<SideCourses current={cfg.current} /><SideTools active={cfg.tool} /></aside>{children}</div>{edge}</FrameCtx.Provider>
}

function Shell({ onHome, onBack, narrow, home, tool, children }: { onHome: () => void; onBack?: () => void; narrow?: boolean; home?: boolean; tool?: string; children: React.ReactNode }) {
  const [who, setWho] = useState<string | null | undefined>(whoCache ?? undefined)
  useEffect(() => { whoAmI().then(setWho).catch(() => setWho(null)) }, [])
  const known = who === 'instructor' || who === 'ta' || who === 'student'
  const fr = useContext(FrameCtx)
  if (fr) return fr.known ? <main className={'wide' + (narrow ? ' nr' : '')}>{children}</main> : <main className={narrow ? 'narrow' : undefined}>{children}</main>
  if (!known) return <><Top onHome={onHome} /><main className={narrow ? 'narrow' : undefined}>{children}</main></>
  return <div className="themed" data-theme="6"><Top onHome={onHome} /><aside className="siden"><SideBrand />{!home && <HomeBtn onClick={onHome} />}<SideCourses /><SideTools active={tool} /></aside><main className={'wide' + (narrow ? ' nr' : '')}>{children}</main></div>
}

function SideTools({ active }: { active?: string }) {
  const [w, setW] = useState<string>(whoCache ?? '')
  useEffect(() => { whoAmI().then(r => setW(String(r))).catch(() => setW('')) }, [])
  if (w !== 'instructor' && w !== 'ta') return null
  return <div className="scourses stsec"><small>Tools</small><button className={active === 'generator' ? 'on' : ''} onClick={() => { location.hash = '/generator' }}>Course Outline Generator</button><button className={active === 'load' ? 'on' : ''} onClick={() => { location.hash = '/load' }}>Load Analysis</button><button className={active === 'logins' ? 'on' : ''} onClick={() => { location.hash = '/logins' }}>Statistics</button></div>
}
function SideCourses({ current }: { current?: number }) {
  const [cs, setCs] = useState<CourseRow[]>(coursesCache ?? [])
  useEffect(() => { whoAmI().then(r => (r === 'student' ? api.myCourses() : api.teacherCourses())).then(c => { coursesCache = c; setCs(c) }).catch(() => setCs([])) }, [])
  if (cs.length < 2) return null
  return <div className="scourses"><small>My courses</small>{cs.map(c => <button key={c.id} className={c.id === current ? 'on' : ''} onClick={() => { location.hash = 'course-' + c.id }}>{courseCode(c.name, c.code)}</button>)}</div>
}

const finLast = (a: { name: string }) => /final/i.test(a.name) ? 1 : 0
const stats = (v: number[]) => {
  const n = v.length; if (n === 0) return null
  const s = [...v].sort((a, b) => a - b); const q = (p: number) => { const i = (n - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo) }
  const mean = v.reduce((t, x) => t + x, 0) / n; const varc = n > 1 ? v.reduce((t, x) => t + (x - mean) ** 2, 0) / (n - 1) : 0
  return { n, mean, med: q(0.5), q1: q(0.25), q3: q(0.75), min: s[0], max: s[n - 1], varc, sd: Math.sqrt(varc) }
}
function PerfDetails({ o, items, views }: { o: Overview; items: Assessment[] | null; views: Record<string, CourseView> | null }) {
  const pcts = o.students.map(x => x.percent_so_far).filter((x): x is number => x !== null); const t = stats(pcts)
  if (items === null || views === null) return <p className="muted">Loading...</p>
  if (!t) return <p className="muted">No scores yet.</p>
  const g = [...items].filter(a => a.graded_count > 0 && !a.is_bonus).sort((a, b) => finLast(a) - finLast(b))
  const cats = [...new Set(g.map(a => a.category))]
  const catPct = (c: string) => Object.values(views).map(v => { const its = v.assessments.filter(a => a.category === c && a.graded_count > 0 && !a.is_bonus && a.my_points !== null); const mx = its.reduce((s, a) => s + a.max_points, 0); return mx > 0 ? 100 * its.reduce((s, a) => s + (a.my_points as number), 0) / mx : null }).filter((x): x is number => x !== null)
  const d = (x: number) => x.toFixed(1)
  return <div className="perf">
    <section className="panel"><h3>Spread of total scores</h3><p className="muted">Percent so far, all {t.n} students with scores.</p>
      <div className="kpis kpis4"><div className="kpi"><small>Mean</small><b>{pct1(t.mean)}</b><em>median {pct1(t.med)}</em></div><div className="kpi"><small>Standard deviation</small><b>{d(t.sd)}</b><em>percentage points</em></div><div className="kpi"><small>Variance</small><b>{d(t.varc)}</b><em>square of the standard deviation</em></div><div className="kpi"><small>Range</small><b>{d(t.max - t.min)}</b><em>{pct1(t.min)} to {pct1(t.max)} · IQR {d(t.q3 - t.q1)}</em></div></div>
      <div className="pair"><div><DistChart pct={pcts} title="Distribution of total scores" xLabel="Percent so far" curve /></div><div className="avwrap"><h4>Average of each assessment</h4><div className="avgbars">{g.map(a => { const p = a.class_average_points === null ? null : 100 * a.class_average_points / a.max_points; return <div key={a.id} className="avrow"><span className="avn">{a.name}</span><div className="avtrack"><div className="avfill" style={{ width: (p ?? 0) + '%' }} /></div><b>{p === null ? '-' : pct1(p)}</b><small className="muted">{a.class_average_points === null ? '' : n2(a.class_average_points) + ' of ' + n2(a.max_points) + ' pts'}</small></div> })}</div></div></div></section>
    <section className="panel"><h3>Score distribution by category</h3><p className="muted">Each student's percent on the graded items of the category. Dashed lines: mean (navy) and median (grey).</p>
      <div className="catgrid">{cats.map(c => { const v = catPct(c); const s = stats(v); return <div key={c} className="catcard"><h4>{c}</h4>{s ? <><DistChart pct={v} title="" xLabel="Percent in category" mean={s.mean} median={s.med} />
        <table className="keyfig"><tbody><tr><td>Students</td><td>{s.n}</td><td>Mean</td><td>{pct1(s.mean)}</td></tr><tr><td>Median</td><td>{pct1(s.med)}</td><td>Std dev</td><td>{d(s.sd)}</td></tr><tr><td>Lowest</td><td>{pct1(s.min)}</td><td>Highest</td><td>{pct1(s.max)}</td></tr><tr><td>Q1</td><td>{pct1(s.q1)}</td><td>Q3</td><td>{pct1(s.q3)}</td></tr></tbody></table></> : <p className="muted">No scores yet.</p>}</div> })}</div></section>
  </div>
}
function AllStudents({ o, items, views, onView, course, courseName, onChanged }: { o: Overview; items: Assessment[] | null; views: Record<string, CourseView> | null; onView: (s: TeacherRow) => void; course: number; courseName?: string; onChanged: () => void }) {
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [addOpen, setAddOpen] = useState(false); const [askDel, setAskDel] = useState(false); const [delBusy, setDelBusy] = useState(false); const [delMsg, setDelMsg] = useState(''); const [isInst, setIsInst] = useState(false)
  useEffect(() => { if (!SAMPLE_MODE) myRole().then(r => setIsInst(r === 'instructor')).catch(() => {}) }, [])
  const [shake, setShake] = useState(false)
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null)
  if (items === null || views === null) return <p className="muted">Loading...</p>
  const cols = [...items].sort((a, b) => finLast(a) - finLast(b))
  const val = (s: TeacherRow, k: string): number | null => k === 'total' ? s.percent_so_far : ((views[s.student_id]?.assessments ?? []).find(a => String(a.id) === k)?.my_points ?? null)
  const byName = (a: TeacherRow, b: TeacherRow) => a.name.trim().localeCompare(b.name.trim(), undefined, { sensitivity: 'base' })
  const rows = [...o.students].sort((a, b) => {
    if (!sort) return byName(a, b)
    const x = val(a, sort.k), y = val(b, sort.k)
    if (x === null && y === null) return byName(a, b)
    if (x === null) return 1
    if (y === null) return -1
    return x === y ? byName(a, b) : (x - y) * sort.dir
  })
  const clickSort = (k: string) => setSort(p => (p && p.k === k ? { k, dir: p.dir === 1 ? -1 : 1 } : { k, dir: 1 }))
  const arrow = (k: string) => sort && sort.k === k ? (sort.dir === 1 ? ' \u25B2' : ' \u25BC') : ''
  const asort = (k: string | null) => k === null ? (sort === null ? 'ascending' : 'none') : (sort && sort.k === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none')
  const ksort = (k: string | null) => (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (k === null) setSort(null); else clickSort(k) } }
  const allOn = rows.length > 0 && rows.every(r => sel.has(r.student_id))
  const toggle = (id: string) => setSel(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const mailList = rows.filter(r => sel.has(r.student_id) && r.email).map(r => r.email)
  const enc = mailList.map(a => encodeURIComponent(a).replace(/%40/g, '@')).join(',')
  const mailtoTo = 'mailto:' + enc, mailtoBcc = 'mailto:?bcc=' + enc
  const tooLong = mailtoBcc.length > 1900   // very long mailto links are cut by Windows and mail apps: use Outlook on the web then
  const web = (k: string) => 'https://outlook.office.com/mail/deeplink/compose?' + k + '=' + encodeURIComponent(mailList.join(';'))
  const mailUrl = tooLong ? web('to') : mailtoTo, bccUrl = tooLong ? web('bcc') : mailtoBcc
  const noneTicked = () => { setShake(true); setTimeout(() => setShake(false), 500) }
  return <section className="panel allst"><p className="muted">Click a name to see the dashboard exactly as that student sees it. Only teachers can see this tab.</p>
    <div className="mailbar"><input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(rows.map(r => r.student_id)))} />{mailList.length === 0 ? <><button className={'mailgo' + (shake ? ' shake' : '')} title="Tick students first" onClick={noneTicked}>Email</button><button className={'mailgo' + (shake ? ' shake' : '')} title="Tick students first" onClick={noneTicked}>BCC</button></> : <><a className="mailgo" href={mailUrl} {...(tooLong ? { target: '_blank', rel: 'noopener noreferrer' } : {})} title="Write an email to the ticked students">Email ({mailList.length})</a><a className="mailgo" href={bccUrl} {...(tooLong ? { target: '_blank', rel: 'noopener noreferrer' } : {})} title="Write an email with the ticked students in BCC">BCC ({mailList.length})</a></>}<span className="mbright"><button className="mailgo" onClick={() => setAddOpen(!addOpen)}>{addOpen ? 'Close' : 'Add student'}</button>{isInst && <button className={'mailgo mbdel' + (sel.size === 0 ? ' off' : '') + (shake ? ' shake' : '')} aria-disabled={sel.size === 0} title={sel.size === 0 ? 'Tick students first' : 'Remove the ticked students from this course'} onClick={() => { if (sel.size === 0) noneTicked(); else { setDelMsg(''); setAskDel(true) } }}>{sel.size > 0 ? `Delete (${sel.size})` : 'Delete'}</button>}</span></div>
    {askDel && <div className="delask" role="alertdialog"><span>Remove {sel.size} student{sel.size === 1 ? '' : 's'} from this course? They will no longer see it.</span><button className="mailgo mbdel on" disabled={delBusy} onClick={async () => { setDelBusy(true); setDelMsg(''); try { await removeFromCourse(course, [...sel]); setSel(new Set()); setAskDel(false); onChanged() } catch (x) { setDelMsg((x as Error).message) } setDelBusy(false) }}>{delBusy ? 'Removing...' : 'Yes, remove'}</button><button className="mailgo ghost" disabled={delBusy} onClick={() => setAskDel(false)}>Cancel</button>{delMsg && <span className="err" role="alert" aria-live="assertive">{delMsg}</span>}</div>}
    {addOpen && <EnrollPanel course={course} courseName={courseName} onDone={onChanged} />}
    <div className="allwrap"><table className="allt"><thead><tr><th scope="col" className="sticky sortable" tabIndex={0} aria-sort={asort(null)} onClick={() => setSort(null)} onKeyDown={ksort(null)} title="Sort A to Z by first name">Student{!sort && ' \u25B2'}</th>{cols.map(a => <th key={a.id} scope="col" className="sortable" tabIndex={0} aria-sort={asort(String(a.id))} onClick={() => clickSort(String(a.id))} onKeyDown={ksort(String(a.id))} title="Click to sort, click again to reverse">{a.name}{arrow(String(a.id))}<br /><small>/ {n2(a.max_points)}</small></th>)}<th scope="col" className="tot sortable" tabIndex={0} aria-sort={asort('total')} onClick={() => clickSort('total')} onKeyDown={ksort('total')} title="Click to sort, click again to reverse">Total{arrow('total')}</th></tr></thead>
      <tbody>{rows.map(s => { const v = views[s.student_id]; const by = new Map((v?.assessments ?? []).map(a => [a.id, a.my_points])); return <tr key={s.student_id}><td className="sticky"><label className="ckhit"><input type="checkbox" className="rowck" checked={sel.has(s.student_id)} onChange={() => toggle(s.student_id)} aria-label="Select" /></label><button className="namebtn" title={s.name} onClick={() => onView(s)}>{s.name || s.email}</button></td>{cols.map(a => { const p = by.get(a.id); return <td key={a.id}>{p === null || p === undefined ? <span className="muted">-</span> : n2(p)}</td> })}<td className="tot"><b>{pct1(s.percent_so_far)}</b><br /><small>{s.percent_so_far === null ? '' : n2(s.points) + ' pts'}</small></td></tr> })}</tbody></table></div></section>
}

const ordn = (n: number) => { const t = n % 100, u = n % 10; return n + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th') }
function HeroCard({ v, mp }: { v: CourseView; mp: number | null }) {
  const T = Math.max(v.course.max_total, v.graded_max, 0.0001), got = Math.max(0, v.points), gm = Math.min(Math.max(v.graded_max, got), T)
  const lost = Math.max(0, gm - got), rem = Math.max(0, T - gm), R = 56, C = 2 * Math.PI * R
  const e = Math.min(C, C * got / T), l = Math.min(C - e, C * lost / T), pct = Math.round(100 * got / T)
  const line = mp === null ? 'No grades in this course yet.' : `You're ${ordn(v.rank)} of ${v.class_size} in this course.`
  return <div className="stat hero">
    <small>Your standing</small>
    <div className="heroring-wrap">
      <svg className="heroring" viewBox="0 0 140 140" role="img" aria-label={`${pct} percent of the course total earned`} style={{ '--C': C } as React.CSSProperties}>
        <circle cx="70" cy="70" r={R} className="hr-track" />
        {l > 0 && <circle cx="70" cy="70" r={R} className="hr-lost" strokeDasharray={`${l} ${C - l}`} strokeDashoffset={-e} />}
        {e > 0 && <circle cx="70" cy="70" r={R} className="hr-got" strokeDasharray={`${e} ${C - e}`} />}
      </svg>
      <div className="heronum"><b>{pct1(pct)}</b></div>
    </div>
    <div className="herobody">
      <h4>{line}</h4>
      <div className="hero3"><span><label><i className="d got" />Achieved</label><b data-roll="1">{n2(got)}</b></span><span><label><i className="d lost" />Lost</label><b data-roll="1">{n2(lost)}</b></span><span><label><i className="d rem" />Remaining</label><b data-roll="1">{n2(rem)}</b></span>{v.grade?.letter && <b className="heroletter">{v.grade.letter}</b>}</div>
    </div>
  </div>
}

