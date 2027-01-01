import { SegQuart } from './charts'
import { useState } from 'react'
import type { CourseView } from './types'
const pct1 = (n: number | null | undefined) => n === null || n === undefined ? '-' : n.toFixed(1) + '%'

const n2 = (v: number) => String(Number(v.toFixed(2)))
export const BANDS = [[91, 'A+'], [85, 'A'], [80, 'A-'], [77, 'B+'], [74, 'B'], [70, 'B-'], [67, 'C+'], [64, 'C'], [60, 'C-'], [57, 'D+'], [54, 'D'], [50, 'D-']] as const
const GP: Record<string, number> = { 'A+': 4.3, A: 4.0, 'A-': 3.7, 'B+': 3.3, B: 3.0, 'B-': 2.7, 'C+': 2.3, C: 2.0, 'C-': 1.7, 'D+': 1.3, D: 1.0, 'D-': 0.7, F: 0 }
export const letterOf = (p: number) => (BANDS.find(b => Math.round(p) >= b[0]) ?? [0, 'F'])[1]

// What-if for ONE course, from that course's own data only: the student's points so far, the items nobody has been graded on yet, and the grading scale.
export function WhatIf({ v }: { v: CourseView }) {
  // The course-level arithmetic reads the same figure the course reads everywhere else: the adjusted
  // final grade when the file carries one (percent_so_far holds that percentage then), otherwise the
  // points earned on the items. The items themselves are read as they are, so what is left is the raw
  // maximum of the items nobody has been graded on yet.
  const T = v.adjusted ? Math.max(v.course.max_total, v.graded_max, 0.0001) : v.course.max_total
  const reg = v.assessments.filter(a => !a.is_bonus)
  const remaining = reg.filter(a => a.my_points === null && a.graded_count === 0)
  const remMax = remaining.reduce((t, a) => t + a.max_points, 0)
  const earned = v.adjusted && v.percent_so_far !== null ? v.percent_so_far * T / 100 : v.points
  const [target, setTarget] = useState<number>(() => { const p = (earned / T) * 100; const up = [...BANDS].reverse().find(b => b[0] > Math.round(p)); return up ? up[0] : 91 })
  const [x, setX] = useState(70)
  // Optional GPA step. The student's own GPA and credits stay on this device (localStorage), never sent anywhere.
  const saved = (() => { try { return JSON.parse(localStorage.getItem('whatif-gpa') ?? '{}') as { gpa?: string; cr?: string; ch?: string } } catch { return {} } })()
  const [gpa, setGpa] = useState(saved.gpa ?? ''); const [cr, setCr] = useState(saved.cr ?? ''); const [ch, setCh] = useState(saved.ch ?? '')
  const keep = (g: string, c: string, h: string) => { setGpa(g); setCr(c); setCh(h); try { localStorage.setItem('whatif-gpa', JSON.stringify({ gpa: g, cr: c, ch: h })) } catch { /* ignore */ } }
  const courseCh = v.course.credit_hours ?? null
  const hours = courseCh ?? (Number(ch) > 0 ? Number(ch) : null)
  const g0 = gpa !== '' ? Number(gpa) : NaN, c0 = cr !== '' ? Number(cr) : NaN
  const gpaOk = Number.isFinite(g0) && g0 >= 0 && g0 <= 4.3 && Number.isFinite(c0) && c0 >= 0 && hours !== null
  const newGpa = (letter: string) => gpaOk ? (g0 * c0 + GP[letter] * hours!) / (c0 + hours!) : null
  if (T <= 0) return null
  if (remaining.length === 0) return <section className="panel whatif"><h3>What do I need?</h3><p className="muted">Every item in this course has been graded. Nothing left to calculate.</p></section>
  const need = ((target - 0.5) / 100) * T - earned
  const avg = need <= 0 ? 0 : (need / remMax) * 100
  const reachable = avg <= 100
  const resultPts = Math.min(T, earned + (x / 100) * remMax)
  const resultPct = (resultPts / T) * 100
  const band = BANDS.find(b => b[0] === target)!
  const gT = newGpa(band[1]), gX = newGpa(letterOf(resultPct))
  return <section className="panel whatif"><h3>What do I need?</h3>
    <div className="wi-row"><label>I want <select value={target} onChange={e => setTarget(Number(e.target.value))}>{BANDS.map(b => <option key={b[1]} value={b[0]}>{b[1]} ({b[0]}%)</option>)}</select></label>
      <div className="wi-out">{need <= 0 ? <><b className="ok">Already secured</b><span>{band[1]} is reached even with 0 on what is left</span></> : reachable ? <><b>{n2(Math.ceil(need * 100) / 100)} <i>of {n2(remMax)} pts</i></b><span>needed on what is left, about {Math.ceil(avg)}% on each item</span></> : <><b className="bad">Not reachable</b><span>Best possible is {letterOf(((earned + remMax) / T) * 100)} ({pct1(Math.min(100, ((earned + remMax) / T) * 100))})</span></>}</div></div>
    {need > 0 && reachable && <ul className="wi-items">{remaining.map(a => <li key={a.id}><span>{a.name}</span><b>{Math.ceil((avg * a.max_points) / 100 * 10) / 10} / {a.max_points}</b></li>)}</ul>}
    <div className="wi-row"><label>If I score <b>{x}%</b> on what is left<input type="range" min={0} max={100} step={5} value={x} onChange={e => setX(Number(e.target.value))} /></label>
      <div className="wi-out"><b>{letterOf(resultPct)} <i>{pct1(resultPct)}</i></b><span>{n2(resultPts)} of {n2(T)} pts</span></div></div>
    <details className="wi-gpa" open={gpaOk}><summary>See what it does to my GPA</summary>
      <div className="wi-row"><label>My GPA now<input inputMode="decimal" value={gpa} placeholder="3.20" onChange={e => keep(e.target.value, cr, ch)} /></label><label>Credit hours completed<input inputMode="decimal" value={cr} placeholder="60" onChange={e => keep(gpa, e.target.value, ch)} /></label>{courseCh === null && <label>This course, credit hours<input inputMode="decimal" value={ch} placeholder="3" onChange={e => keep(gpa, cr, e.target.value)} /></label>}</div>
      {gpaOk ? <div className="wi-row"><div className="wi-out"><b>{gT!.toFixed(2)} <i>GPA with {band[1]}</i></b><span>{need <= 0 || reachable ? 'if you finish with ' + band[1] : 'not reachable'} in this course ({n2(hours!)} credit hours)</span></div><div className="wi-out"><b>{gX!.toFixed(2)} <i>GPA with {letterOf(resultPct)}</i></b><span>at {x}% on what is left</span></div></div> : <p className="muted small">Enter both numbers. They stay on this device only and are not sent to the server.</p>}
    </details>
    <p className="muted small">Arithmetic on this course only. Items nobody has been graded on count as left. The instructor sets final grades.</p></section>
}

