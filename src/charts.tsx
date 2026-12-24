import { useEffect, useId, useRef, useState } from 'react'
import type { Assessment, CourseScores, ItemBins, ItemRank } from './types'

// A chart is a single line of text to a screen reader. The numbers behind its bars go into a table
// that is hidden on screen but read out, and the chart points at it with aria-describedby, so the
// shape and the values are both reachable.
function ChartData({ id, caption, head, rows }: { id: string; caption: string; head: string[]; rows: (string | number)[][] }) {
  return <table className="sr-only" id={id}>
    <caption>{caption}</caption>
    <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>)}</tr>)}</tbody>
  </table>
}
const f = (n: number | null | undefined, d = 1) => n === null || n === undefined ? '-' : String(Math.round(n * 10 ** d) / 10 ** d)
const pct1 = (n: number | null | undefined) => n === null || n === undefined ? '-' : n.toFixed(1) + '%'

// Rank axis: one dot per student, best on the left. Peers are anonymous grey dots. Only my own score is written.
// Text measurement for the Every item labels: real widths, so a label is wrapped or shortened
// instead of being allowed to run into its neighbour.
const MEAS = (() => { try { const c = document.createElement('canvas').getContext('2d'); if (c) c.font = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; return c } catch { return null } })()
const tw = (s: string) => (MEAS ? MEAS.measureText(s).width : s.length * 6.9)

export function RankChart({ rank, n, avgPos, myPct }: { rank: number; n: number; avgPos: number | null; myPct: number | null }) {
  const W = 640, H = 150, L = 30, R = 30, x = (r: number) => n <= 1 ? W / 2 : L + (r - 1) / (n - 1) * (W - L - R)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`Rank ${rank} of ${n}`}>
      <line x1={L} x2={W - R} y1={85} y2={85} stroke="var(--cv-e6d9c8)" strokeWidth={3} strokeLinecap="round" />
      {Array.from({ length: n }, (_, i) => i + 1).map(r => r === rank ? null : <circle key={r} cx={x(r)} cy={85} r={7} fill="var(--cv-cfc2b1)" />)}
      {avgPos !== null && <g><line x1={x(avgPos)} x2={x(avgPos)} y1={62} y2={108} stroke="var(--cv-1f6f78)" strokeWidth={2.5} strokeDasharray="4 3" /><text x={x(avgPos)} y={125} textAnchor="middle" fill="var(--cv-1f6f78)" fontSize={12} fontWeight={600}>Class average</text></g>}
      <circle cx={x(rank)} cy={85} r={12} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={3} />
      <text x={rank === 1 && n > 1 ? x(rank) - 12 : rank === n && n > 1 ? x(rank) + 12 : x(rank)} y={50} textAnchor={rank === 1 && n > 1 ? 'start' : rank === n && n > 1 ? 'end' : 'middle'} fill="var(--cv-2b2118)" fontSize={14} fontWeight={700}>{myPct === null ? 'You: no grades yet' : `You: ${pct1(myPct)}`}</text>
      <text x={L} y={20} fill="var(--cv-8a7a68)" fontSize={12}>Highest</text>
      <text x={W - R} y={20} textAnchor="end" fill="var(--cv-8a7a68)" fontSize={12}>Lowest</text>
    </svg>
  )
}

export function Bar({ a }: { a: Assessment }) {
  const pct = a.my_points === null ? 0 : Math.min(100, a.my_points / a.max_points * 100)
  const avg = a.class_average_points === null ? null : a.class_average_points / a.max_points * 100
  return (
    <div className="bar-row">
      <div className="bar-head"><span>{a.name}{a.is_bonus ? ' (bonus)' : ''}</span>
        <b>{a.my_points === null ? 'Not graded yet' : `${f(a.my_points, 2)} / ${a.max_points}`}</b></div>
      <div className="bar"><div className="bar-fill" style={{ width: `${pct}%` }} />
        {avg !== null && <div className="bar-avg" style={{ left: `${avg}%` }} title={`Class average ${f(a.class_average_points, 2)}`} />}</div>
      <div className="bar-foot">{avg === null ? 'Class average appears when 3 or more students are graded' : `Class average ${f(a.class_average_points, 2)}`}</div>
    </div>
  )
}

