// One anonymous page view. Nothing here identifies a person: no IP, no user agent string, no cookie.
// The visitor id is a random value the browser keeps for itself, so a returning browser can be counted.
// The address and the public key come from the project's environment, never from this file, so the
// repository holds no credential at all. The key is the anon key the browser also uses; without both
// variables the endpoint answers 503 instead of pretending it counted anything.
const URL_BASE = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const PUBLIC_KEY = String(process.env.SUPABASE_ANON_KEY || '');
function dimensions(headers) {
  const ua = String(headers['user-agent'] || '');
  const device = /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobile|Android|iPhone/i.test(ua) ? 'mobile' : 'desktop';
  const browser = /Instagram/i.test(ua) ? 'Instagram' : /FBAN|FBAV/i.test(ua) ? 'Facebook' : /Edg/i.test(ua) ? 'Edge' : /SamsungBrowser/i.test(ua) ? 'Samsung' : /Firefox|FxiOS/i.test(ua) ? 'Firefox' : /Chrome|CriOS/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'Other';
  let city = 'unknown';
  try { const s = decodeURIComponent(String(headers['x-vercel-ip-city'] || '')); if (/^[\p{L} .-]{2,60}$/u.test(s)) city = s; } catch {}
  return { device, browser, city };
}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_BASE || !PUBLIC_KEY) return res.status(503).end();
  if (req.method !== 'POST') return res.status(405).end();
  const host = req.headers.host;
  if (req.headers.origin !== `https://${host}` && req.headers.origin !== `http://${host}`) return res.status(403).end();
  if (/bot|spider|crawler|headless|preview/i.test(String(req.headers['user-agent'] || ''))) return res.status(204).end();
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!body || JSON.stringify(body).length > 400) return res.status(400).end();
    const d = dimensions(req.headers);
    const data = { p_path: String(body.path || '/').slice(0, 120), p_device: d.device, p_browser: d.browser, p_city: d.city, p_visitor: String(body.visitor || '').slice(0, 64) };
    const response = await fetch(URL_BASE + '/rest/v1/rpc/log_page_view', { method: 'POST', headers: { apikey: PUBLIC_KEY, Authorization: 'Bearer ' + PUBLIC_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(4000) });
    return res.status(response.ok ? 204 : 503).end();
  } catch { return res.status(503).end(); }
};
export { dimensions };