export function HowItWorks() {
  return <section className="panel howto"><h3>How this works</h3>
    <p>The GPA Planner is simple arithmetic on your own course data. It does not predict anything, and it does not compare you with other students. Here is exactly what it does.</p>
    <h4>1. What counts as "left"</h4>
    <p>Each course is graded out of a fixed number of points (usually 100). The planner adds up the points you have already earned. An item is "left" when nobody in the class has been graded on it yet, for example a final exam or a project that is not marked. Bonus items are not counted as left. If an item has been graded for the class but you have no mark on it, it is counted as 0 for now, because it is no longer open.</p>
    <h4>2. "I want" a grade: how many points do I need?</h4>
    <p>Every letter grade starts at a minimum percent (table below). The dashboard rounds your percent to the nearest whole number, so A- (80%) is reached from 79.5%. The planner works out the points that percent is worth, subtracts what you have earned, and the rest is what you still need.</p>
    <p className="muted small">Example: the course is out of 100 points, you have 40, and 60 points are left. For an A- you need 79.5 points in total. 79.5 minus 40 is 39.5, so you need 39.5 of the 60 remaining points, which is about 66% on what is left.</p>
    <p>The planner then spreads that need evenly: it shows the same percent on every remaining item, with the points each item would be worth at that percent. In real life you may score higher on one item and lower on another. What matters is the total. If you already have enough even with 0 on everything left, it says "Already secured". If you would need more than all the points left, it says "Not reachable" and shows the best grade you can still get.</p>
    <h4>3. The slider: "If I score X% on what is left"</h4>
    <p>Move the slider to a percent you expect on all remaining items. The planner takes that percent of the points left, adds it to what you have earned, divides by the course total, and rounds to a whole percent. It then shows the letter grade for that percent and your total points. It never goes above the course total.</p>
    <h4>4. Letter grades and grade points</h4>
    <table className="howtbl"><thead><tr><th>Letter</th>{BANDS.map(b => <th key={b[1]}>{b[1]}</th>)}<th>F</th></tr></thead><tbody>
      <tr><td>From %</td>{BANDS.map(b => <td key={b[1]}>{b[0]}</td>)}<td>below 50</td></tr>
      <tr><td>Grade points</td>{BANDS.map(b => <td key={b[1]}>{GP[b[1]].toFixed(1)}</td>)}<td>0.0</td></tr></tbody></table>
    <h4>5. "See what it does to my GPA"</h4>
    <p>Optional. You type your current GPA and the credit hours you have completed. Each course has a credit hours value that your instructor sets (shown on the course Overview). The planner uses a credit-weighted average:</p>
    <p className="muted small">new GPA = (current GPA x completed credit hours + grade points of the course x credit hours of the course) / (completed credit hours + credit hours of the course)</p>
    <p className="muted small">Example: GPA 3.20 over 60 credit hours, then a 3 credit hour course finished with A- (3.7 grade points): (3.20 x 60 + 3.7 x 3) / 63 = 3.22.</p>
    <p>It shows the new GPA for the grade you chose and for the grade the slider gives. Your GPA and credit hours stay on this device only. They are not sent to the server and no one else can see them.</p>
    <h4>6. Things to keep in mind</h4>
    <ul>
      <li>It is a planning aid, not an official result. Your instructor sets final grades and may adjust marks, drop items or apply the course policy.</li>
      <li>It uses points only. It does not know about rules such as minimum marks on the final or attendance.</li>
      <li>Your university GPA may use rules the planner does not (repeated courses, transfer credit, special grades).</li>
      <li>If a number looks wrong, check that your marks and the course credit hours on the Overview are right, and tell your instructor.</li>
    </ul>
  </section>
}