// Frequency polygon for ONE item: x = score bins (10% wide), y = number of students. Only counts, no names or individual scores.
// My own bin is marked in a different color with my score beside it.
export function ItemPolygon({ a, r }: { a: Assessment; r: ItemBins }) {
  const uid = useId().replace(/:/g, '')
  const W = 440, H = 300, L = 44, R = 16, T = 34, B = 74, pw = W - L - R, ph = H - T - B
  const ymax = Math.max(2, ...r.bins), yt = ymax <= 6 ? 1 : ymax <= 12 ? 2 : 5
  const x = (i: number) => L + (i + 0.5) * pw / 10, y = (v: number) => T + ph - v / (Math.ceil(ymax / yt) * yt) * ph
  const top = Math.ceil(ymax / yt) * yt
  const pct = a.my_points === null ? null : a.my_points / a.max_points * 100
  const mine = pct === null ? -1 : Math.min(9, Math.floor(pct / 10))
  const pts = r.bins.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  const ticks: number[] = []; for (let v = 0; v <= top; v += yt) ticks.push(v)
  const lab = (i: number) => i === 9 ? '90+' : `${i * 10}`
  return (
    <>
    <ChartData id={uid} caption={`${a.name}: students in each ten percent band`} head={['Band', 'Students']} rows={r.bins.map((v, i) => [i === 9 ? '90% and up' : `${i * 10} to ${i * 10 + 10}%`, v])} />
    <svg viewBox={`0 0 ${W} ${H}`} className="chart itempoly" role="img" aria-label={`${a.name}: score distribution, ${r.n} students graded`} aria-describedby={uid}>
      {ticks.map(v => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--cv-eadfce)" /><text x={L - 8} y={y(v) + 4} textAnchor="end" fill="var(--cv-8a7a68)" fontSize={12}>{v}</text></g>)}
      <line x1={L} x2={L} y1={T} y2={T + ph} stroke="var(--cv-cfc2b1)" />
      <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cfc2b1)" />
      {(() => { const ap = r.mean / a.max_points * 100, ax = L + Math.min(100, Math.max(0, ap)) / 100 * pw; return <g><line x1={ax} x2={ax} y1={T - 4} y2={T + ph} stroke="var(--cv-8a8a8a)" strokeWidth={2} strokeDasharray="5 4" /><text x={Math.min(Math.max(ax, L + 50), W - R - 50)} y={T - 9} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--cv-6b6b6b)">Class average {f(r.mean, 2)} (${pct1(ap)})</text></g> })()}
      <polyline points={pts} fill="none" stroke="var(--cv-232463)" strokeWidth={2} />
      {r.bins.map((v, i) => i === mine ? null : <rect key={i} x={x(i) - 4.5} y={y(v) - 4.5} width={9} height={9} fill="var(--cv-8a7a68)" />)}
      {mine >= 0 && <rect x={x(mine) - 7} y={y(r.bins[mine]) - 7} width={14} height={14} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={2} />}
      {mine >= 0 && <text x={Math.min(Math.max(x(mine), L + 70), W - R - 70)} y={Math.max(14, y(r.bins[mine]) - 20)} textAnchor="middle" fill="var(--cv-e0642b)" fontSize={13} fontWeight={700} stroke="var(--cv-fffdf9)" strokeWidth={4} paintOrder="stroke">You: {f(a.my_points, 2)} / {a.max_points} (${pct1(pct)})</text>}
      {r.bins.map((_, i) => (i % 2 === 0 || i === 9) && <text key={i} x={x(i)} y={T + ph + 16} textAnchor="middle" fill="var(--cv-8a7a68)" fontSize={12}>{lab(i)}</text>)}
      <text x={L + pw / 2} y={T + ph + 34} textAnchor="middle" fill="var(--cv-8a7a68)" fontSize={12}>Score (% of {a.max_points} points, 10% bins)</text>
      <text x={L + pw / 2} y={T + ph + 56} textAnchor="middle" fill="var(--cv-2b2118)" fontSize={14} fontWeight={700}>{a.name}</text>
      <text x={12} y={T + ph / 2} textAnchor="middle" fill="var(--cv-8a7a68)" fontSize={12} transform={`rotate(-90 12 ${T + ph / 2})`}>Number of students</text>
    </svg>
    </>
  )
}

// "Every item": vertical rounded bars, one per item. Grey track = 100%, orange fill = my score, dark tick = class median or mean.
// Y axis stays fixed while the bars scroll sideways on narrow screens. Ungraded items keep an empty track.
export function ItemsChart({ items, stats }: { items: Assessment[]; stats: ItemBins[] }) {
  const [tick, setTick] = useState<'median' | 'mean'>('median'); const [sel, setSel] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null); const [avail, setAvail] = useState(0)
  useEffect(() => { const e = box.current; if (!e) return; const u = () => setAvail(e.clientWidth); u(); const ro = new ResizeObserver(u); ro.observe(e); return () => ro.disconnect() }, [])
  const n = items.length
  // Columns take the width that is actually there (between 56 and 96px) and scroll only when the card is too narrow.
  const colW = Math.max(56, Math.min(96, Math.floor((avail || 560) / Math.max(1, n))))
  const H = 322, T = 44, B = 62, ph = H - T - B, W = n * colW + 12
  // Every track is drawn full height: the grey track is 100% of the item, the orange fill is the score as a proportion.
  const yp = (p: number) => T + ph - Math.min(100, Math.max(0, p)) / 100 * ph
  const labelW = colW - 8
  const lines = (name: string) => {
    const short = name.replace('Assignment', 'Assign.').replace('Participation', 'Particip.')
    const words = short.split(' ').filter(Boolean)
    const out: string[] = []; let cur = ''
    for (const w of words) {
      const next = cur ? cur + ' ' + w : w
      if (tw(next) <= labelW || !cur) cur = next
      else { out.push(cur); cur = w }
    }
    if (cur) out.push(cur)
    if (out.length <= 2) return out
    // more than two lines: keep two and shorten the second until it fits
    let second = out.slice(1).join(' ')
    while (second.length > 1 && tw(second + '\u2026') > labelW) second = second.slice(0, -1)
    return [out[0], second + '\u2026']
  }
  return (
    <div>
      <div className="tickswitch" role="group" aria-label="Tick shows">{(['median', 'mean'] as const).map(k => <button key={k} className={k === tick ? 'on' : ''} onClick={() => setTick(k)}>{k === 'median' ? 'Median' : 'Average'}</button>)}<small>tick = class {tick === 'mean' ? 'average' : tick}. Every bar is the full mark for that item and the orange fill is the score. Numbers beside each column (points): <b style={{ color: 'var(--cv-e0642b)' }}>you</b> / points left to full mark / <b style={{ color: '#4EB494' }}>class {tick === 'mean' ? 'average' : tick}</b></small></div>
      <div className="itemschart">
        <svg width={36} height={H} className="yaxis" aria-hidden="true">{[0, 25, 50, 75, 100].map(v => <text key={v} x={30} y={yp(v) + 4} textAnchor="end" fill="var(--cv-8a7a68)" fontSize={12}>{v}</text>)}</svg>
        <div className="scroll" ref={box}><svg width={W} height={H} role="img" aria-label="Your points on each item, drawn to the largest item, with the class tick" onClick={() => setSel(null)}>
          <defs><pattern id="stripe" width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width={8} height={8} fill="var(--cv-e0642b)" /><rect width={3} height={8} fill="var(--cv-f08a52)" /></pattern></defs>
          {[0, 25, 50, 75, 100].map(v => <line key={v} x1={0} x2={W} y1={yp(v)} y2={yp(v)} stroke="var(--cv-e6d9c8)" strokeDasharray="3 4" />)}
          {items.map((a, i) => {
            const cx = 12 + i * colW + colW / 2, bw = 16, s = stats.find(z => z.assessment_id === a.id)
            const mine = a.my_points
            const pct = mine === null ? null : mine / a.max_points * 100
            const tp = s ? (tick === 'median' ? s.median : s.mean) : null
            const ln = lines(a.name)
            const pctText = pct === null ? 'n/a' : pct1(pct)
            const showPct = tw(pctText) <= labelW
            return <g key={a.id}>
              <rect x={cx - bw / 2} y={T} width={bw} height={ph} rx={bw / 2} fill="var(--cv-f0e6d8)" />
              {mine !== null && mine > 0 && <rect x={cx - bw / 2} y={yp(pct!)} width={bw} height={T + ph - yp(pct!)} rx={Math.min(bw / 2, (T + ph - yp(pct!)) / 2)} fill="url(#stripe)" className="grow"><title>{`${a.name}: ${f(mine, 2)} / ${a.max_points}`}</title></rect>}
              {tp !== null && <line x1={cx - bw / 2 - 5} x2={cx + bw / 2 + 5} y1={yp(tp / a.max_points * 100)} y2={yp(tp / a.max_points * 100)} stroke="#4EB494" strokeWidth={3} strokeLinecap="round"><title>{`Class ${tick} ${f(tp, 2)} / ${a.max_points}`}</title></line>}
              <text x={cx} y={T - 24} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-8a7a68)">out of</text>
              <text x={cx} y={T - 12} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-8a7a68)">{f(a.max_points, 2)}</text>
              {mine !== null && (T + ph - yp(pct!) >= 26
                ? <text x={cx + bw / 2 + 4} y={(yp(pct!) + T + ph) / 2 + 3} fontSize={12} fontWeight={700} fill="var(--cv-e0642b)">{f(mine, 2)}</text>
                : <text x={cx} y={yp(pct!) - 5} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-e0642b)">{f(mine, 2)}</text>)}
              {mine !== null && mine < a.max_points && yp(0) - yp(pct!) >= 16 && <text x={cx + bw / 2 + 4} y={(yp(100) + yp(pct!)) / 2 + 3} fontSize={12} fill="var(--cv-8a7a68)">{f(a.max_points - mine, 2)}</text>}
              {tp !== null && <text x={cx - bw / 2 - 7} y={yp(tp / a.max_points * 100) + 3} textAnchor="end" fontSize={12} fontWeight={700} fill="#4EB494">{f(tp, 2)}</text>}
              {ln.map((t, k) => <text key={k} x={cx} y={T + ph + 18 + k * 13} textAnchor="middle" fill="var(--cv-8a7a68)" fontSize={12}>{t}</text>)}
              {showPct && <text x={cx} y={T + ph + 18 + ln.length * 13} textAnchor="middle" fill={mine === null ? 'var(--cv-b9ad9c)' : 'var(--cv-2b2118)'} fontSize={12} fontWeight={700}>{pctText}</text>}
              <rect x={12 + i * colW} y={0} width={colW} height={H} fill={sel === i ? 'rgba(35,36,99,.05)' : 'transparent'} style={{ cursor: 'pointer' }} onMouseEnter={() => setSel(i)} onMouseLeave={() => setSel(null)} onClick={e => { e.stopPropagation(); setSel(i) }} />
            </g>
          })}
          {sel !== null && items[sel] && (() => {
            const a = items[sel], s = stats.find(z => z.assessment_id === a.id), mine = a.my_points === null ? null : a.my_points / a.max_points * 100
            const w = 176, h = s ? 84 : 58, x0 = Math.min(Math.max(12 + sel * colW + colW / 2 - w / 2, 2), Math.max(2, W - w - 2)), y0 = T + 6
            const lines2 = [a.name + (a.is_bonus ? ' (bonus)' : ''), a.my_points === null ? 'Not graded for you yet' : `You: ${f(a.my_points, 2)} / ${a.max_points} (${pct1(mine!)})`]
            if (s) { lines2.push(`Class average: ${f(s.mean, 2)} (${pct1(s.mean / a.max_points * 100)})`, `Class median: ${f(s.median, 2)} (${pct1(s.median / a.max_points * 100)})`) }
            return <g pointerEvents="none"><rect x={x0} y={y0} width={w} height={h} rx={10} fill="var(--cv-fffdf9)" stroke="var(--cv-d9cbb7)" style={{ filter: 'drop-shadow(0 4px 8px rgba(0,0,0,.18))' }} />
              {lines2.map((t, k) => <text key={k} x={x0 + 10} y={y0 + 18 + k * 17} fontSize={k === 0 ? 12 : 11} fontWeight={k <= 1 ? 700 : 400} fill={k === 1 ? 'var(--cv-e0642b)' : 'var(--cv-2b2118)'}>{t}</text>)}</g>
          })()}
        </svg></div>
      </div>
    </div>
  )
}

