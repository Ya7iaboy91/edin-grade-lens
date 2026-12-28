import { useEffect, useState } from 'react'
import { SegQuart, SegRing } from './charts'
const pct1 = (n: number | null | undefined) => n === null || n === undefined ? '-' : n.toFixed(1) + '%'

// Aggregate-only data. No student rows, names or emails. Groups smaller than MIN are hidden.
export const MIN = 3
export type FCourse = {
  id: number; code: string; name: string; instructor: string | null
  n: number; mean: number; median: number; sd: number; min: number; max: number; q1: number; q3: number
  pass_n: number; below50_n: number; below25_n: number; graded_pct: number; pending: number
  bins: number[]
  levels: { name: string; avg: number }[]
  cats: { category: string; mean: number; median: number; weight: number; count: number }[]
  weeks: { week: string; weight: number }[]
}
export type FacultyData = { courses: FCourse[]; letters: Record<string, number>; quartiles: number[]; enrolled: number; active_week: number; active_month: number; sample?: boolean; qcuts?: { min: number; q1: number; med: number; q3: number; max: number } }

const LET = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F']
const GCOL = ['var(--rg1)', 'var(--rg2)', 'var(--rg3)', 'var(--rg4)', 'var(--rg5)', 'var(--rg6)', 'var(--rg7)', 'var(--rg8)', 'var(--rg9)', 'var(--rg10)', 'var(--rg11)', 'var(--rg12)', 'var(--rg13)']
const QD = [['Q4 (top)', 'var(--rq1)', 'var(--rq2)'], ['Q3', 'var(--rq3)', 'var(--rq4)'], ['Q2', 'var(--rq5)', 'var(--rq6)'], ['Q1 (bottom)', 'var(--rq7)', 'var(--rq8)']] as const
// One colour per course, and the same colour for that course everywhere it is drawn. The eight hues are
// picked to sit apart from each other at line weight and to hold up on both themes' pale grounds; the slot
// comes from the course's own id, so hiding a course (fewer than the minimum) never shifts the others.
const CS = ['var(--cs1)', 'var(--cs2)', 'var(--cs3)', 'var(--cs4)', 'var(--cs5)', 'var(--cs6)', 'var(--cs7)', 'var(--cs8)']
const courseColor = (id: number) => CS[Math.abs(Math.trunc(id) - 1) % CS.length]
const f1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1)
const pc = (a: number, b: number) => (b ? Math.round(1000 * a / b) / 10 : 0)
const ok = (c: FCourse) => c.n >= MIN
const wavg = (cs: FCourse[], k: 'mean' | 'graded_pct') => { const t = cs.reduce((a, c) => a + c.n, 0); return t ? cs.reduce((a, c) => a + c[k] * c.n, 0) / t : 0 }

export function sampleFaculty(): FacultyData {
  const mk = (id: number, code: string, name: string, inst: string | null, n: number, mean: number, sd: number, gp: number, pend: number, shift: number): FCourse => {
    const bins = Array.from({ length: 10 }, (_, i) => Math.max(0, Math.round(n * Math.exp(-Math.pow((i * 10 + 5 - mean) / (sd * 1.2), 2) / 2) * 0.28)))
    const tot = bins.reduce((a, b) => a + b, 0); bins[Math.round(mean / 10)] += n - tot
    return { id, code, name, instructor: inst, n, mean, median: mean + 1.2, sd, min: mean - 2.1 * sd, max: Math.min(100, mean + 1.7 * sd), q1: mean - 0.7 * sd, q3: mean + 0.7 * sd,
      pass_n: Math.round(n * Math.min(0.99, 0.5 + mean / 200 + shift)), below50_n: Math.max(0, Math.round(n * (0.14 - mean / 900))), below25_n: n > 30 ? 2 : 0, graded_pct: gp, pending: pend,
      bins,
      levels: [{ name: 'Quiz 1', avg: mean + 3 }, { name: 'Quiz 2', avg: mean + 5 }, { name: 'Assign. 1', avg: mean - 1 }, { name: 'Midterm', avg: mean - 4 }].slice(0, pend > 1 ? 3 : 4),
      cats: [{ category: 'Assignments', mean: mean + 2, median: mean + 3, weight: 20, count: 3 }, { category: 'Quizzes', mean: mean + 4, median: mean + 5, weight: 20, count: 4 }, { category: 'Exams', mean: mean - 3, median: mean - 2, weight: 40, count: 2 }, { category: 'Project', mean: mean + 6, median: mean + 7, weight: 20, count: 1 }],
      weeks: [] }
  }
  const letters: Record<string, number> = { 'A+': 3, A: 5, 'A-': 9, 'B+': 13, B: 15, 'B-': 18, 'C+': 16, C: 12, 'C-': 10, 'D+': 6, D: 4, 'D-': 0, F: 0 }
  return { sample: true, letters, quartiles: [25, 26, 26, 34], enrolled: 118, active_week: 84, active_month: 109, courses: [
    mk(1, 'SAMPLE-101', 'Sample Course One', 'Instructor A', 42, 71.4, 11, 80, 2, 0.1),
    mk(2, 'SAMPLE-202', 'Sample Course Two', 'Instructor B', 38, 64.8, 14, 60, 3, 0),
    mk(3, 'SAMPLE-303', 'Sample Course Three', 'Instructor A', 31, 77.2, 9, 100, 0, 0.1),
    mk(4, 'SAMPLE-404', 'Sample Course Four', 'Instructor C', 2, 58, 6, 40, 4, 0)] }
}

