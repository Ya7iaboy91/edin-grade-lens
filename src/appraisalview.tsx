// The Appraisal tab. It fills the college's own Faculty Performance Appraisal form with the figures
// the course and semester reports print, and leaves the rest of the form exactly as it is. The page
// follows the form's own three self-report areas plus the files the form asks to attach, in the form's
// order and with the form's names.
import { useEffect, useRef, useState } from 'react'
import Quill from 'quill'
import 'quill/dist/quill.snow.css'
import { SAMPLE_MODE } from './config'
import { fakeApi } from './fake'
import { realApi } from './supa'
import { semesterData, themePalette, type SemData } from './report'
import { semesterBundleBlock } from './reportdocx'
import { fillAppraisal, type AppraisalData, type ApprCourse, type ApprTerm } from './appraisal'
import { hasText } from './richtext'
import { sortTerms } from './terms'
import { delFile, listFiles, saveFile } from './cvstore'
import { canAppend } from './docxmerge'

const api = (SAMPLE_MODE ? fakeApi : realApi) as typeof realApi

// the faculty's own name for itself, given by the teacher
const DEPARTMENT = 'School of Mathematical and Computational Sciences'
const SCALE = 5
const TEMPLATE = '/appraisal-template.docx'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
// what may be attached: the CV and whatever supports it

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const one = (v: number | null | undefined) => (v === null || v === undefined ? '—' : String(Math.round(v * 10) / 10))
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : one(v) + '%')
const evalTxt = (v: number | null | undefined, scale: number) =>
  v === null || v === undefined ? '—' : v.toFixed(2) + (scale === 5 ? ' / 5' : '%')

// The form's own descriptions of each section, word for word from the template. They are shown as
// guidance above each writing box so whoever writes knows what the section is for; nothing here is
// paraphrased, and they are never written into the filled form.
const FORM_DESC = {
  teaching: 'Items included in this section include courses taught, student numbers, contact hours; curriculum development; use of exemplary or innovative instructional methods and materials; activities undertaken to improve teaching; any other evidence of contributions to teaching. The faculty member/TA should provide a summary of their student course evaluations (quantitative data), preferably in the form of a table. If students have provided constructive feedback to the faculty member which may help improve their teaching, this information may be included.',
  activity: 'Items included in this section include evidence of scholarly endeavours which may include publication in print or electronic form, recognition by one\u2019s peers, intellectual and creative endeavours and scholarly service. Other items reported may include activities during the reporting period such as: work published, accepted for publication, or submitted for peer review; presentations of invited or contributed lectures, posters, and such; performances and other creative activities; scholarly reviews and editorial service; research grants applied for and/or received; contract research and consulting; ongoing or in-progress work; work with scholarly and professional associations; any other contributions made to your discipline.\n\nFor clarity, distinctions should be made between items that are peer versus non-peer-reviewed, between scholarly items that are published, accepted for publication (it is useful to provide supporting documentation in these cases) or submitted for peer review. Distinction should also be made for grants or contracts that are peer versus non-peer reviewed, are competitive or non-competitive and are applied for, versus being received.\n\nProfessional activities can also involve individual reading to remain current in the field and/or improve teaching methods; receiving recognition from one\u2019s peers in the profession or developing new and expanded areas of expertise by taking courses or going to workshops.',
  service: 'This section includes any committees that the faculty member has been involved with, either at the Faculty or University level, and their contributions to those committees.',
  cv: 'Copy of current curriculum vitae to be attached to this report.',
}

// the form's own areas, in its own order, with the share each carries in its Overall Assessment
// (60 / 20 / 20, given by the college). The Word file never prints these: it is the college's form.
const TABS = [
  { name: 'Teaching', share: 60, key: 'teaching' },
  { name: 'Professional Activity', share: 20, key: 'activity' },
  { name: 'Service', share: 20, key: 'service' },
  { name: 'Attachments', share: null, key: 'cv' },
] as const
type TabName = (typeof TABS)[number]['name']
type SectionKey = 'teaching' | 'activity' | 'service'