// Line chart: my score vs the class average on each GRADED item, both as percent of the item. Class average only where 3 or more are graded.
export function ScoreLines({ items }: { items: Assessment[] }) {
  const box = useRef<HTMLDivElement>(null); const [wd, setWd] = useState(560)
  useEffect(() => { const e = box.current; if (!e) return; const u = () => setWd(Math.max(260, e.clientWidth)); u(); const ro = new ResizeObserver(u); ro.observe(e); return () => ro.disconnect() }, [])
  const g = items.filter(a => a.my_points !== null)
  if (g.length === 0) return <p className="muted">No graded items yet.</p>
  const k = g.length, L = 40, R = 16, T = 52, pw = wd - L - R, rot0 = k > 1 && (pw - 100) / (k - 1) < 80, B = rot0 ? 96 : 56, H = 250 + B - 56 + 40, ph = H - T - B, pad = rot0 ? 52 : 24
  const x = (i: number) => k === 1 ? L + pw / 2 : L + pad + i * (pw - pad - 20) / (k - 1), y = (p: number) => T + ph - Math.min(100, Math.max(0, p)) / 100 * ph
  const me = g.map(a => (a.my_points as number) / a.max_points * 100)
  const av = g.map(a => a.class_average_points === null ? null : a.class_average_points / a.max_points * 100)
  const rot = rot0
  const path = (v: (number | null)[]) => { let d = '', pen = false; v.forEach((p, i) => { if (p === null) { pen = false; return } d += `${pen ? 'L' : 'M'}${x(i)},${y(p)} `; pen = true }); return d }
  return (
    <div ref={box}><svg width={wd} height={H} role="img" aria-label="Your score on each graded item compared with the class average" className="chart">
      <g transform={`translate(${L + pw / 2 - 90} 12)`}><line x1={0} x2={28} y1={0} y2={0} stroke="var(--cv-232463)" strokeWidth={3} /><text x={34} y={4} fontSize={12} fill="var(--cv-2b2118)">You</text>
        <line x1={70} x2={98} y1={0} y2={0} stroke="var(--cv-8a8a8a)" strokeWidth={3} strokeDasharray="5 4" /><text x={104} y={4} fontSize={12} fill="var(--cv-2b2118)">Class average</text></g>
      {[0, 20, 40, 60, 80, 100].map(v => <g key={v}><line x1={L} x2={wd - R} y1={y(v)} y2={y(v)} stroke="var(--cv-eadfce)" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--cv-8a7a68)">{v}</text></g>)}
      <text x={10} y={T + ph / 2} fontSize={12} fill="var(--cv-8a7a68)" textAnchor="middle" transform={`rotate(-90 10 ${T + ph / 2})`}>Score (%)</text>
      <path d={path(av)} fill="none" stroke="var(--cv-8a8a8a)" strokeWidth={3} strokeDasharray="6 5" />
      {av.map((p, i) => p === null ? null : <circle key={i} cx={x(i)} cy={y(p)} r={3.5} fill="var(--cv-8a8a8a)" />)}
      <path d={path(me)} fill="none" stroke="var(--cv-232463)" strokeWidth={3} />
      {me.map((p, i) => <g key={i}><circle cx={x(i)} cy={y(p)} r={4.5} fill="var(--cv-232463)" /><text x={x(i)} y={y(p) - 9} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-232463)" stroke="var(--cv-fffdf9)" strokeWidth={3} paintOrder="stroke">{pct1(p)}</text></g>)}
      {g.map((a, i) => rot
        ? <text key={a.id} x={x(i)} y={T + ph + 14} fontSize={12} fill="var(--cv-8a7a68)" textAnchor="end" transform={`rotate(-35 ${x(i)} ${T + ph + 14})`}>{a.name}</text>
        : <text key={a.id} x={x(i)} y={T + ph + 16} fontSize={12} fill="var(--cv-8a7a68)" textAnchor={i === 0 ? 'start' : i === g.length - 1 ? 'end' : 'middle'}>{a.name}</text>)}
      <text x={L + pw / 2} y={H - 6} fontSize={12} fill="var(--cv-8a7a68)" textAnchor="middle">Assessment</text>
    </svg></div>
  )
}

// Trend mark for the Trend card: one bar per graded item, a line over them, and a ringed
// end dot. Bars and line are the student's own per-item percentages, so the shape differs
// per student; the last twelve items are shown. No axes, no labels, no fill under the line.
const SPARK_MAX = 12
let sparkPlayed = false
export function TrendSpark({ values }: { values: number[] }) {
  const [anim] = useState(() => { const first = !sparkPlayed; sparkPlayed = true; return first })
  const vals = values.slice(-SPARK_MAX)
  if (!vals.length) return null
  const W = 330, H = 96, base = H - 2, top = 10
  const n = vals.length, step = W / n, bw = step * 0.46
  const y = (v: number) => base - (Math.max(0, Math.min(100, v)) / 100) * (base - top)
  const pts = vals.map((v, i) => [step * (i + 0.5), y(v)] as const)
  const d = pts.map(([x, yy], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + yy.toFixed(1)).join(' ')
  const [lx, ly] = pts[pts.length - 1]
  return <svg className={'trendspark' + (anim ? ' anim' : '')} viewBox={'0 0 ' + W + ' ' + H} aria-hidden="true" focusable="false">
    {pts.map(([x, yy], i) => <rect key={i} className="sparkbar" x={(x - bw / 2).toFixed(1)} y={yy.toFixed(1)} width={bw.toFixed(1)} height={(base - yy).toFixed(1)} fill="#E8C2B4" />)}
    {n > 1 && <path className="sparkline" pathLength={1} d={d} fill="none" stroke="#C54825" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />}
    <circle className="sparkring" cx={lx.toFixed(1)} cy={ly.toFixed(1)} r={8.6} fill="none" stroke="#C54825" strokeWidth={1.5} />
    <circle className="sparkdot" cx={lx.toFixed(1)} cy={ly.toFixed(1)} r={4.5} fill="#C54825" />
  </svg>
}

export function VBar({ a }: { a: Assessment }) {
  const W = 130, H = 240, T = 36, B = 62, ph = H - T - B, bx = 50, bw = 30
  const y = (p: number) => T + ph - Math.min(100, Math.max(0, p)) / 100 * ph
  const mine = a.my_points === null ? null : a.my_points / a.max_points * 100
  const avg = a.class_average_points === null ? null : a.class_average_points / a.max_points * 100
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart vbar" role="img" aria-label={`${a.name}: ${a.my_points === null ? 'not graded' : `${f(a.my_points, 2)} of ${a.max_points}`}`}>
      <text x={W / 2} y={18} textAnchor="middle" fontSize={14} fontWeight={700} fill="var(--cv-2b2118)">{a.name}{a.is_bonus ? ' (bonus)' : ''}</text>
      <rect x={bx} y={T} width={bw} height={ph} rx={bw / 2} fill="var(--cv-f0e6d8)" />
      {mine !== null && mine > 0 && <rect x={bx} y={y(mine)} width={bw} height={T + ph - y(mine)} rx={Math.min(bw / 2, (T + ph - y(mine)) / 2)} fill="var(--cv-e0642b)" className="grow" />}
      {avg !== null && <g><line x1={bx - 8} x2={bx + bw + 8} y1={y(avg)} y2={y(avg)} stroke="var(--cv-1f6f78)" strokeWidth={3} strokeLinecap="round" /></g>}
      {[0, 50, 100].map(v => <text key={v} x={bx - 12} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--cv-8a7a68)">{v}</text>)}
      <text x={W / 2} y={T + ph + 20} textAnchor="middle" fontSize={15} fontWeight={700} fill="var(--cv-2b2118)">{a.my_points === null ? 'Not graded yet' : `${f(a.my_points, 2)} / ${a.max_points}`}</text>
      <text x={W / 2} y={T + ph + 40} textAnchor="middle" fontSize={12} fill="var(--cv-1f6f78)">{avg === null ? 'Class average:' : `Class average ${f(a.class_average_points, 2)}`}</text>
      {avg === null && <text x={W / 2} y={T + ph + 54} textAnchor="middle" fontSize={12} fill="var(--cv-8a7a68)">shows at 3+ graded</text>}
    </svg>
  )
}

// Rank dots for ONE item: x = student rank (1 = best), one plain dot per graded student, height follows the rank only (so no classmate's score
// can be read from the chart). Only my own dot is orange and labeled. Dashed grey line = where the class average falls in the ranking.
export function ItemRankDots({ a, r }: { a: Assessment; r: ItemRank }) {
  const W = 440, H = 300, L = 44, R = 16, T = 40, B = 74, pw = W - L - R, ph = H - T - B, n = r.n
  const x = (k: number) => L + 14 + (k - 1) / Math.max(1, n - 1) * (pw - 28)
  const mx = Math.max(a.max_points, ...r.scores)
  const yv = (v: number) => T + 10 + (1 - v / mx) * (ph - 20)
  const y = (k: number) => yv(r.scores[k - 1])
  const ay = yv(r.mean)
  const pct = a.my_points === null ? null : a.my_points / a.max_points * 100
  const step = n <= 20 ? 1 : n <= 40 ? 2 : 5
  const labels = Array.from({ length: n }, (_, i) => i + 1).filter(k => k === 1 || k === n || k % step === 0)
  const lx = Math.min(Math.max(x(r.rank), L + 70), W - R - 70)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart itempoly" role="img" aria-label={`${a.name}: you are number ${r.rank} of ${n}`}>
      <line x1={L} x2={L} y1={T - 6} y2={T + ph} stroke="var(--cv-cfc2b1)" /><line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cfc2b1)" />
      <path d={`M${L - 4} ${T + 2} L${L} ${T - 6} L${L + 4} ${T + 2}`} fill="none" stroke="var(--cv-cfc2b1)" />
      <text x={L} y={T - 14} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-8a7a68)">Score</text>
      <line x1={L} x2={W - R} y1={ay} y2={ay} stroke="var(--cv-1f6f78)" strokeWidth={2} strokeDasharray="5 4" />
      <text x={W - R} y={ay + 14} textAnchor="end" fontSize={12} fontWeight={600} fill="var(--cv-1f6f78)" stroke="var(--cv-fffdf9)" strokeWidth={3} paintOrder="stroke">Class average</text>
      <polyline points={Array.from({ length: n }, (_, i) => `${x(i + 1)},${y(i + 1)}`).join(' ')} fill="none" stroke="var(--cv-232463)" strokeWidth={2} />
      {Array.from({ length: n }, (_, i) => i + 1).map(k => k === r.rank ? null : <rect key={k} x={x(k) - 4.5} y={y(k) - 4.5} width={9} height={9} fill="var(--cv-8a7a68)" />)}
      <rect x={x(r.rank) - 7} y={y(r.rank) - 7} width={14} height={14} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={2} />
      <line x1={x(r.rank) + 10} y1={y(r.rank) - 6} x2={W - R - 150} y2={T + 4} stroke="var(--cv-e0642b)" strokeWidth={1} strokeDasharray="2 3" /><text x={W - R} y={T + 8} textAnchor="end" fontSize={13} fontWeight={700} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={4} paintOrder="stroke">You: {f(a.my_points, 2)} / {a.max_points}{pct === null ? '' : ` (${pct1(pct)})`}</text>
      {labels.map(k => <text key={k} x={x(k)} y={T + ph + 16} textAnchor="middle" fontSize={12} fill={k === r.rank ? 'var(--cv-e0642b)' : 'var(--cv-8a7a68)'} fontWeight={k === r.rank ? 700 : 400}>{k}</text>)}
      <text x={L + pw / 2} y={T + ph + 36} textAnchor="middle" fontSize={12} fill="var(--cv-8a7a68)">Student rank (1 = highest)</text>
      <text x={L + pw / 2} y={T + ph + 56} textAnchor="middle" fontSize={14} fontWeight={700} fill="var(--cv-2b2118)">{a.name}</text>
    </svg>
  )
}

