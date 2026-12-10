import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { courseChangeLog, courseCounts, courseImports, courseStudentCodes, deleteCourse, importCourseLogged, realApi, restoreImportSnapshot, saveCourseOrder, type ChangeLogEntry, type CourseCounts, type ImportSnapshot } from './supa'
import type { Assessment, CourseRow } from './types'
import { SAMPLE_MODE } from './config'
import { SuccessMark } from './success'
import { decodeCsvBytes, parseGradeFile, type Parsed } from './csv'
import { planSync, type SyncPlan } from './sync'

// Add / Remove Courses, teacher dashboard, instructor only.
// The database checks the instructor too (public.import_course, public.delete_course,
// public.save_course_order), so hiding the button is not the only guard.

// ---------- styles ----------

const box: CSSProperties = { border: '1px solid var(--line, #e3d9cb)', borderRadius: 14, padding: 14, background: 'var(--card, #fffdf9)', display: 'grid', gap: 10 }
const rowStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 6px', borderBottom: '1px solid var(--line, #eee3d4)' }
const gripStyle: CSSProperties = { cursor: 'grab', touchAction: 'none', userSelect: 'none', border: 'none', background: 'transparent', fontSize: 18, lineHeight: 1, padding: '4px 6px', color: '#8a7f70' }
const btn = (primary?: boolean): CSSProperties => ({ border: primary ? '1px solid #e0642b' : '1px solid var(--line, #e3d9cb)', background: primary ? '#e0642b' : 'transparent', color: primary ? '#fff' : 'inherit', borderRadius: 10, padding: '7px 12px', cursor: 'pointer', fontSize: 14 })
const inputStyle: CSSProperties = { border: '1px solid var(--line, #e3d9cb)', borderRadius: 9, padding: '7px 9px', fontSize: 14, width: '100%', boxSizing: 'border-box', background: '#fff' }

// ---------- the panel ----------

type Existing = { id: number; emails: Set<string>; items: Set<string>; itemList: Assessment[]; counts: CourseCounts }
type View = { k: 'list' } | { k: 'add'; file: string; parsed: Parsed } | { k: 'remove'; course: CourseRow; counts: CourseCounts | null } | { k: 'history'; course: CourseRow }

export function CourseAdmin({ courses, onDone }: { courses: CourseRow[]; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>({ k: 'list' })
  const [order, setOrder] = useState<number[]>(courses.map(c => c.id))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [dragId, setDragId] = useState<number | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  // the trigger lives in the top icon row (between search and the gear), not in the page
  useEffect(() => { setSlot(document.getElementById('topAdminSlot')) }, [])

  useEffect(() => { setOrder(courses.map(c => c.id)) }, [courses])

  const byId = useMemo(() => {
    const m = new Map<number, CourseRow>()
    for (const c of courses) m.set(c.id, c)
    return m
  }, [courses])
  const rows = order.map(id => byId.get(id)).filter(Boolean) as CourseRow[]

  const rowEls = useRef<Record<number, HTMLDivElement | null>>({})
  // Drag to reorder: the row in hand lifts and grows 5%; the rows it passes
  // slide out of its way in 200ms instead of jumping to the new place.
  const prevTops = useRef<Map<number, number>>(new Map())
  const captureTops = () => {
    const m = new Map<number, number>()
    for (const [id, el] of Object.entries(rowEls.current)) if (el) m.set(Number(id), el.getBoundingClientRect().top)
    prevTops.current = m
  }
  useLayoutEffect(() => {
    const before = prevTops.current
    if (!before.size) return
    prevTops.current = new Map()
    for (const [id, el] of Object.entries(rowEls.current)) {
      if (!el) continue
      const was = before.get(Number(id))
      if (was === undefined) continue
      const dy = was - el.getBoundingClientRect().top
      if (Math.abs(dy) < 1 || dragId === Number(id)) continue
      el.style.transition = 'none'
      el.style.transform = `translateY(${dy.toFixed(1)}px)`
      requestAnimationFrame(() => { el.style.transition = ''; el.style.transform = '' })
    }
  }, [order])
  const panelScroll = useRef<HTMLDivElement | null>(null)
  const orderRef = useRef<number[]>(order)
  const drag = useRef<{ id: number; active: boolean; timer: number | null; startY: number } | null>(null)
  useEffect(() => { orderRef.current = order }, [order])

  const commit = async (next: number[]) => {
    // The sample build (VITE_SAMPLE=1, invented data, used for design review) has no
    // server: the order moves on screen and nothing is written.
    if (SAMPLE_MODE) { orderRef.current = next; setOrder(next); return }
    setBusy(true); setErr('')
    try { await saveCourseOrder(next); onDone() } catch (e) { setErr((e as Error).message); setBusy(false) }
  }

  const indexUnder = (y: number) => {
    const list = orderRef.current
    for (let i = 0; i < list.length; i++) {
      const el = rowEls.current[list[i]]
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (y < r.top + r.height / 2) return i
    }
    return list.length - 1
  }

  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    if (!d.active) {
      if (Math.abs(e.clientY - d.startY) > 10) stopDrag()
      return
    }
    e.preventDefault()
    const cur = orderRef.current.indexOf(d.id)
    const target = indexUnder(e.clientY)
    if (cur >= 0 && target >= 0 && cur !== target) {
      const next = orderRef.current.slice()
      next.splice(cur, 1)
      next.splice(target, 0, d.id)
      orderRef.current = next
      captureTops()
      setOrder(next)
    }
    const scroller = panelScroll.current
    if (scroller) {
      const r = scroller.getBoundingClientRect()
      if (e.clientY < r.top + 40) scroller.scrollBy({ top: -14 })
      else if (e.clientY > r.bottom - 40) scroller.scrollBy({ top: 14 })
    }
  }

  const onUp = () => {
    const wasActive = !!drag.current && drag.current.active
    stopDrag()
    if (wasActive) void commit(orderRef.current)
  }

  function stopDrag() {
    const d = drag.current
    if (d && d.timer !== null) window.clearTimeout(d.timer)
    drag.current = null
    setDragId(null)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }

  const gripDown = (e: ReactPointerEvent<HTMLButtonElement>, id: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    drag.current = { id, active: false, timer: null, startY: e.clientY }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    if (e.pointerType === 'mouse') { drag.current.active = true; setDragId(id) }
    else drag.current.timer = window.setTimeout(() => { if (drag.current) { drag.current.active = true; setDragId(id) } }, 320)
  }

  const gripKeys = (e: ReactKeyboardEvent<HTMLButtonElement>, id: number) => {
    const i = order.indexOf(id)
    if (i < 0) return
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1
    if (to < 0 || to >= order.length) return
    e.preventDefault()
    const next = order.slice()
    next.splice(i, 1)
    next.splice(to, 0, id)
    setOrder(next)
    void commit(next)
  }

  useEffect(() => () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }, [])

  const pickFile = async (file: File) => {
    setErr(''); setBusy(true)
    try {
      const bytes = await file.arrayBuffer()
      setView({ k: 'add', file: file.name, parsed: parseGradeFile(file.name, decodeCsvBytes(bytes)) })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  const openRemove = async (c: CourseRow) => {
    setErr(''); setView({ k: 'remove', course: c, counts: null })
    try { const counts = await courseCounts(c.id); setView({ k: 'remove', course: c, counts }) } catch { /* the confirm still works without the counts */ }
  }

  const trigger = (
    <button className="cabtn" aria-label="Add / Remove Courses" onClick={() => { setOpen(open ? false : true); setView({ k: 'list' }); setErr('') }}>
      <span className="ca-full">Add / Remove Courses</span><span className="ca-short">+ Courses</span>
    </button>
  )
  const placed = slot ? createPortal(trigger, slot) : null

  if (!open) return placed ?? trigger

  return (<>
    {placed}
    <div style={{ ...box, width: '100%', maxWidth: 780 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <b>Add / Remove Courses</b>
        <button className="small ghost" style={btn()} onClick={() => { setOpen(false); setView({ k: 'list' }); setErr('') }}>Close</button>
      </div>

      {err && <p role="alert" style={{ color: '#b3261e', margin: 0, fontSize: 14 }}>{err}</p>}

      {view.k === 'list' && (
        <>
          <div ref={panelScroll} style={{ maxHeight: 320, overflowY: 'auto' }}>
            {rows.length === 0 && <p className="muted" style={{ margin: 0 }}>No courses yet. Add one below.</p>}
            {rows.map(c => (
              <div key={c.id} ref={el => { rowEls.current[c.id] = el }} className={'carow' + (dragId === c.id ? ' lifting' : '')} style={{ ...rowStyle }}>
                <button
                  aria-label={'Move ' + c.code}
                  style={gripStyle}
                  onPointerDown={e => gripDown(e, c.id)}
                  onKeyDown={e => gripKeys(e, c.id)}
                  title="Drag to change the order"
                >⋮⋮</button>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{c.code}</b> <span className="muted">{c.name}</span>
                  {c.term ? <small className="muted"> · {c.term}</small> : null}
                </span>
                {<button className="small ghost" style={btn()} onClick={() => { setErr(''); setView({ k: 'history', course: c }) }} title={'Uploads and changes for ' + c.code}>History</button>}
                {<button className="small ghost" style={btn()} onClick={() => void openRemove(c)}>Remove</button>}
              </div>
            ))}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Drag a course by the grip to change its place in the sidebar. On a phone, press and hold the grip first.{SAMPLE_MODE ? ' The order moves on screen only; nothing is saved.' : ''}</p>

          {<label style={{ display: 'inline-block', width: 'fit-content' }}>
            <span style={{ ...btn(true), display: 'inline-block' }}>{busy ? 'Reading the file...' : 'Add course (CSV)'}</span>
            <input
              type="file"
              accept=".csv,text/csv,text/plain"
              style={{ display: 'none' }}
              onChange={e => { const f = e.target.files && e.target.files[0]; e.currentTarget.value = ''; if (f) void pickFile(f) }}
            />
          </label>}
        </>
      )}

      {view.k === 'add' && <AddPreview parsed={view.parsed} file={view.file} onBack={() => { setView({ k: 'list' }); setErr('') }} onSaved={onDone} />}

      {view.k === 'remove' && <RemoveConfirm course={view.course} counts={view.counts} onBack={() => { setView({ k: 'list' }); setErr('') }} onDone={onDone} />}

      {view.k === 'history' && <HistoryPanel course={view.course} onBack={() => { setView({ k: 'list' }); setErr('') }} onDone={onDone} />}
    </div>
  </>)
}

// ---------- preview before writing ----------

function AddPreview({ parsed, file, onBack, onSaved }: { parsed: Parsed; file: string; onBack: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(parsed.code)
  const [name, setName] = useState(parsed.name)
  const [term, setTerm] = useState(parsed.term ?? '')
  const [mode, setMode] = useState<'merge' | 'replace' | 'sync'>('merge')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')
  const [existing, setExisting] = useState<Existing | null>(null)
  const [loading, setLoading] = useState(true)
  const [matchedBy, setMatchedBy] = useState<'code' | 'name' | null>(null)
  const codeTouched = useRef(false)

  // Which course this file belongs to. A Brightspace export writes the course name into the file
  // name and its code nowhere, so when the file name carries no code the course is the one whose
  // name is the file's name, and its code is the code the upload goes into.
  useEffect(() => {
    let alive = true
    const t = window.setTimeout(() => {
      const load = async () => {
        setLoading(true)
        try {
          const list = await realApi.teacherCourses()
          const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
          const wantCode = key(code), wantName = key(parsed.name)
          let hit = list.find(c => key(c.code) === wantCode)
          let how: 'code' | 'name' = 'code'
          if (!hit) {
            hit = list.find(c => key(c.name) === wantName) ||
              (wantName.length >= 8
                ? list.find(c => { const k = key(c.name); return k.length >= 8 && (k.includes(wantName) || wantName.includes(k)) })
                : undefined)
            how = 'name'
          }
          if (!hit) { if (alive) { setExisting(null); setMatchedBy(null); setLoading(false) } return }
          if (alive) setMatchedBy(how)
          // no code in the file name: take the matched course's code, once, before the teacher edits it
          if (how === 'name' && !parsed.code_from_file && !codeTouched.current && hit.code !== code) {
            setCode(hit.code); setName(hit.name); setTerm(hit.term ?? '')
            return
          }
          const counts = await courseCounts(hit.id)
          const codes = await courseStudentCodes(hit.id).catch(() => [])
          const emails = new Set<string>(codes.map(x => x.email.toLowerCase()))
          let items = new Set<string>()
          let itemList: Assessment[] = []
          try {
            const ov = await realApi.teacherOverview(hit.id)
            const first = ov.students[0]
            if (first) {
              const v = await realApi.teacherViewAs(hit.id, first.student_id)
              items = new Set(v.assessments.map(a => a.name.toLowerCase()))
              itemList = v.assessments
            }
          } catch { /* items unknown: everything counts as new */ }
          if (alive) setExisting({ id: hit.id, emails, items, itemList, counts })
        } catch { if (alive) setExisting(null) } finally { if (alive) setLoading(false) }
      }
      void load()
    }, 350)
    return () => { alive = false; window.clearTimeout(t) }
  }, [code])

  const inCourse = existing ? parsed.students.filter(s => existing.emails.has(s.email)).length : 0
  const newStudents = parsed.students.length - inCourse
  const newItems = existing ? parsed.items.filter(i => !existing.items.has(i.name.toLowerCase())).length : parsed.items.length
  const matched = parsed.items.length - newItems
  const replacing = mode === 'replace' && !!existing
  // Sync: make the course match the file. Items that are not in the file go, with the grades inside them.
  const syncing = mode === 'sync' && !!existing
  const plan: SyncPlan = existing
    ? planSync({ items: existing.itemList, fileItems: parsed.items, courseEmails: existing.emails, fileEmails: parsed.students.map(s => s.email) })
    : { remove: [], removeGrades: 0, addItems: parsed.items, addStudents: parsed.students.length, studentsLeft: 0 }
  const removing = plan.remove
  const removingGrades = plan.removeGrades
  const addingItems = plan.addItems
  const studentsLeft = plan.studentsLeft
  const mustType = replacing || (syncing && removing.length > 0)
  const canSave = !busy && !done && code.trim() !== '' && (!mustType || typed.trim().toUpperCase() === code.trim().toUpperCase())

  const save = async () => {
    setBusy(true); setErr('')
    try {
      // Sync removes first, then writes the file in: what the file does not carry is gone,
      // and the grades inside a removed item go with it (the database cascades them).
      // The removal ids go to the database with the upload: it snapshots the course first,
      // then removes those items and logs each one, so the teacher can put them back.
      const res = await importCourseLogged({
        course: { code: code.trim(), name: name.trim() || code.trim(), term: term.trim() || null, max_total: 100 },
        mode: (syncing ? 'merge' : mode === 'replace' ? 'replace' : 'merge') as 'merge' | 'replace',
        assessments: parsed.items,
        students: parsed.students,
        scores: parsed.scores,
        file,
        log_mode: syncing ? 'sync' : mode,
        remove_item_ids: syncing ? removing.map(a => a.id) : [],
      })
      setDone('Saved ' + res.code + ': ' + res.students_seen + ' students (' + res.students_new + ' new), ' + res.items_new + ' new items, ' + res.scores_set + ' grades set' + (res.scores_cleared > 0 ? ', ' + res.scores_cleared + ' cleared first' : '') + (syncing && removing.length > 0 ? ', ' + removing.length + ' item' + (removing.length === 1 ? '' : 's') + ' removed with ' + removingGrades + ' grade' + (removingGrades === 1 ? '' : 's') : '') + '. ' + (res.snapshot ? 'The course as it was is saved under History, if you need it back.' : ''))
      window.setTimeout(onSaved, 2200)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b>Preview: {file}</b>
        <button className="small ghost" style={btn()} onClick={onBack}>Back</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
        <label style={{ display: 'grid', gap: 4 }}><small className="muted">Course code</small><input style={inputStyle} value={code} onChange={e => { codeTouched.current = true; setCode(e.target.value) }} maxLength={12} /></label>
        <label style={{ display: 'grid', gap: 4 }}><small className="muted">Course name</small><input style={inputStyle} value={name} onChange={e => setName(e.target.value)} maxLength={90} /></label>
        <label style={{ display: 'grid', gap: 4 }}><small className="muted">Term</small><input style={inputStyle} value={term} onChange={e => setTerm(e.target.value)} placeholder="Fall 2026" /></label>
      </div>

      {existing && matchedBy === 'name' && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>The file name names the course and carries no code, so this file is matched to your existing <b>{code}</b> by its name.</p>
      )}
      {existing && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{code} already exists: its name and term stay as they are, and Course options is where they change. The upload only touches items, students and grades.</p>
      )}
      <p style={{ margin: 0, fontSize: 14 }}>
        {parsed.students.length} students ({newStudents} new, {inCourse} already in this course) · {parsed.items.length} items ({newItems} new, {matched} already there) · {parsed.scores.length} grades · {parsed.blanks} blank cells left empty, {parsed.zeros} zeros kept as zeros
      </p>
      {parsed.skipped > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{parsed.skipped} rows skipped: no email address.</p>}
      {parsed.ignored.length > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Columns not read as items: {parsed.ignored.join(', ')}</p>}
      {parsed.guessed.length > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>No maximum in the file for {parsed.guessed.join(', ')}: read as out of 100.</p>}
      {parsed.weights && <p style={{ margin: 0, fontSize: 13, color: '#8a5a00' }}>This file has a Weight row. Weights are ignored here: the mark is worked out from points, the way this dashboard always does it.</p>}

      <div style={{ display: 'grid', gap: 6 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, textAlign: 'left' }}>
          <input type="radio" name="mode" style={{ flex: '0 0 auto', width: 'auto', margin: '3px 0 0 0', padding: 0, border: 0, background: 'none', accentColor: '#b3261e' }} checked={mode === 'merge'} onChange={() => setMode('merge')} />
          <span style={{ flex: '1 1 auto', textAlign: 'left' }} onClick={() => setMode('merge')}><b>Merge</b> (default): updates the grades in the file, adds new students and new items, deletes nothing.</span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, textAlign: 'left' }}>
          <input type="radio" name="mode" style={{ flex: '0 0 auto', width: 'auto', margin: '3px 0 0 0', padding: 0, border: 0, background: 'none', accentColor: '#b3261e' }} checked={mode === 'replace'} onChange={() => setMode('replace')} disabled={!existing} />
          <span style={{ flex: '1 1 auto', textAlign: 'left', opacity: existing ? 1 : 0.6 }} onClick={() => { if (existing) setMode('replace') }}><b>Replace</b>: clears every grade in this course first, then writes what is in the file.{existing ? '' : ' Only for a course that already exists.'}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, textAlign: 'left' }}>
          <input type="radio" name="mode" style={{ flex: '0 0 auto', width: 'auto', margin: '3px 0 0 0', padding: 0, border: 0, background: 'none', accentColor: '#b3261e' }} checked={mode === 'sync'} onChange={() => setMode('sync')} disabled={!existing} />
          <span style={{ flex: '1 1 auto', textAlign: 'left', opacity: existing ? 1 : 0.6 }} onClick={() => { if (existing) setMode('sync') }}><b>Sync to file</b>: makes the course match the file - it adds what is new, updates the grades, and removes the items that are not in the file, with the grades inside them. Students are kept.{existing ? '' : ' Only for a course that already exists.'}</span>
        </div>
      </div>

      {replacing && existing && (
        <div style={{ display: 'grid', gap: 6, border: '1px solid #e6b3a3', borderRadius: 10, padding: 10 }}>
          <p style={{ margin: 0, fontSize: 14 }}>This clears {existing.counts.graded} grades across {existing.counts.students} students. Students who are not in the file stay in the course with no grades. Type <b>{code}</b> to confirm.</p>
          <input style={inputStyle} value={typed} onChange={e => setTyped(e.target.value)} placeholder={code} />
        </div>
      )}

      {syncing && existing && (
        <div style={{ display: 'grid', gap: 6, border: '1px solid #e6b3a3', borderRadius: 10, padding: 10 }}>
          {removing.length === 0
            ? <p style={{ margin: 0, fontSize: 14 }}>Nothing to remove: every item in this course is in the file.</p>
            : <>
              <p style={{ margin: 0, fontSize: 14 }}>This removes <b>{removing.length}</b> item{removing.length === 1 ? '' : 's'} and the <b>{removingGrades}</b> grade{removingGrades === 1 ? '' : 's'} inside {removing.length === 1 ? 'it' : 'them'}:</p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>
                {removing.map(a => <li key={a.id}>{a.name} ({a.max_points} pts) - {a.graded_count} grade{a.graded_count === 1 ? '' : 's'}</li>)}
              </ul>
            </>}
          <p style={{ margin: 0, fontSize: 14 }}>It adds {addingItems.length} item{addingItems.length === 1 ? '' : 's'}{addingItems.length > 0 ? ' (' + addingItems.map(i => i.name).join(', ') + ')' : ''} and {newStudents} new student{newStudents === 1 ? '' : 's'}, and updates the grades that are in the file.</p>
          <p style={{ margin: 0, fontSize: 14 }}>Students in this course who are not in the file stay as they are: {studentsLeft}.</p>
          {removing.length > 0 && <>
            <p style={{ margin: 0, fontSize: 14 }}>Type <b>{code}</b> to confirm.</p>
            <input style={inputStyle} value={typed} onChange={e => setTyped(e.target.value)} placeholder={code} />
          </>}
        </div>
      )}

      {loading && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Checking the course list...</p>}
      {err && <p role="alert" style={{ margin: 0, color: '#b3261e', fontSize: 14 }}>{err}</p>}
      {done && <p role="status" style={{ margin: 0, color: '#2e6b3a', fontSize: 14 }}><SuccessMark />{done}</p>}

      <div style={{ display: 'flex', gap: 8 }}>
        <button style={btn(true)} disabled={!canSave} onClick={() => void save()}>{busy ? 'Saving...' : existing ? 'Save into ' + code : 'Create ' + code}</button>
        <button style={btn()} disabled={busy || !!done} onClick={onBack}>Cancel</button>
      </div>
    </div>
  )
}

