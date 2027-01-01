// The outline generator's counters, installed by this app rather than by the generator's own page.
//
// The generator's page carries its counters in a script tag of its own. Only its markup and its main
// script are embedded here (see genhost.ts), so that tag is not part of the copy and the generator's
// own calls would silently find nothing to call. This module puts the same object on the window
// before the generator mounts, so `COGAnalytics.track('autofill')` and `track('generate_pdf')` in
// src/gen/page.js land on the database exactly as they do on the generator's standalone page.
//
// The numbers are written by the database function itself (generator_count): the site is static, so
// there is no server of ours to relay a request. The key below is the publishable one, and the
// function is open to it. Who is signed in is never sent: the database reads the caller from the
// token on the request.

type Fields = { source?: string; returning?: string }

const SB = 'https://xgktphcotoyipradgblx.supabase.co'
const KEY = 'sb_publishable_IpdsvbzwfsmlJlbbX7SUUA_QvDWav80'

let enabled = true
const memory: Record<string, string> = {}

const read = (key: string) => {
  try { return sessionStorage.getItem('cog_' + key) } catch { return memory[key] ?? null }
}
const write = (key: string, value: string) => {
  memory[key] = value
  try { sessionStorage.setItem('cog_' + key, value) } catch { /* a browser that refuses storage still counts once */ }
}

function device() {
  const ua = navigator.userAgent
  return /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobile|Android|iPhone/i.test(ua) ? 'mobile' : 'desktop'
}

function browserName() {
  const ua = navigator.userAgent
  return /Instagram/i.test(ua) ? 'Instagram' : /FBAN|FBAV/i.test(ua) ? 'Facebook' : /Edg/i.test(ua) ? 'Edge'
    : /SamsungBrowser/i.test(ua) ? 'Samsung' : /Firefox|FxiOS/i.test(ua) ? 'Firefox'
      : /Chrome|CriOS/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'Other'
}

function post(data: Record<string, unknown>) {
  return fetch(SB + '/rest/v1/rpc/generator_count', {
    method: 'POST',
    headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    keepalive: true,
    credentials: 'omit',
  })
}

export function track(event: string, fields: Fields = {}) {
  if (!enabled || /HeadlessChrome|bot|crawler|spider/i.test(navigator.userAgent)) return
  const data = { p_event: event, p_source: fields.source || '', p_device: device(), p_browser: browserName(), p_city: '', p_returning: fields.returning || '' }
  // A database that has not taken the fuller row yet still counts the event itself.
  post(data).then(r => { if (r.status === 404) return post({ p_event: event }) }).catch(() => {})
}

function source() {
  const q = new URLSearchParams(location.search)
  const tag = (q.get('utm_source') || '').toLowerCase()
  let host = ''
  try { host = new URL(document.referrer).hostname } catch { /* a direct visit has no referrer */ }
  const paid = /^(cpc|ppc|paid|paid_social)$/i.test(q.get('utm_medium') || '')
  if (/facebook|^fb$/.test(tag) || /(^|\.)facebook\.com$|(^|\.)fb\.com$/.test(host)) return paid ? 'facebook_paid' : 'facebook'
  if (/instagram|^ig$/.test(tag) || /(^|\.)instagram\.com$/.test(host)) return paid ? 'instagram_paid' : 'instagram'
  if (/google/.test(tag) || /(^|\.)google\.[a-z.]+$/.test(host)) return paid ? 'google_paid' : 'google'
  if (/whatsapp|^wa$/.test(tag) || /(^|\.)whatsapp\.com$|^wa\.me$/.test(host)) return 'whatsapp'
  return (host && host !== location.hostname) || tag ? 'other' : 'direct'
}

// One visit per browser session, and one page view each time the generator screen opens. Both are
// guarded the way the generator's own page guards them, so a reload is not a new visitor and a
// re-render is not a new page view.
export function countVisit() {
  // A browser that asks not to be tracked is not counted at all, exactly as the generator's page does.
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  if (nav.globalPrivacyControl || navigator.doNotTrack === '1') { enabled = false; return }
  let returning = 'new'
  try { if (localStorage.getItem('cog_seen')) returning = 'returning' } catch { /* storage refused: still a visit */ }
  if (!read('session')) {
    write('session', '1')
    track('session', { source: source(), returning })
    try { localStorage.setItem('cog_seen', '1') } catch { /* ignore */ }
  }
  track('page')
}

// The object the embedded generator looks for before it counts anything.
export function installGenAnalytics() {
  ;(window as unknown as { COGAnalytics?: { track: typeof track } }).COGAnalytics = { track }
}