// Overall standing: one navy square per graded student, highest on the RIGHT. Real heights (percent so far), anonymous. Only my square is orange and labeled.
export function CourseDots({ r, myPct, myPts, avgPts }: { r: CourseScores; myPct: number; myPts: string; avgPts: string }) {
  const W = 480, H = 270, L = 44, R = 20, T = 40, B = 56, pw = W - L - R, ph = H - T - B, n = r.n
  const x = (k: number) => L + 16 + (n - k) / Math.max(1, n - 1) * (pw - 32)
  const yv = (v: number) => T + 10 + (1 - v / 100) * (ph - 20)
  const y = (k: number) => yv(r.scores[k - 1])
  const ks = Array.from({ length: n }, (_, i) => i + 1)
  const ay = yv(r.mean)
  const step = n <= 20 ? 1 : n <= 40 ? 2 : 5
  const labels = ks.filter(k => k === 1 || k === n || k % step === 0)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`Overall rank ${r.rank} of ${n}`}>
      <line x1={L} x2={L} y1={T - 6} y2={T + ph} stroke="var(--cv-cfc2b1)" /><line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cfc2b1)" />
      <path d={`M${L - 4} ${T + 2} L${L} ${T - 6} L${L + 4} ${T + 2}`} fill="none" stroke="var(--cv-cfc2b1)" />
      <text x={6} y={T - 14} fontSize={12} fontWeight={700} fill="var(--cv-8a7a68)">Overall Score</text>
      <line x1={L} x2={W - R} y1={ay} y2={ay} stroke="var(--cv-1f6f78)" strokeWidth={2} strokeDasharray="5 4" />
      <text x={W - R} y={ay + 15} textAnchor="end" fontSize={12} fontWeight={600} fill="var(--cv-1f6f78)" stroke="var(--cv-fffdf9)" strokeWidth={3} paintOrder="stroke">Class average {pct1(r.mean)}{avgPts ? ` (${avgPts})` : ''}</text>
      <polyline points={ks.map(k => `${x(k)},${y(k)}`).join(' ')} fill="none" stroke="var(--cv-232463)" strokeWidth={2} />
      {ks.map(k => k === r.rank ? null : <rect key={k} x={x(k) - 4.5} y={y(k) - 4.5} width={9} height={9} fill="var(--cv-8a7a68)" />)}
      <rect x={x(r.rank) - 7} y={y(r.rank) - 7} width={14} height={14} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={2} />
      <line x1={x(r.rank) - 10} y1={y(r.rank) - 6} x2={L + 190} y2={T + 4} stroke="var(--cv-e0642b)" strokeWidth={1} strokeDasharray="2 3" />
      <text x={L + 12} y={T + 8} fontSize={13} fontWeight={700} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={4} paintOrder="stroke">You: {pct1(myPct)}{myPts ? ` (${myPts})` : ''}</text>
      {labels.map(k => <text key={k} x={x(k)} y={T + ph + 16} textAnchor="middle" fontSize={12} fill={k === r.rank ? 'var(--cv-e0642b)' : 'var(--cv-8a7a68)'} fontWeight={k === r.rank ? 700 : 400}>{k}</text>)}
      <text x={L + pw / 2} y={T + ph + 36} textAnchor="middle" fontSize={12} fill="var(--cv-8a7a68)">Student rank (1 = highest, on the right)</text>
    </svg>
  )
}