const GCOL = ['var(--rg1)', 'var(--rg2)', 'var(--rg3)', 'var(--rg4)', 'var(--rg5)', 'var(--rg6)', 'var(--rg7)', 'var(--rg8)', 'var(--rg9)', 'var(--rg10)', 'var(--rg11)', 'var(--rg12)', 'var(--rg13)']
const GLET = [...BANDS.map(b => b[1] as string), 'F']
export function GradeDonut({ scores, mine }: { scores: number[]; mine?: number | null }) {
  if (scores.length < 3) return null
  const cnt = GLET.map(() => 0); scores.forEach(s => { cnt[GLET.indexOf(letterOf(s))]++ })
  const parts = GLET.map((l, i) => ({ v: cnt[i], c: GCOL[i], d: GCOL[i], name: l })).filter(p => p.v > 0)
  const my = mine === null || mine === undefined ? '' : letterOf(mine)
  return <section className="panel gcard"><h3>Students by letter</h3><div className="ringrow"><SegQuart label="Number of students at each letter grade, based on score so far" parts={parts} center={String(scores.length)} hl={my ? parts.findIndex(p => p.name === my) : undefined} />
    <ul className="dlegend glegend">{parts.map(p => <li key={p.name} title={`${p.name}: ${p.v} (${pct1(100 * p.v / scores.length)})`} className={my === p.name ? 'me' : undefined}><i style={{ background: p.c }} /><span className="gl">{p.name}</span><b>{p.v}<small> ({pct1(100 * p.v / scores.length)})</small></b></li>)}</ul></div></section>
}
