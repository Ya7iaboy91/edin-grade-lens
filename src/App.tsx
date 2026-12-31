import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from './api'
import { decodeCsvBytes, type MergeMode } from './csv'
import { contentIn } from './spring'
import { TabRow } from './TabRow'
import { attachSwipeBack, type SwipeBack } from './swipe'
import { useTabSwipe } from './tabswipe'
import { createPortal, flushSync } from 'react-dom'
import { reduced } from './motion'
import { mountGenerator, type GenStatus } from './genhost'
import { WhatIf, HowItWorks, GradeDonut } from './whatif'
import { AppraisalTool } from './appraisalview'
import { SEASONS, parseTerm, termYears, type Season } from './terms'
import { setTermOverride } from './supa'
import { courseNameFromFile } from './csv'
import { CourseReport, SemesterReport, saveCourseSheet, svgSnapshot } from './report'
import { FacultyBody, SiteVisits, Overview as FacultyOverview, AssessmentLines, Legend, Table, Kpi, Hist, MIN, type FacultyData, type Series } from './faculty'
import { teacherOverallData, type TeacherOverall } from './overall'
import { Donut, SegRing, SegQuart, ClassTrend, DistChart, ItemSpread, ItemRanks, HistDensity, BoxPlot, Bar, ItemPolygon, ItemsChart, ScoreLines, VBar, ItemRankDots, CourseDots, ItemHist, HistChart, TrendSpark } from './charts'
import type { Assessment, CourseScores, ItemBins, ItemMissing, ItemScored, ItemRank, ItemStats, CourseRow, CourseView, Overview, Role, TeacherRow } from './types'
// The crest is imported so the build can inline it: the single-file copy then shows it with no file
// next to it, and the dev server still serves it the same way.
import edinLogo from './assets/edin-logo.svg'
import crestLogo from './assets/crest_cairo.jpg'
// One person uses this build: the teacher who owns the courses in data/courses/.
// There is no sign-in, so the role is always the teacher's.
let whoCache: 'instructor' | 'ta' | 'student' | null = 'instructor'
let coursesCache: CourseRow[] | null = null
const statsCache = new Map<number, any>(); const ptsCache = new Map<number, string>(); let overallCache: TeacherOverall | null = null
const whoAmI = (): Promise<'instructor' | 'ta' | 'student' | null> => Promise.resolve('instructor')
type Screen = { s: 'generator' } | { s: 'item'; course: number; at: number } | { s: 'appraisal' } | { s: 'semester' } | { s: 'report'; id: number; from?: 'semester' | 'overview' } | { s: 'planner'; course?: number } | { s: 'load' } | { s: 'picker'; role: Role } | { s: 'course'; role: Role; id: number; viewAs?: TeacherRow; fromProfile?: string; tab?: number; fromTab?: 'perf' | 'all' | 'groups' | 'res' } | { s: 'overview'; id: number; tab?: 'perf' | 'all' | 'groups' | 'res' }

// A stable key per screen so the content transition can tell one route from the next.
const routeKey = (sc: Screen) => {
  const id = 'id' in sc ? String(sc.id) : ''
  const tab = 'tab' in sc ? String(sc.tab ?? '') : ''
  const as = 'viewAs' in sc && sc.viewAs ? String(sc.viewAs.student_id) : ''
  return sc.s + '|' + id + '|' + tab + '|' + as
}
// Where a swipe back lands when there is no in-app history entry to step back to.
const backScreen = (s: Screen): Screen => {
  if (s.s === 'course' && s.viewAs) return { s: 'overview', id: s.id, tab: s.fromTab }
  return { s: 'picker', role: 'teacher' }
}
// Each screen has its own address (#/...), so Refresh stays on the page and Back steps through screens.
const toHash = (s: Screen): string => {
  switch (s.s) {
    case 'picker': return '#/courses'
    case 'generator': return '#/generator'
    case 'planner': return '#/planner' + (s.course ? '/' + s.course : '')
    case 'load': return '#/load'
    case 'appraisal': return '#/appraisal'
    case 'semester': return '#/semester'
    case 'report': return '#/report/' + s.id + (s.from === 'overview' ? '/from/overview' : '')
    case 'item': return '#/item/' + s.course + '/' + s.at
    case 'overview': return '#/overview/' + s.id + (s.tab ? '/tab/' + s.tab : '')
    case 'course': {
      const t = s.tab ? '/tab/' + s.tab : ''
      if (s.viewAs) return (s.fromProfile ? '#/student/' + s.fromProfile + '/course/' + s.id : '#/overview/' + s.id) + '/view/' + s.viewAs.student_id + t
      return '#/course/' + s.id + t
    }
  }
}
// Only teacher addresses exist now: the course list, a course overview, and view-as-a-student.
const parseHash = (h: string): Screen => {
  if (h === '#generator') h = '#/generator'
  else if (h.startsWith('#course-')) h = '#/overview/' + h.slice(8)
  const teacher: Screen = { s: 'picker', role: 'teacher' }
  if (!h.startsWith('#/')) return teacher
  const p = h.slice(2).split('/').filter(Boolean); const num = (x?: string) => { const n = Number(x); return Number.isInteger(n) && n > 0 ? n : null }
  const k = p[0]
  const tabOf = (a: string[]) => { const i = a.indexOf('tab'); return i >= 0 ? (num(a[i + 1]) ?? 0) : 0 }
  if (k === 'generator') return { s: 'generator' }
  if (k === 'load') return { s: 'load' }
  if (k === 'appraisal') return { s: 'appraisal' }
  if (k === 'semester') return { s: 'semester' }
  if (k === 'report' && num(p[1])) return { s: 'report', id: num(p[1])!, from: p[2] === 'from' && p[3] === 'overview' ? 'overview' : undefined }
  if (k === 'item' && num(p[1]) && p[2] !== undefined && /^\d+$/.test(p[2])) return { s: 'item', course: num(p[1])!, at: Number(p[2]) }
  if (k === 'planner') return { s: 'planner', course: num(p[1]) ?? undefined }
  const vi = p.indexOf('view'); const ph = (sid: string): TeacherRow => ({ student_id: sid, name: '', email: '', group: null, points: 0, percent_so_far: null, rank: 0, bucket: 'no scores' })
  if (k === 'overview' && num(p[1]) && vi === 2 && p[3]) return { s: 'course', role: 'teacher', id: num(p[1])!, viewAs: ph(p[3]), tab: tabOf(p) || undefined }
  if (k === 'overview' && num(p[1])) return { s: 'overview', id: num(p[1])!, tab: p[2] === 'tab' && (p[3] === 'perf' || p[3] === 'all' || p[3] === 'groups' || p[3] === 'res') ? p[3] : undefined }
  return teacher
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
const REAL_CODES: Record<string, string> = { 'Applied Regression Analysis': 'STAT 2240', 'Data Analysis and Inference': 'STAT 4550', 'Introduction to Data Science': 'AMS 1910' }
const courseCode = (name: string, code: string) => REAL_CODES[name] ?? code
// Each course gets its own design, in course order: 1st = 4 (editorial), 2nd = 3 (gradient), 3rd = 5 (forest); then it repeats.
const themeOf = (courseId: number) => '6'

// One persistent frame (header + sidebar) for the staff/shared screens: it stays mounted while only the page content swaps.
const FrameCtx = createContext<{ known: boolean } | null>(null)
function useClose(open: boolean, close: () => void, sel: string) {
  // The path is read from the event, not from the target's parents: a click that re-renders the panel
  // takes the clicked node out of the document before this listener runs, and a detached node has no
  // ancestors, so closest() would report "outside" and close the panel the click was meant to use.
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : []
      const inside = path.some(n => n instanceof Element && (n.matches(sel) || n.closest(sel)))
      if (!inside) close()
    }
    document.addEventListener('click', off)
    return () => document.removeEventListener('click', off)
  }, [open, sel])
}
const HomeIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /><path d="M10 19.5v-5h4v5" /></svg>
const HomeBtn = ({ onClick }: { onClick: () => void }) => <button type="button" className="homebtn" onClick={onClick}>{HomeIcon}<span>Home</span></button>
const ResourcesEmpty = () => <section className="panel resempty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></svg><h3>Resources</h3><p className="muted">Nothing here yet. Course resources will appear here soon.</p></section>
const PersonIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 20c1.6-3.2 4.6-5 8-5s6.4 1.8 8 5" /></svg>
const SearchIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="16.5" y1="16.5" x2="21" y2="21" /></svg>
// The search control the student dashboard carries, to the letter: a round magnifier button that opens
// into a pill with the same field, the same placeholder, the same result list and the same focus ring.
// In the teacher dashboard it searches the students of the course that is open and takes you to that
// student's view; on the course list there is no course to search, so the control is not drawn.
function StudentSearch({ id, onPick }: { id: number; onPick: (st: TeacherRow) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<TeacherRow[]>([])
  const [err, setErr] = useState('')
  // The hit the arrow keys are on, so the list can be walked from the keyboard and Enter can take it.
  const [at, setAt] = useState(-1)
  // A query shorter than two letters, and the moment a search is in flight, used to leave the panel
  // blank: it read as a search that returned nothing. Both now say what they are.
  const [busy, setBusy] = useState(false)
  useClose(open, () => setOpen(false), '.searchwrap')
  useEffect(() => {
    if (!open || q.trim().length < 2) { setRows([]); setErr(''); setBusy(false); return }
    let live = true
    setBusy(true)
    const t = setTimeout(() => { api.teacherOverview(id).then(o => { if (live) { setRows(o.students); setErr(''); setBusy(false) } }).catch((e: Error) => { if (live) { setErr(e.message); setBusy(false) } }) }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, open, id])
  const term = q.trim().toLowerCase()
  const hits = term.length >= 2 ? rows.filter(s => (s.name || '').toLowerCase().includes(term) || (s.email || '').toLowerCase().includes(term)).slice(0, 8) : []
  const pick = (s: TeacherRow) => { setOpen(false); setQ(''); setAt(-1); onPick(s) }
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setOpen(false); return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return
      e.preventDefault()
      setAt(i => e.key === 'ArrowDown' ? (i + 1) % hits.length : (i <= 0 ? hits.length - 1 : i - 1))
      return
    }
    if (e.key === 'Enter' && at >= 0 && hits[at]) { e.preventDefault(); pick(hits[at]) }
  }
  return <span className="searchwrap">
    <span className={open ? 'spill open' : 'spill'}>
      {open && <div className="ssearch inline">
        <input autoFocus value={q} onChange={e => { setQ(e.target.value); setAt(-1) }} onKeyDown={onKey}
          placeholder="Find a student: type a name or email" aria-label="Find a student" autoComplete="off" />
        <div className="sresults" role="status" aria-live="polite">
          {err && <p className="err">{err}</p>}
          {!err && term.length < 2 && <p className="muted nores">Type at least two letters to search.</p>}
          {!err && term.length >= 2 && busy && <p className="muted nores">Searching...</p>}
          {!err && term.length >= 2 && !busy && hits.length === 0 && <p className="muted nores">No student found.</p>}
          {hits.length > 0 && <ul className="hits">{hits.map((s, i) => <li key={s.student_id}><button className={'hit' + (i === at ? ' on' : '')} aria-current={i === at ? 'true' : undefined} onClick={() => pick(s)}>{s.name || s.email}<br /><small className="muted">{s.email}</small></button></li>)}</ul>}
        </div>
      </div>}
      <button className="hicon circ" aria-label="Search" aria-expanded={open} onClick={() => setOpen(v => !v)}>{SearchIcon}</button>
    </span>
  </span>
}

// The magnifier on the course list: the same control the course page carries, pointed at the
// teacher's own courses instead of one course's students. Picking a hit opens that course.
function CourseSearch() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [cs, setCs] = useState<CourseRow[] | null>(coursesCache)
  useClose(open, () => setOpen(false), '.searchwrap')
  useEffect(() => { if (!open || cs) return; let live = true; api.teacherCourses().then(c => { coursesCache = c; if (live) setCs(c) }).catch(() => { if (live) setCs([]) }); return () => { live = false } }, [open, cs])
  const term = q.trim().toLowerCase()
  const hits = term ? (cs ?? []).filter(c => (c.name || '').toLowerCase().includes(term) || (c.code || '').toLowerCase().includes(term)).slice(0, 8) : []
  return <span className="searchwrap">
    <span className={open ? 'spill open' : 'spill'}>
      {open && <div className="ssearch inline">
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}
          placeholder="Find a course: type a name or code" aria-label="Find a course" autoComplete="off" />
        <div className="sresults">
          {!term && <p className="muted nores">Type a course name or code.</p>}
          {term && hits.length === 0 && <p className="muted nores">No course found.</p>}
          {hits.length > 0 && <ul className="hits">{hits.map(c => <li key={c.id}><button className="hit" onClick={() => { setOpen(false); setQ(''); location.hash = '/overview/' + c.id }}>{c.name}<br /><small className="muted">{c.code}{c.term ? ' · ' + c.term : ''}</small></button></li>)}</ul>}
        </div>
      </div>}
      <button className="hicon circ" aria-label="Find a course" title="Find a course" aria-expanded={open} onClick={() => setOpen(v => !v)}>{SearchIcon}</button>
    </span>
  </span>
}

// The two themes this build offers: EDIN (the default navy) and Coral, the palette from the reel.
// The choice lives in localStorage under the same 'dmode' key the old switch used, and each theme is
// one html attribute, so switching is one dataset write and a reload-free repaint.
type ThemeChoice = 'edin' | 'reel'
const THEMES: { key: ThemeChoice; label: string; note: string; sw: string[] }[] = [
  { key: 'edin', label: 'EDIN', note: 'Burgundy and navy', sw: ['#EFEEFF', '#FFFFFF', '#8F0D40'] },
  { key: 'reel', label: 'Coral', note: 'Coral on cream, from the reel', sw: ['#FDFDF9', '#FFFFFF', '#C54825'] },
]
function currentTheme(): ThemeChoice {
  try { return localStorage.getItem('dmode') === 'reel' ? 'reel' : 'edin' } catch { return 'edin' }
}
function applyTheme(t: ThemeChoice) {
  const d = document.documentElement.dataset
  delete d.edin; delete d.reel
  if (t === 'reel') d.reel = '1'
  else d.edin = '1'
  try { localStorage.setItem('dmode', t) } catch { /* ignore */ }
}
// The picker: one entry in the gear menu, this dialog on tap. A native <dialog> so it opens in the top
// layer, and it is built from the app's own tokens, so it follows whichever theme is active.
function ThemePicker({ theme, onPick, onClose }: { theme: ThemeChoice; onPick: (t: ThemeChoice) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null)
  useEffect(() => { const d = ref.current; if (!d) return; if (!d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '') } }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])
  return <dialog ref={ref} className="tpdialog" aria-label="Theme" onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="tpick">
      <div className="tphead"><b>Theme</b><button className="tpx" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="tpgrid">{THEMES.map(t => <button key={t.key} className={'tpcard' + (theme === t.key ? ' on' : '')} aria-pressed={theme === t.key} onClick={() => onPick(t.key)}>
        <span className="tpsw" aria-hidden="true">{t.sw.map((c, i) => <i key={i} style={{ background: c }} />)}</span>
        <span className="tplab"><b>{t.label}</b><small>{t.note}</small></span>
        <i className="tptick" aria-hidden="true">{theme === t.key ? '\u2713' : ''}</i>
      </button>)}</div>
    </div>
  </dialog>
}

function Top({ onHome, extra, actions }: { onHome: () => void; extra?: React.ReactNode; actions?: React.ReactNode }) {
  const [menu, setMenu] = useState(false)
  const [theme, setTheme] = useState<ThemeChoice>(currentTheme())
  const [picker, setPicker] = useState(false)
  const crest = useCrest()
  const pickTheme = (t: ThemeChoice) => { setTheme(t); applyTheme(t); setPicker(false); setMenu(false) }
  useClose(menu, () => setMenu(false), '.gearwrap')
  const [railOpen, openRail] = useRailOpen()
  return <><header className="top"><button className="navbtn" aria-expanded={railOpen} aria-controls="raildrawer" aria-label={railOpen ? 'Close the course menu' : 'Open the course menu'} onClick={() => openRail(!railOpen)}>
    <span className="navbars" aria-hidden="true"><i /><i /><i /></span>
  </button><button className="brand" onClick={onHome}><img className="bcrest" src={crest ? crestLogo : edinLogo} alt="" onError={e => { e.currentTarget.style.display = 'none' }} /><span>Teacher Dashboard</span></button>{extra}<span className="topicons">{actions}<button className="coursefiles-btn surveybtn" aria-label="Survey" title="Short feedback form" onClick={() => { location.href = location.pathname.replace(/[^/]*$/, '') + 'survey/' }}>Survey</button><CourseFiles /><span className="gearwrap"><button className="gear hicon" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>⚙</button>{menu && <div className="menu" role="menu">
    <button role="menuitem" className="surveyonly" onClick={() => { setMenu(false); location.href = location.pathname.replace(/[^/]*$/, '') + 'survey/' }}>Survey</button>
    <button role="menuitem" onClick={() => { setMenu(false); location.hash = '/planner' }}>GPA Planner</button>
    <button role="menuitem" onClick={e => { e.stopPropagation(); setMenu(false); setPicker(true) }}>Change theme</button>
    </div>}{picker && <ThemePicker theme={theme} onPick={pickTheme} onClose={() => setPicker(false)} />}</span></span></header><div id="cfhost" className="cfhost" /></>}


// The on-screen keyboard is not part of the page: it covers the bottom of it. The visual viewport is
// what is left, so the difference between it and the window is how much the keyboard took, published as
// --kb for the stylesheet to keep a popover above it. A field that opens the keyboard is scrolled back
// into view once the keyboard has taken its space, because the browser's own attempt happens first.
function useKeyboardInset() {
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    if (!vv) return
    const root = document.documentElement
    const apply = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
      root.style.setProperty('--kb', kb + 'px')
    }
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null
      if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      window.setTimeout(() => {
        apply()
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }) } catch { el.scrollIntoView() }
      }, 300)
    }
    apply()
    vv.addEventListener('resize', apply)
    vv.addEventListener('scroll', apply)
    document.addEventListener('focusin', onFocus)
    return () => {
      vv.removeEventListener('resize', apply)
      vv.removeEventListener('scroll', apply)
      document.removeEventListener('focusin', onFocus)
      root.style.removeProperty('--kb')
    }
  }, [])
}