// Histogram of ONE item's class scores (percent of max, 10 bins) with a fitted normal curve and my own bin in orange. Counts only, anonymous.
export function ItemHist({ a, r }: { a: Assessment; r: ItemRank }) {
  const mx = a.max_points
  return <HistChart pct={r.scores.map(v => Math.min(100, v / mx * 100))} mine={a.my_points === null ? null : Math.min(100, a.my_points / mx * 100)} xLabel={`Score (% of ${mx} points)`} title={`${a.name}: class distribution`} />
}
export function HistChart({ pct, mine, xLabel, title, tall }: { pct: number[]; mine: number | null; xLabel: string; title: string; tall?: boolean }) {
  const uid = useId().replace(/:/g, '')
  const W = 440, H = tall ? 385 : 270, L = 40, R = 16, T = 30, B = 62, pw = W - L - R, ph = H - T - B
  const bins = Array.from({ length: 10 }, () => 0); pct.forEach(v => { bins[Math.min(9, Math.floor(v / 10))]++ })
  const n = pct.length, mean = pct.reduce((s, v) => s + v, 0) / n
  const sd = Math.sqrt(pct.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1))
  const myBin = mine === null ? -1 : Math.min(9, Math.floor(mine / 10))
  const pdf = (v: number) => sd > 0 ? Math.exp(-0.5 * ((v - mean) / sd) ** 2) / (sd * Math.sqrt(2 * Math.PI)) * n * 10 : 0
  const curve = Array.from({ length: 101 }, (_, i) => ({ v: i, c: pdf(i) }))
  const top = Math.max(2, ...bins, ...curve.map(p => p.c))
  const ymax = Math.ceil(top), x = (v: number) => L + v / 100 * pw, y = (c: number) => T + ph - c / ymax * ph
  const yt = Array.from({ length: ymax + 1 }, (_, i) => i).filter(i => ymax <= 6 || i % 2 === 0)
  return (
    <>
    <ChartData id={uid} caption={`${title || xLabel}: students in each ten percent band`} head={['Band', 'Students']} rows={bins.map((c, i) => [i === 9 ? '90% and up' : `${i * 10} to ${i * 10 + 10}%`, c])} />
    <svg viewBox={`0 0 ${W} ${H}`} className="chart itempoly" role="img" aria-label={title} aria-describedby={uid}>
      {yt.map(i => <g key={i}><line x1={L} x2={W - R} y1={y(i)} y2={y(i)} stroke="var(--cv-efe6d8)" /><text x={L - 6} y={y(i) + 4} textAnchor="end" fontSize={12} fill="var(--cv-8a7a68)">{i}</text></g>)}
      <text x={4} y={T - 14} fontSize={12} fontWeight={700} fill="var(--cv-8a7a68)">Students</text>
      {bins.map((c, i) => c === 0 ? null : <rect key={i} x={x(i * 10) + 1} y={y(c)} width={pw / 10 - 2} height={T + ph - y(c)} fill={i === myBin ? 'var(--cv-e0642b)' : 'var(--cv-232463)'} fillOpacity={i === myBin ? 0.9 : 0.75} />)}
      {sd > 0 && <polyline points={curve.map(p => `${x(p.v)},${y(p.c)}`).join(' ')} fill="none" stroke="var(--cv-1f6f78)" strokeWidth={2.5} />}
      {mine !== null && <g><line x1={x(mine)} x2={x(mine)} y1={T - 4} y2={T + ph} stroke="var(--cv-e0642b)" strokeWidth={2} strokeDasharray="4 3" /><text x={Math.min(Math.max(x(mine), L + 60), W - R - 60)} y={T - 10} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-e0642b)" stroke="var(--cv-fffdf9)" strokeWidth={4} paintOrder="stroke">You: {pct1(mine)}</text></g>}
      <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cfc2b1)" />
      {Array.from({ length: 11 }, (_, i) => i * 10).map(v => <text key={v} x={x(v)} y={T + ph + 15} textAnchor="middle" fontSize={12} fill="var(--cv-8a7a68)">{v}</text>)}
      <text x={L + pw / 2} y={T + ph + 32} textAnchor="middle" fontSize={12} fill="var(--cv-8a7a68)">{xLabel}</text>
      <text x={L + pw / 2} y={T + ph + 52} textAnchor="middle" fontSize={14} fontWeight={700} fill="var(--cv-2b2118)">{title}</text>
    </svg>
    </>
  )
}

// Course summary charts (teacher). Class level per assessment, and the spread of everyone's percent so far.
export function ClassTrend({ items, current }: { items: Assessment[]; current?: number }) {
  const uid = useId().replace(/:/g, '')
  const g = items.filter(a => a.graded_count > 0 && a.class_average_points !== null && a.max_points > 0)
  if (g.length === 0) return <p className="muted">No graded items yet.</p>
  const k = g.length, W = 400, L = 40, R = 18, T = 46, rot = k > 4, B = rot ? 92 : 56, H = 246 + (rot ? 30 : 0), pw = W - L - R, ph = H - T - B
  const HEAD = 28, FOOT = 10   // headroom so a value label always has room above its point
  const x = (i: number) => k === 1 ? L + pw / 2 : L + 20 + i * (pw - 40) / (k - 1)
  const y = (p: number) => T + HEAD + (ph - HEAD - FOOT) * (1 - Math.min(100, Math.max(0, p)) / 100)
  const v = g.map(a => (a.class_average_points as number) / a.max_points * 100)
  // Place every value label clear of the line, the markers and the other labels:
  // above the point first, then higher, then below, then beside it. Drop it if nothing fits.
  type Rect = { x: number; y: number; w: number; h: number }
  const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + d * 2, h: r.h + d * 2 })
  const segHit = (x1: number, y1: number, x2: number, y2: number, r: Rect) => {
    for (let s = 0; s <= 24; s++) { const px = x1 + (x2 - x1) * s / 24, py = y1 + (y2 - y1) * s / 24; if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return true }
    return false
  }
  const marks: Rect[] = v.map((p, i) => ({ x: x(i) - 7, y: y(p) - 7, w: 14, h: 14 }))
  const placed: Rect[] = []
  const labels: { i: number; cx: number; cy: number }[] = []
  v.forEach((p, i) => {
    const w = tw(pct1(p)) * 1.08 + 8, cx = x(i), cy = y(p), side = w / 2 + 10
    const cands: [number, number][] = [[0, -11], [0, -27], [0, 23], [0, 39], [-side, 4], [side, 4], [-side, -6], [side, -6]]
    const lo = L - 6, hi = W - R + 6 - w
    if (hi < lo) return
    for (const [dx, dy] of cands) {
      if (cy + dy - 11 < T - 6 || cy + dy + 2 > T + ph + 2) continue
      const rx = Math.min(Math.max(cx + dx - w / 2, lo), hi)   // keep the label inside the plot, even at the edges
      const r: Rect = { x: rx, y: cy + dy - 11, w, h: 13 }
      if (placed.some(q => hit(r, q)) || marks.some(q => hit(r, q))) continue
      let onLine = false
      for (let j = 0; j < k - 1; j++) if (segHit(x(j), y(v[j]), x(j + 1), y(v[j + 1]), grow(r, 2))) { onLine = true; break }
      if (onLine) continue
      placed.push(r); labels.push({ i, cx: rx + w / 2, cy: cy + dy }); break
    }
  })
  return (
    <>
    <ChartData id={uid} caption="Class average on each graded assessment" head={['Assessment', 'Class average']} rows={g.map((a, i) => [a.name, pct1(v[i])])} />
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Class average on each graded assessment" aria-describedby={uid}>
      {[0, 25, 50, 75, 100].map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--cv-e4d9b4)" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--cv-6b6240)">{t}</text></g>)}
      <text x={4} y={T - 32} fontSize={12} fontWeight={700} fill="var(--cv-4b5a22)">Class average (%)</text>
      {/* the item this page is about gets a guide down the plot, a bigger marker and a bolder label,
          so it reads at a glance on a phone as well as on a wide screen */}
      {g.map((a, i) => a.id === current ? <line key={'cur' + a.id} x1={x(i)} x2={x(i)} y1={T + HEAD - 12} y2={T + ph} stroke="var(--cv-e0642b)" strokeWidth={1.5} strokeDasharray="4 4" /> : null)}
      <polyline points={v.map((p, i) => `${x(i)},${y(p)}`).join(' ')} fill="none" stroke="var(--cv-4b5a22)" strokeWidth={3} />
      {v.map((p, i) => g[i].id === current
        ? <circle key={i} cx={x(i)} cy={y(p)} r={8} fill="var(--cv-e0642b)" stroke="var(--card)" strokeWidth={2.5} />
        : <circle key={i} cx={x(i)} cy={y(p)} r={5} fill="var(--cv-8b1e3f)" />)}
      {labels.map(l => <text key={l.i} x={l.cx} y={l.cy} textAnchor="middle" fontSize={g[l.i].id === current ? 13 : 12} fontWeight={800} fill={g[l.i].id === current ? 'var(--cv-e0642b)' : 'var(--cv-8b1e3f)'} stroke="var(--card)" strokeWidth={3} paintOrder="stroke">{pct1(v[l.i])}</text>)}
      {g.map((a, i) => <text key={a.id} x={x(i)} y={T + ph + 16} fontSize={12} fontWeight={a.id === current ? 800 : 400} fill={a.id === current ? 'var(--cv-e0642b)' : 'var(--cv-4b4630)'} textAnchor={rot ? 'end' : 'middle'} transform={rot ? `rotate(-35 ${x(i)} ${T + ph + 16})` : undefined}>{a.name}</text>)}
    </svg>
    </>
  )
}
export function BoxPlot({ pct, q1, med, q3, max = 100, fmt = pct1 }: { pct: number[]; q1: number; med: number; q3: number; max?: number; fmt?: (v: number) => string }) {
  if (pct.length === 0) return <p className="muted">No scores yet.</p>
  const W = 460, L = 24, R = 24, T = 48, H = 212, pw = W - L - R
  const x = (v: number) => L + (max > 0 ? Math.min(max, Math.max(0, v)) / max : 0) * pw
  const mid = T + 44
  const mn = Math.min(...pct), mx = Math.max(...pct), mean = pct.reduce((s, v) => s + v, 0) / pct.length
  const tight = x(q3) - x(q1) < 96 // Q1 and Q3 sit too close to label under the box
  // every student's own mark, nudged up and down so equal scores read as a cluster rather than one
  // heavy mark; past sixty marks it is a smear, so the box stands alone
  const dots = pct.length <= 60
  const jit = (i: number) => ((i * 37) % 11 - 5) * 2.4
  const lab = (v: number, dy: number, t: string, anchor: 'start' | 'middle' | 'end' = 'middle', dx = 0) => <text x={x(v) + dx} y={mid + dy} textAnchor={anchor} fontSize={12} fontWeight={700} fill="var(--cv-2b2f12)">{t}</text>
  const legend = (dx: number, t: string) => <text x={L + dx} y={16} fontSize={11.5} fill="var(--cv-6b6240)">{t}</text>
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`Box plot: lowest ${fmt(mn)}, lower quartile ${fmt(q1)}, median ${fmt(med)}, upper quartile ${fmt(q3)}, highest ${fmt(mx)}, average ${fmt(mean)}`}>
      <g>
        <line x1={L} x2={L + 16} y1={11} y2={11} stroke="var(--cv-4b5a22)" strokeWidth={5} strokeLinecap="round" />{legend(22, 'median')}
        <path d={`M${L + 100},4 l6,7 l-6,7 l-6,-7 z`} fill="var(--cv-fffdf5)" stroke="var(--cv-e0642b)" strokeWidth={2} strokeLinejoin="round" />{legend(112, 'mean')}
        <rect x={L + 152} y={5} width={16} height={12} rx={3} fill="var(--cv-cbc450)" stroke="var(--cv-4b5a22)" strokeWidth={2} />{legend(174, 'middle half')}
        <line x1={L + 252} x2={L + 272} y1={11} y2={11} stroke="var(--cv-8a7a68)" strokeWidth={2} strokeDasharray="5 3" />{legend(278, 'lowest to highest')}
      </g>
      {/* the band holds the middle half of the class; the whiskers are thin and dashed so they never
          read as part of it, and the median is the one heavy mark on the chart */}
      <rect x={x(q1)} y={mid - 30} width={Math.max(3, x(q3) - x(q1))} height={60} rx={5} fill="var(--cv-cbc450)" stroke="var(--cv-4b5a22)" strokeWidth={2.5} />
      <line x1={x(mn)} x2={x(q1)} y1={mid} y2={mid} stroke="var(--cv-8a7a68)" strokeWidth={2} strokeDasharray="5 3" />
      <line x1={x(q3)} x2={x(mx)} y1={mid} y2={mid} stroke="var(--cv-8a7a68)" strokeWidth={2} strokeDasharray="5 3" />
      <line x1={x(mn)} x2={x(mn)} y1={mid - 12} y2={mid + 12} stroke="var(--cv-8a7a68)" strokeWidth={2.5} />
      <line x1={x(mx)} x2={x(mx)} y1={mid - 12} y2={mid + 12} stroke="var(--cv-8a7a68)" strokeWidth={2.5} />
      {dots && pct.map((v, i) => <circle key={i} cx={x(v)} cy={mid + jit(i)} r={3.1} fill="var(--cv-4b5a22)" fillOpacity={0.5} />)}
      <line x1={x(med)} x2={x(med)} y1={mid - 34} y2={mid + 34} stroke="var(--cv-4b5a22)" strokeWidth={5} strokeLinecap="round" />
      <path d={`M${x(mean)},${mid - 9} l9,9 l-9,9 l-9,-9 z`} fill="var(--cv-fffdf5)" stroke="var(--cv-e0642b)" strokeWidth={2.5} strokeLinejoin="round" />
      {lab(mn, -40, fmt(mn))}{lab(mx, Math.abs(x(mx) - x(mn)) < 70 ? -58 : -40, fmt(mx))}
      {tight
        ? <>{lab(q1, 52, 'Q1 ' + fmt(q1), 'end', Math.max(76, x(q1) - 6) - x(q1))}{lab(q3, 52, 'Q3 ' + fmt(q3), 'start', Math.min(W - 76, x(q3) + 6) - x(q3))}</>
        : <>{lab(q1, 52, 'Q1 ' + fmt(q1))}{lab(q3, 52, 'Q3 ' + fmt(q3))}</>}
      {lab(med, 72, 'Median ' + fmt(med))}
      <line x1={L} x2={W - R} y1={H - 30} y2={H - 30} stroke="var(--cv-cdbf8a)" />
      {axisTicks(max).map(t => <text key={t} x={x(t)} y={H - 10} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">{t}</text>)}
    </svg>
  )
}

