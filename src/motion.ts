// Light motion helpers. Everything here is skipped when the visitor prefers reduced motion.
import { initDigits } from './digits'
export { reduced } from './digits'

// Totals in the KPI and stat tiles roll their digits when the number changes.
export function initMotion() { initDigits() }
