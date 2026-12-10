// Pull to refresh.
//
// The finger travels its whole distance and the list moves about 35% of it, so
// the resistance is what you feel: the further you pull, the more the list
// holds back. Let go past the arm point and the list waits, spinning, until the
// refresh lands, then springs back.
import { Spring } from './spring'

const RESIST = 0.35 // the list moves 35% of the finger
const ARM = 90 // finger pixels that arm the refresh

export type PullOpts = {
  surface: () => HTMLElement | null
  onRefresh: () => Promise<unknown> | unknown
  minSpin?: number
}

export function attachPull(o: PullOpts) {
  let surface: HTMLElement | null = null
  let indicator: HTMLElement | null = null
  let startY = 0
  let startX = 0
  let dy = 0
  let pulling = false
  let busy = false
  let spring: Spring | null = null

  const host = () => surface?.parentElement ?? null

  const ensure = () => {
    surface = o.surface()
    const h = host()
    if (!surface || !h) return false
    h.classList.add('pullhost')
    if (!indicator || indicator.parentElement !== h) {
      indicator = document.createElement('div')
      indicator.className = 'ptr'
      indicator.setAttribute('aria-hidden', 'true')
      indicator.innerHTML = '<span class="ptring"></span>'
      h.insertBefore(indicator, h.firstChild)
    }
    return true
  }

  const paint = (v: number) => {
    if (!surface || !indicator) return
    surface.style.transform = `translate3d(0,${v.toFixed(2)}px,0)`
    const p = Math.min(1, v / (ARM * RESIST))
    indicator.style.opacity = String(p)
    indicator.style.transform = `translate3d(-50%,${(v * 0.5).toFixed(2)}px,0) rotate(${(v * 2.6).toFixed(1)}deg)`
  }

  const settle = () => {
    if (!surface) return
    spring?.stop()
    const from = dy * RESIST
    spring = new Spring(from, {
      response: 0.32,
      damping: 0.85,
      restDelta: 0.4,
      onFrame: v => { if (surface) surface.style.transform = `translate3d(0,${v.toFixed(2)}px,0)` },
      onRest: () => {
        if (surface) { surface.style.transform = '' }
        if (indicator) { indicator.style.opacity = '0'; indicator.classList.remove('spin') }
        dy = 0
        busy = false
      }
    })
    spring.set(0)
  }

  const onStart = (e: TouchEvent) => {
    if (busy || e.touches.length !== 1) return
    if ((window.scrollY || document.documentElement.scrollTop || 0) > 0) return
    // a drag that starts on a row (reordering the course list) is that row's, not the pull's
    const t = e.target as Element | null
    if (t && t.closest('.carow,[data-nopull]')) return
    if (!ensure() || !surface) return
    startY = e.touches[0].clientY
    startX = e.touches[0].clientX
    dy = 0
    pulling = true
  }

  const onMove = (e: TouchEvent) => {
    if (!pulling || busy || !surface || e.touches.length !== 1) return
    const y = e.touches[0].clientY - startY
    const x = e.touches[0].clientX - startX
    if (y <= 0 || Math.abs(x) > Math.abs(y)) { if (!dy) pulling = false; return }
    if (e.cancelable) e.preventDefault()
    dy = y
    paint(y * RESIST)
    if (indicator) indicator.classList.toggle('armed', y >= ARM)
  }

  const onEnd = async () => {
    if (!pulling || !surface) { pulling = false; return }
    pulling = false
    if (dy >= ARM) {
      busy = true
      if (indicator) { indicator.classList.remove('armed'); indicator.classList.add('spin') }
      const t0 = performance.now()
      try { await o.onRefresh() } catch { /* the screen shows its own error */ }
      const wait = Math.max(0, (o.minSpin ?? 520) - (performance.now() - t0))
      if (wait) await new Promise(r => setTimeout(r, wait))
    }
    settle()
  }

  window.addEventListener('touchstart', onStart, { passive: true })
  window.addEventListener('touchmove', onMove, { passive: false })
  window.addEventListener('touchend', onEnd)
  window.addEventListener('touchcancel', onEnd)

  return {
    detach() {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
      spring?.stop()
      indicator?.remove()
      if (surface) surface.style.transform = ''
      surface = null
      indicator = null
    }
  }
}