// The class on one item as a plain histogram in the item's own points: the same ten-bin histogram the
// student page draws, with the counts on the bars. The density curve sits on top of it once there are
// ten students, and is left out below that: over eight marks a curve is the bandwidth drawn, not the
// class. The four quartile values sit under the axis so they stay readable without being drawn on it.
export function HistDensity({ pts, q1, med, q3, max, fmt }: { pts: number[]; q1: number; med: number; q3: number; max: number; fmt: (v: number) => string }) {
  const n = pts.length
  if (n === 0) return <p className="muted">No scores yet.</p>
  const W = 460, H = 250, L = 36, R = 16, T = 30, B = 62
  const pw = W - L - R, ph = H - T - B
  const x = (v: number) => L + (max > 0 ? Math.min(max, Math.max(0, v)) / max : 0) * pw
  const nb = 10, bw = max > 0 ? max / nb : 1
  const bins = new Array(nb).fill(0) as number[]
  pts.forEach(v => bins[Math.min(nb - 1, Math.max(0, Math.floor(v / bw)))]++)
  const ymax = Math.max(1, ...bins)
  const y = (c: number) => T + ph - (c / ymax) * ph
  const mean = pts.reduce((s, v) => s + v, 0) / n
  const sd = Math.sqrt(pts.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1))
  const h = sd > 0 ? 1.06 * sd * Math.pow(n, -0.2) : bw // Silverman's rule
  const dens = (v: number) => (1 / (n * h * Math.sqrt(2 * Math.PI))) * pts.reduce((t, p) => t + Math.exp(-0.5 * ((v - p) / h) ** 2), 0)
  const curve = sd > 0 ? Array.from({ length: 121 }, (_, i) => { const v = i / 120 * max; return `${x(v)},${y(dens(v) * n * bw)}` }).join(' ') : ''
  const showCurve = n >= 10
  const mx = Math.max(...pts)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={`Histogram of ${n} scores on the item's points scale`}>
      {[0, Math.ceil(ymax / 2), ymax].filter((v, i, a) => a.indexOf(v) === i).map(c => <g key={c}>
        <line x1={L} x2={W - R} y1={y(c)} y2={y(c)} stroke="var(--cv-e4d9b4)" />
        <text x={L - 6} y={y(c) + 4} textAnchor="end" fontSize={11} fill="var(--cv-6b6240)">{c}</text>
      </g>)}
      {bins.map((c, i) => c === 0 ? null : <g key={i}>
        <rect x={x(i * bw) + 1} y={y(c)} width={Math.max(2, x((i + 1) * bw) - x(i * bw) - 2)} height={T + ph - y(c)} rx={2} fill="var(--cv-cbc450)" stroke="var(--cv-4b5a22)" strokeWidth={1.5} />
        <text x={x((i + 0.5) * bw)} y={y(c) - 5} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--cv-2b2f12)">{c}</text>
      </g>)}
      {curve && showCurve && <polyline points={curve} fill="none" stroke="var(--cv-e0642b)" strokeWidth={2.5} strokeLinejoin="round" />}
      <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cdbf8a)" />
      {axisTicks(max).map(t => <text key={t} x={x(t)} y={T + ph + 16} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">{t}</text>)}
      <text x={L + pw / 2} y={T + ph + 34} textAnchor="middle" fontSize={11} fill="var(--cv-6b6240)">Score on this item (pts)</text>
      <text x={L + pw / 2} y={H - 6} textAnchor="middle" fontSize={11.5} fill="var(--cv-6b6240)">
        {'Q1 ' + fmt(q1) + '  ·  Q2 ' + fmt(med) + '  ·  Q3 ' + fmt(q3) + '  ·  Q4 ' + fmt(mx) + ' pts'}
      </text>
    </svg>
  )
}