function AppInner() {
  const [sc, setSc] = useState<Screen>(() => parseHash(location.hash))
  const home = () => setSc({ s: 'picker', role: 'teacher' })
  // Adding or removing a course in this browser bumps this, so every cached list and panel reads
  // the data layer again instead of showing the courses that were there when the page opened.
  const [ver, setVer] = useState(0)
  useEffect(() => {
    const onData = () => { coursesCache = null; overallCache = null; statsCache.clear(); ptsCache.clear(); setVer(v => v + 1) }
    addEventListener('sd-data', onData); return () => removeEventListener('sd-data', onData)
  }, [])
  useKeyboardInset()
  const ready = useRef(false); const fromHash = useRef(false); const prev = useRef<Screen | null>({ s: 'picker', role: 'teacher' }); const first = useRef(true)
  // The address bar is the only router: no session to wait for, so the app opens on the course list.
  useEffect(() => {
    const onHash = () => { fromHash.current = true; setSc(parseHash(location.hash)) }
    addEventListener('hashchange', onHash); return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    ready.current = true
    const h = toHash(sc); const was = prev.current; prev.current = sc; const isFirst = first.current && sc.s !== 'picker'; first.current = false
    const st = (sc.s === 'course' || sc.s === 'overview') && sc.tab ? { tabbed: 1 } : null; const base = sc.s === 'course' || sc.s === 'overview' ? toHash({ ...sc, tab: undefined }) : h
    // d counts the in-app entries behind this one, so the swipe gesture can tell
    // whether Back has somewhere of ours to land, instead of leaving the app
    const depth = Number((history.state as { d?: number } | null)?.d) || 0
    // a page opened straight on an item tab gets an Overview entry underneath, so Back lands on Overview
    if (isFirst && st && !history.state?.tabbed) { history.replaceState({ d: depth }, '', base); history.pushState({ ...st, d: depth + 1 }, '', h); return }
    if (location.hash === h) { fromHash.current = false; if (st && !history.state?.tabbed) history.replaceState({ ...st, d: depth }, '', h); return }
    const sameCourse = was && was.s === 'course' && sc.s === 'course' && was.id === sc.id && was.viewAs?.student_id === sc.viewAs?.student_id
    const sameOther = was && was.s === sc.s && sc.s !== 'course' && !(sc.s === 'overview' && !(was as any).tab && !!sc.tab)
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
  const renderScreen = (): React.ReactNode => {
  if (sc.s === 'generator') return <GeneratorScreen />
  if (sc.s === 'planner') return <PlannerScreen course={sc.course} onHome={home} />
  if (sc.s === 'load') return <Shell onHome={home} tool="load"><h2>Load Analysis</h2><section className="panel resempty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg><h3>Load Analysis</h3><p className="muted">Coming soon. This is where Load Analysis will live.</p></section></Shell>
  if (sc.s === 'item') return <ItemScreen course={sc.course} at={sc.at} onBack={() => setSc({ s: 'overview', id: sc.course })} />
  if (sc.s === 'appraisal') return <Shell onHome={home} tool="appraisal"><AppraisalTool onCourse={id => setSc({ s: 'overview', id })} /></Shell>
  if (sc.s === 'semester') return <Shell onHome={home} tool=""><SemesterReport onBack={() => setSc({ s: 'picker', role: 'teacher' })} onCourse={id => setSc({ s: 'report', id })} /></Shell>
  if (sc.s === 'report') return <Shell onHome={home} tool=""><CourseReport id={sc.id} onBack={() => setSc(sc.from === 'overview' ? { s: 'overview', id: sc.id } : { s: 'semester' })} /></Shell>
  if (sc.s === 'picker') return <Picker onHome={home} onPick={id => setSc({ s: 'overview', id })} onSemester={() => setSc({ s: 'semester' })} />
  if (sc.s === 'overview') return <TeacherOverview id={sc.id} tab={sc.tab} onTab={t => setSc({ s: 'overview', id: sc.id, tab: t })} onHome={home} onBack={() => setSc({ s: 'picker', role: 'teacher' })} onView={st => setSc({ s: 'course', role: 'teacher', id: sc.id, viewAs: st, fromTab: sc.tab })} />
  return <CourseScreen sc={sc} onTab={i => setSc({ ...sc, tab: i })} onHome={home} onBack={() => setSc({ s: 'overview', id: sc.id, tab: sc.fromTab })} />
  }
  return <Frame key={ver} sc={sc} onHome={home} onSemester={() => setSc({ s: 'semester' })}
    onSearchPick={(courseId, st) => setSc({ s: 'course', role: 'teacher', id: courseId, viewAs: st })}
    routeKey={routeKey(sc)} onSwipeBack={swipeBack}>{renderScreen()}</Frame>
}

// The course list is empty until a file is added, so this is the way in. The file is read in this
// browser, parsed by ./csv and kept in memory for this tab: nothing is sent anywhere.
function CourseUpload() {
  const [over, setOver] = useState(false)
  const [addSeason, setAddSeason] = useState<Season | ''>('')
  const [addYear, setAddYear] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [failed, setFailed] = useState<{ file: string; error: string }[]>([])
  const inputRef = useRef<HTMLInputElement | null>(null)
  const take = async (fl: FileList | null) => {
    if (!fl || !fl.length) return
    setBusy(true); setMsg(''); setFailed([])
    try {
      const picked = Array.from(fl).filter(f => /\.csv$/i.test(f.name))
      const files = await Promise.all(picked.map(async f => ({ name: f.name, text: decodeCsvBytes(await f.arrayBuffer()) })))
      if (!files.length) { setFailed([{ file: 'Those files', error: 'Only .csv grade files can be added.' }]); return }
      const r = await api.addCourses(files)
      // the term picked here is the course's term, the same field Course options offers later
      if (addSeason && addYear) for (const f of picked) setTermOverride(courseNameFromFile(f.name), addSeason + ' ' + addYear)
      setMsg(r.message); setFailed(r.failed ?? [])
      if (addSeason && addYear) setTimeout(() => api.refresh(), 900)
    } catch (x) { setFailed([{ file: 'That file', error: (x as Error).message }]) } finally { setBusy(false); if (inputRef.current) inputRef.current.value = '' }
  }
  const pick = () => inputRef.current?.click()
  return <section className="panel" style={{ marginTop: 18 }}>
    <h2>Add your course files</h2>
    <div className="rptctl" style={{ marginBottom: 10 }}>
      <span className="muted">Term for the files added here</span>
      <select aria-label="Term season" value={addSeason} onChange={e => setAddSeason(e.target.value as Season | '')}>
        <option value="">Choose term</option>
        {SEASONS.map(x => <option key={x} value={x}>{x}</option>)}
      </select>
      <select aria-label="Term year" value={addYear} onChange={e => setAddYear(e.target.value)}>
        <option value="">Year</option>
        {termYears().map(y => <option key={y} value={String(y)}>{y}</option>)}
      </select>
    </div>
    <p className="muted">Drop the CSV grade files exported from Brightspace (D2L), or choose them. One file is one course. Everything is read in this browser: nothing is sent anywhere and nothing has to be installed.</p>
    <p className="muted" style={{ fontSize: 12 }}>{api.storageMode() === 'saved' ? 'The courses you add are kept in this browser on this device, so they are still here when you come back.' : 'This browser will not let the page keep files, so the courses you add last until you reload the page.'}</p>
    <div role="button" tabIndex={0} aria-label="Choose CSV files" className="dropz" onClick={pick}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } }}
      onDragOver={e => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files) }}
      style={{ border: '2px dashed ' + (over ? 'var(--acc,#8F0D40)' : '#D9DBE6'), borderRadius: 14, padding: '26px 18px', textAlign: 'center', cursor: 'pointer', background: over ? 'rgba(143,13,64,.06)' : 'transparent' }}>
      <b>{busy ? 'Reading the files...' : 'Drop CSV files here, or click to choose'}</b>
      <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>A Brightspace export, or a plain sheet with the student in the first column</div>
    </div>
    <input ref={inputRef} type="file" accept=".csv,text/csv" multiple style={{ display: 'none' }} onChange={e => void take(e.target.files)} />
    {msg && <p className="small" role="status">{msg}</p>}
    {failed.length > 0 && <ul className="filefail" role="status">{failed.map(f => <li key={f.file}><b>{f.file}</b>: {f.error}</li>)}</ul>}
  </section>
}

function Picker({ onHome, onPick, onSemester }: { onHome: () => void; onPick: (id: number) => void; onSemester: () => void }) {
  const [cs, setCs] = useState<CourseRow[] | null>(coursesCache)
  const [listErr, setListErr] = useState(false); const [listTry, setListTry] = useState(0)
  useEffect(() => { setListErr(false); api.teacherCourses().then(c => { coursesCache = c; setCs(c) }).catch(() => { coursesCache = null; setCs(null); setListErr(true) }) }, [listTry])
  // Courses sit under the term they belong to, two to a row, so the terms read as separate blocks
  // instead of one long grid. A term with a single course keeps half the row and a smaller card.
  // Newest year first, and inside a year Fall, then Summer, then Winter: the same order the student
  // dashboard lists terms in.
  const rank = (t: string) => { const m = /^(Fall|Winter|Summer\s*[12]?)\s+(\d{4})$/.exec(t); if (!m) return [0, 9] as const; const k = /^Fall/.test(m[1]) ? 1 : /^Summer/.test(m[1]) ? 2 : 3; return [Number(m[2]), k] as const }
  const terms: string[] = []
  for (const c of cs ?? []) { const t = (c.term ?? '').trim() || 'No term'; if (!terms.includes(t)) terms.push(t) }
  terms.sort((a, b) => { const A = rank(a), B = rank(b); return B[0] - A[0] || A[1] - B[1] || a.localeCompare(b) })
  const byTerm = (t: string) => (cs ?? []).filter(c => ((c.term ?? '').trim() || 'No term') === t)
  // one colour per course: the same eight hues the student dashboard uses, on the card's left edge
  const hue = (id: number) => ((cs ?? []).findIndex(x => x.id === id) % 8) + 1
  // A term folds away on its chevron. Nothing starts folded: a course that is there is never hidden
  // until the teacher closes its term, and the row itself - term, report button - always stays.
  const [shut, setShut] = useState<Set<string>>(() => new Set())
  const fold = (t: string) => setShut(prev => { const next = new Set(prev); if (next.has(t)) next.delete(t); else next.add(t); return next })
  return <><Shell onHome={onHome} home><div className="pagehead"><h1 style={{ margin: 0 }}>Courses</h1></div>
    {listErr && <p className="err" role="status">Could not load your courses. <button className="small" onClick={() => { setCs(null); setListTry(t => t + 1) }}>Try again</button></p>}
    {terms.map((t, ti) => { const open = !shut.has(t), gridId = 'termgrid-' + ti
      return <section key={t} className={'termblock' + (open ? '' : ' shut')}>
      <div className="termrow"><span className="termfold"><button className="termtoggle" aria-expanded={open} aria-controls={gridId} aria-label={(open ? 'Hide the courses of ' : 'Show the courses of ') + t} title={(open ? 'Hide ' : 'Show ') + t} onClick={() => fold(t)}><span className="chev" aria-hidden="true">{open ? '\u25BE' : '\u25B8'}</span></button><h2 className="termname">{t}</h2></span><button className="small termreport" onClick={onSemester}>Semester Report</button></div>
      {open && <div className="grid termgrid" id={gridId}>{byTerm(t).map(c => <button key={c.id} className="card course" data-cc={hue(c.id)} onClick={() => onPick(c.id)}><small>{courseCode(c.name, c.code)}</small><h2>{c.name}</h2>
        <CourseStats id={c.id} /></button>)}</div>}
    </section> })}
    {terms.length === 0 && <div className="termrow"><h2 className="termname">{cs === null ? 'Your courses' : cs.length === 0 ? 'No courses yet' : 'No term'}</h2><button className="small termreport" onClick={onSemester}>Semester Report</button></div>}
    {cs && cs.length === 0 && <CourseUpload />}
    <OverallAnalysis /></Shell></>
}

// The Course statistics table's columns, and the shape the browser keeps them in: the order of the
// list is the order of the table, and a name is what the heading and the sheet both carry.
type StatCol = { id: string; name: string; on: boolean }
type StatRow = { text: Record<string, string>; data: Record<string, string | number> }
const STAT_COLS: StatCol[] = [
  { id: 'code', name: 'Course', on: true }, { id: 'n', name: 'Students', on: true }, { id: 'mean', name: 'Average', on: true },
  { id: 'min', name: 'Lowest', on: true }, { id: 'max', name: 'Highest', on: true }, { id: 'pass', name: 'Pass %', on: true },
  { id: 'b25', name: '<25%', on: true }, { id: 'b50', name: '<50%', on: true }, { id: 'items', name: 'Items', on: true }, { id: 'done', name: '% done', on: true },
]
const STAT_COLS_KEY = 'lens.courseStatsColumns'

// A saved set wins over the default: its own order, its own names, its own ticks. A column the app no
// longer has is dropped, and one it has gained is added at the end, so an older saved set never hides
// a new column or loses the table.
function loadStatCols(): StatCol[] {
  let saved: unknown = null
  try { saved = JSON.parse(localStorage.getItem(STAT_COLS_KEY) || 'null') } catch { saved = null }
  const list = Array.isArray(saved) ? saved as { id?: unknown; name?: unknown; on?: unknown }[] : []
  const out: StatCol[] = []
  for (const x of list) {
    const base = STAT_COLS.find(c => c.id === x.id)
    if (!base || out.some(c => c.id === base.id)) continue
    out.push({ id: base.id, name: typeof x.name === 'string' && x.name.trim() ? x.name : base.name, on: typeof x.on === 'boolean' ? x.on : true })
  }
  for (const c of STAT_COLS) if (!out.some(x => x.id === c.id)) out.push({ ...c })
  return out
}

// One row per course plus the combined row. A heading sorts the table and a second click reverses it;
// the gear ticks a column away, renames it and drags it to another place. The set is kept in the
// browser, so the table comes back the way it was left.
function CourseStatsPanel({ rows, total }: { rows: StatRow[]; total: StatRow }) {
  const [cols, setCols] = useState<StatCol[]>(loadStatCols)
  const [draft, setDraft] = useState<StatCol[] | null>(null)
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 }>({ id: 'code', dir: 1 })
  const [drag, setDrag] = useState<string | null>(null)
  useEffect(() => { try { localStorage.setItem(STAT_COLS_KEY, JSON.stringify(cols)) } catch { /* this browser will not keep it */ } }, [cols])
  const shown = cols.filter(c => c.on)
  // a hidden column cannot be the one the table is sorted on: the first visible column takes over
  const sortId = shown.some(c => c.id === sort.id) ? sort.id : (shown[0] ? shown[0].id : 'code')
  const onSort = (id: string) => setSort(p => p.id === id ? { id, dir: p.dir === 1 ? -1 : 1 } : { id, dir: 1 })
  const sorted = [...rows].sort((a, b) => {
    const x = a.data[sortId], y = b.data[sortId]
    const step = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
    return step * sort.dir
  })
  // The gear works on a draft: the ticks, the names and the order sit in the panel until Save is
  // pressed, and closing the panel without it leaves the table exactly as it was.
  const open = draft !== null
  const edit = draft ?? cols
  const setDraftCol = (id: string, patch: Partial<StatCol>) => setDraft(d => (d ?? cols).map(c => c.id === id ? { ...c, ...patch } : c))
  const moveInDraft = (from: string, to: string) => setDraft(d => {
    const list = (d ?? cols).slice()
    const i = list.findIndex(c => c.id === from), j = list.findIndex(c => c.id === to)
    if (i < 0 || j < 0 || i === j) return d ?? cols
    const [x] = list.splice(i, 1); list.splice(j, 0, x); return list
  })
  const nudgeInDraft = (id: string, by: number) => setDraft(d => {
    const list = (d ?? cols).slice()
    const i = list.findIndex(c => c.id === id), j = i + by
    if (i < 0 || j < 0 || j >= list.length) return d ?? cols
    const [x] = list.splice(i, 1); list.splice(j, 0, x); return list
  })
  const nameOf = (c: StatCol) => { const t = c.name.trim(); return t || (STAT_COLS.find(x => x.id === c.id) || c).name }
  const save = () => { if (draft && draft.some(c => c.on)) { setCols(draft.map(c => ({ ...c, name: nameOf(c) }))); setDraft(null) } }
  // Download data: the table as it reads on screen - the same headings, the same columns in the same
  // order, the same rows in the same order - as one sheet in an Excel workbook.
  const downloadStats = async () => {
    const XLSX = await import('xlsx')
    const head = shown.map(c => c.name)
    const body = [...sorted, total].map(r => shown.map(c => r.data[c.id] ?? ''))
    const ws = XLSX.utils.aoa_to_sheet([head, ...body])
    ws['!cols'] = head.map((h, i) => ({ wch: i === 0 ? 16 : Math.max(String(h).length + 2, 11) }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Course statistics')
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
    const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'course-statistics.xlsx'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }
  return <>
    <div className="stathead"><h3>Course statistics</h3>
      <div className="stathead-r">
      <button type="button" className="small statdl" title="Download this table as an Excel sheet" onClick={() => void downloadStats()}>Download data</button>
      <div className="statwrap">
        <button type="button" className="statgear" aria-expanded={open} aria-controls="statpop" aria-label="Choose, rename and reorder the columns" title="Choose the columns" onClick={() => setDraft(d => d ? null : cols)}>{'\u2699'}</button>
        {open && <>
          <div className="statscrim" onClick={() => setDraft(null)} />
          <div className="statpop" id="statpop" role="group" aria-label="Columns of the table">
            {edit.map(c => <div key={c.id} className={'statcol' + (drag === c.id ? ' dragging' : '')} draggable
              onDragStart={() => setDrag(c.id)} onDragEnd={() => setDrag(null)}
              onDragOver={e => { e.preventDefault(); if (drag && drag !== c.id) moveInDraft(drag, c.id) }}>
              <span className="statgrip" role="button" tabIndex={0} aria-label={'Move ' + c.name} title="Drag to move this column"
                onKeyDown={e => { if (e.key === 'ArrowUp') { e.preventDefault(); nudgeInDraft(c.id, -1) } if (e.key === 'ArrowDown') { e.preventDefault(); nudgeInDraft(c.id, 1) } }}>{'\u2630'}</span>
              <input type="checkbox" checked={c.on} aria-label={'Show ' + c.name} disabled={c.on && edit.filter(x => x.on).length === 1} onChange={() => setDraftCol(c.id, { on: !c.on })} />
              <input className="statname" aria-label={'Name of ' + c.name} value={c.name} onChange={e => setDraftCol(c.id, { name: e.target.value })} />
            </div>)}
            <div className="statacts">
              <button type="button" className="small ghost" onClick={() => setDraft(STAT_COLS.map(c => ({ ...c })))}>Reset columns</button>
              <button type="button" className="small" disabled={!edit.some(c => c.on)} onClick={save}>Save</button>
            </div>
          </div>
        </>}
      </div></div></div>
    <p className="muted">One row per course, plus all courses combined.</p>
    <div className="ftable-wrap"><table className="ftable"><thead><tr>{shown.map(c => {
      const on = sortId === c.id
      return <th key={c.id} scope="col" className="sortable" tabIndex={0} aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} title="Click to sort, click again to reverse" onClick={() => onSort(c.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSort(c.id) } }}>{c.name}{on ? (sort.dir === 1 ? ' \u25B2' : ' \u25BC') : ''}</th>
    })}</tr></thead>
      <tbody>{[...sorted, total].map((r, i) => <tr key={i}>{shown.map(c => <td key={c.id}>{r.text[c.id] ?? ''}</td>)}</tr>)}</tbody></table></div>
  </>
}