function Box({ cs }: { cs: FCourse[] }) {
  const W = 560, H = 36 * cs.length + 34, L = 96, x = (v: number) => L + (v / 100) * (W - L - 28)
  return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Distribution of percent so far for each course" className="fchart">
    {[0, 25, 50, 75, 100].map(t => <g key={t}><line x1={x(t)} x2={x(t)} y1={4} y2={H - 24} stroke="var(--cv-e6dfc4)" /><text x={x(t)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--cv-6f6a50)">{t}%</text></g>)}
    {cs.map((c, i) => { const y = 14 + i * 36, col = courseColor(c.id); return <g key={c.id}><text x={L - 8} y={y + 4} textAnchor="end" fontSize="12" fontWeight="700" fill="var(--cv-33400f)">{c.code.replace('SAMPLE-', 'C')}</text>
      {ok(c) ? <><line x1={x(c.min)} x2={x(c.max)} y1={y} y2={y} stroke={col} strokeWidth="2" /><rect x={x(c.q1)} y={y - 11} width={x(c.q3) - x(c.q1)} height={22} rx="4" fill={col} fillOpacity=".25" stroke={col} strokeWidth="2" /><line x1={x(c.median)} x2={x(c.median)} y1={y - 11} y2={y + 11} stroke="var(--cv-33400f)" strokeWidth="3" /></> : <text x={L} y={y + 4} fontSize="11" fill="var(--cv-6f6a50)">Hidden (fewer than 3 students)</text>}</g> })}</svg>
}

export function Hist({ bins, label }: { bins: number[]; label: string }) {
  const W = 300, H = 120, m = Math.max(1, ...bins), bw = (W - 20) / bins.length
  return <svg viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label={label} className="fchart">{bins.map((b, i) => <rect key={i} x={10 + i * bw + 1} y={H - (b / m) * (H - 8)} width={bw - 2} height={(b / m) * (H - 8)} rx="2" fill="var(--cv-4b5a1f)" fillOpacity=".8"><title>{`${i * 10}-${i * 10 + 10}%: ${b}`}</title></rect>)}
    {[0, 50, 100].map(t => <text key={t} x={10 + (t / 100) * (W - 20)} y={H + 14} textAnchor="middle" fontSize="10" fill="var(--cv-6f6a50)">{t}%</text>)}</svg>
}

function Lines({ cs }: { cs: FCourse[] }) {
  const W = 560, H = 190, L = 34, R = 10, T = 10, B = 30, mx = Math.max(...cs.map(c => c.levels.length), 2), x = (i: number) => L + (i / (mx - 1)) * (W - L - R), y = (v: number) => T + (1 - v / 100) * (H - T - B)
  return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Class average on each graded assessment, per course" className="fchart">
    {[0, 25, 50, 75, 100].map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--cv-e6dfc4)" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="var(--cv-6f6a50)">{t}</text></g>)}
    {cs.filter(ok).map((c, k) => <g key={c.id}><polyline fill="none" stroke={courseColor(c.id)} strokeWidth="2.5" points={c.levels.map((l, i) => `${x(i)},${y(l.avg)}`).join(' ')} />{c.levels.map((l, i) => <circle key={i} cx={x(i)} cy={y(l.avg)} r="3.5" fill={courseColor(c.id)}><title>{`${c.code} ${l.name}: ${pct1(l.avg)}`}</title></circle>)}</g>)}
    {Array.from({ length: mx }, (_, i) => <text key={i} x={x(i)} y={H - 10} textAnchor="middle" fontSize="10" fill="var(--cv-6f6a50)">{'#' + (i + 1)}</text>)}</svg>
}

// every course is named, unless the caller is the college view, which hides the small groups
export function Legend({ cs, compact, all }: { cs: FCourse[]; compact?: boolean; all?: boolean }) {
  const list = all ? cs : cs.filter(ok)
  if (compact) return <ul className="flegend row">{list.map((c, i) => <li key={c.id}><i style={{ background: courseColor(c.id) }} /><b>{c.code.replace('SAMPLE-', 'C')}</b></li>)}</ul>
  return <ul className="flegend">{list.map((c, i) => <li key={c.id}><i style={{ background: courseColor(c.id) }} />{c.code.replace('SAMPLE-', 'C')} <small>{c.name}</small></li>)}</ul>
}

function Donuts({ d, title, mine, extra }: { d: FacultyData; title?: string; mine?: boolean; extra?: React.ReactNode }) {
  const n = Object.values(d.letters).reduce((a, b) => a + b, 0) || 1
  const lc = LET.map((l, i) => ({ v: d.letters[l] || 0, c: GCOL[i], d: GCOL[i], name: l }))
  const hid = lc.filter(p => p.v > 0 && p.v < MIN).length, shown = lc.filter(p => p.v >= MIN)
  const qs = QD.map((q, i) => ({ v: d.quartiles[i] || 0, c: q[1], d: q[2], name: q[0] }))
  return <div className="sumcharts sumdonuts fdonuts">
    <section className="panel gcard"><h3>{title || 'Students by letter'}</h3><div className="ringrow"><SegQuart label={'Students at each letter grade across ' + (mine ? 'your courses' : 'the college')} parts={shown} center={String(n)} />
      <ul className="dlegend glegend">{shown.map(p => <li key={p.name}><i style={{ background: p.c }} /><span className="gl">{p.name}</span><b>{p.v}<small> ({pct1(100 * p.v / n)})</small></b></li>)}</ul></div>{hid > 0 && <p className="fnote">Letters with fewer than {MIN} students are hidden.</p>}</section>
    <section className="panel"><h3>Students by quartile</h3><div className="ringrow"><SegQuart label={'Share of students in each quartile group across ' + (mine ? 'your courses' : 'the college')} parts={qs} center={String(n)} />
      <ul className="dlegend">{qs.map((q, i) => { const cut = d.qcuts ? [[d.qcuts.q3, d.qcuts.max], [d.qcuts.med, d.qcuts.q3], [d.qcuts.q1, d.qcuts.med], [d.qcuts.min, d.qcuts.q1]][i] : null
        return <li key={q.name}><i style={{ background: q.c }} />{q.name}{cut ? <b>{pct1(cut[1])} ({q.v} stu)</b> : <b>{pct1(100 * q.v / n)}</b>}</li> })}</ul></div></section>{extra}</div>
}

export function Table({ head, rows, cls }: { head: string[]; rows: (string | number)[][]; cls?: string }) {
  return <div className="ftable-wrap"><table className={'ftable' + (cls ? ' ' + cls : '')}><thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
}

export const Kpi = ({ l, v, e, warn }: { l: string; v: string; e?: string; warn?: boolean }) => <div className={'kpi' + (warn ? ' warn' : '')}><small>{l}</small><b>{v}</b>{e && <em>{e}</em>}</div>
const Hid = 'Hidden (<3)'

function ProgressPanel({ d }: { d: FacultyData }) {
  return <section className="panel"><h3>Course progress</h3><p className="muted">Percent of each course already graded.</p><div className="frings">{d.courses.map(c => <div key={c.id} className="fring"><SegRing pct={Math.round(c.graded_pct)} label={c.code + ' graded'} /><b>{c.code.replace('SAMPLE-', 'C')}</b><small>{c.pending} pending</small></div>)}</div></section>
}

// One line per course over a shared axis of graded assessments, like the course page's class-average chart.
export type Series = { id?: number; code: string; name: string; points: { name: string; avg: number }[] }
const normName = (s: string) => s.toLowerCase().replace(/[#():]/g, ' ').replace(/\s+/g, ' ').trim()
const numOf = (s: string) => { const m = normName(s).match(/\d+/); return m ? Number(m[0]) : 0 }
const groupOf = (s: string) => { const n = normName(s); if (/^assignment/.test(n)) return 0; if (/^(quiz|test)/.test(n)) return 1; if (/particip|class work/.test(n)) return 2; if (/project|phase/.test(n)) return 3; if (/midterm/.test(n)) return 4; if (/final/.test(n)) return 5; return 6 }

export function AssessmentLines({ series }: { series: Series[] }) {
  const keys: string[] = []
  for (const s of series) for (const p of s.points) { const k = normName(p.name); if (!keys.includes(k)) keys.push(k) }
  keys.sort((a, b) => groupOf(a) - groupOf(b) || numOf(a) - numOf(b) || a.localeCompare(b))
  if (!keys.length) return <p className="muted">No graded assessments yet.</p>
  const short = (t: string) => t.replace('#', '').replace('Assignment', 'Asg').replace('Participation', 'Part').replace('Midterm', 'Mid').replace('Project Proposal', 'Proposal').replace(/\s+/g, ' ').trim()
  const label = (k: string) => { for (const s of series) for (const p of s.points) if (normName(p.name) === k) return short(p.name); return k }
  const W = 560, H = 240, L = 58, R = 14, T = 12, B = 78
  const x = (i: number) => keys.length === 1 ? L + (W - L - R) / 2 : L + (i / (keys.length - 1)) * (W - L - R)
  const y = (v: number) => T + (1 - v / 100) * (H - T - B)
  return <svg viewBox={`0 0 ${W} ${H}`} className="fchart" role="img" aria-label="Course average on each graded assessment, one line per course">
    {[0, 25, 50, 75, 100].map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--cv-e6dfc4)" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="var(--cv-6f6a50)">{t}</text></g>)}
    {series.map((s, k) => {
      const pts = s.points.map(p => ({ i: keys.indexOf(normName(p.name)), p })).filter(q => q.i >= 0).sort((a, b) => a.i - b.i)
      const col = courseColor(s.id ?? k + 1)
      return <g key={s.code}>
        {pts.length > 1 && <polyline fill="none" stroke={col} strokeWidth="2.5" points={pts.map(q => `${x(q.i)},${y(q.p.avg)}`).join(' ')} />}
        {pts.map((q, j) => <circle key={j} cx={x(q.i)} cy={y(q.p.avg)} r="4" fill={col}><title>{`${s.code} ${q.p.name}: ${pct1(q.p.avg)}`}</title></circle>)}
      </g>
    })}
    {keys.map((k, i) => <text key={k} x={x(i)} y={H - B + 14} textAnchor="end" fontSize="9.5" fill="var(--cv-6f6a50)" transform={`rotate(-30 ${x(i)} ${H - B + 14})`}>{label(k)}</text>)}
  </svg>
}

export function Overview({ d, mine, kpis, aside, donutExtra }: { d: FacultyData; mine?: boolean; kpis?: React.ReactNode; aside?: React.ReactNode; donutExtra?: React.ReactNode }) {
  const vis = d.courses.filter(ok), n = vis.reduce((a, c) => a + c.n, 0)
  return <>
    <section className="summary"><h2>{mine ? 'Overall Analysis' : 'College summary'}</h2><div className="kpis fkpis">
      <Kpi l="Courses" v={String(d.courses.length)} e={vis.length < d.courses.length ? `${d.courses.length - vis.length} hidden (fewer than ${MIN} students)` : 'with grades so far'} />
      <Kpi l={mine ? 'Students' : 'Enrolled students'} v={String(d.enrolled)} e={mine ? 'in your courses' : 'across all courses'} />
      <Kpi l={mine ? 'Average' : 'College average'} v={pct1(wavg(vis, 'mean'))} e="percent so far" />
      <Kpi l="Pass rate" v={pct1(pc(vis.reduce((a, c) => a + c.pass_n, 0), n))} e="at 50% or more" />
      <Kpi l="Below 50%" v={pct1(pc(vis.reduce((a, c) => a + c.below50_n, 0), n))} e="share of students" warn />{kpis}</div></section>
    <Donuts d={d} mine={mine} extra={donutExtra} />
    {aside ? <div className="sumcharts fcols"><ProgressPanel d={d} />{aside}</div> : <ProgressPanel d={d} />}</>
}

function Courses({ d }: { d: FacultyData }) {
  const vis = d.courses.filter(ok)
  return <>
    <section className="panel"><h3>Course comparison</h3><Table head={['Course', 'Students', 'Average', 'Median', 'Pass rate', 'Below 50%', 'Graded', 'Pending']} rows={d.courses.map(c => ok(c) ? [c.code.replace('SAMPLE-', 'C'), c.n, f1(c.mean) + '%', f1(c.median) + '%', pc(c.pass_n, c.n) + '%', pc(c.below50_n, c.n) + '%', Math.round(c.graded_pct) + '%', c.pending] : [c.code.replace('SAMPLE-', 'C'), Hid, '-', '-', '-', '-', Math.round(c.graded_pct) + '%', c.pending])} /></section>
    <div className="sumcharts fcols"><section className="panel"><h3>Box plot per course</h3><p className="muted">Spread of percent so far. Box = middle half, bar = median.</p><Box cs={d.courses} /></section>
      <section className="panel"><h3>Level across assessments</h3><p className="muted">Class average on each graded assessment.</p><Lines cs={d.courses} /><Legend cs={vis} /></section></div></>
}

function Students({ d }: { d: FacultyData }) {
  const vis = d.courses.filter(ok), tot = (k: 'bins') => Array.from({ length: 10 }, (_, i) => vis.reduce((a, c) => a + c[k][i], 0)); const n = vis.reduce((a, c) => a + c.n, 0)
  const cats = Array.from(new Set(vis.flatMap(c => c.cats.map(x => x.category))))
  const mean = wavg(vis, 'mean'), sd = Math.sqrt(vis.reduce((a, c) => a + c.n * (c.sd * c.sd + Math.pow(c.mean - mean, 2)), 0) / Math.max(1, n))
  return <>
    <section className="summary"><h2>Spread of total scores</h2><div className="kpis fkpis"><Kpi l="Average" v={f1(mean) + '%'} /><Kpi l="Median" v={f1(vis.length ? vis.reduce((a, c) => a + c.median * c.n, 0) / n : 0) + '%'} e="weighted by students" /><Kpi l="Std. deviation" v={f1(sd)} /><Kpi l="Range" v={f1(Math.min(...vis.map(c => c.min))) + ' to ' + f1(Math.max(...vis.map(c => c.max)))} e="percent so far" /></div></section>
    <div className="sumcharts fcols"><section className="panel"><h3>College histogram</h3><Hist bins={tot('bins')} label="Histogram of percent so far for the college" /></section>
      <section className="panel"><h3>Students needing attention</h3><p className="muted">Counts only. No names.</p><Table cls="attn" head={['Course', 'Below 25%', 'Below 50%']} rows={d.courses.map(c => ok(c) ? [c.code.replace('SAMPLE-', 'C'), c.below25_n, c.below50_n] : [c.code.replace('SAMPLE-', 'C'), 'Hidden', 'Hidden'])} /></section></div>
    <section className="panel"><h3>Category performance</h3><p className="muted">Average and median by assessment category.</p><Table head={['Category', ...vis.map(c => c.code.replace('SAMPLE-', 'C') + ' average / median')]} rows={cats.map(k => [k, ...vis.map(c => { const x = c.cats.find(z => z.category === k); return x ? f1(x.mean) + ' / ' + f1(x.median) : '-' })])} /></section>
    <div className="sumcharts fcols">{vis.map(c => <section key={c.id} className="panel"><h3>{c.code.replace('SAMPLE-', 'C')} histogram</h3><Hist bins={c.bins} label={'Histogram for ' + c.code} /></section>)}</div>
    <section className="panel"><h3>Workload by week</h3>{vis.some(c => c.weeks.length) ? <Table head={['Week', 'Weight due']} rows={vis.flatMap(c => c.weeks.map(w => [c.code + ' ' + w.week, w.weight + '%']))} /> : <p className="muted">Add due dates to assessments to see this.</p>}</section></>
}

function Instructors({ d }: { d: FacultyData }) {
  const names = Array.from(new Set(d.courses.map(c => c.instructor || 'Unassigned')))
  const rows = names.map(nm => { const cs = d.courses.filter(c => (c.instructor || 'Unassigned') === nm), v = cs.filter(ok), n = v.reduce((a, c) => a + c.n, 0); return { nm, cs, v, n, ok: n >= MIN, mean: wavg(v, 'mean'), pass: pc(v.reduce((a, c) => a + c.pass_n, 0), n), b50: pc(v.reduce((a, c) => a + c.below50_n, 0), n), sd: n ? Math.sqrt(v.reduce((a, c) => a + c.n * c.sd * c.sd, 0) / n) : 0, gp: wavg(cs, 'graded_pct'), pend: cs.reduce((a, c) => a + c.pending, 0) } })
  const vis = rows.filter(r => r.ok), college = wavg(d.courses.filter(ok), 'mean'); const W = 560, H = 36 * vis.length + 30, L = 110, x = (v: number) => L + (v / 100) * (W - L - 14)
  const cats = Array.from(new Set(d.courses.flatMap(c => c.cats.map(k => k.category))))
  return <>
    <section className="panel"><h3>Instructor performance</h3><Table head={['Instructor', 'Courses', 'Students', 'Average', 'Pass rate', 'Below 50%', 'Spread (SD)']} rows={rows.map(r => r.ok ? [r.nm, r.cs.map(c => c.code.replace('SAMPLE-', 'C')).join(', '), r.n, f1(r.mean) + '%', r.pass + '%', r.b50 + '%', f1(r.sd)] : [r.nm, r.cs.map(c => c.code.replace('SAMPLE-', 'C')).join(', '), Hid, '-', '-', '-', '-'])} /></section>
    <div className="sumcharts fcols"><section className="panel"><h3>Grading progress</h3><Table head={['Instructor', 'Weight graded', 'Pending items']} rows={rows.map(r => [r.nm, Math.round(r.gp) + '%', r.pend])} /></section>
      <section className="panel"><h3>Active students</h3><div className="kpis fkpis f2"><Kpi l="This week" v={pc(d.active_week, d.enrolled) + '%'} e="of enrolled students signed in" /><Kpi l="This month" v={pc(d.active_month, d.enrolled) + '%'} e="of enrolled students signed in" /></div></section></div>
    <section className="panel"><h3>Course averages by instructor</h3><p className="muted">Gold line is the college average.</p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Course averages by instructor with the college average" className="fchart">
        {vis.map((r, i) => { const y = 8 + i * 36; return <g key={r.nm}><text x={L - 8} y={y + 18} textAnchor="end" fontSize="12" fontWeight="700" fill="var(--cv-33400f)">{r.nm}</text><rect x={L} y={y + 4} width={x(r.mean) - L} height={22} rx="4" fill="var(--cv-4b5a1f)" /><text x={x(r.mean) - 6} y={y + 20} textAnchor="end" fontSize="12" fontWeight="700" fill="var(--cv-fff)">{f1(r.mean)}%</text></g> })}
        <line x1={x(college)} x2={x(college)} y1={2} y2={H - 24} stroke="var(--cv-e6b93c)" strokeWidth="3" strokeDasharray="6 4" /><text x={x(college)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--cv-8a6a10)">College {f1(college)}%</text></svg></section>
    <section className="panel"><h3>Assessment balance</h3><p className="muted">Share of weight by category, and number of assessments, for each instructor's courses.</p>
      <Table head={['Instructor', ...cats.map(k => k + ' (weight, count)')]} rows={rows.filter(r => r.ok).map(r => [r.nm, ...cats.map(k => { const w = r.v.map(c => c.cats.find(z => z.category === k)).filter(Boolean) as FCourse['cats']; if (!w.length) return '-'; return Math.round(w.reduce((a, z) => a + z.weight, 0) / w.length) + '%, ' + w.reduce((a, z) => a + z.count, 0) })])} /></section></>
}


type GRow = { hour: string; metric: string; label: string; n: number }
function Bars({ title, rows, help }: { title: string; rows: [string, number][]; help?: string }) {
  const max = Math.max(1, ...rows.map(r => r[1]))
  return <section className="panel"><h3>{title}</h3>{help && <p className="muted">{help}</p>}{rows.length ? rows.slice(0, 20).map(([l, n]) => <div key={l} className="fbarrow"><span>{l}</span><i style={{ width: Math.round(n / max * 100) + '%' }} /><b>{n}</b></div>) : <p className="muted">No visits yet.</p>}</section>
}
export function SiteVisits({ report }: { report: (days: number) => Promise<GRow[]> }) {
  const [rows, setRows] = useState<GRow[] | null>(null); const [err, setErr] = useState(false)
  useEffect(() => { report(30).then(setRows).catch(() => setErr(true)) }, [])
  if (err) return <section className="panel"><h3>Site visits</h3><p className="muted">Could not load the visit statistics.</p></section>
  if (!rows) return <p className="muted">Loading...</p>
  const sum = (m: string) => rows.filter(r => r.metric === m).reduce((a, r) => a + Number(r.n), 0)
  const grp = (m: string, key: (r: GRow) => string = r => r.label) => { const o: Record<string, number> = {}; for (const r of rows.filter(r => r.metric === m)) o[key(r)] = (o[key(r)] || 0) + Number(r.n); return Object.entries(o).sort((a, b) => b[1] - a[1]) }
  const day = (r: GRow) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(r.hour))
  const sessions = sum('session'), pdfs = sum('generate_pdf'), ret = grp('returning').find(x => x[0] === 'returning')?.[1] ?? 0
  return <>
    <section className="summary"><h2>Outline generator site, last 30 days</h2><div className="kpis fkpis">
      <Kpi l="Visits (estimate)" v={String(sessions)} e="browser sessions, not people" />
      <Kpi l="Page views" v={String(sum('page'))} />
      <Kpi l="PDFs generated" v={String(pdfs)} e={sessions ? Math.round(pdfs / sessions * 100) + '% of visits' : ''} />
      <Kpi l="Sample auto-fill" v={String(sum('autofill'))} e="clicks, no PDF made" />
      <Kpi l="Returning visitors" v={sessions ? Math.round(ret / sessions * 100) + '%' : '-'} e="of visits, approximate" /></div></section>
    <div className="sumcharts fcols">
      <Bars title="Visits per day" rows={grp('session', day).sort((a, b) => a[0].localeCompare(b[0]))} />
      <Bars title="How they arrived" rows={grp('source')} help="Direct means no tracked source. Paid social needs UTM tags on the link." />
      <Bars title="Devices" rows={grp('device')} />
      <Bars title="Browsers" rows={grp('browser')} />
      <Bars title="Approximate cities" rows={grp('city')} help="From the hosting network, often approximate. No names or exact locations are collected." />
      <Bars title="New or returning" rows={grp('returning')} help="A visitor is returning only if the same browser was here before." /></div>
    <p className="muted">Counts are anonymous totals only: no names, emails, accounts or exact addresses. Do-not-track browsers and ad blockers are not counted, so treat these as indicative.</p></>
}

const TABS = ['College Overview', 'Courses', 'Students (Aggregate)', 'Instructors', 'Site Visits'] as const
export function FacultyBody({ d, tab, onTab, report }: { d: FacultyData; tab: number; onTab: (i: number) => void; report: (days: number) => Promise<GRow[]> }) {
  return <><h1>Faculty Dashboard</h1><p className="muted">Aggregate, view-only statistics. No student names or individual records. Groups of fewer than {MIN} are hidden.</p>
    <div className="ovtabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} className={tab === i ? 'on' : ''} onClick={() => onTab(i)}>{t}</button>)}</div>
    {tab === 0 && <Overview d={d} />}{tab === 1 && <Courses d={d} />}{tab === 2 && <Students d={d} />}{tab === 3 && <Instructors d={d} />}{tab === 4 && <SiteVisits report={report} />}</>
}
export function useTab() { return useState(0) }