export function DistChart({ pct, title, xLabel, mean, median, curve }: { pct: number[]; title: string; xLabel: string; mean?: number; median?: number; curve?: boolean }) {
  const uid = useId().replace(/:/g, '')
  const W = 440, H = title ? 270 : 230, L = 40, R = 16, T = 24, B = title ? 62 : 44, pw = W - L - R, ph = H - T - B
  const bins = Array.from({ length: 10 }, () => 0); pct.forEach(v => { bins[Math.min(9, Math.max(0, Math.floor(v / 10)))]++ })
  const n = pct.length, mu = pct.reduce((s, v) => s + v, 0) / Math.max(1, n); const sd = Math.sqrt(pct.reduce((s, v) => s + (v - mu) ** 2, 0) / Math.max(1, n - 1))
  const cv = Array.from({ length: 101 }, (_, i) => ({ v: i, c: sd > 0 ? Math.exp(-0.5 * ((i - mu) / sd) ** 2) / (sd * Math.sqrt(2 * Math.PI)) * n * 10 : 0 }))
  const ymax = Math.max(2, Math.ceil(Math.max(...bins, ...(curve ? cv.map(p => p.c) : [0])))), x = (v: number) => L + v / 100 * pw, y = (c: number) => T + ph - c / ymax * ph
  const yt = Array.from({ length: ymax + 1 }, (_, i) => i).filter(i => ymax <= 6 || i % 2 === 0)
  return (
    <>
    <ChartData id={uid} caption={`${title || xLabel}: students in each ten percent band`} head={['Band', 'Students']} rows={bins.map((c, i) => [i === 9 ? '90% and up' : `${i * 10} to ${i * 10 + 10}%`, c])} />
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={title || xLabel} aria-describedby={uid}>
      {yt.map(i => <g key={i}><line x1={L} x2={W - R} y1={y(i)} y2={y(i)} stroke="var(--cv-e4d9b4)" /><text x={L - 6} y={y(i) + 4} textAnchor="end" fontSize={12} fill="var(--cv-6b6240)">{i}</text></g>)}
      <text x={4} y={T - 10} fontSize={12} fontWeight={700} fill="var(--cv-4b5a22)">Students</text>
      {bins.map((c, i) => c === 0 ? null : <g key={i}><rect x={x(i * 10) + 1} y={y(c)} width={pw / 10 - 2} height={T + ph - y(c)} fill="var(--cv-4b5a22)" fillOpacity={0.8} /><text x={x(i * 10) + pw / 20} y={y(c) - 4} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-2b2f12)">{c}</text></g>)}
      {curve && sd > 0 && <polyline points={cv.map(p => `${x(p.v)},${y(p.c)}`).join(' ')} fill="none" stroke="var(--cv-curve)" strokeWidth={2.5} />}
      {mean !== undefined && <line x1={x(mean)} x2={x(mean)} y1={T - 4} y2={T + ph} stroke="var(--cv-8b1e3f)" strokeWidth={2.5} strokeDasharray="5 3" />}
      {median !== undefined && <line x1={x(median)} x2={x(median)} y1={T - 4} y2={T + ph} stroke="var(--cv-1f7a3a)" strokeWidth={2.5} strokeDasharray="2 3" />}
      <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cdbf8a)" />
      {Array.from({ length: 11 }, (_, i) => i * 10).map(v => <text key={v} x={x(v)} y={T + ph + 15} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">{v}</text>)}
      <text x={L + pw / 2} y={T + ph + 31} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">{xLabel}</text>
      {title && <text x={L + pw / 2} y={T + ph + 52} textAnchor="middle" fontSize={14} fontWeight={700} fill="var(--cv-2b2118)">{title}</text>}
    </svg>
    </>
  )
}

export function Donut({ parts, center, sub, label }: { parts: { v: number; c: string; name: string; tip?: string }[]; center: string; sub?: string; label: string }) {
  const tot = parts.reduce((s, p) => s + p.v, 0); const R = 52, C = 2 * Math.PI * R; let off = 0
  return <div className="donutbox"><svg viewBox="0 0 140 140" role="img" aria-label={label}>
    <circle cx="70" cy="70" r={R} fill="none" stroke="var(--cv-e9e0b8)" strokeWidth="16" />
    {tot > 0 && parts.filter(p => p.v > 0).map((p, i) => { const len = C * p.v / tot; const el = <circle key={i} cx="70" cy="70" r={R} fill="none" stroke={p.c} strokeWidth="16" strokeDasharray={`${Math.max(len - (parts.filter(q => q.v > 0).length > 1 ? 2 : 0), 0.5)} ${C}`} strokeDashoffset={-off} transform="rotate(-90 70 70)"><title>{p.name + (p.tip ? '\n' + p.tip : '')}</title></circle>; off += len; return el })}
    <text x="70" y={sub ? 70 : 76} textAnchor="middle" fontSize="26" fontWeight="700" fill="var(--cv-8b1e3f)">{center}</text>
    {sub && <text x="70" y="88" textAnchor="middle" fontSize="9" fill="var(--cv-6b6a44)">{sub}</text>}
  </svg>
  <ul className="dlegend">{parts.map(p => <li key={p.name} title={p.name + (p.tip ? '\n' + p.tip : '')}><i style={{ background: p.c }} />{p.name}<b>{p.v}{tot > 0 ? ` (${pct1(100 * p.v / tot)})` : ''}</b></li>)}</ul></div>
}

export function SegRing({ pct, label, tip }: { pct: number; label: string; tip?: string }) {
  const col = pct < 35 ? ['var(--sr1)', 'var(--sr2)'] : pct <= 65 ? ['var(--sr3)', 'var(--sr4)'] : ['var(--sr5)', 'var(--sr6)']
  const N = 20, on = Math.round(pct * N / 100), seg = (i: number) => {
    const a0 = (i / N) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / N) * 2 * Math.PI - Math.PI / 2 - 0.06
    const arc = (r0: number, r1: number) => { const p = (r: number, a: number) => `${(70 + r * Math.cos(a)).toFixed(2)} ${(70 + r * Math.sin(a)).toFixed(2)}`; return `M${p(r1, a0)} A${r1} ${r1} 0 0 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 0 ${p(r0, a0)} Z` }
    const f = i < on
    return <g key={i} className={f ? 'sweep' : undefined} style={f ? ({ '--i': i } as React.CSSProperties) : undefined}><path d={arc(55, 68)} fill={f ? col[0] : 'var(--cv-e6dfc4)'} /><path d={arc(46, 54)} fill={f ? col[1] : 'var(--cv-d3cba8)'} /></g>
  }
  // The centre number has to sit inside the ring's hole (radius 46 of 140) at every value, and
  // "100.0%" is the widest: size the digits from their length instead of a fixed 28.
  const num = pct1(pct), fs = Math.min(28, Math.floor(42.3 / Math.sqrt(0.1218 * num.length * num.length + 0.3457)))
  return <svg viewBox="0 0 140 140" role="img" aria-label={label} className="segring">{Array.from({ length: N }, (_, i) => seg(i))}<title>{pct1(pct) + ' of the course' + (tip ? '\n' + tip : '')}</title><text x="70" y={70 + 0.36 * fs} textAnchor="middle" fontSize={fs} fontWeight="800" fill="var(--cv-33400f)">{num}</text></svg>
}

export function SegQuart({ parts, center, label, hl }: { parts: { v: number; c: string; d: string; name: string; tip?: string }[]; center: string; label: string; hl?: number }) {
  const N = 20, tot = parts.reduce((s, p) => s + p.v, 0)
  const raw = parts.map(p => tot > 0 ? p.v * N / tot : 0); const cnt = raw.map(Math.floor)
  let left = N - cnt.reduce((a, b) => a + b, 0)
  raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f).forEach(x => { if (left > 0 && parts[x.i].v > 0) { cnt[x.i]++; left-- } })
  const own: number[] = []; cnt.forEach((c, i) => { for (let k = 0; k < c; k++) own.push(i) })
  const arc = (r0: number, r1: number, a0: number, a1: number) => { const p = (r: number, a: number) => `${(70 + r * Math.cos(a)).toFixed(2)} ${(70 + r * Math.sin(a)).toFixed(2)}`; return `M${p(r1, a0)} A${r1} ${r1} 0 0 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 0 ${p(r0, a0)} Z` }
  return <svg viewBox="0 0 140 140" role="img" aria-label={label} className="segring">{Array.from({ length: N }, (_, i) => {
    const a0 = (i / N) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / N) * 2 * Math.PI - Math.PI / 2 - 0.06; const pi = own[i]; const p = parts[pi]
    const on = hl === undefined || hl < 0 || pi === hl, am = (a0 + a1) / 2, tr = hl !== undefined && hl >= 0 && pi === hl ? `translate(${(4 * Math.cos(am)).toFixed(2)} ${(4 * Math.sin(am)).toFixed(2)})` : undefined
    return p ? <g key={i} opacity={on ? 1 : 0.8} transform={tr} stroke={tr ? 'var(--cv-33400f)' : undefined} strokeWidth={tr ? 1.4 : undefined}><g className="sweep" style={{ '--i': i } as React.CSSProperties}><path d={arc(55, 68, a0, a1)} fill={p.c} /><path d={arc(46, 54, a0, a1)} fill={p.d} /><title>{`${p.name}: ${p.v} (${pct1(100 * p.v / tot)})` + (p.tip ? '\n' + p.tip : '')}</title></g></g> : <g key={i}><path d={arc(55, 68, a0, a1)} fill="var(--cv-e6dfc4)" /><path d={arc(46, 54, a0, a1)} fill="var(--cv-d3cba8)" /></g>
  })}<text x="70" y="76" textAnchor="middle" fontSize="28" fontWeight="800" fill="var(--cv-33400f)">{center}</text></svg>
}

