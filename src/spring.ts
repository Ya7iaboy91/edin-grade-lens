// Small spring engine for the dashboard. No dependency: a critically damped
// spring by default, velocity aware, and interruptible - retargeting mid-flight
// keeps the current position and velocity instead of restarting from a target.
// Apple's numbers map roughly to: response = how fast it settles (seconds),
// damping = 1.0 no overshoot, 0.8 a little bounce.

export type SpringOpts = {
  response?: number   // seconds to settle, lower is snappier
  damping?: number    // 1.0 critically damped, <1 overshoots
  restDelta?: number  // stop when this close to the target
  onFrame: (v: number) => void
  onRest?: () => void
}

export const reduced = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export class Spring {
  value: number
  velocity: number
  target: number
  private raf = 0
  private last = 0
  private o: SpringOpts & { response: number; damping: number; restDelta: number }

  constructor(value: number, opts: SpringOpts) {
    this.value = value
    this.target = value
    this.velocity = 0
    this.o = { response: 0.34, damping: 1, restDelta: 0.5, ...opts }
  }

  /** Move to a new target, optionally handing over the current velocity. */
  set(target: number, velocity?: number) {
    this.target = target
    if (velocity !== undefined) this.velocity = velocity
    if (this.raf) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private tick = (t: number) => {
    const dt = Math.min(0.064, Math.max(0.001, (t - this.last) / 1000))
    this.last = t
    const omega = (2 * Math.PI) / Math.max(0.05, this.o.response)
    const k = omega * omega
    const c = 2 * this.o.damping * omega
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)))
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      const a = -k * (this.value - this.target) - c * this.velocity
      this.velocity += a * h
      this.value += this.velocity * h
    }
    const done = Math.abs(this.value - this.target) < this.o.restDelta && Math.abs(this.velocity) < 0.05
    if (done) {
      this.value = this.target
      this.velocity = 0
      this.raf = 0
      this.o.onFrame(this.value)
      this.o.onRest?.()
      return
    }
    this.o.onFrame(this.value)
    this.raf = requestAnimationFrame(this.tick)
  }
}

/** Live on-screen translateY of an element, so an interrupted animation resumes from where it is. */
function currentY(el: HTMLElement): number {
  const tr = getComputedStyle(el).transform
  if (!tr || tr === 'none') return 0
  const m = tr.match(/matrix(?:3d)?\(([^)]+)\)/)
  if (!m) return 0
  const p = m[1].split(',').map(Number)
  return p.length >= 16 ? p[13] || 0 : p[5] || 0
}

const entering = new WeakSet<HTMLElement>()

/** Content arrives: a short upward settle plus a fade. Interrupts from the live value. */
export function contentIn(el: HTMLElement | null) {
  if (!el) return
  if (reduced()) {
    el.style.transform = ''
    el.style.opacity = ''
    return
  }
  const fresh = !entering.has(el)
  if (fresh) {
    // new content starts a touch low and partly there - never blank, so the area
    // never flashes empty; a second tap mid-flight continues from where it is
    el.style.transform = 'translate3d(0,8px,0)'
    el.style.opacity = '0.55'
  }
  entering.add(el)
  el.style.willChange = 'transform, opacity'
  const y = new Spring(fresh ? 8 : currentY(el), {
    response: 0.3,
    damping: 1,
    restDelta: 0.3,
    onFrame: v => { el.style.transform = `translate3d(0,${v.toFixed(2)}px,0)` },
    onRest: () => {
      el.style.transform = ''
      el.style.opacity = ''
      el.style.willChange = ''
      entering.delete(el)
    }
  })
  const o = new Spring(fresh ? 0.55 : Number(getComputedStyle(el).opacity) || 1, {
    response: 0.26,
    damping: 1,
    restDelta: 0.004,
    onFrame: v => { el.style.opacity = String(Math.min(1, Math.max(0, v))) },
    onRest: () => { if (!entering.has(el)) el.style.opacity = '' }
  })
  y.set(0)
  o.set(1)
}

/** A card opening into a page: it starts fast and decelerates (ease-out), 350ms. */
export function expandIn(el: HTMLElement | null) {
  if (!el) return
  if (reduced()) { el.style.transform = ''; el.style.opacity = ''; return }
  const T = 350
  const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
  const t0 = performance.now()
  el.style.willChange = 'transform, opacity'
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / T), e = easeOut(p)
    el.style.transform = `translate3d(0,${(12 * (1 - e)).toFixed(2)}px,0) scale(${(0.972 + 0.028 * e).toFixed(4)})`
    el.style.opacity = String(0.4 + 0.6 * e)
    if (p < 1) requestAnimationFrame(step)
    else { el.style.transform = ''; el.style.opacity = ''; el.style.willChange = '' }
  }
  requestAnimationFrame(step)
}

/** Slide a shared indicator behind the active tab. Position and width both spring. */
export function slideIndicator(box: HTMLElement | null, ind: HTMLElement | null, animate: boolean) {
  if (!box || !ind) return
  const btn = box.querySelector<HTMLElement>('button.on')
  if (!btn) { ind.style.opacity = '0'; return }
  ind.style.opacity = '1'
  const x = btn.offsetLeft
  const w = btn.offsetWidth
  ind.style.top = btn.offsetTop + 'px'
  ind.style.height = btn.offsetHeight + 'px'
  if (!animate || reduced()) {
    ind.style.transform = `translate3d(${x}px,0,0)`
    ind.style.width = w + 'px'
    return
  }
  const cs = getComputedStyle(ind)
  const curX = (() => {
    const m = cs.transform.match(/matrix(?:3d)?\(([^)]+)\)/)
    if (!m) return x
    const p = m[1].split(',').map(Number)
    return p.length >= 16 ? p[12] || x : p[4] || x
  })()
  const curW = parseFloat(cs.width) || w
  // The reel's feel: the leading edge goes first and the trailing edge follows,
  // both on a power3.inOut curve. 360ms on the lead, 550ms on the trail.
  const LEAD = 360, TRAIL = 550
  const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  const token = String(Math.random())
  ind.dataset.slide = token
  ind.style.willChange = 'transform, width'
  const t0 = performance.now()
  const step = (now: number) => {
    if (ind.dataset.slide !== token) return
    const el = now - t0
    const pl = Math.min(1, el / LEAD), pt = Math.min(1, el / TRAIL)
    ind.style.transform = `translate3d(${(curX + (x - curX) * ease(pl)).toFixed(2)}px,0,0)`
    ind.style.width = (curW + (w - curW) * ease(pt)).toFixed(2) + 'px'
    if (pl < 1 || pt < 1) requestAnimationFrame(step)
    else ind.style.willChange = ''
  }
  requestAnimationFrame(step)
}
