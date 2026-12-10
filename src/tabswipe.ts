// Swipe sideways between course tabs. The panel follows the finger a little and
// the tab indicator slides in step, so the gesture and the folder tab move
// together; releasing past the threshold commits to the next or previous tab.
//
// Two things always win over the tab gesture: a vertical drag (the page
// scrolls), and a sideways drag that starts inside something that scrolls
// sideways itself, such as the grades table. Touch only, never a mouse.
//
// It listens to touch events rather than pointer events on purpose: the first
// sideways move calls preventDefault, so the browser never turns the drag into
// a page scroll and never cancels the gesture half way through.

import { useRef, useEffect } from 'react'
import { Spring, reduced, slideIndicator } from './spring'

const LOCK = 8          // travel before the direction is decided
const COMMIT = 0.2      // fraction of the panel width that commits the swipe
const PARALLAX = 0.32   // how far the panel follows the finger

type Geom = { box: HTMLElement; ind: HTMLElement }

export type TabSwipeOpts = {
  surface: () => HTMLElement | null
  index: () => number
  count: () => number
  onChange: (i: number) => void
  indicator?: () => Geom | null
}

const scrollsSideways = (start: Element | null, surface: HTMLElement) => {
  for (let n = start as HTMLElement | null; n && n !== surface; n = n.parentElement) {
    const ox = getComputedStyle(n).overflowX
    if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 2) return true
  }
  return false
}

const tabPos = (g: Geom, i: number) => {
  const b = g.box.querySelectorAll('button')[i] as HTMLElement | undefined
  return b ? { x: b.offsetLeft, w: b.offsetWidth } : null
}

export function useTabSwipe(opts: TabSwipeOpts) {
  const live = useRef(opts); live.current = opts
  const spring = useRef<Spring | null>(null)

  useEffect(() => {
    let active = false
    let sx = 0, sy = 0, dx = 0, dir = 0
    let lock: 'none' | 'h' | 'v' = 'none'
    let el: HTMLElement | null = null

    const stopSpring = () => { spring.current?.stop(); spring.current = null }

    const release = () => {
      active = false; lock = 'none'; dx = 0; dir = 0
      if (el) el.style.willChange = ''
      el = null
    }

    const glide = (p: HTMLElement, to: number) => {
      if (reduced()) { p.style.transform = ''; return }
      const m = getComputedStyle(p).transform.match(/matrix(?:3d)?\(([^)]+)\)/)
      const v = m ? m[1].split(',').map(Number) : []
      const from = !v.length ? 0 : v.length >= 16 ? v[12] || 0 : v[4] || 0
      if (Math.abs(from - to) < 0.5) { p.style.transform = ''; return }
      stopSpring()
      const s = new Spring(from, {
        response: 0.32, damping: 0.9, restDelta: 0.4,
        onFrame: n => { p.style.transform = `translate3d(${n.toFixed(1)}px,0,0)` },
        onRest: () => { p.style.transform = '' }
      })
      spring.current = s
      s.set(to)
    }

    const home = () => {
      const g = live.current.indicator?.()
      if (g) slideIndicator(g.box, g.ind, true)
    }

    const start = (e: TouchEvent) => {
      if (active || e.touches.length !== 1) return
      const p = live.current.surface()
      const t = e.touches[0]
      if (!p || !p.contains(e.target as Node)) return
      if (live.current.count() < 2) return
      if (scrollsSideways(e.target as Element, p)) return
      stopSpring()
      el = p; active = true; sx = t.clientX; sy = t.clientY
      dx = 0; dir = 0; lock = 'none'
    }

    const move = (e: TouchEvent) => {
      if (!active || !el || e.touches.length !== 1) return
      const t = e.touches[0]
      const mx = t.clientX - sx, my = t.clientY - sy
      if (lock === 'none') {
        if (Math.abs(mx) < LOCK && Math.abs(my) < LOCK) return
        // the page scrolls up and down: a vertical drag is not ours
        if (Math.abs(my) >= Math.abs(mx)) { release(); return }
        const i = live.current.index(), d = mx < 0 ? 1 : -1
        if (i + d < 0 || i + d >= live.current.count()) { release(); return }
        lock = 'h'; dir = d
        el.style.willChange = 'transform'
        try { window.getSelection()?.removeAllRanges() } catch { /* ignore */ }
      }
      if (lock !== 'h') return
      if (e.cancelable) e.preventDefault()
      dx = mx
      const w = el.offsetWidth || window.innerWidth
      const pr = Math.min(1, Math.abs(dx) / (w * 0.6))
      el.style.transform = `translate3d(${(dx * PARALLAX).toFixed(1)}px,0,0)`
      const g = live.current.indicator?.()
      const i = live.current.index()
      const a = g && tabPos(g, i), b = g && tabPos(g, i + dir)
      if (g && a && b) {
        g.ind.style.transform = `translate3d(${(a.x + (b.x - a.x) * pr).toFixed(2)}px,0,0)`
        g.ind.style.width = (a.w + (b.w - a.w) * pr).toFixed(2) + 'px'
      }
    }

    const end = () => {
      const p = el, horizontal = lock === 'h', travel = dx, d = dir
      const i = live.current.index()
      release()
      if (!p || !horizontal) return
      const w = p.offsetWidth || window.innerWidth
      glide(p, 0)
      if (Math.abs(travel) > w * COMMIT) live.current.onChange(i + d)
      else home()
    }

    const cancel = () => {
      const p = el, horizontal = lock === 'h'
      release()
      if (p && horizontal) { glide(p, 0); home() }
    }

    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchmove', move, { passive: false })
    document.addEventListener('touchend', end, { passive: true })
    document.addEventListener('touchcancel', cancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', cancel)
      stopSpring()
    }
  }, [])
}