// The two charts on an item page, drawn in the same language as the class-average trend above:
// gridlines, a bold label carrying the unit at the top left, one line through the points, a marker on
// each point, and the value written beside it.
type Pt = { x: number; y: number; t: string }

// Put a value label on every point it fits on: above the marker first, then below it, and drop it
// rather than let two labels collide or a label cover a marker.
function valueLabels(pts: Pt[], lo: number, hi: number, top: number, bottom: number) {
  const hit = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const placed: { x: number; y: number; w: number; h: number }[] = []
  const out: Pt[] = []
  for (const p of pts) {
    const w = tw(p.t) * 1.06 + 6
    for (const dy of [-11, 23]) {
      const r = { x: Math.min(Math.max(p.x - w / 2, lo), Math.max(lo, hi - w)), y: p.y + dy - 11, w, h: 13 }
      if (r.y < top || r.y + r.h > bottom) continue
      if (placed.some(q => hit(r, q))) continue
      placed.push(r); out.push({ x: r.x + r.w / 2, y: p.y + dy, t: p.t }); break
    }
  }
  return out
}

// Ticks that fit the axis: a round step giving about five of them, plus the end of the scale when
// the item's maximum is not already on the grid. A 20-point item gets 0, 5, 10, 15, 20 and a
// 90-point one gets 0, 20, 40, 60, 80, 90.
export function axisTicks(max: number): number[] {
  if (!(max > 0)) return [0]
  // a step that lands exactly on the item's maximum, giving two to six intervals, so 20 gets 5s and
  // 90 gets 30s instead of a crowded grid with a lone extra tick at the end
  const cands: number[] = []
  for (const pow of [0.01, 0.1, 1, 10, 100, 1000]) for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 10]) cands.push(Math.round(m * pow * 1000) / 1000)
  cands.sort((a, b) => a - b)
  const exact = cands.find(s => {
    const n = max / s
    return s > 0 && n >= 2 - 1e-9 && n <= 6 + 1e-9 && Math.abs(n - Math.round(n)) < 1e-9
  })
  const out: number[] = []
  if (exact) { for (let v = 0; v <= max + 1e-9; v += exact) out.push(Math.round(v * 1000) / 1000); return out }
  const raw = max / 5
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(x => x >= raw - 1e-9) ?? 10 * pow
  for (let v = 0; v <= max + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000)
  if (Math.abs(out[out.length - 1] - max) > 1e-9) out.push(max)
  return out
}

// How many students got each score. Only scores someone actually got are plotted and joined, so a
// score nobody reached leaves the line running across it instead of dipping to a zero count.
export function ItemSpread({ pts, max }: { pts: number[]; max: number }) {
  const W = 440, H = 250, L = 42, R = 18, T = 46, B = 60, HEAD = 26, FOOT = 10
  const pw = W - L - R, ph = H - T - B
  const counts = new Map<number, number>()
  for (const p of pts) { const k = Math.round(Math.min(max, Math.max(0, p)) * 100) / 100; counts.set(k, (counts.get(k) ?? 0) + 1) }
  const points = [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([v, c]) => ({ v, c }))
  const ymax = Math.max(2, ...points.map(p => p.c))
  const x = (v: number) => L + (max > 0 ? Math.min(max, Math.max(0, v)) / max : 0) * pw
  const y = (c: number) => T + HEAD + (ph - HEAD - FOOT) * (1 - c / ymax)
  const marks: Pt[] = points.map(p => ({ x: x(p.v), y: y(p.c), t: String(p.c) }))
  const labels = valueLabels(marks, L - 6, W - R + 6, T - 4, T + ph + 2)
  const yt = Array.from({ length: ymax + 1 }, (_, i) => i).filter(i => ymax <= 6 || i % 2 === 0)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="How many students got each score on this item">
      {yt.map(i => <g key={i}><line x1={L} x2={W - R} y1={y(i)} y2={y(i)} stroke="var(--cv-e4d9b4)" /><text x={L - 6} y={y(i) + 4} textAnchor="end" fontSize={12} fill="var(--cv-6b6240)">{i}</text></g>)}
      <text x={4} y={T - 32} fontSize={12} fontWeight={700} fill="var(--cv-4b5a22)">Students per score (pts)</text>
      {marks.length > 1 && <polyline points={marks.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--cv-4b5a22)" strokeWidth={3} />}
      {marks.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={5} fill="var(--cv-8b1e3f)" />)}
      {labels.map((l, i) => <text key={i} x={l.x} y={l.y} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-8b1e3f)" stroke="var(--card)" strokeWidth={3} paintOrder="stroke">{l.t}</text>)}
      <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cdbf8a)" />
      {axisTicks(max).map(v => <text key={v} x={x(v)} y={T + ph + 15} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">{v}</text>)}
      <text x={L + pw / 2} y={T + ph + 33} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">Score on this item</text>
    </svg>
  )
}

// Each student's position on the item: rank on one axis, score on the other. Tied scores share a
// rank, the same rule the rest of the app ranks by: a rank is one more than the number of students
// strictly above that score, so two on 70% are both 3rd and the next is 5th.
export function ItemRanks({ pts, max }: { pts: number[]; max: number }) {
  const W = 440, H = 250, L = 42, R = 18, T = 46, B = 60, HEAD = 26, FOOT = 10
  const pw = W - L - R, ph = H - T - B
  const sorted = pts.map(p => Math.min(max, Math.max(0, p))).sort((a, b) => b - a)
  const groups: { rank: number; pct: number; n: number }[] = []
  sorted.forEach((p, i) => {
    const last = groups[groups.length - 1]
    if (last && Math.abs(last.pct - p) < 1e-9) last.n++
    else groups.push({ rank: i + 1, pct: p, n: 1 })
  })
  const n = sorted.length
  const x = (r: number) => n <= 1 ? L + pw / 2 : L + 24 + (r - 1) * (pw - 48) / (n - 1)
  const y = (p: number) => T + HEAD + (ph - HEAD - FOOT) * (1 - (max > 0 ? p / max : 0))
  const marks: Pt[] = groups.map(g => ({ x: x(g.rank), y: y(g.pct), t: String(Math.round(g.pct * 100) / 100) }))
  const labels = valueLabels(marks, L - 6, W - R + 6, T - 4, T + ph + 2)
  const ticks = groups.length <= 10 ? groups.map(g => g.rank) : [1, ...Array.from({ length: 4 }, (_, i) => Math.round((i + 1) * (n - 1) / 4)), n]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Score by rank on this item">
      {axisTicks(max).map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--cv-e4d9b4)" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--cv-6b6240)">{t}</text></g>)}
      <text x={4} y={T - 32} fontSize={12} fontWeight={700} fill="var(--cv-4b5a22)">Score by rank (pts)</text>
      {marks.length > 1 && <polyline points={marks.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--cv-4b5a22)" strokeWidth={3} />}
      {groups.map((g, i) => <circle key={i} cx={x(g.rank)} cy={y(g.pct)} r={5} fill="var(--cv-8b1e3f)"><title>{`Rank ${g.rank} of ${n}: ${Math.round(g.pct * 100) / 100} of ${max} pts (${pct1(max > 0 ? 100 * g.pct / max : 0)})` + (g.n > 1 ? ` (${g.n} students tied)` : '')}</title></circle>)}
      {labels.map((l, i) => <text key={i} x={l.x} y={l.y} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--cv-8b1e3f)" stroke="var(--card)" strokeWidth={3} paintOrder="stroke">{l.t}</text>)}
      <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="var(--cv-cdbf8a)" />
      {ticks.map(r => <text key={r} x={x(r)} y={T + ph + 15} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">{r}</text>)}
      <text x={L + pw / 2} y={T + ph + 33} textAnchor="middle" fontSize={12} fill="var(--cv-6b6240)">Rank</text>
    </svg>
  )
}
