// Terms, in the order the college runs them, and one place that reads a term, writes one and
// sorts a list of them. A course record is (code, term): the same code in two terms is two
// records, so every screen that lists terms uses this list.

export const SEASONS = ['Fall', 'Winter', 'Summer 1', 'Summer 2'] as const
export type Season = (typeof SEASONS)[number]
export type ParsedTerm = { season: Season; year: number }

const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ')
const seasonIndex = (s: Season) => SEASONS.indexOf(s)

// "Fall 2026", "Winter 2027", "Summer 1 2027" -> parts. Anything else reads as no term.
export function parseTerm(term: string | null | undefined): ParsedTerm | null {
  const t = norm(term)
  if (!t) return null
  // longest season name first, so "Summer 1 2027" is not read as "Summer"
  const order: Season[] = ['Summer 1', 'Summer 2', 'Fall', 'Winter']
  for (const season of order) {
    if (t.toLowerCase().slice(0, season.length) !== season.toLowerCase()) continue
    const rest = t.slice(season.length).trim()
    if (!/^\d{4}$/.test(rest)) return null
    const year = Number(rest)
    return year >= 2000 && year <= 2100 ? { season, year } : null
  }
  return null
}

export const termLabel = (t: ParsedTerm) => t.season + ' ' + t.year

// newest first: by year, then by the season order above. A term this file cannot read sorts last,
// and an empty term after that.
export function sortTerms(list: (string | null | undefined)[]): string[] {
  const seen = new Set<string>()
  const uniq: string[] = []
  for (const raw of list) {
    const t = norm(raw)
    if (seen.has(t)) continue
    seen.add(t)
    uniq.push(t)
  }
  return uniq.sort((a, b) => {
    const pa = parseTerm(a), pb = parseTerm(b)
    if (!pa && !pb) return a === '' ? 1 : b === '' ? -1 : 0
    if (!pa) return 1
    if (!pb) return -1
    if (pa.year !== pb.year) return pb.year - pa.year
    return seasonIndex(pb.season) - seasonIndex(pa.season)
  })
}

// the years the pickers offer: two ahead, three back
export function termYears(now = new Date()): number[] {
  const y = now.getFullYear()
  const out: number[] = []
  for (let i = y + 2; i >= y - 3; i--) out.push(i)
  return out
}