// Teacher home: the same aggregate cards as the faculty overview, pooled over this teacher's own courses only.
function OverallAnalysis() {
  const [d, setD] = useState<TeacherOverall | null>(overallCache); const [err, setErr] = useState(false); const [tick, setTick] = useState(0)
  useEffect(() => { let off = false; teacherOverallData(api).then(x => { overallCache = x; if (!off) setD(x) }).catch(() => { if (!off) setErr(true) }); return () => { off = true } }, [tick])
  const slow = useSlowLoad(!d)
  if (err) return <section className="panel"><h2>Overall Analysis</h2><p className="err" role="status">This section could not load. <button className="small" onClick={() => { setErr(false); setD(null); setTick(t => t + 1) }}>Try again</button></p></section>
  if (!d) return <section className="panel"><h2>Overall Analysis</h2><p className="muted">{slow ? 'Overall analysis is taking longer than expected. Your data is still loading.' : 'Loading...'}</p></section>
  // Every course this teacher has, at its own numbers, and in one order everywhere on the screen:
  // the small-group rule belongs to the college aggregates, not to a teacher's own dashboard.
  const vis = [...d.courses].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }) || a.name.localeCompare(b.name))
  if (!vis.length) return null
  const mine = { ...d, courses: vis }
  const one = (x: number) => (Math.round(x * 10) / 10).toFixed(1)
  const share = (a: number, b: number) => pct1(b ? 100 * a / b : 0)
  const n = vis.reduce((a, c) => a + c.n, 0)
  const b25 = vis.reduce((a, c) => a + c.below25_n, 0), b50 = vis.reduce((a, c) => a + c.below50_n, 0), pass = vis.reduce((a, c) => a + c.pass_n, 0)
  const wmean = n ? vis.reduce((a, c) => a + c.mean * c.n, 0) / n : 0
  const it = (id: number) => d.items[id] ?? { graded: 0, total: 0 }
  const gradedAll = vis.reduce((a, c) => a + it(c.id).graded, 0), totalAll = vis.reduce((a, c) => a + it(c.id).total, 0)
  const series: Series[] = vis.map(c => ({ id: c.id, code: c.code, name: c.name, points: c.levels }))
  // The Course statistics table: one row per course and the combined row under it. Each figure is
  // carried twice, the way the screen prints it and as the number itself, so a column sorts by the
  // number and the sheet carries the number while the table keeps its rounding.
  const r1 = (x: number) => Math.round(x * 10) / 10
  const courseStats: StatRow[] = vis.map(c => ({
    text: { code: c.code, n: String(c.n), mean: pct1(c.mean), min: pct1(c.min), max: pct1(c.max), pass: share(c.pass_n, c.n), b25: share(c.below25_n, c.n), b50: share(c.below50_n, c.n), items: it(c.id).graded + ' of ' + it(c.id).total, done: pct1(c.graded_pct) },
    data: { code: c.code, n: c.n, mean: r1(c.mean), min: r1(c.min), max: r1(c.max), pass: r1(c.n ? 100 * c.pass_n / c.n : 0), b25: r1(c.n ? 100 * c.below25_n / c.n : 0), b50: r1(c.n ? 100 * c.below50_n / c.n : 0), items: it(c.id).graded + ' of ' + it(c.id).total, done: r1(c.graded_pct) },
  }))
  // The combined row is a total, not a course: it stays at the bottom whatever the sort.
  const allStats: StatRow = {
    text: { code: 'All courses', n: String(d.enrolled), mean: pct1(wmean), min: pct1(Math.min(...vis.map(c => c.min))), max: pct1(Math.max(...vis.map(c => c.max))), pass: share(pass, n), b25: share(b25, n), b50: share(b50, n), items: gradedAll + ' of ' + totalAll, done: pct1(vis.reduce((a, c) => a + c.graded_pct * c.n, 0) / n) },
    data: { code: 'All courses', n: d.enrolled, mean: r1(wmean), min: r1(Math.min(...vis.map(c => c.min))), max: r1(Math.max(...vis.map(c => c.max))), pass: r1(n ? 100 * pass / n : 0), b25: r1(n ? 100 * b25 / n : 0), b50: r1(n ? 100 * b50 / n : 0), items: gradedAll + ' of ' + totalAll, done: r1(vis.reduce((a, c) => a + c.graded_pct * c.n, 0) / n) },
  }
  return <div className="overall faculty"><FacultyOverview d={mine} mine
    kpis={<Kpi l="Below 25%" v={share(b25, n)} e={b25 + (b25 === 1 ? ' student' : ' students')} warn />}
    donutExtra={<section className="panel"><h3>Spread across your courses</h3><div className="histwrap"><Hist bins={d.pooledBins} label="Histogram of percent so far across your courses" /></div></section>}
    aside={<section className="panel"><h3>Class average on each graded assessment</h3><p className="muted">One line per course. Only assessments with at least {MIN} students graded.</p><AssessmentLines series={series} /><Legend cs={vis} compact all /></section>} />
    <section className="panel"><CourseStatsPanel rows={courseStats} total={allStats} /></section></div>}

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
  useEffect(() => { setVErr(false); if (!sc.viewAs) { setVErr(true); return } api.teacherViewAs(sc.id, sc.viewAs.student_id).then(r => { const fin = (a: { name: string }) => /final/i.test(a.name) ? 1 : 0; setV({ ...r, assessments: [...r.assessments].sort((a, b) => fin(a) - fin(b)) }) }).catch(() => setVErr(true)) }, [sc.id, sc.viewAs?.student_id, vTry])
  useEffect(() => { api.courseScores(sc.id, sc.viewAs?.student_id).then(setCs).catch(() => setCs(null)) }, [sc.id, sc.viewAs?.student_id])
  useEffect(() => { api.itemRank(sc.id, sc.viewAs?.student_id).then(setRk).catch(() => setRk([])) }, [sc.id, sc.viewAs?.student_id])
  useEffect(() => { api.itemBins(sc.id, sc.viewAs?.student_id).then(setRanks).catch(() => setRanks([])) }, [sc.id, sc.viewAs?.student_id])
  if (!v) return <><Top onHome={onHome} /><PhoneRail onHome={onHome}><RailCourses current={sc.id} /></PhoneRail><main className="wide"><div className="viewas-loading-home"><HomeBtn onClick={onHome} /></div>{vErr ? <section className="panel"><p className="err" role="status">This course could not load. <button className="small" onClick={() => setVTry(t => t + 1)}>Try again</button></p></section> : <CourseSkeleton />}</main></>
  const tabs = ['Overview', ...v.assessments.map(a => a.name), 'Resources']
  tabCount.current = tabs.length
  return <div className="coursewrap" data-theme={themeOf(sc.id)}>
    {sc.viewAs && <div className="viewas">Viewing as {vname || 'student'}. Read only. This is exactly what the student sees. <button onClick={onBack}>Exit</button></div>}
    <Top onHome={onHome} /><PhoneRail onHome={onHome}><RailCourses current={sc.id} onItem={() => setRailOpen(false)} /></PhoneRail><main className="coursemain"><div className="clayout">
      <aside className="siden"><SideBrand /><HomeBtn onClick={onHome} />
        {tabs.map((t, i) => <button key={t} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{t}</button>)}<RailCourses current={sc.id} /></aside>
      <div className="cbody" ref={bodyRef}><button className="link" onClick={onBack}>← Back</button>
      <small className="muted">{courseCode(v.course.name, v.course.code)} · {v.course.term} · {v.course.instructor}</small>
      <h1>{v.course.name}</h1>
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
              <div className="stat"><small>Weight in course</small><b>{a.is_bonus ? 'Bonus' : <>{n2(a.max_points)} <span>of {n2(tmAll)} pts</span></>}</b>{a.is_bonus ? <em>+{n2(a.max_points)} pts on top</em> : a.weight !== null ? <em>{pct1(a.weight)} of the course weight</em> : wPct !== null && <em>{pct1(wPct)} of the items</em>}</div>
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
// Summary thresholds: pass = 50% or more of the graded work so far; "low" = under 25% of the graded work so far.
const PASS_PCT = 50, LOW_PCT = 25
// Below this many students a skewness, a discrimination index or a correlation is two or three marks
// against two or three others, so the item page shows the number but says it is too thin to read.
const READ_N = 10
const BellIcon = () => <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path d="M12 2.75a5.25 5.25 0 0 0-5.25 5.25v3.3l-1.5 2.7a1 1 0 0 0 .87 1.5h11.76a1 1 0 0 0 .87-1.5l-1.5-2.7V8A5.25 5.25 0 0 0 12 2.75Zm0 18.5a2.75 2.75 0 0 0 2.63-1.95H9.37A2.75 2.75 0 0 0 12 21.25Z" fill="currentColor" /></svg>
// The alert email: written, addressed and ready in the teacher's own mail app. Nothing is sent from the page.
function lowGradeMailto(o: { email: string; name: string | null; percent: number; points: number; gradedMax: number; courseName: string; courseCode: string; term?: string; instructor?: string; threshold?: number }) {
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
// The course tabs: text and a small icon each, with one thin bar under the active tab that slides to
// the next one. The row itself is TabRow, which carries the shape and the keyboard behaviour; this
// only says which tabs a course has.
type CourseTab = 'perf' | 'all' | 'groups' | 'res'
const COURSE_TABS = [[undefined, 'Overview'], ['perf', 'Analytics'], ['all', 'Grades'], ['groups', 'Groups'], ['res', 'Resources']] as const
function SlideTabs({ tab, onTab }: { tab?: CourseTab; onTab: (t?: CourseTab) => void }) {
  return <TabRow label="Course sections" active={tab ?? 'ov'}
    items={COURSE_TABS.map(([k, l]) => ({ key: k ?? 'ov', label: l }))}
    onPick={k => onTab(k === 'ov' ? undefined : k as CourseTab)} />
}

// The course's credit hours, editable where the rest of the course's own facts are. It writes the
// same value the student side reads, and says whether it went into the course file or just here.
function CreditTile({ id }: { id: number }) {
  const [val, setVal] = useState<number | null>(() => api.creditHours(id))
  const [txt, setTxt] = useState(() => { const v = api.creditHours(id); return v === null ? '' : String(v) })
  const [msg, setMsg] = useState('')
  useEffect(() => { const v = api.creditHours(id); setVal(v); setTxt(v === null ? '' : String(v)); setMsg('') }, [id])
  const save = async () => {
    const n = txt.trim() === '' ? null : Number(txt)
    if (n !== null && !(Number.isFinite(n) && n >= 0.5 && n <= 12 && (n * 2) % 1 === 0)) { setMsg('Enter 0.5 to 12, in steps of 0.5'); return }
    try { await api.saveCreditHours(id, n); setVal(n); setMsg('Saved'); setTimeout(() => setMsg(''), 1800) }
    catch (e) { setMsg((e as Error).message || 'Could not save') }
  }
  const same = val === null ? txt.trim() === '' : String(val) === txt.trim()
  return <div className="kpi"><small>Credit hours</small>
    <b className="chedit"><input inputMode="decimal" aria-label="Credit hours" value={txt} placeholder="3" onChange={e => { setTxt(e.target.value); setMsg('') }} /><button className="small" disabled={same} onClick={() => void save()}>Save</button></b>
    <em role="status" aria-live="polite">{msg === 'Saved' ? 'Saved' : msg || (val === null ? 'not set, students enter it themselves' : 'students see this')}</em></div>
}

function TeacherOverview({ id, tab, onTab, onHome, onBack, onView }: { id: number; tab?: 'perf' | 'all' | 'groups' | 'res'; onTab: (t?: 'perf' | 'all' | 'groups' | 'res') => void; onHome: () => void; onBack: () => void; onView: (s: TeacherRow) => void }) {
  const TABKEYS = [undefined, 'perf', 'all', 'res'] as const
  const mainRef = useRef<HTMLElement | null>(null)
  useTabSwipe({
    surface: () => mainRef.current,
    index: () => Math.max(0, TABKEYS.indexOf(tab as typeof TABKEYS[number])),
    count: () => TABKEYS.length,
    onChange: i => onTab(TABKEYS[i])
  })
  const [o, setO] = useState<Overview | null>(null)
  const [course, setCourse] = useState<CourseRow | undefined>()
  useEffect(() => { api.teacherCourses().then(l => setCourse(l.find(c => c.id === id))) }, [id])
  // The Below 25% and Below 50% tiles open the same list at that line. Closed by default, and closed again
  // when the teacher moves to another course, so the Overview looks the same as before until it is asked for.
  const [lowTier, setLowTier] = useState<25 | 50 | null>(null)
  useEffect(() => { setLowTier(null) }, [id])
  const [codes, setCodes] = useState<Record<string, string>>({}); const [items, setItems] = useState<Assessment[] | null>(null); const [views, setViews] = useState<Record<string, CourseView> | null>(null)
  useEffect(() => { setItems(null); setViews(null); api.teacherOverview(id).then(ov => { if (!ov.students[0]) { setItems([]); setViews({}); return }; return Promise.all(ov.students.map(x => api.teacherViewAs(id, x.student_id).then(v => [x.student_id, v] as const))).then(vs => { const m = Object.fromEntries(vs); setViews(m); setItems(m[ov.students[0].student_id].assessments) }) }).catch(() => { setItems([]); setViews({}) }) }, [id])
  const reload = () => { api.teacherOverview(id).then(setO) }
  useEffect(() => { reload() }, [id])
  // Course Report: the button sits under the course's own cards, and one press makes the PDF from
  // the page as it stands - the histogram it is drawing and the letters of the same figures.
  const [repBusy, setRepBusy] = useState(false)
  const [repErr, setRepErr] = useState('')
  const histRef = useRef<HTMLElement | null>(null)
  if (!o) return <main className="wide" />
  const pcts = o.students.map(x => x.percent_so_far).filter((x): x is number => x !== null); const mn = pcts.length ? Math.min(...pcts) : null; const mx = pcts.length ? Math.max(...pcts) : null
  const reg = (items ?? []).filter(x => !x.is_bonus); const gItems = (items ?? []).filter(x => x.graded_count > 0); const pItems = (items ?? []).filter(x => x.graded_count === 0)
  const tm = reg.reduce((t, x) => t + x.max_points, 0); const gm = reg.filter(x => x.graded_count > 0).reduce((t, x) => t + x.max_points, 0); const done = tm > 0 ? Math.round(100 * gm / tm) : null
  const f1 = (v: number | null) => pct1(v)
  const avg = pcts.length ? pcts.reduce((t, v) => t + v, 0) / pcts.length : null; const passN = pcts.filter(v => v >= PASS_PCT).length; const lowN = pcts.filter(v => v < LOW_PCT).length; const halfN = pcts.filter(v => v < 50).length
  const gp = (pct: number | null) => pct === null || items === null || gm <= 0 ? '' : ptsOf(pct, gm)
  const sp = (x: TeacherRow) => x.percent_so_far === null ? '' : x.percent_so_far > 0 ? `${n2(x.points)} of ${n2(x.points * 100 / x.percent_so_far)} pts` : `0 of ${n2(gm)} pts`
  const groups = api.groups(id)
  const lo = o.students.find(x => x.percent_so_far === mn); const hi = o.students.find(x => x.percent_so_far === mx)
  // under the chosen line, lowest first, so the student in real danger is the first name he reads
  const under = (t: number) => o.students.filter(x => x.percent_so_far !== null && x.percent_so_far < t).sort((a, b) => (a.percent_so_far as number) - (b.percent_so_far as number))
  const lowRows = lowTier === null ? [] : under(lowTier)
  const instr = (views && o.students[0] && views[o.students[0].student_id]?.course.instructor) || ''
  // the list opens inside the tile grid, right under the tile that opened it
  // every figure computed under the drop rule carries a small chip, so a rule-adjusted number cannot
  // be mistaken for a raw one
  const ruleOn = Object.values(api.dropRules(id)).some(n => n > 0) || Object.values(api.highRules(id)).some(Boolean)
  const chip = ruleOn ? <i className="rulechip" title="This figure counts a category rule: drop lowest, or highest only.">drop</i> : null
  const lowPanel = lowTier === null ? null : <section className="panel lowlist" id="lowlist" aria-label={'Students below ' + lowTier + '%'}>
    <div className="lowhead"><h3>Students below {lowTier}% <span className="lowcount">{lowRows.length}</span></h3><div className="lowtools"><span className="lowtier" role="group" aria-label="Threshold"><button className={lowTier === LOW_PCT ? 'on' : ''} aria-pressed={lowTier === LOW_PCT} onClick={() => setLowTier(LOW_PCT)}>Below {LOW_PCT}%</button><button className={lowTier === 50 ? 'on' : ''} aria-pressed={lowTier === 50} onClick={() => setLowTier(50)}>Below 50%</button></span><button className="small ghost" onClick={() => setLowTier(null)}>Close</button></div></div>
    <p className="muted lownote">Lowest first. Send Alert opens the message in your own mail app, written and addressed, ready for you to send. Nothing is sent from here.</p>
    {lowRows.length === 0 ? <p className="muted">No student in this course is below {lowTier}%.</p> : <ul className="lowrows">{lowRows.map(s => <li key={s.student_id} className="lowrow">
      <div className="lowname"><b>{s.name || s.email}</b><small>{s.email}</small></div>
      <span className="lowpct">{pct1(s.percent_so_far)}</span>
      <a className="alertbtn" href={lowGradeMailto({ email: s.email, name: s.name, percent: s.percent_so_far as number, points: s.points, gradedMax: gm, courseName: course?.name ?? '', courseCode: course?.code ?? '', term: course?.term, instructor: instr, threshold: lowTier })} title={'Write the alert email to ' + (s.name || s.email)}><BellIcon />Send Alert</a>
    </li>)}</ul>}
  </section>
  const makeReport = async () => {
    setRepBusy(true); setRepErr('')
    try {
      const el = histRef.current?.querySelector('svg') as SVGSVGElement | null
      const file = 'Course report ' + (course?.code || course?.name || '') + ' ' + (course?.term || 'no term') + '.pdf'
      await saveCourseSheet({
        code: course?.code ?? '', name: course?.name ?? '', term: course?.term ?? '',
        pcts, hist: el ? svgSnapshot(el) : null,
      }, file)
    } catch (e) { setRepErr((e as Error).message || 'The PDF could not be made.') } finally { setRepBusy(false) }
  }
  // Course Report sits beside Course options, exactly as the dashboard has it: in the tab row on a
  // wide screen, and in its own row above the tabs on a phone, where the two would not fit there.
  return <main className="wide" ref={mainRef}><button className="link" onClick={onBack}>← Courses</button><div className="tabrow"><SlideTabs tab={tab} onTab={onTab} /></div>
    {tab === undefined ? <div className="ovgrid"><div className="ovmain">
    <section className="summary"><h2>Course Summary</h2>
    <div className="kpis sumkpis">
      <div className="kpi"><small>Class size</small><b>{o.students.length}</b><em>students enrolled</em></div>
      <CreditTile id={id} />
      <div className="kpi"><small>Groups</small><b>{groups.length}</b><em>{groups.length ? 'in the course file' : 'none in the file'}</em></div>
      <div className="kpi"><small>Assessments</small><b>{items === null ? '-' : items.length}</b><em>items in this course</em></div>
      <div className="kpi"><small>Average {chip}</small><b>{avg === null ? '-' : pct1(avg)}</b><em>{avg !== null && gm > 0 ? n2(avg * gm / 100) + ' of ' + n2(gm) + ' pts' : 'class average so far'}</em></div>
      <div className="kpi kpipoints"><small>Lowest {chip}</small><b>{f1(mn)}</b><em>{lo && gm > 0 ? n2(lo.points) + ' of ' + n2(gm) + ' pts' : ''}</em></div>
      <div className="kpi kpipoints"><small>Highest {chip}</small><b>{f1(mx)}</b><em>{hi && gm > 0 ? n2(hi.points) + ' of ' + n2(gm) + ' pts' : ''}</em></div>
      <div className="kpi"><small>Pass rate {chip}</small><b>{pcts.length ? pct1(100 * passN / pcts.length) : '-'}</b><em>{passN} of {pcts.length} at {PASS_PCT}%+</em></div>
      <button type="button" className={'kpi warn kpibtn' + (lowTier === LOW_PCT ? ' on' : '')} aria-expanded={lowTier === LOW_PCT} aria-controls="lowlist" title={under(LOW_PCT).length ? 'Show the ' + under(LOW_PCT).length + ' student' + (under(LOW_PCT).length === 1 ? '' : 's') + ' below ' + LOW_PCT + '%' : 'No student is below ' + LOW_PCT + '%'} onClick={() => setLowTier(t => t === LOW_PCT ? null : LOW_PCT)}><span className="kpihead"><small>Below {LOW_PCT}% {chip}</small><i className="kpi-chev" aria-hidden="true">{lowTier === LOW_PCT ? '\u25B4' : '\u25BE'}</i></span><b>{lowN}</b><em>{pcts.length ? pct1(100 * lowN / pcts.length) : pct1(0)} of {pcts.length} students</em></button>
      {lowTier === LOW_PCT && lowPanel}
      <button type="button" className={'kpi warn kpibtn' + (lowTier === 50 ? ' on' : '')} aria-expanded={lowTier === 50} aria-controls="lowlist" title={under(50).length ? 'Show the ' + under(50).length + ' student' + (under(50).length === 1 ? '' : 's') + ' below 50%' : 'No student is below 50%'} onClick={() => setLowTier(t => t === 50 ? null : 50)}><span className="kpihead"><small>Below 50% {chip}</small><i className="kpi-chev" aria-hidden="true">{lowTier === 50 ? '\u25B4' : '\u25BE'}</i></span><b>{halfN}</b><em>{pcts.length ? pct1(100 * halfN / pcts.length) : pct1(0)} of {pcts.length} students</em></button>
      {lowTier === 50 && lowPanel}
    </div></section>
    <div className="rptbtns"><button className="rptopen" disabled={repBusy} onClick={() => void makeReport()}>{repBusy ? 'Preparing...' : 'Course Report'}</button><CourseOptions id={id} /></div>
    {repErr ? <p className="err rpterr" role="status">{repErr}</p> : null}
    <div className="sumcharts sumdonuts">{done !== null && <section className="panel progress pcompact"><h3>Course progress</h3><div className="ringrow"><SegRing pct={done} label={done + ' percent of the course is graded'} tip={gItems.length + ' of ' + (items ?? []).length + ' items graded so far'} /><ul className="dlegend"><li><span><b>{pct1(done)}</b> of the course is done</span></li><li><span><b>{gItems.length} of {(items ?? []).length}</b> items graded</span></li></ul></div></section>}
      <section className="panel"><h3>Students by quartile</h3><div className="ringrow"><SegQuart label="Share of students in each quartile group" parts={[{ v: o.students.filter(x => x.bucket === 'above Q3').length, c: 'var(--rq1)', d: 'var(--rq2)', name: 'Q4 (top)', tip: o.students.filter(x => x.bucket === 'above Q3').map(x => x.name || x.email).join('\n') }, { v: o.students.filter(x => x.bucket === 'Q2 to Q3').length, c: 'var(--rq3)', d: 'var(--rq4)', name: 'Q3', tip: o.students.filter(x => x.bucket === 'Q2 to Q3').map(x => x.name || x.email).join('\n') }, { v: o.students.filter(x => x.bucket === 'Q1 to Q2').length, c: 'var(--rq5)', d: 'var(--rq6)', name: 'Q2', tip: o.students.filter(x => x.bucket === 'Q1 to Q2').map(x => x.name || x.email).join('\n') }, { v: o.students.filter(x => x.bucket === 'below Q1').length, c: 'var(--rq7)', d: 'var(--rq8)', name: 'Q1 (bottom)', tip: o.students.filter(x => x.bucket === 'below Q1').map(x => x.name || x.email).join('\n') }]} center={String(o.students.filter(x => x.bucket !== 'no scores').length)} /><ul className="dlegend">{[['Q4 (top)', 'above Q3', 'var(--rq1)'], ['Q3', 'Q2 to Q3', 'var(--rq3)'], ['Q2', 'Q1 to Q2', 'var(--rq5)'], ['Q1 (bottom)', 'below Q1', 'var(--rq7)']].map(([nm, bk, c], qi) => { const n = o.students.filter(x => x.bucket === bk).length, st = pcts.length ? stats(pcts) : null, top = st ? [st.max, st.q3, st.med, st.q1][qi] : null; return <li key={bk}><i style={{ background: c }} />{nm}<b>{top !== null ? `${pct1(top)} (${n} stu)` : n}</b></li> })}</ul></div></section>
      <GradeDonut scores={o.students.filter(x => x.percent_so_far !== null).map(x => x.percent_so_far as number)} /></div>
    <div className="sumcharts trendrow"><section className="panel sc-trend"><h3>Level across assessments</h3><p className="muted">Class average on each graded assessment.</p>{items === null ? <p className="muted">Loading...</p> : <ClassTrend items={items} />}</section>
      <section className="panel spreadcard" ref={histRef}><h3>How the class is spread {chip}</h3><HistChart pct={pcts} mine={null} xLabel="Percent so far" title="" tall /></section></div>
    </div>
    <aside className="panel itemspanel itm"><h3>Items</h3>{items === null ? <p className="muted">Loading...</p> : <>
      <div className="itm-sec"><span>Graded</span><em>{gItems.length}</em></div>{gItems.length === 0 && <p className="muted itm-none">Nothing graded yet.</p>}{gItems.map(x => <div key={x.id} className="itm-row done"><i /><div className="itm-name"><span>{x.name}</span>{x.graded_count < o.students.length && <small>{x.graded_count} of {o.students.length} graded</small>}</div><b>{x.max_points} pts</b></div>)}
      <div className="itm-sec pend"><span>Pending</span><em>{pItems.length}</em></div>{pItems.length === 0 && <p className="muted itm-none">Nothing pending.</p>}{pItems.map(x => <div key={x.id} className="itm-row"><i /><div className="itm-name"><span>{x.name}</span></div><b>{x.max_points} pts</b></div>)}</>}</aside></div> : tab === 'perf' ? <><PerfDetails o={o} items={items} views={views} id={id} />
    <p className="muted"></p>
    <div className="qgrid">{order.filter(b => b !== 'no scores').map(b => { const rows = o.students.filter(s => s.bucket === b)
      return <section key={b} className={'panel bucket qcard ' + b.replace(/ /g, '-')}><div className="qhead"><div className="qtitle"><i style={{ background: QCOL[b] }} /><b>{QNAME[b]}</b><span className="qbadge">{rows.length}</span></div><small>{qpts(b, o, gm)}</small></div>
        {rows.length === 0 ? <p className="muted">No students.</p> : <ul className="qlist">{rows.map(s => <li key={s.student_id}><div className="qrow"><span className="qname">{s.name || s.email}</span><b>{s.percent_so_far === null ? '-' : n2(s.points) + ' (' + pf(s.percent_so_far) + ')'}</b></div></li>)}</ul>}</section> })}</div>
    {o.students.some(s => s.bucket === 'no scores') && <section className="panel bucket"><h3>no scores <span>({o.students.filter(s => s.bucket === 'no scores').length})</span></h3><ul className="qlist">{o.students.filter(s => s.bucket === 'no scores').map(s => <li key={s.student_id}><div className="qrow"><span className="qname">{s.name || s.email}</span><b>-</b></div></li>)}</ul></section>}
</> : tab === 'groups' ? <GroupsPanel id={id} /> : tab === 'res' ? <ResourcesEmpty /> : <AllStudents o={o} items={items} views={views} onView={onView} course={id} />}
  </main>
}

// emails from pasted text or a CSV: any separator; an optional name goes on the same line as ONE email
export default function App() { return <AppInner /> }
// The generator is a screen in this app, not a page inside a frame. Its markup, styles and
// code come from the same generator page, mounted into a shadow root inside the content
// column (see ./genhost), and its buttons live in the rail this app draws.
const genState: GenStatus = { dots: [], saved: '', msg: '', msgKind: '', pdf: 'idle' }
let genHandle: { click: (id: string) => void } | null = null
const genWatchers = new Set<() => void>()
function setGenState(s: GenStatus) { Object.assign(genState, s); genWatchers.forEach(f => f()) }
function useGenState(): GenStatus {
  const [, bump] = useState(0)
  useEffect(() => { const f = () => bump(n => n + 1); genWatchers.add(f); return () => { genWatchers.delete(f) } }, [])
  return genState
}
function GeneratorScreen() {
  return <main className="wide genmain"><GenHost /></main>
}
function GenHost() {
  const ref = useRef<HTMLDivElement | null>(null)
  const [err, setErr] = useState('')
  // Mounted in a layout effect, so the generator's markup is in the page before the browser
  // paints: the rail and the content column arrive in the same frame, never one without the other.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    try {
      const h = mountGenerator(el, setGenState)
      genHandle = h
      return () => { genHandle = null; h.destroy() }
    } catch (e) {
      setErr((e as Error).message || String(e))
    }
  }, [])
  return <><div className="genhost" ref={ref} />{err ? <p className="err" role="status">The generator could not load ({err}). <a href="generator/index.html">Open it on its own page</a>.</p> : null}</>
}
function GenRail() {
  const s = useGenState()
  const hit = (id: string) => { genHandle?.click(id) }
  return <>
    <div className="genact"><button className="genprimary" onClick={() => hit('genBtn')}>Generate PDF</button>{s.pdf === 'loading' ? <div className="genmsg">Loading the PDF library...</div> : null}{s.msg ? <div className={'genmsg ' + s.msgKind}>{s.msg}</div> : null}</div>
    <div className="scourses stsec"><small>Progress</small><div className="gendots">{s.dots.map((d, i) => <i key={i} className={d} />)}</div><div className="gensave">{s.saved}</div></div>
    <div className="scourses stsec"><small>New form</small><button onClick={() => hit('resetBtn')}>Start Over</button></div>
    <div className="scourses stsec"><small>Data</small><button onClick={() => hit('exportBtn')}>Export data (JSON)</button><button onClick={() => hit('importBtn')}>Import data (JSON)</button><button className="genalt" title="Experimental: fills every tab with sample data (no PDF is made until you press Generate PDF)" onClick={() => hit('autofillBtn')}>Auto-fill <span className="expbadge">Experimental</span></button></div>
    <div className="scourses stsec"><button className="genback" onClick={() => { location.hash = '/courses' }}>Back to dashboard</button></div>
  </>
}
// The coral theme is the dashboard as it was before the EDIN theme, and it carried the university
// crest. The crest comes back on the coral theme only; the EDIN theme keeps the EDIN logo.
function useCrest() {
  const read = () => document.documentElement.hasAttribute('data-reel')
  const [reel, setReel] = useState(read)
  useEffect(() => {
    const f = () => setReel(read())
    f()
    const o = new MutationObserver(f)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reel', 'data-edin'] })
    return () => o.disconnect()
  }, [])
  return reel
}
function SideBrand({ gen }: { gen?: boolean }) {
  const crest = useCrest()
  return <div className={'sbrand slogo' + (gen ? ' genbrand' : '')}><img className="fulllogo" src={crest ? crestLogo : edinLogo} alt={crest ? 'University of Prince Edward Island, Cairo Campus' : 'EDIN, Education and Innovation Campus'} onError={e => { e.currentTarget.style.display = 'none' }} /><span className="sname">{gen ? 'Course Outline Generator' : 'Teacher Dashboard'}</span>{gen ? <span className="scap">Fill the tabs, then generate a PDF.</span> : null}</div>
}
// ---------- editing on screen: the local writer ----------
// Everything here saves into the files in data/courses/ through the dev server. A built copy has
// no writer, so each control reports the read-only message instead of pretending to save.

