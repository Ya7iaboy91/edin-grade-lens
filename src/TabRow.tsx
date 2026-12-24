// One tab row for the whole app. Every profile renders its tabs from here, so a new row anywhere
// gets the same shape without being written again: text and a small icon, a single thin bar under
// the active tab that slides to the next one, and the keyboard behaviour a tablist owes.
import { useEffect, useRef } from 'react'
import { TabIcon } from './tabicons'
import { reduced } from './motion'

export type TabItem = { key: string; label: string; badge?: React.ReactNode }

function place(row: HTMLElement | null) {
  if (!row) return
  const ind = row.querySelector<HTMLElement>(':scope > .tabind')
  if (!ind) return
  const on = row.querySelector<HTMLElement>('button.on')
  if (!on) { ind.style.opacity = '0'; return }
  ind.style.opacity = '1'
  ind.style.transition = reduced() ? 'none' : 'transform 220ms cubic-bezier(.22,.75,.2,1), width 220ms cubic-bezier(.22,.75,.2,1)'
  // the bar belongs to the label, not to the icon beside it: measure the label's own box
  const lbl = on.querySelector<HTMLElement>('.tablbl') ?? on
  const rr = row.getBoundingClientRect(), lr = lbl.getBoundingClientRect()
  ind.style.top = (lr.bottom - rr.top + row.scrollTop - 2) + 'px'
  ind.style.transform = `translate3d(${(lr.left - rr.left + row.scrollLeft).toFixed(2)}px,0,0)`
  ind.style.width = lr.width + 'px'
}

export function TabRow({ items, active, onPick, label, className }: {
  items: TabItem[]
  active: string
  onPick: (key: string) => void
  label?: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  // the bar follows the active tab, a resize, and anything that changes the row's width
  useEffect(() => { place(ref.current) })
  useEffect(() => {
    const row = ref.current
    if (!row) return
    const ro = new ResizeObserver(() => place(row))
    ro.observe(row)
    const onResize = () => place(row)
    addEventListener('resize', onResize)
    return () => { ro.disconnect(); removeEventListener('resize', onResize) }
  }, [])
  // ArrowLeft / ArrowRight walk the tabs and pick one, which is what a tablist is expected to do.
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const at = items.findIndex(t => t.key === active)
    if (at === -1) return
    e.preventDefault()
    const next = e.key === 'ArrowRight' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
    onPick(items[next].key)
    requestAnimationFrame(() => {
      const btns = ref.current ? Array.from(ref.current.querySelectorAll<HTMLElement>('button')) : []
      btns[next]?.focus()
    })
  }
  return <div className={'ovtabs has-ind' + (className ? ' ' + className : '')} role="tablist" aria-label={label} ref={ref} onKeyDown={onKey}>
    <span className="tabind" aria-hidden="true" />
    {items.map(t => <button key={t.key} role="tab" aria-selected={active === t.key} className={active === t.key ? 'on' : ''} onClick={() => onPick(t.key)}>
      <TabIcon label={t.label} /><span className="tablbl">{t.label}</span>{t.badge}
    </button>)}
  </div>
}