const storeKey = (term: string, section: string) => 'appraisal-text:' + term + ':' + section
const readText = (term: string, section: string) => { try { return localStorage.getItem(storeKey(term, section)) ?? '' } catch { return '' } }
const writeText = (term: string, section: string, html: string) => { try { localStorage.setItem(storeKey(term, section), html) } catch { /* private mode: the page still works, it just forgets */ } }

const COLOURS: [string, string][] = [['Black', '#000000'], ['Navy', '#0b1f6b'], ['Burgundy', '#8a1538'], ['Green', '#1f6b3a'], ['Grey', '#555555']]
const SIZES: [string, string][] = [['Small', '2'], ['Normal', '3'], ['Large', '4'], ['Larger', '5']]
const HIGHLIGHTS: [string, string][] = [['Yellow', '#FFF3A3'], ['Green', '#D8F5D0'], ['Blue', '#DCE8FF'], ['Pink', '#FFDCE8'], ['Grey', '#EDEDED']]
// one row in the Attachments tab: the stored file plus the blob, so the download can read it
type Row = { id: string; name: string; size: number; url: string; blob: Blob; cv: boolean; any: boolean }

const kb = (n: number) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB')

// The writing box is Quill, the editor used across a very large share of the web: its own toolbar,
// its own undo stack, its own list and link handling, instead of buttons we maintain ourselves.
// What it produces is read back by htmlToParagraphs and written into the Word form.
function WriteBox({ value, onChange }: { value: string; onChange: (html: string) => void }) {
  const host = useRef<HTMLDivElement | null>(null)
  const box = useRef<any>(null)
  const seen = useRef(value)

  useEffect(() => {
    if (!host.current || box.current) return
    const q = new Quill(host.current, {
      theme: 'snow',
      placeholder: 'Write this section in your own words. It goes into the form under this heading.',
      modules: {
        toolbar: [
          [{ header: [1, 2, 3, false] }],
          [{ size: ['small', false, 'large', 'huge'] }],
          ['bold', 'italic', 'underline', 'strike'],
          [{ color: [] }, { background: [] }],
          [{ list: 'ordered' }, { list: 'bullet' }],
          [{ indent: '-1' }, { indent: '+1' }],
          [{ align: [] }],
          ['link', 'blockquote', 'clean'],
        ],
        history: { delay: 500, maxStack: 200, userOnly: true },
      },
    })
    box.current = q
    if (value) q.clipboard.dangerouslyPasteHTML(value, 'silent')
    q.on('text-change', () => {
      const html = typeof q.getSemanticHTML === 'function' ? q.getSemanticHTML() : q.root.innerHTML
      seen.current = html
      onChange(html)
    })
    return () => { box.current = null }
  }, [])

  // a different term or section shows its own text in the same editor
  useEffect(() => {
    const q = box.current
    if (!q || value === seen.current) return
    seen.current = value
    q.setText('')
    if (value) q.clipboard.dangerouslyPasteHTML(value, 'silent')
  }, [value])

  return <div className="wbox quillbox"><div ref={host} /></div>
}

// The form's period has to exist before the form can be built, and a course file's name is only
// one way to know it. When nothing names a term, this reads the college's own season calendar from
// today's date so the screen opens on a real period instead of refusing to build.
export function termFromDate(now = new Date()): string {
  const m = now.getMonth() + 1
  const season = m >= 9 || m === 12 ? 'Fall' : m >= 5 && m <= 6 ? 'Summer 1' : m >= 7 && m <= 8 ? 'Summer 2' : 'Winter'
  return season + ' ' + now.getFullYear()
}