// The item's due date, as this dashboard keeps it: the teacher picks a date and it lands in the
// course's meta file beside the CSV, through the local writer when available. No grade
// export carries a due date and nothing here writes to D2L, so the tile says whose date it is, and
// with none set it says why the tile is empty rather than showing a blank.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function shortDate(iso: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  return MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1]
}
function DueCard({ id, course, item, due }: { id: number; course: string; item: string; due: string | null }) {
  const [val, setVal] = useState(due ?? '')
  const [busy, setBusy] = useState(false)
  const inp = useRef<HTMLInputElement | null>(null)
  // read the date back out of the course's file, so it is still there after a reload
  // the file is the record, so it wins when it can be read; when it cannot (a built copy) the tile
  // keeps whatever the data itself carried. Cleared on every item change, so a date never follows the
  // teacher from one item to the next.
  useEffect(() => {
    let live = true
    api.itemDue(id, course, item).then(d => { if (!live) return; setVal(d === undefined ? (due ?? '') : (d ?? '')) }).catch(() => {})
    return () => { live = false }
  }, [id, course, item, due])
  // the whole tile is the control: a click anywhere on it opens the browser's own calendar
  const openPicker = () => { const el = inp.current; if (!el) return; try { el.showPicker() } catch { /* the field itself still opens on a click */ } }
  const save = async (v: string) => {
    setBusy(true)
    try {
      const r = await api.saveItemDue(id, course, item, v || null)
      setVal(v)
      // a date kept in the file is read back on reload; one kept only in this browser must not be
      if (r.inFile) setTimeout(() => api.refresh(), 1100)
    } catch { /* the tile carries no message by his instruction */ } finally { setBusy(false) }
  }
  // the tile carries the label, the glyph and the date or the short empty state: nothing else, in no
  // state. The fact that a date may live only in this browser is not written anywhere on the tile.
  return <div className="kpi duekpi" onClick={openPicker}>
    <small>Due<svg className="duecal" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="1.6" y="3.2" width="12.8" height="11.2" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M1.6 6.8h12.8M5 1.6v3M11 1.6v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" /></svg></small>
    <b className="dueshow">{val ? shortDate(val) : 'not in the file'}</b>
    <input ref={inp} className="duein" type="date" value={val} aria-label={'Due date for ' + item + ', kept in this dashboard'}
      disabled={busy}
      onClick={e => { e.stopPropagation(); try { e.currentTarget.showPicker() } catch { /* ignore */ } }}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker() } }}
      onChange={e => void save(e.target.value)} />
  </div>
}