// ---------- delete ----------

function RemoveConfirm({ course, counts, onBack, onDone }: { course: CourseRow; counts: CourseCounts | null; onBack: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const ok = typed.trim().toUpperCase() === course.code.trim().toUpperCase()

  const run = async () => {
    setBusy(true); setErr('')
    try { await deleteCourse(course.id, typed); onDone() } catch (e) { setErr((e as Error).message); setBusy(false) }
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b>Remove {course.code}</b>
        <button className="small ghost" style={btn()} onClick={onBack}>Back</button>
      </div>
      <p style={{ margin: 0, fontSize: 14 }}>{counts ? counts.students + ' students · ' + counts.items + ' items · ' + counts.graded + ' grades' : 'Loading the counts...'}</p>
      <p style={{ margin: 0, fontSize: 14 }}>This removes the course, its items and its grades. Student accounts, their other courses, staff and the grade scale are not touched.</p>
      <p style={{ margin: 0, fontSize: 14 }}>Type <b>{course.code}</b> to confirm.</p>
      <input style={inputStyle} value={typed} onChange={e => setTyped(e.target.value)} placeholder={course.code} />
      {err && <p role="alert" style={{ margin: 0, color: '#b3261e', fontSize: 14 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={{ ...btn(true), background: '#b3261e', borderColor: '#b3261e', opacity: ok ? 1 : 0.5 }} disabled={!ok || busy} onClick={() => void run()}>{busy ? 'Removing...' : 'Remove the course'}</button>
        <button style={btn()} disabled={busy} onClick={onBack}>Cancel</button>
      </div>
    </div>
  )
}

// ---------- uploads, restore and the change log ----------

function when(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
const pl = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')
const num = (d: Record<string, unknown>, k: string) => Number(d[k] ?? 0)

function logLine(l: ChangeLogEntry): string {
  const d = l.detail || {}
  if (l.action === 'import') {
    const mode = String(d.mode ?? 'merge')
    const how = mode === 'replace' ? 'Replace' : mode === 'sync' ? 'Sync to file' : 'Merge'
    const bits: string[] = []
    if (num(d, 'items_new')) bits.push(pl(num(d, 'items_new'), 'new item'))
    if (num(d, 'students_new')) bits.push(pl(num(d, 'students_new'), 'new student'))
    if (num(d, 'scores_set')) bits.push(pl(num(d, 'scores_set'), 'grade') + ' written')
    if (num(d, 'scores_cleared')) bits.push(pl(num(d, 'scores_cleared'), 'grade') + ' cleared first')
    if (num(d, 'grades_changed')) bits.push(pl(num(d, 'grades_changed'), 'grade') + ' changed')
    return 'Upload (' + how + (d.file ? ', ' + String(d.file) : '') + '): ' + (bits.length ? bits.join(', ') : 'nothing changed')
  }
  if (l.action === 'remove_item') {
    return 'Removed the item "' + String(d.item ?? '') + '" and the ' + pl(num(d, 'grades'), 'grade') + ' in it'
  }
  if (l.action === 'grade_change') {
    const bits: string[] = []
    if (num(d, 'changed')) bits.push(pl(num(d, 'changed'), 'grade') + ' changed')
    if (num(d, 'added')) bits.push(pl(num(d, 'added'), 'grade') + ' filled in')
    if (num(d, 'cleared')) bits.push(pl(num(d, 'cleared'), 'grade') + ' emptied')
    return '"' + String(d.item ?? '') + '": ' + bits.join(', ')
  }
  if (l.action === 'restore') {
    return 'Put the course back the way it was on ' + when(String(d.snapshot_at)) + ': ' +
      pl(num(d, 'items_restored'), 'item') + ' and ' + pl(num(d, 'grades_restored'), 'grade') + ' put back'
  }
  return l.action
}

// What an upload did to this course, and the way back: the course as it was just before each
// upload, with one button that puts it back. Restoring never deletes anything.
function HistoryPanel({ course, onBack, onDone }: { course: CourseRow; onBack: () => void; onDone: () => void }) {
  const [snaps, setSnaps] = useState<ImportSnapshot[] | null>(null)
  const [log, setLog] = useState<ChangeLogEntry[] | null>(null)
  const [err, setErr] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [done, setDone] = useState('')
  const [tab, setTab] = useState<'snapshots' | 'log'>('snapshots')

  const load = async () => {
    try {
      const [s, l] = await Promise.all([courseImports(course.id), courseChangeLog(course.id, 200)])
      setSnaps(s); setLog(l)
    } catch (e) { setErr((e as Error).message); setSnaps([]); setLog([]) }
  }
  useEffect(() => { void load() }, [course.id])

  const restore = async (id: string) => {
    setBusyId(id); setErr(''); setDone('')
    try {
      const r = await restoreImportSnapshot(id)
      setConfirmId(null)
      setDone('Put back ' + pl(r.items_restored, 'item') + ' and ' + pl(r.grades_restored, 'grade') + '. Reloading the page...')
      await load()
      window.setTimeout(onDone, 3500)
    } catch (e) { setErr((e as Error).message); setBusyId(null) }
  }

  const tabBtn = (k: 'snapshots' | 'log', label: string) => (
    <button style={{ ...btn(tab === k), padding: '5px 10px', fontSize: 13 }} onClick={() => setTab(k)}>{label}</button>
  )

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b>{course.code}: uploads and changes</b>
        <button className="small ghost" style={btn()} onClick={onBack}>Back</button>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>{tabBtn('snapshots', 'Course backups')}{tabBtn('log', 'Change log')}</div>

      {err && <p role="alert" style={{ margin: 0, color: '#b3261e', fontSize: 14 }}>{err}</p>}
      {done && <p role="status" style={{ margin: 0, color: '#2e6b3a', fontSize: 14 }}><SuccessMark />{done}</p>}

      {tab === 'snapshots' && (
        <>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Before an upload changes or removes anything, the course's items and grades are copied here. Put it back with one button: items and grades that are gone come back, and grades changed since go back to their values at that moment. Nothing is ever deleted by putting one back. The last 10 uploads for each course are kept.
          </p>
          {snaps === null && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Loading...</p>}
          {snaps?.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>No uploads yet. A backup is saved the first time you upload a file into this course.</p>}
          {snaps?.map(s => (
            <div key={s.id} style={{ ...rowStyle, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 220 }}>
                <b>{when(s.at)}</b>
                <small className="muted"> · {s.mode === 'replace' ? 'before a Replace' : s.mode === 'sync' ? 'before a Sync to file' : 'before an upload'}{s.label ? ' of ' + s.label : ''}</small>
                <br />
                <small className="muted">{pl(s.counts?.items ?? 0, 'item')}, {pl(s.counts?.grades ?? 0, 'grade')}, {pl(s.counts?.students ?? 0, 'student')}{s.by ? ' · ' + s.by : ''}</small>
                {s.restored_at ? <small style={{ color: '#2e6b3a' }}> · already put back {when(s.restored_at)}</small> : null}
              </span>
              {confirmId === s.id ? (
                <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <small>Put {course.code} back the way it was on {when(s.at)}?</small>
                  <button style={{ ...btn(true), background: '#b3261e', borderColor: '#b3261e' }} disabled={busyId === s.id} onClick={() => void restore(s.id)}>{busyId === s.id ? 'Putting it back...' : 'Yes, put it back'}</button>
                  <button style={btn()} disabled={busyId === s.id} onClick={() => setConfirmId(null)}>Cancel</button>
                </span>
              ) : (
                <button style={btn()} disabled={!!busyId} onClick={() => { setConfirmId(s.id); setDone('') }}>Put this back</button>
              )}
            </div>
          ))}
        </>
      )}

      {tab === 'log' && (
        <>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Every upload, removal of an item, grade change and restore in this course, newest first.</p>
          {log === null && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Loading...</p>}
          {log?.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Nothing logged for this course yet.</p>}
          {log?.map((l, i) => (
            <div key={i} style={{ ...rowStyle, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 220, fontSize: 14 }}>{logLine(l)}</span>
              <small className="muted">{when(l.at)}{l.by ? ' · ' + l.by : ''}</small>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