export function AppraisalTool({ onCourse }: { onCourse: (id: number) => void }) {
  const [terms, setTerms] = useState<string[]>([])
  const [term, setTerm] = useState('')
  const [built, setBuilt] = useState<{ data: AppraisalData } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  // course files whose name carries no term: the form is built per term, so they are named here
  // rather than quietly folded into another term
  const [noTerm, setNoTerm] = useState<string[]>([])
  const [link, setLink] = useState<{ name: string; url: string; kb: number } | null>(null)
  const [tab, setTab] = useState<TabName>('Teaching')
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)
  const [files, setFiles] = useState<Row[]>([])
  // a file is in the download unless it is unticked; ticks default to on
  const [unticked, setUnticked] = useState<Set<string>>(new Set())
  const [fileBusy, setFileBusy] = useState(false)
  // the term's own semester report, the same one the dashboard prints as a PDF, built as Word pages
  const [sem, setSem] = useState<SemData | null>(null)
  const [prevSem, setPrevSem] = useState<SemData | null>(null)
  const [reportOn, setReportOn] = useState(false)
  // the two cells of the supervisor's half that are the teacher's to type. Nothing is pre-filled:
  // the form leaves them blank until he writes in them, and so does the file
  const [sup, setSup] = useState<{ rank: string; dean: string }>({ rank: '', dean: '' })
  const saveTimer = useRef<number | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const list = await api.teacherCourses()
        const fromFiles = sortTerms(list.map(c => c.term)).filter(Boolean)
        // a term on file wins; with none, the form opens on the current period and he can change it
        const t = fromFiles.length ? fromFiles : [termFromDate()]
        if (!live) return
        setTerms(t)
        setTerm(t[0])
        setNoTerm(list.filter(c => !c.term).map(c => c.code))
        if (!list.length) setMsg('No courses are on file yet, so there is nothing to put in the form.')
      } catch (e) {
        if (live) setMsg(errText(e))
      }
    })()
    return () => { live = false }
  }, [])

  // the teacher's own words are kept per term and per section, so closing the page loses nothing
  useEffect(() => {
    if (!term) return
    setTexts({ teaching: readText(term, 'teaching'), activity: readText(term, 'activity'), service: readText(term, 'service') })
  }, [term])

  // the two typed cells are kept against the term too
  useEffect(() => {
    if (!term) return
    try {
      const raw = localStorage.getItem('appraisal-sup:' + term)
      const v = raw ? JSON.parse(raw) as { rank?: string; dean?: string } : {}
      setSup({ rank: v.rank ?? '', dean: v.dean ?? '' })
    } catch { setSup({ rank: '', dean: '' }) }
  }, [term])

  const editSup = (key: 'rank' | 'dean', value: string) => {
    setSup(prev => {
      const next = { ...prev, [key]: value }
      try { localStorage.setItem('appraisal-sup:' + term, JSON.stringify(next)) } catch { /* private mode: it just forgets */ }
      return next
    })
  }

  // the attached files are kept against the term as well
  useEffect(() => {
    if (!term) return
    let live = true
    setFiles([])
    void (async () => {
      try {
        const list = await listFiles(term)
        if (live) setFiles(list.map(f => ({ id: f.id, name: f.name, size: f.blob.size, url: URL.createObjectURL(f.blob), blob: f.blob, cv: !!f.cv, any: !!f.any })))
      } catch { /* no store: the upload simply does not stick */ }
    })()
    return () => { live = false }
  }, [term])

  const editText = (key: SectionKey, html: string) => {
    setTexts(t => ({ ...t, [key]: html }))
    setSaved(false)
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { writeText(term, key, html); setSaved(true); window.setTimeout(() => setSaved(false), 1600) }, 400)
  }

  useEffect(() => {
    // the period shown in the form is what the report covers; a blank box falls back to the
    // current period so the screen never sits on "Loading..."
    const chosen = term.trim() || termFromDate()
    if (!chosen) return
    let live = true
    setBuilt(null)
    setLink(null)
    setMsg('')
    void (async () => {
      try {
        const list = await api.teacherCourses()
        // a file whose name carries no term is reported under the period chosen in this form,
        // so a course is never left out of the appraisal because of its file name
        const placed = list.map(c => (c.term ? c : { ...c, term: chosen }))
        const all: ApprTerm[] = []
        let faculty = ''
        // only terms that actually hold courses belong in the form, so no empty group prints
        const present = Array.from(new Set(placed.map(c => c.term)))
        const order = Array.from(new Set([chosen, ...present]))
        const sems: Record<string, SemData> = {}
        for (const t of order) {
          const sem = await semesterData(t, placed)
          sems[t] = sem
          if (!faculty) faculty = sem.courses[0]?.row.instructor || ''
          const courses: ApprCourse[] = sem.courses.map(c => ({
            id: c.id, term: t, code: c.code, name: c.name, students: c.students,
            mean: c.mean, pass: c.pass, evaluation: c.evalMean, scale: SCALE,
          }))
          if (courses.length) all.push({ term: t, courses, students: sem.students, mean: sem.mean, pass: sem.pass, evaluation: sem.evalMean, scale: SCALE })
        }
        if (!live) return
        const at = order.indexOf(chosen)
        setSem(sems[chosen] ?? null)
        setPrevSem(at >= 0 && order[at + 1] ? sems[order[at + 1]] ?? null : null)
        const data: AppraisalData = {
          faculty,
          department: DEPARTMENT,
          period: chosen,
          terms: all,
          prepared: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }),
        }
        setBuilt({ data })
      } catch (e) {
        if (live) setMsg(errText(e))
      }
    })()
    return () => { live = false }
  }, [term, terms])

  const save = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
    setLink({ name, url, kb: Math.max(1, Math.round(blob.size / 1024)) })
  }

  const get = async () => {
    if (!built) return
    setBusy(true)
    setMsg('')
    try {
      const res = await fetch(TEMPLATE, { cache: 'no-cache' })
      if (!res.ok) throw new Error('The appraisal form could not be loaded (' + res.status + ').')
      const data: AppraisalData = { ...built.data, rank: sup.rank, dean: sup.dean, text: { teaching: texts.teaching, activity: texts.activity, service: texts.service } }
      const going = files.filter(f => canAppend(f.name) && !unticked.has(f.id))
      const bytes = async (f: Row) => new Uint8Array(await f.blob.arrayBuffer())
      const cv = going.find(f => f.cv)
      const tail = going.filter(f => !f.cv)
      const out = await fillAppraisal(new Uint8Array(await res.arrayBuffer()), data, {
        cv: cv ? { name: cv.name, bytes: await bytes(cv) } : undefined,
        tail: await Promise.all(tail.map(async f => ({ name: f.name, bytes: await bytes(f) }))),
        report: reportOn && sem ? semesterBundleBlock(sem, prevSem, themePalette()) : undefined,
      })
      const base = 'Faculty Performance Appraisal - ' + (data.faculty || 'Self report') + ' - ' + data.period
      save(new Blob([out.slice().buffer], { type: DOCX }), base + '.docx')
    } catch (e) {
      setMsg(errText(e))
    } finally {
      setBusy(false)
    }
  }

  // three slots per term: the CV, the ordinary supporting files, and one catch-all that can be any
  // kind of file. `replaceId` swaps a file in place so the row does not jump. Only the CV is held to
  // a Word file, since that is the one that goes into the form's own CV section.
  const pickFile = async (file: File, opts: { replaceId?: string; slot?: 'cv' | 'doc' } = {}) => {
    const { replaceId, slot = 'doc' } = opts
    setFileBusy(true)
    setMsg('')
    try {
      const lower = file.name.toLowerCase()
      if (slot === 'cv' && !lower.endsWith('.docx')) throw new Error('The CV has to be a Word file (.docx).')
      if (file.size > 8 * 1024 * 1024) throw new Error('That file is over 8 MB. Please attach a smaller one.')
      if (!replaceId && slot === 'doc' && files.filter(f => !f.cv).length >= 10) throw new Error('Ten files are already attached to this term. Remove one before adding another.')
      const next = await saveFile(term, file, { id: replaceId, cv: slot === 'cv', any: slot === 'doc' })
      for (const f of files) URL.revokeObjectURL(f.url)
      setFiles(next.map(f => ({ id: f.id, name: f.name, size: f.blob.size, url: URL.createObjectURL(f.blob), blob: f.blob, cv: !!f.cv, any: !!f.any })))
    } catch (e) {
      setMsg(errText(e))
    } finally {
      setFileBusy(false)
    }
  }

  const removeFile = async (id: string) => {
    setFileBusy(true)
    try {
      const next = await delFile(term, id)
      for (const f of files) URL.revokeObjectURL(f.url)
      setFiles(next.map(f => ({ id: f.id, name: f.name, size: f.blob.size, url: URL.createObjectURL(f.blob), blob: f.blob, cv: !!f.cv, any: !!f.any })))
    } catch (e) {
      setMsg(errText(e))
    } finally {
      setFileBusy(false)
    }
  }

  const d = built?.data ?? null
  const evalsOnFile = !!d && d.terms.some(t => t.courses.some(c => c.evaluation !== null))
  const allCourses = d ? d.terms.reduce((a, t) => a + t.courses.length, 0) : 0
  const allStudents = d ? d.terms.reduce((a, t) => a + t.students, 0) : 0
  const weighted = (pick: (c: ApprCourse) => number | null) => {
    const cs = (d?.terms ?? []).flatMap(t => t.courses).filter(c => pick(c) !== null)
    const n = cs.reduce((a, c) => a + c.students, 0)
    return n ? cs.reduce((a, c) => a + (pick(c) as number) * c.students, 0) / n : null
  }
  const evals = (d?.terms ?? []).flatMap(t => t.courses).filter(c => c.evaluation !== null)
  const allEval = evals.length ? evals.reduce((a, c) => a + (c.evaluation as number), 0) / evals.length : null
  const current = TABS.find(t => t.name === tab) ?? TABS[0]
  const sectionKey = (current.key === 'cv' ? 'teaching' : current.key) as SectionKey
  const cvFile = files.find(f => f.cv) ?? null
  const otherFiles = files.filter(f => !f.cv && !f.any)
  const ticked = (id: string) => !unticked.has(id)
  const toggle = (id: string) => setUnticked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const guideText = current.key === 'cv' ? FORM_DESC.cv : FORM_DESC[sectionKey]

  // one line per file: the tick, the name, and its own three actions
  const fileRow = (f: Row, slot: 'cv' | 'doc') => {
    const can = canAppend(f.name)
    const accept = slot === 'cv' ? '.docx' : undefined
    return <div className="arow" key={f.id}>
      <label className="pick" title={can ? 'Include this file in the downloaded file' : 'Stays a separate file'}>
        <input type="checkbox" checked={can && ticked(f.id)} disabled={!can} aria-label={'Include ' + f.name + ' in the downloaded file'} onChange={() => toggle(f.id)} />
      </label>
      <div className="aname">
        <b>{f.name}</b>
        <small>{kb(f.size)}{can ? '' : ' · stays a separate file, a Word document cannot carry it'}</small>
      </div>
      <div className="cvacts">
        <a className="small ghost" href={f.url} download={f.name}>Open</a>
        <label className="small ghost">{fileBusy ? '...' : 'Replace'}<input type="file" accept={accept} style={{ display: 'none' }} disabled={fileBusy} onChange={e => { const x = e.target.files && e.target.files[0]; e.currentTarget.value = ''; if (x) void pickFile(x, { replaceId: f.id, slot }) }} /></label>
        <button className="small ghost" disabled={fileBusy} onClick={() => void removeFile(f.id)}>Remove</button>
      </div>
    </div>
  }

  const attachRow = (label: string, slot: 'cv' | 'doc', accept?: string) => <div className="arow">
    <span className="alabel">{label}</span>
    <label className="small ghost afile">
      <input type="file" accept={accept} style={{ display: 'none' }} disabled={fileBusy} onChange={e => { const x = e.target.files && e.target.files[0]; e.currentTarget.value = ''; if (x) void pickFile(x, { slot }) }} />
      {fileBusy ? '...' : 'Attach'}
    </label>
  </div>

  return <div className="wide rpt appr">
    <div className="rpthead"><h1>Appraisal</h1>{d && <span className="rptcode">{d.period}</span>}
      <p className="muted">Fills the college's Faculty Performance Appraisal form from the reports.</p>
      {d && <p className="apprline"><span className="muted">Form header:</span><b className="fx">{d.faculty || '—'}</b><span className="fx">{d.department}</span><span className="fx">{d.period}</span></p>}
    </div>

    <div className="tabrow apprrow">
      <nav className="ovtabs" role="tablist" aria-label="Sections of the form">
        {TABS.map(x => <button key={x.name} role="tab" aria-selected={tab === x.name} className={tab === x.name ? 'on' : ''} onClick={() => setTab(x.name)}>{x.name}{x.share !== null && <span className="tabshare">{x.share}%</span>}</button>)}
      </nav>
      <button className="coptbtn" disabled={busy || !built} onClick={() => void get()}>{busy ? 'Preparing...' : 'Download File'}</button>
    </div>

    <div className="rptctl apprterm">
      <label className="muted" htmlFor="apprTerm">Period covered</label>
      <input id="apprTerm" list="apprTermList" value={term} onChange={e => setTerm(e.target.value)} placeholder={termFromDate()} aria-label="The period this report covers, which is what prints in the form" />
      <datalist id="apprTermList">{terms.map(x => <option key={x} value={x} />)}</datalist>
    </div>
    {d && noTerm.length > 0 && <p className="muted apprsmall">{noTerm.join(', ')} {noTerm.length === 1 ? 'has' : 'have'} no term in the file name, so {noTerm.length === 1 ? 'it is' : 'they are'} reported under {d.period}.</p>}
    {link && <p className="rptdl muted">The file is ready ({link.kb} KB). If your phone did not save it, <a href={link.url} download={link.name} target="_blank" rel="noopener">open it</a> and save it from there.</p>}
    {msg && <p className="err">{msg}</p>}
    {!d ? (!msg && <p className="muted">Loading...</p>) : <>
      <div className="apprguide">{guideText.split('\n\n').map((par, i) => <p key={i}>{par}</p>)}</div>

      {tab === 'Teaching' && <div className="supblock">
        <h3>The form's header fields</h3>
        <div className="supgrid">
          <div className="supcell"><span>Faculty member</span><b>{d.faculty || '—'}</b></div>
          <div className="supcell"><span>Faculty/Department</span><b>{d.department}</b></div>
          <label className="supcell"><span>Rank/Position</span>
            <input value={sup.rank} onChange={e => editSup('rank', e.target.value)} aria-label="Rank/Position as it should print in the form" />
          </label>
          <label className="supcell"><span>Associate Dean/Program Director</span>
            <input value={sup.dean} onChange={e => editSup('dean', e.target.value)} aria-label="Associate Dean/Program Director as it should print in the form" />
          </label>
        </div>
      </div>}

      {tab === 'Teaching' && <section className="panel">
        <div className="rpth"><h3>Quality and effectiveness as a teacher</h3><span className="muted">{allCourses} courses · {allStudents} students</span></div>
        <div className="docscroll"><table className="rpttable apprtable">
          <thead><tr><th>Course</th><th>Students</th><th>Average</th><th>Pass rate</th><th>Evaluation</th></tr></thead>
          <tbody>
            {d.terms.flatMap(t => [
              <tr key={'term-' + t.term} className="termrow"><td colSpan={5}><b>{t.term}</b></td></tr>,
              ...t.courses.map(c => <tr key={c.term + c.code}>
                <td><button className="link courselink" onClick={() => c.id !== undefined && onCourse(c.id)} title={'Open the ' + c.code + ' course report'}><b>{c.code}</b> <span className="muted">{c.name}</span></button></td>
                <td>{c.students}</td>
                <td>{pct(c.mean)}</td>
                <td>{pct(c.pass)}</td>
                <td>{evalTxt(c.evaluation, c.scale ?? SCALE)}</td>
              </tr>),
            ])}
            <tr className="allrow"><td><b>All — {allCourses} {allCourses === 1 ? 'course' : 'courses'} in {d.period}</b></td><td><b>{allStudents}</b></td><td><b>{pct(weighted(c => c.mean))}</b></td><td><b>{pct(weighted(c => c.pass))}</b></td><td><b>{evalTxt(allEval, SCALE)}</b></td></tr>
          </tbody>
        </table></div>
        <p className="muted apprsmall">{evalsOnFile ? 'Evaluation figures come from the evaluation file on record and print on the form\'s own scale.' : 'No student evaluation form is on file for these courses, so the evaluation column is blank and the form says so in a line under the table.'} Contact hours are left blank: nothing in the grade exports carries them.</p>
      </section>}



      {tab === 'Attachments' && <section className="panel">
        <div className="rpth"><h3>Attachments</h3><span className="muted">{term}</span></div>

        {sem && <div className="arow">
          <label className="pick" title="Include the semester report in the downloaded file">
            <input type="checkbox" checked={reportOn} onChange={e => setReportOn(e.target.checked)} aria-label="Include the semester report in the downloaded file" />
          </label>
          <div className="aname"><b>Semester Report · {sem.term}</b><small>{sem.courses.length} {sem.courses.length === 1 ? 'course' : 'courses'} · {sem.students} students</small></div>
        </div>}

        {cvFile ? fileRow(cvFile, 'cv') : attachRow('CV, Word file (.docx)', 'cv', '.docx')}

        {otherFiles.map(f => fileRow(f, 'doc'))}
        {otherFiles.length < 10 && attachRow('Other documents', 'doc')}

      </section>}

      {tab !== 'Attachments' && <>
        <div className="ownwords">
          <h3>Your own words{saved ? <span className="ownsave">Saved</span> : null}</h3>
          <WriteBox key={term + current.key} value={texts[current.key] ?? ''} onChange={html => editText(current.key as SectionKey, html)} />
        </div>

        <section className="panel">
          <div className="rpth"><h3>How it will look in the form</h3><span className="muted">Times New Roman, the form's own font</span></div>
          <div className="docpage">
            <p className="dochead">{current.name}</p>
            {tab === 'Teaching' && <>
              <p className="docline">Period Covered by this Report: <b>{d.period}</b></p>
              <div className="docscroll"><table className="doctable">
                <thead><tr><th>Course</th><th>Students</th><th>Average</th><th>Pass rate</th><th>Evaluation</th></tr></thead>
                <tbody>
                  {d.terms.flatMap(t => [
                    <tr key={'p-' + t.term}><td colSpan={5}><b>{t.term}</b></td></tr>,
                    ...t.courses.map(c => <tr key={c.term + c.code}>
                      <td>{c.code} — {c.name}</td><td>{c.students}</td><td>{pct(c.mean)}</td><td>{pct(c.pass)}</td><td>{evalTxt(c.evaluation, c.scale ?? SCALE)}</td>
                    </tr>),
                  ])}
                  <tr><td><b>All — {allCourses} {allCourses === 1 ? 'course' : 'courses'} in {d.period}</b></td><td><b>{allStudents}</b></td><td><b>{pct(weighted(c => c.mean))}</b></td><td><b>{pct(weighted(c => c.pass))}</b></td><td><b>{evalTxt(allEval, SCALE)}</b></td></tr>
                </tbody>
              </table></div>
              <p className="docsnote">{evalsOnFile ? 'Evaluation figures come from the evaluation file on record, on the form\'s own scale.' : 'No student evaluation form is on file for these courses, so the evaluation column is blank; the form says so in a line under the table. One term of teaching data is on file (' + d.period + '), so the form states that rather than a two-term summary.'}</p>
            </>}
            {hasText(texts[sectionKey]) ? <div className="doctext" dangerouslySetInnerHTML={{ __html: texts[sectionKey] }} /> : <p className="docempty">Nothing written here yet. Whatever you type above lands under this heading in the form.</p>}
          </div>
        </section>
      </>}


    </>}
  </div>
}
