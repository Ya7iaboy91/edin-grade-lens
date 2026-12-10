// Success mark: the circle draws first, then the tick, 470ms in total.
// Used where the app confirms a save.
export function SuccessMark({ size = 18 }: { size?: number }) {
  return <span className="smark" aria-hidden="true">
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle className="smc" cx="12" cy="12" r="9.4" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      <path className="smt" d="M7.7 12.5l2.9 3 5.7-6.1" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </span>
}
