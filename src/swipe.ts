// Swipe back: drag from the left edge of the content area and the page follows
// your finger, then either snaps back or slides off and goes back one screen.
// The release velocity is handed to the spring, so a short flick carries and a
// slow drag has to travel far enough on its own.
//
// It only listens to touch and pen. A mouse drag never starts it.

import { Spring, reduced } from './spring'

const LOCK = 6            // travel before we decide horizontal or vertical
const COMMIT = 0.32       // fraction of the panel width that counts as far enough
const FLICK = 0.45        // px per ms that counts as a flick

let swiping = false
export const isSwiping = () => swiping

export type SwipeBack = { detach: () => void; reset: () => void }

type Opts = {
  edge: () => HTMLElement | null
  panel: () => HTMLElement | null
  enabled: () => boolean
  onBack: () => void
}

export function attachSwipeBack({ edge, panel, enabled, onBack }: Opts): SwipeBack {
  let pid = -1
  let sx = 0
  let sy = 0
  let dx = 0
  let vx = 0
  let lastX = 0
  let lastT = 0
  let lock: 'none' | 'h' | 'v' = 'none'
  let el: HTMLElement | null = null
  let host: HTMLElement | null = null
  let spring: Spring | null = null
  let timer = 0
  let finishing = false

  const settle = (p: HTMLElement) => {
    p.style.transform = ''
    p.style.willChange = ''
    p.classList.remove('swiping')
    host?.classList.remove('swipeclip')
    host = null
    document.documentElement.classList.remove('swiping')
    swiping = false
  }

  const stop = () => {
    spring?.stop()
    spring = null
    clearTimeout(timer)
    timer = 0
  }

  const reset = () => {
    stop()
    finishing = false
    if (el) settle(el)
    el = null
    host = null
    pid = -1
    lock = 'none'
    dx = 0
    swiping = false
    document.documentElement.classList.remove('swiping')
  }

  const down = (e: PointerEvent) => {
    if (pid !== -1 || finishing) return
    if (e.pointerType === 'mouse') return
    if (!enabled()) return
    const p = panel()
    if (!p) return
    stop()
    el = p
    pid = e.pointerId
    sx = e.clientX
    sy = e.clientY
    dx = 0
    vx = 0
    lastX = e.clientX
    lastT = performance.now()
    lock = 'none'
    try { edge()?.setPointerCapture(e.pointerId) } catch { /* capture is best effort */ }
  }

  const move = (e: PointerEvent) => {
    if (e.pointerId !== pid || !el) return
    const mx = e.clientX - sx
    const my = e.clientY - sy
    if (lock === 'none') {
      if (Math.abs(mx) < LOCK && Math.abs(my) < LOCK) return
      // a vertical drag belongs to the page scroll, and a leftward one is not ours
      if (Math.abs(my) >= Math.abs(mx) || mx <= 0) {
        pid = -1
        el = null
        lock = 'v'
        return
      }
      lock = 'h'
      swiping = true
      el.style.willChange = 'transform'
      el.classList.add('swiping')
      // clip the page at the panel's own container, so sliding it right never
      // turns into a horizontal scrollbar
      host = el.parentElement
      host?.classList.add('swipeclip')
      document.documentElement.classList.add('swiping')
      try { window.getSelection()?.removeAllRanges() } catch { /* ignore */ }
    }
    if (lock !== 'h') return
    const w = el.offsetWidth || window.innerWidth
    // past the full width it keeps going, but at a fifth of the speed
    dx = mx <= w ? mx : w + (mx - w) * 0.2
    el.style.transform = `translate3d(${dx.toFixed(1)}px,0,0)`
    const now = performance.now()
    if (now - lastT >= 8) {
      vx = (e.clientX - lastX) / (now - lastT)
      lastX = e.clientX
      lastT = now
    }
  }

  const up = (e: PointerEvent) => {
    if (e.pointerId !== pid) return
    const p = el
    const locked = lock === 'h'
    const w = p ? p.offsetWidth || window.innerWidth : window.innerWidth
    const v = vx
    const travel = dx
    pid = -1
    el = null
    lock = 'none'
    dx = 0
    if (!p || !locked) return
    const go = travel > w * COMMIT || (v > FLICK && travel > 24)
    if (reduced()) {
      settle(p)
      if (go) onBack()
      return
    }
    finishing = true
    const s = new Spring(travel, {
      response: go ? 0.26 : 0.3,
      damping: 1,
      restDelta: 0.6,
      onFrame: n => { p.style.transform = `translate3d(${n.toFixed(1)}px,0,0)` },
      onRest: () => {
        if (!finishing) return
        finishing = false
        clearTimeout(timer)
        timer = 0
        settle(p)
        if (go) onBack()
      }
    })
    spring = s
    s.set(go ? w + 48 : 0, v * 1000)
    // rAF can be throttled; never leave the gesture half done
    if (go) timer = window.setTimeout(() => {
      if (!finishing) return
      finishing = false
      settle(p)
      onBack()
    }, 340)
  }

  const cancel = (e: PointerEvent) => {
    if (e.pointerId !== pid) return
    const p = el
    const locked = lock === 'h'
    const travel = dx
    pid = -1
    el = null
    lock = 'none'
    if (!p || !locked) return
    if (reduced()) { settle(p); return }
    finishing = true
    const s = new Spring(travel, {
      response: 0.3,
      damping: 1,
      restDelta: 0.6,
      onFrame: n => { p.style.transform = `translate3d(${n.toFixed(1)}px,0,0)` },
      onRest: () => { finishing = false; settle(p) }
    })
    spring = s
    s.set(0)
  }

  const bind = (on: boolean) => {
    const ed = edge()
    if (!ed) return
    const m = on ? 'addEventListener' : 'removeEventListener'
    ed[m]('pointerdown', down as EventListener)
    ed[m]('pointermove', move as EventListener)
    ed[m]('pointerup', up as EventListener)
    ed[m]('pointercancel', cancel as EventListener)
  }

  bind(true)
  return {
    detach: () => { bind(false); reset() },
    reset
  }
}