// Categories and items: one row per item with the category it sits in, and a way to make a new one.
// What he sets here beats the file's own column, is kept with the course in its meta file, and
// survives re-importing the same grade file, because it is keyed by item name.
function CategoryPanel({ id, value, onChange }: { id: number; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const state = api.categoriesOf(id)
  const [fresh, setFresh] = useState<{ item: string; text: string } | null>(null)
  // a category typed here is not in the course yet, so it rides along with the rest until Save
  const [extra, setExtra] = useState<string[]>([])
  const catOf = (it: { name: string; category: string }) => value[it.name] ?? it.category ?? ''
  const commit = () => {
    if (!fresh) return
    const name = fresh.text.trim()
    if (!name) return
    setExtra(x => x.includes(name) ? x : [...x, name])
    onChange({ ...value, [fresh.item]: name })
    setFresh(null)
  }
  return <div className="catpanel">
    <h4>Categories and items</h4>
    <ul className="catrows">{state.items.map(it => <li key={it.name}>
      <span className="catitem">{it.name}</span>
      {fresh && fresh.item === it.name
        ? <span className="catnew">
          <input autoFocus value={fresh.text} placeholder="New category" aria-label={'New category for ' + it.name}
            onChange={e => setFresh({ item: it.name, text: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setFresh(null) }} />
          <button className="small" disabled={!fresh.text.trim()} onClick={commit}>Add</button>
          <button className="small ghost" onClick={() => setFresh(null)}>Cancel</button>
        </span>
        : <select value={catOf(it)} aria-label={'Category for ' + it.name}
            onChange={e => { if (e.target.value === '__new') setFresh({ item: it.name, text: '' }); else onChange({ ...value, [it.name]: e.target.value }) }}>
            <option value="">No category</option>
            {[...state.names, ...extra.filter(n => !state.names.includes(n))].map(n => <option key={n} value={n}>{n}</option>)}
            <option value="__new">New category...</option>
          </select>}
    </li>)}</ul>
    <div className="catdl">
      <button className="small" onClick={() => void downloadCopy(id)}>Download a copy with my settings</button>
    </div>
  </div>
}

// Saving the file through the browser: the grades exactly as D2L wrote them, with the dashboard's
// settings appended at the end.
async function downloadCopy(id: number) {
  const f = await api.exportCourse(id)
  const blob = new Blob([f.text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = f.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

// Course options: a button at the far right of the tab row on a course page, opening a small
// popover with the name and the short code the sidebar shows. Both live in the course's meta file.
function CourseOptions({ id }: { id: number }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(''); const [code, setCode] = useState('')
  const [orig, setOrig] = useState<{ name: string; code: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // the term, the field the dashboard's dialog has and this one did not: kept against the course
  // so the appraisal and the term reports have a real period to work with
  const [term, setTerm] = useState('')
  const [season, setSeason] = useState<Season | ''>('')
  const [year, setYear] = useState<number | ''>('')
  // the categories the teacher picked, held here until the one Save commits the whole popup
  const [cats, setCats] = useState<Record<string, string>>({})
  useClose(open, () => setOpen(false), '.coptwrap')
  useEffect(() => {
    api.teacherCourses().then(l => {
      const c = l.find(x => x.id === id); if (!c) return
      setOrig({ name: c.name, code: c.code }); setName(c.name); setCode(c.code)
      setTerm(c.term)
      const p = parseTerm(c.term)
      setSeason(p?.season ?? ''); setYear(p?.year ?? '')
    }).catch(() => {})
  }, [id])
  // One Save for the whole popup: the term, every category the teacher changed, then the name and the
  // code. Nothing is reported back in the popup - no confirmation, no warning - and every view re-reads
  // the saved values from one place.
  const saveAll = async () => {
    setBusy(true)
    try {
      if (season && year) setTermOverride(name.trim() || orig?.name || '', season + ' ' + year)
      for (const [item, cat] of Object.entries(cats)) {
        const now = api.categoriesOf(id).items.find(x => x.name === item)?.category ?? ''
        if ((cat || '') !== (now || '')) { try { await api.setItemCategory(id, item, cat) } catch { /* the rest still saves */ } }
      }
      try { await api.saveCourseName(id, name, code) } catch { /* the page keeps what did save */ }
    } finally { setBusy(false); api.refresh() }
  }
  return <div className="coptwrap">
    <button className="coptbtn" aria-expanded={open} onClick={() => setOpen(!open)}>Course options</button>
    {open && <div className="coptpop" role="dialog" aria-label="Course options">
      <div className="copthead"><h3>Course options</h3><button className="small" disabled={busy} onClick={() => void saveAll()}>{busy ? 'Saving...' : 'Save'}</button></div>
      <label className="coptf">Course name<input value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="coptf">Short code<input value={code} maxLength={12} onChange={e => setCode(e.target.value)} /></label>
      <div className="coptf"><span>Term</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select aria-label="Term season" value={season} onChange={e => setSeason(e.target.value as Season | '')}>
            <option value="">Choose term</option>
            {SEASONS.map(x => <option key={x} value={x}>{x}</option>)}
          </select>
          <select aria-label="Term year" value={String(year)} onChange={e => setYear(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Year</option>
            {termYears().map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      <CategoryPanel id={id} value={cats} onChange={setCats} />
      <div className="coptrow"><button className="small ghost" disabled={busy || !orig} onClick={() => { if (orig) { setName(orig.name); setCode(orig.code); setCats({}) } }}>Reset</button></div>
    </div>}
  </div>
}

// The course roster: add one student, or tick students in the table and remove them.
function RosterBar({ course, sel, clearSel }: { course: number; sel: Set<string>; clearSel: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [group, setGroup] = useState('')
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState('')
  const [askDel, setAskDel] = useState(false); const [delBusy, setDelBusy] = useState(false); const [delMsg, setDelMsg] = useState('')
  const add = async () => {
    setBusy(true); setErr(''); setMsg('')
    try {
      const r = await api.addStudent(course, name.trim(), email.trim() || undefined, group.trim() || undefined)
      setMsg(r.message); setName(''); setEmail(''); setGroup(''); setTimeout(() => location.reload(), 1300)
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const del = async () => {
    setDelBusy(true); setDelMsg('')
    try {
      const r = await api.removeStudents(course, [...sel])
      setDelMsg(r.message); clearSel(); setAskDel(false); setTimeout(() => location.reload(), 1400)
    } catch (x) { setDelMsg((x as Error).message) } finally { setDelBusy(false) }
  }
  return <>
    <span className="mbright">
      <button className="mailgo" onClick={() => { setOpen(!open); setErr(''); setMsg('') }}>{open ? 'Close' : 'Add student'}</button>
      <button className={'mailgo mbdel' + (sel.size === 0 ? ' off' : '')} aria-disabled={sel.size === 0 || delBusy} title={sel.size === 0 ? 'Tick students first' : 'Remove the ticked students from this course'} onClick={() => { if (sel.size === 0 || delBusy) return; setAskDel(true); setDelMsg('') }}>{sel.size > 0 ? `Delete (${sel.size})` : 'Delete'}</button>
    </span>
    {msg && <span className="small" role="status">{msg}</span>}
    {err && <span className="err small" role="alert">{err}</span>}
    {open && <div className="rosteradd">
      <label>Name<input value={name} onChange={e => { setName(e.target.value); setErr('') }} placeholder="First Last" /></label>
      <label>Email<input value={email} onChange={e => { setEmail(e.target.value); setErr('') }} placeholder="optional" /></label>
      <label>Group<input value={group} onChange={e => setGroup(e.target.value)} placeholder="optional" /></label>
      <button className="small" disabled={busy || !name.trim()} onClick={() => void add()}>{busy ? 'Adding...' : 'Add'}</button>
      <small className="muted">Saved as a new row in this course's CSV file.</small>
    </div>}
    {askDel && <div className="delask" role="alertdialog"><span>Remove {sel.size} student{sel.size === 1 ? '' : 's'} from this course? Their row is deleted from the course's CSV file.</span>
      <button className="small" disabled={delBusy} onClick={() => void del()}>{delBusy ? 'Removing...' : 'Yes, remove'}</button>
      <button className="small ghost" disabled={delBusy} onClick={() => setAskDel(false)}>Cancel</button>
      {delMsg && <span className="err small" role="alert" aria-live="assertive">{delMsg}</span>}</div>}
  </>
}

// Add or remove whole courses, from the button beside the gear: pick several CSVs at once, or
// remove one. Both rebuild the data once, and the course list, the sidebar and the tabs follow.
function CourseFiles() {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // The page reloads once the data is rebuilt, so the result of the last add or remove is read on
  // first render and stays for one look instead of vanishing with the old page.
  const [failed, setFailed] = useState<{ file: string; error: string }[]>(() => { try { return JSON.parse(sessionStorage.getItem('sd-course-failed') ?? '[]') } catch { return [] } })
  const [cs, setCs] = useState<CourseRow[]>([])
  const [pick, setPick] = useState<string>('')
  const [askDel, setAskDel] = useState(false)
  // a chosen file waits here while the teacher picks how it should land: merge, replace or sync
  const [pend, setPend] = useState<{ name: string; text: string } | null>(null)
  const [pv, setPv] = useState<ReturnType<typeof api.previewAdd> | null>(null)
  const [mode, setMode] = useState<MergeMode>('merge')
  const [confirm, setConfirm] = useState('')
  // a new course is created with the name and the code typed here, seeded from the file
  const [newName, setNewName] = useState('')
  const [newCode, setNewCode] = useState('')
  const [creditHours, setCreditHours] = useState('')
  // the term the new course is filed under: picked, never typed, and prefilled from the file name
  const [termSeason, setTermSeason] = useState('')
  const [termYear, setTermYear] = useState('')
  const fileRef = useRef<HTMLInputElement | null>(null)
  useClose(open, () => setOpen(false), '.cfwrap,.cfhost')
  useEffect(() => { try { sessionStorage.removeItem('sd-course-failed') } catch { /* nothing kept */ } }, [])
  useEffect(() => { api.teacherCourses().then(l => { setCs(l); setPick(l[0] ? String(l[0].id) : '') }).catch(() => setCs([])) }, [])
  // Only failures are kept: the popup shows no confirmation line, so there is nothing to carry over.
  const keep = (f: { file: string; error: string }[]) => {
    try { sessionStorage.setItem('sd-course-failed', JSON.stringify(f)) } catch { /* not kept */ }
  }
  // Choosing a file no longer writes anything: it reads the file and shows what the three ways would
  // do with it, the same three the student dashboard offers, worded the same way.
  const choose = async (fl: FileList | null) => {
    if (!fl || !fl.length) return
    setBusy(true); setErr(''); setFailed([])
    try {
      const f = fl[0]
      const text = decodeCsvBytes(await f.arrayBuffer())
      const p = api.previewAdd(f.name, text)
      setPv(p); setPend({ name: f.name, text }); setMode('merge'); setConfirm('')
      setNewName(p.name); setNewCode(p.code)
      // a dashboard copy carries the course's own credit hours: show them, do not ask for them again
      setCreditHours(p.settings.has && p.settings.credits !== null && p.settings.credits !== undefined ? String(p.settings.credits) : '')
      const m = /^(Fall|Winter|Summer\s*[12]?)\s+(\d{4})$/.exec((p.term ?? '').trim())
      setTermSeason(m ? m[1].replace(/\s+/g, ' ') : ''); setTermYear(m ? m[2] : '')
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }
  const takePending = async () => {
    if (!pend) return
    const credits = creditHours.trim() === '' ? null : Number(creditHours)
    if (!pv?.match && credits !== null && (!Number.isFinite(credits) || credits < 0.5 || credits > 12 || credits * 2 % 1 !== 0)) { setErr('Enter credit hours from 0.5 to 12 in steps of 0.5, or leave it blank.'); return }
    setBusy(true); setErr('')
    try {
      const r = await api.applyAdd(pend.name, pend.text, mode)
      // a course that did not exist yet takes the name and code typed in the panel
      if (!pv?.match && r.ids?.length) {
        if (credits !== null) api.keepPreviewCreditHours(pend.name, credits)
        await api.saveCourseName(r.ids[0], newName, newCode)
        if (termSeason && termYear) await api.saveCourseTerm(r.ids[0], termSeason + ' ' + termYear)
      }
      setFailed(r.failed ?? [])
      if ((r.added ?? []).length) keep(r.failed ?? [])
      setPend(null); setPv(null); location.reload()
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const del = async () => {
    setBusy(true); setErr('')
    try { await api.removeCourse(Number(pick)); setAskDel(false); keep([]) }
    catch (x) { setErr((x as Error).message); setAskDel(false) } finally { setBusy(false) }
  }
  const chosen = cs.find(c => String(c.id) === pick)
  return <span className="cfwrap">
    <button className="coursefiles-btn" aria-label="Add or remove courses" title="Add or remove courses" aria-expanded={open} onClick={() => { setOpen(!open); setErr('') }}>
      <span className="cflong">Add / Remove Courses</span><span className="cfshort">Add / Remove</span>
    </button>
    {open && createPortal(<div className={'cfpop' + (pend ? ' wide' : '')} role="dialog" aria-label="Add or remove courses">
      {pend && pv ? <div className="cfmerge">
        <div className="cfmhead"><b>Preview: {pend.name}</b><button className="small ghost" disabled={busy} onClick={() => { setPend(null); setPv(null); setErr('') }}>Back</button></div>
        {pv.settings.has && <div className="cfmset">
          <b>This file carries the course's settings</b>
          <ul>
            {pv.settings.name ? <li>Name: {pv.settings.name}</li> : null}
            {pv.settings.code ? <li>Short code: {pv.settings.code}</li> : null}
            {pv.settings.term ? <li>Term: {pv.settings.term}</li> : null}
            {pv.settings.credits !== null && pv.settings.credits !== undefined ? <li>Credit hours: {pv.settings.credits}</li> : null}
            {pv.settings.categories > 0 ? <li>{pv.settings.categories} categor{pv.settings.categories === 1 ? 'y' : 'ies'} named</li> : null}
            {pv.settings.drops > 0 ? <li>{pv.settings.drops} drop rule{pv.settings.drops === 1 ? '' : 's'}</li> : null}
            {pv.settings.dues > 0 ? <li>{pv.settings.dues} due date{pv.settings.dues === 1 ? '' : 's'}</li> : null}
          </ul>
          <p>They are filled in below and applied as the course is created.</p>
        </div>}
        {pv.match && !pv.settings.has && <p className="cfmline"><b>{pv.code}</b>{pv.name ? ' · ' + pv.name : ''}{pv.term ? ' · ' + pv.term : ''}</p>}
        {(!pv.match || pv.settings.has) && <div className="cfmfields">
          <label className="coptf">Course name<input value={newName} maxLength={90} onChange={e => setNewName(e.target.value)} aria-label="Course name" /></label>
          <label className="coptf">Course code<input value={newCode} maxLength={12} onChange={e => setNewCode(e.target.value)} aria-label="Course code" /></label>
          <label className="coptf">Credit hours (optional)<input type="number" min="0.5" max="12" step="0.5" value={creditHours} onChange={e => setCreditHours(e.target.value)} /></label>
          <div className="coptf termpicks"><b>Term</b>
            <select value={termSeason} onChange={e => setTermSeason(e.target.value)} aria-label="Season">
              <option value="">Season</option>
              {['Fall', 'Winter', 'Summer 1', 'Summer 2'].map(x => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={termYear} onChange={e => setTermYear(e.target.value)} aria-label="Year">
              <option value="">Year</option>
              {termYears().map(y => <option key={y} value={String(y)}>{y}</option>)}
            </select>
          </div>
          {pv.term && pv.term !== (termSeason && termYear ? termSeason + ' ' + termYear : '') ? <p className="cfmnote">The file says {pv.term}. Pick a term to file it somewhere else.</p> : null}
        </div>}
        {/* The three ways only appear when the file duplicates a course that is already here: a file that
            brings a new course has nothing to reconcile, so it is just the file and Create. */}
        {pv.match && !pv.settings.has && <p className="cfmnote">{pv.code} already exists: its name stays as it is, and Course options is where the name, the short code and the term change.</p>}
        {pv.match && pv.settings.has && <p className="cfmnote">This file is {pv.code}, which is already here. The name, code and term below are what the file says; choose Merge, Replace or Sync to land it in that course.</p>}
        {pv.match && <label className="cfmopt"><input type="radio" name="cfmode" checked={mode === 'merge'} onChange={() => { setMode('merge'); setConfirm('') }} /><span><b>Merge</b> (default): updates the grades in the file, adds new students and new items, deletes nothing.</span></label>}
        {pv.match && <label className="cfmopt"><input type="radio" name="cfmode" checked={mode === 'replace'} onChange={() => { setMode('replace'); setConfirm('') }} /><span><b>Replace</b>: starts the course over from this file. Its items, grades, students and groups go, and the file becomes the course. The name, the code, the credit hours and the term stay.</span></label>}
        {pv.match && <label className="cfmopt"><input type="radio" name="cfmode" checked={mode === 'sync'} onChange={() => { setMode('sync'); setConfirm('') }} /><span><b>Sync to file</b>: makes the course match the file - it adds what is new, updates the grades, and removes the items that are not in the file, with the grades inside them. Students are kept.</span></label>}
        {mode === 'replace' && pv.match && <div className="cfmwarn">
          <p>This removes {pv.mineItems} item{pv.mineItems === 1 ? '' : 's'} and {pv.mineStudents} student{pv.mineStudents === 1 ? '' : 's'} with their {pv.graded} grade{pv.graded === 1 ? '' : 's'}, then loads the file. The name, the code, the credit hours and the term stay. Type <b>{pv.code}</b> to confirm.</p>
          <input value={confirm} onChange={e => setConfirm(e.target.value)} placeholder={pv.code} aria-label={'Type ' + pv.code + ' to confirm'} />
        </div>}
        {mode === 'sync' && pv.match && <div className="cfmwarn">
          {pv.remove.length === 0 ? <p>Nothing to remove: every item in this course is in the file.</p> : <>
            <p>This removes <b>{pv.remove.length}</b> item{pv.remove.length === 1 ? '' : 's'} and the <b>{pv.remove.reduce((a, x) => a + x.graded_count, 0)}</b> grade{pv.remove.reduce((a, x) => a + x.graded_count, 0) === 1 ? '' : 's'} inside {pv.remove.length === 1 ? 'it' : 'them'}:</p>
            <ul>{pv.remove.map(x => <li key={x.name}>{x.name} ({x.max_points} pts) - {x.graded_count} grade{x.graded_count === 1 ? '' : 's'}</li>)}</ul>
          </>}
          <p>It adds {pv.add} item{pv.add === 1 ? '' : 's'} and {pv.newStudents} new student{pv.newStudents === 1 ? '' : 's'}, and updates the grades that are in the file.</p>
          <p>Students in this course who are not in the file stay as they are: {pv.keptStudents}.</p>
          {pv.remove.length > 0 && <><p>Type <b>{pv.code}</b> to confirm.</p><input value={confirm} onChange={e => setConfirm(e.target.value)} placeholder={pv.code} aria-label={'Type ' + pv.code + ' to confirm'} /></>}
        </div>}
        {err && <p className="err small" role="alert">{err}</p>}
        <div className="cfmact">
          <button className="small" disabled={busy || (!pv.match && (!newCode.trim() || !termSeason || !termYear)) || (!!pv.match && (mode === 'replace' || (mode === 'sync' && pv.remove.length > 0)) && confirm.trim().toUpperCase() !== pv.code.trim().toUpperCase())} onClick={() => void takePending()}>{busy ? 'Saving...' : pv.match ? 'Save into ' + pv.code : 'Create ' + (newCode.trim() || pv.code)}</button>
          <button className="small ghost" disabled={busy} onClick={() => { setPend(null); setPv(null); setErr('') }}>Cancel</button>
        </div>
      </div> : <>
      <label className="cfrow addrow"><b><i className="adddot" aria-hidden="true" />Add .csv</b><input ref={fileRef} type="file" accept=".csv,text/csv" multiple onChange={e => void choose(e.target.files)} disabled={busy} /></label>
      <div className="cfrow"><b>Remove</b><select value={pick} onChange={e => setPick(e.target.value)} aria-label="Course to remove">{cs.map(c => <option key={c.id} value={c.id}>{courseCode(c.name, c.code)} · {c.name}</option>)}</select><button className="small ghost" disabled={busy || !pick} onClick={() => setAskDel(true)}>Remove</button></div>
      {askDel && chosen && <div className="delask" role="alertdialog"><span>Remove {chosen.name}? Its CSV and meta files are deleted from data/courses/.</span>
        <button className="small" disabled={busy} onClick={() => void del()}>{busy ? 'Removing...' : 'Yes, remove'}</button>
        <button className="small ghost" disabled={busy} onClick={() => setAskDel(false)}>Cancel</button></div>}
      {busy && <p className="small">Working...</p>}
      {err && <p className="err small" role="alert">{err}</p>}
      {failed.length > 0 && <ul className="filefail" role="status">{failed.map(f => <li key={f.file}><b>{f.file}</b>: {f.error}</li>)}</ul>}
      </>}
    </div>, document.getElementById('cfhost') ?? document.body)}
  </span>
}

// GPA Planner: pick a course, pick a student, plan that student's grades with the app's own
// maths and the university grade scale. Reads only; nothing is written.
function PlannerScreen({ course, onHome }: { course?: number; onHome: () => void }) {
  const [cs, setCs] = useState<CourseRow[] | null>(null)
  const [id, setId] = useState<number | null>(null)
  const [studs, setStuds] = useState<TeacherRow[]>([])
  const [stud, setStud] = useState<string>('')
  const [v, setV] = useState<CourseView | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    api.teacherCourses().then(l => { setCs(l); setId(l.some(c => c.id === course) ? (course as number) : (l[0]?.id ?? null)) }).catch(() => setCs([]))
  }, [course])
  useEffect(() => {
    if (id === null) return
    setStuds([]); setStud(''); setV(null)
    api.teacherOverview(id).then(o => setStuds(o.students)).catch(() => setStuds([]))
  }, [id])
  useEffect(() => {
    if (id === null || !stud) { setV(null); return }
    setV(null); setErr('')
    api.teacherViewAs(id, stud).then(setV).catch(() => setErr('That student\'s course view could not be loaded.'))
  }, [id, stud])
  return <Shell onHome={onHome} home><h1>GPA Planner</h1>
    <p className="muted">Pick a course, then a student. The planner uses that course's own marks and the university grade scale.</p>
    <section className="panel planpick">
      <label>Course<select value={id ?? ''} onChange={e => setId(Number(e.target.value))} disabled={!cs || cs.length === 0}>{(cs ?? []).map(c => <option key={c.id} value={c.id}>{courseCode(c.name, c.code)} · {c.name}</option>)}</select></label>
      <label>Student<select value={stud} onChange={e => setStud(e.target.value)} disabled={studs.length === 0}><option value="">Pick a student...</option>{studs.map(s => <option key={s.student_id} value={s.student_id}>{s.name || s.email}</option>)}</select></label>
    </section>
    {err && <p className="err" role="alert">{err}</p>}
    {v ? <><WhatIf v={v} /><HowItWorks /></> : stud ? <p className="muted">Loading...</p> : <p className="muted">Pick a student to plan their grades.</p>}
  </Shell>
}

function frameCfg(sc: Screen): { theme: string; home?: boolean; current?: number; tool?: string; at?: number } | null {
  switch (sc.s) {
    case 'picker': return { theme: '6', home: true }
    case 'report': case 'semester': return { theme: '6' }
    case 'planner': return { theme: '6', home: true }
    case 'load': return { theme: '6', tool: 'load' }
    case 'appraisal': return { theme: '6', tool: 'appraisal' }
    case 'generator': return { theme: '6', tool: 'generator' }
    case 'overview': return { theme: themeOf(sc.id), current: sc.id }
    case 'item': return { theme: themeOf(sc.course), current: sc.course, at: sc.at }
    default: return null
  }
}
function Frame({ sc, onHome, onSearchPick, routeKey, onSwipeBack, children }: { sc: Screen; onHome: () => void; onSemester: () => void; onSearchPick: (courseId: number, st: TeacherRow) => void; routeKey: string; onSwipeBack: () => void; children: React.ReactNode }) {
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
    contentIn((box.current?.querySelector(':scope > main') as HTMLElement | null) || (document.querySelector('.coursewrap .cbody') as HTMLElement | null))
  }, [routeKey])
  const edge = <div className="swedge" ref={setEdge} aria-hidden="true" style={{ pointerEvents: swipeable ? 'auto' : 'none' }} />
  if (!cfg) return <>{children}{edge}</>
  // The rail is drawn here, once, for every framed screen: the same aside element stays in
  // place when you move between the dashboard and the generator, and only what is inside it
  // changes. The logo never leaves the page, so there is nothing to flash.
  const rail = <><SideBrand gen={cfg.tool === 'generator'} /><HomeBtn onClick={onHome} /><div className="railsep" role="separator" /><RailCourses current={cfg.current} at={cfg.at} />{cfg.tool === 'generator' ? <GenRail /> : TOOLS_SECTION && <SideTools active={cfg.tool} />}</>
  return <FrameCtx.Provider value={{ known: true }}><div className="themed" data-theme={cfg.theme} data-screen={cfg.tool === 'generator' ? 'generator' : undefined} ref={box}><Top onHome={onHome} actions={<>{sc.s === 'picker' ? <CourseSearch /> : null}{(() => { const sid = sc.s === 'overview' ? sc.id : sc.s === 'item' ? sc.course : null; return sid === null ? null : <StudentSearch id={sid} onPick={st => onSearchPick(sid, st)} /> })()}</>} /><aside className="siden">{rail}</aside><PhoneRail onHome={onHome}><RailCourses current={cfg.current} at={cfg.at} onItem={() => setRailOpen(false)} />{cfg.tool === 'generator' && <GenRail />}</PhoneRail>{children}</div>{edge}</FrameCtx.Provider>
}

// One graded item on its own, in the dashboard's own cards and bars: the class's numbers for that
// item only. Same data the course page already reads, nothing new behind it.
function ItemScreen({ course, at, onBack }: { course: number; at: number; onBack: () => void }) {
  const [v, setV] = useState<CourseView | null>(null)
  const [ov, setOv] = useState<Overview | null>(null)
  const [scores, setScores] = useState<number[] | null>(null)
  const [missing, setMissing] = useState<ItemMissing[]>([])
  const [scored, setScored] = useState<ItemScored[]>([])
  const [quart, setQuart] = useState<{ p25: number | null; p50: number | null; p75: number | null }>({ p25: null, p50: null, p75: null })
  const [grp, setGrp] = useState<{ name: string; size: number; scores: number[]; names: string[]; rows: { name: string; points: number | null }[] }[]>([])
  const [st, setSt] = useState<ItemStats | null>(null)
  const [openMiss, setOpenMiss] = useState(false)
  // The reading under a quality figure is behind a hover on a mouse and behind a tap on a phone.
  // One cell open at a time; a tap anywhere off the cells closes it.
  const [openStat, setOpenStat] = useState<string | null>(null)
  useClose(openStat !== null, () => setOpenStat(null), '.statcell')
  // The Below 25% and Below 50% cards open the students they count, one at a time, by click or tap.
  const [openBelow, setOpenBelow] = useState<'25' | '50' | null>(null)
  // The list is pinned to the window, not to the card, and its place is worked out from the card's
  // position before the list exists: a list hanging off a card near the right edge would otherwise
  // widen the page on a phone and then be placed against that widened width.
  useClose(openBelow !== null, () => setOpenBelow(null), '.kpi')
  const [shift, setShift] = useState(0)
  const missCard = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const o = await api.teacherOverview(course)
        if (!live) return
        setOv(o)
        const first = o.students[0]
        const view = first ? await api.teacherViewAs(course, first.student_id) : null
        const item = view?.assessments[at]
        const sc = item ? await api.itemScores(item.id) : []
        const ms = item ? await api.itemMissing(course, item.id) : []
        const sc2 = item ? await api.itemScored(item.id) : []
        const qt = item ? await api.itemQuantiles(item.id) : { p25: null, p50: null, p75: null }
        const stats = item ? await api.itemStats(course, item.id) : null
        const gp = item ? api.itemGroupScores(course, item.id) : []
        if (!live) return
        setV(view); setScores(sc); setMissing(ms); setScored(sc2); setQuart(qt); setSt(stats); setGrp(gp)
      } catch { if (live) { setV(null); setScores([]) } }
    })()
    return () => { live = false }
  }, [course, at])
  // the ungraded list opens over the page, so nothing below it moves; it is nudged sideways when the
  // card sits near an edge, which is what happens at phone width
  useClose(openMiss, () => setOpenMiss(false), '.kpigrade')
  useEffect(() => {
    if (!openMiss) return
    const el = missCard.current
    if (!el) return
    const r = el.getBoundingClientRect(), w = Math.min(300, window.innerWidth - 32)
    setShift(Math.round(Math.max(12, Math.min(r.left, window.innerWidth - w - 12)) - r.left))
  }, [openMiss, scores])
  const a = v?.assessments[at]
  if (!v || !a) return <main className="wide coursemain"><button className="link" onClick={onBack}>← Course</button><p className="muted">{scores === null ? 'Loading...' : 'That item is no longer in this course.'}</p></main>
  const max = a.max_points || 0
  const all = scores ?? []
  const pcts = max ? all.map(x => 100 * x / max) : []
  const graded = a.graded_count || all.length
  const classSize = ov?.students.length ?? 0
  const mean = pcts.length ? pcts.reduce((t, x) => t + x, 0) / pcts.length : (a.class_average_points !== null && max ? 100 * a.class_average_points / max : null)
  // only groups with at least one score on this item are a comparison; a group nobody graded on it is
  // not drawn at all, and a course with no groups draws no section
  const grpSome = grp.filter(g => g.scores.length > 0)
  const hi = pcts.length ? Math.max(...pcts) : null
  const lo = pcts.length ? Math.min(...pcts) : null
  // the same two scores in the gradebook's own points, for the line under each card
  const meanPts = all.length ? all.reduce((t, x) => t + x, 0) / all.length : null
  // the weight: the course total counts as COURSE_TOTAL points, so an item's own maximum is its share
  // of it; a Weight row in the file wins where there is one
  // the weight is the item's share of the course's full points, the same figure whether or not the
  // rest of the course has been graded yet; the running total below divides by what has been scored
  const fullTotal = (v.assessments ?? []).filter(x => !x.is_bonus).reduce((t, x) => t + x.max_points, 0)
  const COURSE_TOTAL = fullTotal > 0 ? fullTotal : 100
  const hiPts = all.length ? Math.max(...all) : null
  const loPts = all.length ? Math.min(...all) : null
  // the two percentiles come back in points; show them the same way as every other score card
  // How many students fell under 25% and under 50% of this item's maximum: the count is the figure,
  // the share of the students with a score is the line under it. A blank is not a zero, so a student
  // without a score is in neither count.
  const below25 = pcts.filter(x => x < 25).length
  const below50 = pcts.filter(x => x < 50).length
  const belowRows = (cut: number) => max > 0 ? scored.filter(r => 100 * r.points / max < cut) : []
  const belowEm = (c: number) => pcts.length === 0 ? 'no scores yet'
    : pct1(100 * c / pcts.length) + (pcts.length === classSize ? ' of the class' : ' of those with a score')
  // the box chart reads the same three numbers the percentile cards read, in points, so the two
  // cannot disagree
  // a chart needs at least two scores to draw a line: say which case this is instead of leaving a frame
  const emptyWhy = graded === 0 ? 'No scores on this item yet.'
    : pcts.length === 1 ? 'Only one student has a score on this item, so there is nothing to compare yet.'
    : 'Fewer than three students have a score on this item yet, so there is nothing to chart.'
  return <main className="wide coursemain">
    <button className="link" onClick={onBack}>← {v.course.code}</button>
    <div className="rpthead"><h1>{a.name}</h1><span className="rptcode">{v.course.code}</span></div>
    {/* the item's own numbers are raw: the rule only changes how the course total reads, so this line
        says how many students lose this item to it */}
    {(() => { const n = api.itemDropCount(v.course.id, a.id); return n > 0 ? <p className="muted dropnote">{n} {n === 1 ? 'student drops' : 'students drop'} this item under the drop rule.</p> : null })()}
    {/* What the gradebook says about the item itself: the same small tiles the overview uses for its
        own row, kept quiet with a hairline and a smaller figure so they sit under the item's name
        without competing with the class figures below them. */}
    <div className="grplabel">Metadata</div>
    <div className="kpis metakpis" aria-label="What the gradebook says about this item">
      <div className="kpi"><small>Max points</small><b>{max ? n2(max) : 'not set'}</b></div>
      {a.is_bonus
        ? <div className="kpi"><small>Bonus</small><b>outside the total</b></div>
        : <div className="kpi" title={'Share of the course\'s full ' + n2(COURSE_TOTAL) + ' points, not of what has been graded so far.'}><small>Weight</small><b>{n2(a.weight !== null ? a.weight : 100 * max / COURSE_TOTAL)}%</b></div>}
      {/* the whole class, not the graded count the card below already carries, and labelled as the
          class size so the two can never be read as the same number */}
      <div className="kpi"><small>Class size</small><b>{classSize}</b></div>
      <DueCard id={v.course.id} course={v.course.name} item={a.name} due={a.due_date ?? null} />
    </div>
    <div className="grplabel">Performance</div>
    <div className="kpis perfs">
      <div className="kpi kpipoints"><small>Average</small><b>{meanPts === null ? '-' : n2(meanPts) + ' pts'}</b><em>{mean === null ? 'no scores yet' : pct1(mean)}</em></div>
      <div className="kpi kpigrade" ref={missCard}>
        {missing.length > 0 && <button className={'kpiarrow' + (openMiss ? ' on' : '')} aria-expanded={openMiss} aria-label={'Show the ' + missing.length + ' student' + (missing.length === 1 ? '' : 's') + ' without a score'} onClick={() => setOpenMiss(v => !v)}>▾</button>}
        <small>Graded</small><b>{graded}</b><em>of {classSize} students</em>
        {openMiss && missing.length > 0 && <div className="kpiwho" role="dialog" aria-label="Ungraded students" style={{ left: shift }}>
          <b>{missing.length} without a score</b>
          <ul>{missing.map(m => <li key={m.student_id}><span>{m.name}</span><small>{m.email}</small></li>)}</ul>
        </div>}
      </div>
      <div className="kpi kpipoints"><small>Lowest</small><b>{loPts === null ? '-' : n2(loPts) + ' pts'}</b><em>{lo === null ? 'no scores yet' : pct1(lo)}</em></div>
      <div className="kpi kpipoints"><small>Highest</small><b>{hiPts === null ? '-' : n2(hiPts) + ' pts'}</b><em>{hi === null ? 'no scores yet' : pct1(hi)}</em></div>
      {(['25', '50'] as const).map(k => {
        const cut = k === '25' ? 25 : 50, count = k === '25' ? below25 : below50
        const rows = belowRows(cut), open = openBelow === k
        // The same tile and the same list as the course dashboard: a light red tile, and the students
        // it counts opening under the row in the flow, not floating over the cards.
        return [
          <button key={k} type="button" className={'kpi warn kpibtn' + (open ? ' on' : '')} aria-expanded={open} aria-controls="lowlist"
            title={count ? 'Show the ' + count + ' student' + (count === 1 ? '' : 's') + ' below ' + cut + '%' : 'No student is below ' + cut + '%'}
            onClick={() => setOpenBelow(v => v === k ? null : k)}>
            <span className="kpihead"><small>Below {cut}%</small><i className="kpi-chev" aria-hidden="true">{open ? '\u25B4' : '\u25BE'}</i></span>
            <b>{count}</b><em>{belowEm(count)}</em>
          </button>,
          open ? <section key={k + 'list'} className="panel lowlist" id="lowlist" aria-label={'Students below ' + cut + '%'}>
            <div className="lowhead">
              <h3>Students below {cut}% <span className="lowcount">{rows.length}</span></h3>
              <button className="small ghost" onClick={() => setOpenBelow(null)}>Close</button>
            </div>
            {rows.length === 0 ? <p className="muted">No student is below {cut}% on this item.</p>
              : <ul className="lowrows">{rows.map(r => <li key={r.student_id} className="lowrow">
                <div className="lowname"><b>{r.name || r.email}</b><small>{r.email}</small></div>
                <span className="lowpct">{max ? n2(r.points) + ' / ' + n2(max) + ' \u00b7 ' + pct1(100 * r.points / max) : n2(r.points)}</span>
              </li>)}</ul>}
          </section> : null,
        ]
      })}
      {st && st.n > 0 ? (() => {
        const cell = (k: string, read: boolean, body: React.ReactNode) => <div key={k}
          className={'statcell qc' + (read ? ' read' : '') + (openStat === k ? ' open' : '')}
          role="button" tabIndex={0} aria-expanded={openStat === k} aria-label={k + ', show the reading'}
          onClick={e => { e.stopPropagation(); setOpenStat(v => v === k ? null : k) }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setOpenStat(v => v === k ? null : k) } }}>
          {body}
        </div>
        const thin = st.n < READ_N ? <span className="thin">Too few students to read</span> : null
        const qn = (k: number) => <span className="qn">from {k} scores</span>
        return <>
          {cell('Mode', false, <><small>Mode</small><b>{st.mode === null ? 'No repeat' : n2(st.mode.value) + ' pts'}</b>{st.mode !== null && <em>{st.mode.count} of {st.n} students</em>}<p className="qdesc">{st.mode === null ? (st.n === 1 ? 'One score on the item, so there is no mode.' : 'No score was repeated: every student landed on a different mark.') : <>{'The score more than one student got.' + (st.mode.ways > 1 ? ' Two scores tie for it.' : '')}{qn(st.n)}</>}</p></>)}
          {cell('Skewness', st.n < READ_N, <><small>Skewness</small><b>{st.skew === null ? '-' : n2(st.skew)}</b><p className="qdesc">{st.skew === null ? 'Needs three scores to mean anything.' : <>Bunched low suggests a hard item; bunched high, an easy one.{qn(st.n)}</>}</p>{thin}</>)}
          {cell('Discrimination', st.n < READ_N, <><small>Discrimination</small><b>{st.disc === null ? '-' : n2(st.disc)}</b><em>top {st.discK} vs bottom {st.discK}</em>
            <div className="qdesc">{st.disc === null ? <p>Needs a score on each side of the class.</p> : <>
              <p>The upper and lower group difference: the top {st.discK} students' average on this item minus the bottom {st.discK}, over the item's maximum.{qn(st.n)}</p>
              <p className="qbands">0.40 and above: strong, it separates students well.<br />0.30 to 0.39: good.<br />0.20 to 0.29: weak, needs revision.<br />Below 0.20: a poor item, review or drop it.<br />Negative: the stronger students got it wrong more often than the weaker ones, which is a warning sign rather than a weak item.</p>
              <p className="qsmall">With {st.n} students this figure is not stable, so an item near a boundary should not be judged on one reading.</p>
            </>}</div>{thin}</>)}
          {cell('Item-total correlation', st.n < READ_N, <><small>Item-total correlation</small><b>{st.corr === null ? '-' : n2(st.corr)}</b><p className="qdesc">{st.corr === null ? 'Needs three students with a score here and elsewhere.' : <>Positive: strong students did well here. Low or negative: look, not judge.{qn(st.corrN)}</>}</p>{thin}</>)}
        </>
      })() : null}
    </div>
    {!(st && st.n > 0) && <p className="muted">{emptyWhy}</p>}
    <div className="sumcharts">
      <section className="panel"><div className="rpth"><h3>Distribution of scores</h3><span className="muted">{pcts.length} {pcts.length === 1 ? 'student' : 'students'} with a score</span></div>
        {pcts.length >= 2 ? <ItemSpread pts={all} max={max} /> : <p className="muted">{emptyWhy}</p>}
      </section>
      <section className="panel"><div className="rpth"><h3>Ranking</h3><span className="muted">Tied scores share a rank</span></div>
        {pcts.length >= 2 ? <ItemRanks pts={all} max={max} /> : <p className="muted">{emptyWhy}</p>}
      </section>
    </div>
    <div className="sumcharts">
      <section className="panel boxpanel"><div className="rpth"><h3>Spread of scores</h3><span className="muted">{pcts.length} {pcts.length === 1 ? 'student' : 'students'} with a score</span></div>
        {pcts.length >= 2 && quart.p25 !== null && quart.p50 !== null && quart.p75 !== null
          ? <HistDensity pts={all} q1={quart.p25} med={quart.p50} q3={quart.p75} max={max} fmt={v => n2(v)} />
          : <p className="muted">{emptyWhy}</p>}
      </section>
      <section className="panel boxpanel"><div className="rpth"><h3>Class average by item</h3><span className="muted">This item in red</span></div>
        <ClassTrend items={v.assessments} current={a.id} />
      </section>
    </div>
    {grpSome.length > 0 && <section className="panel itgrp">
      <h3>Groups on this item</h3>
      <p className="muted">Groups as the grade file gives them. With four or five students in a group these comparisons are indicative, not a verdict: one strong or weak student moves a group average a long way.</p>
      <RowFade>{grpSome.map(g => {
        const avg = g.scores.length ? g.scores.reduce((t, x) => t + x, 0) / g.scores.length : null
        // the group's average against the class's average on the same item, in percentage points
        const delta = avg === null || !max || mean === null ? null : 100 * avg / max - mean
        // the roster carries each student's own score on this item: points against the item's maximum,
        // then the percentage, the same two figures the item's own tiles show. No score is a dash.
        const roster = g.rows.map(r => ({ name: r.name, fig: r.points === null || !max ? (r.points === null ? '-' : n2(r.points)) : n2(r.points) + ' / ' + n2(max) + ' \u00b7 ' + pct1(100 * r.points / max) }))
        return <GroupCard key={g.name} name={g.name} size={g.size} roster={roster}>
          <div className="grpkpis itgrpkpis">
            <div className="catkpi"><small>Average</small><b>{avg === null ? '-' : n2(avg)}</b><em>{avg === null || !max ? '-' : 'of ' + n2(max) + ' \u00b7 ' + pct1(100 * avg / max)}</em><em>{g.scores.length} of {g.size} graded</em></div>
            <div className="catkpi"><small>Vs class</small><b>{delta === null ? '-' : (delta > 0 ? '+' : delta < 0 ? '-' : '') + Math.abs(Math.round(delta * 10) / 10) + ' pts'}</b><em>{mean === null ? '-' : 'class ' + pct1(mean)}</em></div>
          </div>
          <DotPlot scores={g.scores} max={max} />
        </GroupCard>
      })}</RowFade>
    </section>}

  </main>
}

// The phone drawer. Below 900px the rail is hidden by the shell's own rule, so one button opens the
// same tree over the page. The button is fixed to the bottom left corner: the header at phone width
// already carries the logo and the Survey and Add / Remove Courses buttons, so the top left is taken,
// and a fixed corner stays reachable however far the page is scrolled. Tapping an item navigates and
// closes it, the backdrop and the close button close it, and the page behind cannot scroll while it
// is open.
// The drawer is opened from a button in the header and drawn further down the tree, so the two share
// one piece of state through this small subscription rather than through props across screens.
const railSubs = new Set<(v: boolean) => void>()
function setRailOpen(v: boolean) { railSubs.forEach(f => f(v)) }
function useRailOpen(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(false)
  useEffect(() => { railSubs.add(setOpen); return () => { railSubs.delete(setOpen) } }, [])
  return [open, setRailOpen]
}

function PhoneRail({ onHome, children }: { onHome: () => void; children: React.ReactNode }) {
  const [open, setOpen] = useRailOpen()
  useEffect(() => {
    const close = () => { if (!/^#\/overview\/\d+$/.test(location.hash)) setOpen(false) }
    window.addEventListener('hashchange', close)
    return () => window.removeEventListener('hashchange', close)
  }, [setOpen])
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', esc) }
  }, [open, setOpen])
  return <>
    {open && <div className="railscrim" onClick={() => setOpen(false)} />}
    <div id="raildrawer" className={'raildrawer' + (open ? ' open' : '')} role="dialog" aria-label="Courses and items" aria-hidden={!open}>
      <div className="rdhead"><span>Menu</span><button className="rdclose" onClick={() => setOpen(false)} aria-label="Close the course menu">✕</button></div>
      <HomeBtn onClick={() => { setOpen(false); onHome() }} />
      <div className="railsep" role="separator" />
      {children}
    </div>
  </>
}

function Shell({ onHome, onBack, narrow, home, tool, actions, children }: { onHome: () => void; onBack?: () => void; narrow?: boolean; home?: boolean; tool?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  const [who, setWho] = useState<string | null | undefined>(whoCache ?? undefined)
  useEffect(() => { whoAmI().then(setWho).catch(() => setWho(null)) }, [])
  const known = who === 'instructor' || who === 'ta' || who === 'student'
  const fr = useContext(FrameCtx)
  if (fr) return fr.known ? <main className={'wide' + (narrow ? ' nr' : '')}>{children}</main> : <main className={narrow ? 'narrow' : undefined}>{children}</main>
  if (!known) return <><Top onHome={onHome} actions={actions} /><main className={narrow ? 'narrow' : undefined}>{children}</main></>
  return <div className="themed" data-theme="6"><Top onHome={onHome} actions={actions} /><aside className="siden"><SideBrand /><HomeBtn onClick={onHome} /><div className="railsep" role="separator" />{TOOLS_SECTION && <SideTools active={tool} />}<RailCourses /></aside><PhoneRail onHome={onHome}><RailCourses /></PhoneRail>    <main className={'wide' + (narrow ? ' nr' : '')}>{children}</main></div>
}

// The Tools section of the side panel is hidden at the owner's request. The component, the routes
// and the screens behind it are all still here: set this to true and the section is back.
const TOOLS_SECTION = false

// The rail the owner asked for: brand, then one way back to the course list on every screen,
// then a divider, then either the courses or the items of the course you are inside.
function RailCourses({ current, at, onItem }: { current?: number; at?: number; onItem?: () => void }) {
  const [cs, setCs] = useState<CourseRow[] | null>(coursesCache)
  useEffect(() => { api.teacherCourses().then(c => { coursesCache = c; setCs(c) }).catch(() => setCs([])) }, [])
  if (cs === null) return <div className="scourses"><small>Courses</small><div className="railempty">Loading...</div></div>
  if (!cs.length) return <div className="scourses"><small>Courses</small><div className="railempty">No courses yet. Add a grade file from the courses page.</div></div>
  // The rail lists the courses by the code it prints on them, the same order the statistics table
  // opens in, so the two never disagree; two courses with one code fall back to the name.
  const byCode = [...cs].sort((a, b) => courseCode(a.name, a.code).localeCompare(courseCode(b.name, b.code), undefined, { numeric: true }) || a.name.localeCompare(b.name))
  return <div className="scourses"><small>Courses</small>{byCode.map(c => <div key={c.id} className="railcourse">
    <button type="button" className={'railpar' + (c.id === current ? ' on' : '')} aria-expanded={c.id === current} onClick={() => { location.hash = '/overview/' + c.id }}>{courseCode(c.name, c.code)}</button>
    {c.id === current && <CourseItems key={c.id} id={c.id} at={at} onItem={onItem} />}
  </div>)}</div>
}

function CourseItems({ id, at, onItem }: { id: number; at?: number; onItem?: () => void }) {
  const items = api.railItems(id)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const cats = [...new Set(items.map(i => i.category))]
  return <div className="railkids">
    {!items.length && <div className="railempty">No items yet. They appear here once the course's grade file carries assessments.</div>}
    {cats.map(cat => {
      const isOpen = open.has(cat), tint = cat ? 't' + (cats.filter(Boolean).indexOf(cat) % 4) : 'none'
      return <div key={cat} className={'railgrp ' + tint}>
        <button type="button" className="railghead" aria-expanded={isOpen} onClick={() => setOpen(previous => { const next = new Set(previous); if (next.has(cat)) next.delete(cat); else next.add(cat); return next })}>
          {cat || 'No category'}<span className="chev" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
        </button>
        {isOpen && items.map((it, i) => it.category === cat && <button type="button" key={i} className={'railitem' + (i === at ? ' on' : '')} onClick={() => { location.hash = '/item/' + id + '/' + i; onItem?.() }}>{it.name}</button>)}
      </div>
    })}
  </div>
}

function SideTools({ active }: { active?: string }) {
  const [w, setW] = useState<string>(whoCache ?? '')
  useEffect(() => { whoAmI().then(r => setW(String(r))).catch(() => setW('')) }, [])
  if (w !== 'instructor' && w !== 'ta') return null
  // the pill is the generator's own Experimental badge, ported as-is; it sits under the tool's name
  const tools: [string, string, boolean][] = [
    ['generator', 'Course Outline Generator', false],
    ['load', 'Load Analysis', true],
    ['appraisal', 'Appraisal Builder', true],
  ]
  return <div className="scourses stsec"><small>Tools</small>{tools.map(([key, name, exp]) =>
    <button key={key} className={active === key ? 'on' : ''} onClick={() => { location.hash = '/' + key }}>
      <span className="tname">{name}</span>{exp ? <span className="expbadge">Experimental</span> : null}
    </button>)}</div>
}
function SideCourses({ current }: { current?: number }) {
  const [cs, setCs] = useState<CourseRow[]>(coursesCache ?? [])
  useEffect(() => { api.teacherCourses().then(c => { coursesCache = c; setCs(c) }).catch(() => setCs([])) }, [])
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
// The drop-lowest control for one category: a number the teacher steps up or down. It writes at once,
// into this browser and into the course's file, and every figure that depends on the rule is computed
// again from the data rather than patched in place.
function DropControl({ id, cat }: { id: number; cat: string }) {
  const [n, setN] = useState<number>(() => api.dropRules(id)[cat] ?? 0)
  const [high, setHigh] = useState<boolean>(() => !!api.highRules(id)[cat])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const info = api.categoryInfo(id).find(c => c.name === cat)
  const toggleHigh = async () => {
    setBusy(true); setMsg('')
    try { const r = await api.setDropHighest(id, cat, !high); setHigh(!high); setN(0); setMsg(r.message); setTimeout(() => api.refresh(), 900) }
    catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  const set = async (v: number) => {
    const clean = Math.max(0, Math.min(9, v))
    setBusy(true); setMsg('')
    try { const r = await api.setDropLowest(id, cat, clean); setN(clean); setMsg(r.message); setTimeout(() => api.refresh(), 900) }
    catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  return <div className="catdrop">
    <span className="cdlab">Drop lowest</span>
    <span className="cdstep" role="group" aria-label={'Drop lowest in ' + cat}>
      <button type="button" disabled={busy || high || n === 0} aria-label={'One fewer in ' + cat} onClick={() => void set(n - 1)}>−</button>
      <b aria-live="polite">{n}</b>
      <button type="button" disabled={busy || high || n >= 9} aria-label={'One more in ' + cat} onClick={() => void set(n + 1)}>+</button>
    </span>
    {/* the second choice: the category keeps only its best item. It and the number are one choice, so
        turning it on zeroes the number and disables it */}
    <button type="button" className={'cdhigh' + (high ? ' on' : '')} aria-pressed={high} disabled={busy} onClick={() => void toggleHigh()}>Highest only</button>
    {info && (info.resting || info.idle || info.open) && <small className="cdnote">
      {info.resting ? 'resting on one item' : info.idle ? 'nothing to drop yet' : ''}
      {(info.resting || info.idle) && info.open ? ' · ' : ''}
      {info.open ? 'still open' : ''}
    </small>}
    {msg && <small className="cdmsg" role="status">{msg}</small>}
  </div>
}

function PerfDetails({ o, items, views, id }: { o: Overview; items: Assessment[] | null; views: Record<string, CourseView> | null; id: number }) {
  const pcts = o.students.map(x => x.percent_so_far).filter((x): x is number => x !== null); const t = stats(pcts)
  if (items === null || views === null) return <p className="muted">Loading...</p>
  if (!t) return <p className="muted">No scores yet.</p>
  const g = [...items].filter(a => a.graded_count > 0 && !a.is_bonus).sort((a, b) => finLast(a) - finLast(b))
  const d = (x: number) => x.toFixed(1)
  return <div className="perf">
    <section className="panel"><h3>Spread of total scores</h3><p className="muted">Percent so far, all {t.n} students with scores.</p>
      <div className="kpis"><div className="kpi"><small>Average</small><b>{pct1(t.mean)}</b><em>median {pct1(t.med)}</em></div><div className="kpi"><small>Standard deviation</small><b>{d(t.sd)}</b><em>percentage points</em></div><div className="kpi"><small>Variance</small><b>{d(t.varc)}</b><em>square of the standard deviation</em></div><div className="kpi"><small>Range</small><b>{d(t.max - t.min)}</b><em>{pct1(t.min)} to {pct1(t.max)} · IQR {d(t.q3 - t.q1)}</em></div></div>
      <div className="pair"><div><DistChart pct={pcts} title="Distribution of total scores" xLabel="Percent so far" curve /></div><div className="avwrap"><h4>Average of each assessment</h4><div className="avgbars">{g.map(a => { const p = a.class_average_points === null ? null : 100 * a.class_average_points / a.max_points; return <div key={a.id} className="avrow"><span className="avn">{a.name}</span><div className="avtrack"><div className="avfill" style={{ width: (p ?? 0) + '%' }} /></div><b>{p === null ? '-' : pct1(p)}</b><small className="muted">{a.class_average_points === null ? '' : n2(a.class_average_points) + ' of ' + n2(a.max_points) + ' pts'}</small></div> })}</div></div></div></section>
    <CategoryBoxes id={id} title="Score distribution by category" two spread />
  </div>
}
// A box per category on the overview: the same card vocabulary as the course row (average, pass rate,
// Below 25%, Below 50%) computed inside the category, its distribution, the rule control, and the marks
// that say whether its numbers can still move. A category nobody has a score in gets no box at all.
function CategoryBoxes({ id, chip, title, two, spread }: { id: number; chip?: React.ReactNode; title?: string; two?: boolean; spread?: boolean }) {
  // one Below tile open at a time across the boxes, closed by default, like the Groups tab
  const [openKey, setOpenKey] = useState<string | null>(null)
  const rows = api.categoryStats(id)
  const infos = api.categoryInfo(id)
  const shown = rows.filter(r => r.pcts.length > 0)
  if (!shown.length) return null
  const dd = (x: number) => x.toFixed(1)
  return <section className="panel catboxes">
    <h3>{title ?? 'By category'} {chip}</h3>
    <div className={'catboxgrid' + (two ? ' two' : '')}>{shown.map(r => {
      const s = stats(r.pcts)
      const info = infos.find(i => i.name === r.name)
      const passN = r.pcts.filter(p => p >= 50).length
      const low25 = r.pcts.filter(p => p < 25).length
      const low50 = r.pcts.filter(p => p < 50).length
      const pctOf = (k: number) => r.pcts.length ? pct1(100 * k / r.pcts.length) : '-'
      // the students each Below tile counts, by the category percentage the tile reports
      const under = (cut: number) => r.rows.filter(x => x.pct < cut)
      const belowTile = (cut: '25' | '50') => {
        const key = r.name + ':' + cut
        const open = openKey === key
        const n = cut === '25' ? low25 : low50
        return <button type="button" className={'catkpi catkpibtn' + (open ? ' on' : '')} aria-expanded={open} aria-controls={'grplow-' + key}
          title={n ? 'Show the ' + n + ' student' + (n === 1 ? '' : 's') + ' below ' + cut + '%' : 'No student is below ' + cut + '%'}
          onClick={() => setOpenKey(k => k === key ? null : key)}>
          <span className="kpihead"><small>Below {cut}%</small><i className="kpi-chev" aria-hidden="true">{open ? '\u25B4' : '\u25BE'}</i></span>
          <b>{n}</b><em>{pctOf(n)}</em>
        </button>
      }
      return <div key={r.name} className="catbox">
        <div className="catboxhead"><h4>{r.name}</h4><span className="catboxn">{r.scored} of {r.items} items scored</span></div>
        {info && <DropControl id={id} cat={r.name} />}
        <div className="catkpis">
          <div className="catkpi"><small>Average</small><b>{s ? pct1(s.mean) : '-'}</b></div>
          <div className="catkpi"><small>Pass rate</small><b>{pctOf(passN)}</b><em>{passN} of {r.pcts.length}</em></div>
          {belowTile('25')}
          {belowTile('50')}
        </div>
        {openKey === r.name + ':25' && belowList(r.name + ':25', '25', under(25), 'No student is below 25% in this category.')}
        {openKey === r.name + ':50' && belowList(r.name + ':50', '50', under(50), 'No student is below 50% in this category.')}
        <DistChart pct={r.pcts} title="" xLabel="Percent in category" mean={s ? s.mean : undefined} median={s ? s.med : undefined} />
        {/* the spread figures the Analytics tab used to carry in its own per-category table, kept on one
            quiet line so moving to this card takes nothing away */}
        {spread && s && <p className="catboxspread">Median {pct1(s.med)} · Std dev {dd(s.sd)} · Q1 {pct1(s.q1)} to Q3 {pct1(s.q3)} · Lowest {pct1(s.min)} to highest {pct1(s.max)}</p>}
      </div>
    })}</div>
  </section>
}

// The Groups tab: the groups the grade file carries, compared on the figures that are fair to compare
// at this size. A group here is four or five students, so each one is drawn as its students' actual
// scores, dot by dot, rather than a curve or a box that would imply more than five points can support.
let openBelowGroup: string | null = null
let setOpenBelowGroupState: ((k: string | null) => void) | null = null
function setOpenBelowGroup(k: string | null) { openBelowGroup = k; setOpenBelowGroupState?.(k) }

function GroupsPanel({ id }: { id: number }) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  openBelowGroup = openKey
  setOpenBelowGroupState = setOpenKey
  const groups = api.groups(id)
  const cats = api.categoriesOf(id).names
  if (!groups.length) return <section className="panel"><h3>Groups</h3><p className="muted">This course has no clear groups on D2L. Add a group column to the grade file to compare groups here.</p></section>
  const mean = (v: number[]) => v.length ? v.reduce((t, x) => t + x, 0) / v.length : null
  const pctOf = (v: number[], k: number) => v.length ? pct1(100 * k / v.length) : '-'
  // the class's own course average, the figure each group's average is measured against on this tab
  const classMean = api.classCourseMean(id)
  return <div className="perf">
    <section className="panel">
      <h3>Groups</h3>
      <p className="muted">Groups as the grade file gives them. With four or five students in a group these comparisons are indicative, not a verdict: one strong or weak student moves a group average a long way.</p>
      <div className="grpgrid">{groups.map(g => {
        const scores = g.students.map(s => s.pct).filter((p): p is number => p !== null)
        const pass = scores.filter(p => p >= 50).length
        // the Below cards name the students they count, so they take the students themselves, not just
        // their scores: a row is a name and that student's course percentage, lowest first
        const low25 = g.students.filter((s): s is { name: string; pct: number; cats: Record<string, number | null> } => s.pct !== null && s.pct < 25)
        const low50 = g.students.filter((s): s is { name: string; pct: number; cats: Record<string, number | null> } => s.pct !== null && s.pct < 50)
        // this card is course-level, so the roster carries each student's course percentage
        const roster = g.students.map(x => ({ name: x.name, fig: x.pct === null ? '-' : pct1(x.pct) }))
        return <GroupCard key={g.name} name={g.name} size={g.students.length} roster={roster}>
          <div className="grpkpis">
            <div className="catkpi"><small>Average</small><b>{scores.length ? pct1(mean(scores) as number) : '-'}</b><em>{scores.length} of {g.students.length} graded</em></div>
            <div className="catkpi"><small>Pass rate</small><b>{pctOf(scores, pass)}</b><em>{pass} of {scores.length}</em></div>
            {/* the same VS CLASS tile the item page carries: this group's course average against the
                class's course average, in percentage points, with the class figure under it */}
            <div className="catkpi"><small>Vs class</small><b>{(() => {
              const m = mean(scores)
              if (m === null || classMean === null) return '-'
              const d = m - classMean
              return (d > 0 ? '+' : d < 0 ? '-' : '') + Math.abs(Math.round(d * 10) / 10) + ' pts'
            })()}</b><em>{classMean === null ? '-' : 'class ' + pct1(classMean)}</em></div>
            {belowTile(g.name, '25', low25, scores)}
            {belowTile(g.name, '50', low50, scores)}
          </div>
          {openBelowGroup === g.name + ':25' && belowList(g.name + ':25', '25', low25, 'No student in this group is below 25%.')}
          {openBelowGroup === g.name + ':50' && belowList(g.name + ':50', '50', low50, 'No student in this group is below 50%.')}
          <DotPlot scores={scores} />
          <table className="keyfig grpcats"><tbody>
            <tr><td>Category</td><td>Group average</td></tr>
            {cats.map(c => { const v = g.students.map(s => s.cats[c]).filter((x): x is number => x !== null && x !== undefined)
              return <tr key={c}><td>{c}</td><td>{v.length ? pct1(mean(v) as number) : '-'}</td></tr> })}
          </tbody></table>
        </GroupCard>
      })}</div>
    </section>
  </div>
}

// The Below 25% and Below 50% tiles in a group card: the same tile as the item page and the overview,
// with the label plain on the pale red face and a chevron that opens the students it counts.
function belowTile(group: string, cut: string, rows: { name: string; pct: number }[], all: number[]) {
  const key = group + ':' + cut
  const open = openBelowGroup === key
  const pct = all.length ? pct1(100 * rows.length / all.length) : '-'
  return <button key={key} type="button" className={'kpi warn kpibtn grpkpi' + (open ? ' on' : '')} aria-expanded={open} aria-controls={'grplow-' + key}
    title={rows.length ? 'Show the ' + rows.length + ' student' + (rows.length === 1 ? '' : 's') + ' below ' + cut + '%' : 'No student is below ' + cut + '%'}
    onClick={() => setOpenBelowGroup(open ? null : key)}>
    <span className="kpihead"><small>Below {cut}%</small><i className="kpi-chev" aria-hidden="true">{open ? '▴' : '▾'}</i></span>
    <b>{rows.length}</b><em>{pct}</em>
  </button>
}

// The students a Below tile counts, opened under the card's row of tiles rather than inside it: the
// list then has the whole card's width to name each student and set their percentage against the right
// edge, and the card grows taller in place instead of the tile moving out of its column.
function belowList(key: string, cut: string, rows: { name: string; pct: number }[], empty: string) {
  const sorted = [...rows].sort((a, b) => a.pct - b.pct)
  return <div className="grplow" id={'grplow-' + key} role="region" aria-label={'Students below ' + cut + '%'}>
    {sorted.length === 0
      ? <p className="grplowempty">{empty}</p>
      : <ul className="grplowlist">{sorted.map(r => <li key={r.name}><span>{r.name}</span><b>{pct1(r.pct)}</b></li>)}</ul>}
  </div>
}

// A row of dots on a 0 to 100 line: one dot per student's score, so a group of five reads as five
// marks, not as a shape.
// A group card, shared by the Groups tab and the comparison at the foot of an item page. The student
// count in its head is the handle for the roster: a chevron that opens the names in the flow, so the
// card grows in place rather than opening anything over the page.
function GroupCard({ name, size, roster, children }: { name: string; size: number; roster: { name: string; fig: string }[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return <div className="grpcard">
    <div className="grphead"><h4>{name}</h4>
      <button type="button" className={'grpn grpnbtn' + (open ? ' on' : '')} aria-expanded={open}
        aria-label={(open ? 'Hide' : 'Show') + ' the students in ' + name}
        onClick={() => setOpen(v => !v)}>
        {size} {size === 1 ? 'student' : 'students'}<i className="kpi-chev" aria-hidden="true">{open ? '\u25b4' : '\u25be'}</i>
      </button>
    </div>
    {open && <ul className="grproster">{roster.map(r => <li key={r.name}><span>{r.name}</span><b>{r.fig}</b></li>)}</ul>}
    {children}
  </div>
}

// One row of group cards that scrolls sideways when the row is wider than the panel, with a fade on the
// right edge while there is more to see. The fade is worked out from the row itself, so a row that fits
// carries no fade at all.
function RowFade({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [nav, setNav] = useState({ can: false, start: true, end: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const upd = () => setNav({
      can: el.scrollWidth > el.clientWidth + 2,
      start: el.scrollLeft <= 2,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2,
    })
    upd()
    el.addEventListener('scroll', upd, { passive: true })
    window.addEventListener('resize', upd)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(upd)
    ro?.observe(el)
    return () => { el.removeEventListener('scroll', upd); window.removeEventListener('resize', upd); ro?.disconnect() }
  }, [])
  const step = (dir: 1 | -1) => { const el = ref.current; if (el) el.scrollBy({ left: dir * Math.round(el.clientWidth * 0.8), behavior: 'smooth' }) }
  // the two arrows sit above the row in their own line, so nothing is ever drawn over a card
  return <>
    {nav.can && <div className="itgrpnav">
      <button type="button" className="itgrpstep" aria-label="Previous groups" disabled={nav.start} onClick={() => step(-1)}>‹</button>
      <button type="button" className="itgrpstep" aria-label="More groups" disabled={nav.end} onClick={() => step(1)}>›</button>
    </div>}
    <div className="itgrprow" ref={ref}>{children}</div>
  </>
}

// The marks a dot plot's axis is labelled at: a round step so the numbers read 0/5/10/15/20 on a
// twenty-point item and 0/25/50/75/100 on a hundred, at most four steps so the labels never collide
// on a phone, and always the maximum as the last label.
function axisTicks(top: number) {
  const NICE = [1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]
  let step = 0
  for (const s of NICE) { if (s > top) break; if (top % s === 0 && top / s <= 4) { step = s; break } }
  if (!step) for (const s of NICE) { if (s > top) break; if (top / s <= 4) { step = s; break } }
  if (!step) step = top / 4
  const out: number[] = []
  for (let v = 0; v < top - 1e-9; v += step) out.push(Math.round(v * 100) / 100)
  out.push(top)
  return out
}

// The same dot plot on a percentage scale for a course, and on the item's own scale from zero to its
// maximum for the group comparison, where the dots are the marks the students actually got.
function DotPlot({ scores, max }: { scores: number[]; max?: number }) {
  const W = 260, pad = 10
  const top = max && max > 0 ? max : 100
  const x = (v: number) => pad + (W - pad * 2) * (Math.max(0, Math.min(top, v)) / top)
  const ticks = axisTicks(top)
  // students on the same mark pile up, so four students on one score are four dots and not one; the
  // plot grows upwards to make room rather than hiding any of them
  const seen = new Map<number, number>()
  const level = scores.map(s => { const k = seen.get(s) ?? 0; seen.set(s, k + 1); return k })
  const deepest = level.length ? Math.max(...level) : 0
  const H = 50 + 8 * deepest
  return <svg className="dotplot" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={'Scores: ' + (scores.length ? scores.map(s => n2(s)).join(', ') : 'none')}>
    <line x1={pad} y1={H - 14} x2={W - pad} y2={H - 14} stroke="var(--line)" strokeWidth="1" />
    {ticks.map(t => <line key={t} x1={x(t)} y1={H - 18} x2={x(t)} y2={H - 10} stroke="var(--line)" strokeWidth="1" />)}
    {scores.map((s, i) => <circle key={i} cx={x(s)} cy={H - 26 - 8 * level[i]} r="3.4" fill="#8f0d40" opacity="0.85" />)}
    {ticks.map((t, i) => <text key={t} x={x(t)} y={H - 2} fontSize="11" fill="var(--mute)"
      textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}>{n2(t)}</text>)}
  </svg>
}

function AllStudents({ o, items, views, onView, course }: { o: Overview; items: Assessment[] | null; views: Record<string, CourseView> | null; onView: (s: TeacherRow) => void; course: number }) {
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [shake, setShake] = useState(false)
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null)
  const [missOpen, setMissOpen] = useState(false)
  const [pendOpen, setPendOpen] = useState(false)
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
  // The four cards at the head of the tab: the class, the items, which items carry a score, and who is
  // missing a score on an item that has been graded. They read the per-student views the table below
  // already has, so nothing extra is asked of anything.
  const gradedItems = cols.filter(i => i.graded_count > 0)
  const pendingItems = cols.filter(i => i.graded_count === 0)
  const missing: { id: string; name: string; item: string }[] = []
  for (const s of rows) {
    const by = new Map((views[s.student_id]?.assessments ?? []).map(a => [a.id, a.my_points]))
    for (const it of gradedItems) if (by.get(it.id) === null || by.get(it.id) === undefined) missing.push({ id: s.student_id, name: s.name.trim() || s.email, item: it.name })
  }
  const missStudents = new Set(missing.map(m => m.id)).size
  const missGroups: { id: string; name: string; items: string[] }[] = []
  const missSeen = new Map<string, { id: string; name: string; items: string[] }>()
  for (const m of missing) {
    const g = missSeen.get(m.id)
    if (g) g.items.push(m.item)
    else { const ng = { id: m.id, name: m.name, items: [m.item] }; missSeen.set(m.id, ng); missGroups.push(ng) }
  }
  const missCard = <><small>Not graded in a graded item</small><b>{missing.length}</b><em>{missing.length ? missStudents + (missStudents === 1 ? ' student' : ' students') + ' \u00b7 open the list' : 'nothing missing'}</em></>
  return <section className="panel allst">
    <div className="gcards">
      <div className="gcard"><small>Class size</small><b>{o.students.length}</b><em>students enrolled</em></div>
      <div className="gcard"><small># Assessments</small><b>{items.length}</b><em>in this course</em></div>
      <div className={'gcard gpendcard' + (pendOpen ? ' open' : '')}>
        <button type="button" className="gpendbtn" aria-expanded={pendOpen} aria-controls="gpendlist" title="Show the items that have no score yet" onClick={() => setPendOpen(v => !v)}><small>Items with a score</small><b className="gp"><span className="gok">{gradedItems.length} graded</span><span className="gbar">|</span><span className="gpend">{pendingItems.length} pending</span></b><em>the rest have no score yet</em></button>
        {pendOpen && <ul className="gpendlist" id="gpendlist">{pendingItems.length ? pendingItems.map(i => <li key={i.id}>{i.name}</li>) : <li className="gpnone">Every item has a score.</li>}</ul>}
        <span className="gchev" aria-hidden="true">{'\u25BE'}</span>
      </div>
      <button type="button" className={'gcard gmiss ' + (missing.length ? 'warn' : 'ok')} aria-expanded={missOpen} aria-controls="gmisslist" onClick={() => setMissOpen(v => !v)}>{missCard}<span className="gchev" aria-hidden="true">{'\u25BE'}</span></button>
      {missOpen && <div className="gmisslist" id="gmisslist">
        <div className="gmisshead"><h3>Students not graded <span className="gcount">{missing.length}</span></h3><button className="small ghost" onClick={() => setMissOpen(false)}>Close</button></div>
        {missing.length === 0
          ? <p className="muted gmnote">Every student has a score on every item that has been graded.</p>
          : <ul className="gmissrows">{missGroups.map(g => <li key={g.id}><b>{g.name}</b><span>{'\u2014 ' + g.items.join(', ')}</span></li>)}</ul>}
      </div>}
    </div>
    <p className="muted"></p>
    <div className="mailbar"><input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(rows.map(r => r.student_id)))} />{mailList.length === 0 ? <><button className={'mailgo' + (shake ? ' shake' : '')} title="Tick students first" onClick={noneTicked}>Email</button><button className={'mailgo' + (shake ? ' shake' : '')} title="Tick students first" onClick={noneTicked}>BCC</button></> : <><a className="mailgo" href={mailUrl} {...(tooLong ? { target: '_blank', rel: 'noopener noreferrer' } : {})} title="Write an email to the ticked students">Email ({mailList.length})</a><a className="mailgo" href={bccUrl} {...(tooLong ? { target: '_blank', rel: 'noopener noreferrer' } : {})} title="Write an email with the ticked students in BCC">BCC ({mailList.length})</a></>}
      <RosterBar course={course} sel={sel} clearSel={() => setSel(new Set())} />
    </div>
    <p className="scrollhint">Swipe the table sideways for the rest of the columns →</p>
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
      <h4 className="heroline">{mp === null ? line : <>You're <b className="ranknum">{v.rank}<span className="affix">{ordn(v.rank).slice(String(v.rank).length)}</span></b> of {v.class_size} in this course.</>}</h4>
      <div className="hero3"><span><label><i className="d got" />Achieved</label><b>{n2(got)}</b></span><span><label><i className="d lost" />Lost</label><b>{n2(lost)}</b></span><span><label><i className="d rem" />Remaining</label><b>{n2(rem)}</b></span></div>
    </div>
    {v.grade?.letter && <b className="heroletter">{v.grade.letter}</b>}
  </div>
}
