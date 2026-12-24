// The small icon that sits beside a tab's label. One map for every row in the app: a label that has
// its own shape gets it, anything else gets a plain tab mark, so a row never shows two identical
// icons side by side by accident. Decorative: the label is what a screen reader reads.
const S = { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const
const ICONS: Record<string, React.ReactElement> = {
  overview: <svg {...S}><rect x="3" y="3" width="7.5" height="7.5" rx="1.6" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" /></svg>,
  analytics: <svg {...S}><line x1="3" y1="21" x2="21" y2="21" /><line x1="6.5" y1="21" x2="6.5" y2="13" /><line x1="12" y1="21" x2="12" y2="7" /><line x1="17.5" y1="21" x2="17.5" y2="10" /></svg>,
  grades: <svg {...S}><rect x="4.5" y="4" width="15" height="17" rx="2.2" /><path d="M8.6 12.4l2.3 2.3 4.5-4.6" /></svg>,
  groups: <svg {...S}><circle cx="9" cy="8.5" r="3.2" /><path d="M2.8 20c0-3.4 2.8-5.6 6.2-5.6s6.2 2.2 6.2 5.6" /><circle cx="17.2" cy="9.6" r="2.4" /><path d="M16 14.6c3 .1 5.2 2 5.2 4.9" /></svg>,
  resources: <svg {...S}><path d="M12 6.4C10.2 5 7.6 4.4 4 4.6v13.2c3.6-.2 6.2.4 8 1.8 1.8-1.4 4.4-2 8-1.8V4.6c-3.6-.2-6.2.4-8 1.8z" /><line x1="12" y1="6.4" x2="12" y2="19.6" /></svg>,
  courses: <svg {...S}><path d="M4 5.5A1.5 1.5 0 015.5 4H19v16H5.5A1.5 1.5 0 014 18.5z" /><line x1="8" y1="9" x2="15" y2="9" /><line x1="8" y1="13" x2="15" y2="13" /></svg>,
  students: <svg {...S}><circle cx="12" cy="8" r="3.6" /><path d="M5 20.5c0-3.7 3.1-6 7-6s7 2.3 7 6" /></svg>,
  instructors: <svg {...S}><circle cx="12" cy="7.5" r="3" /><path d="M5.5 20c0-3.4 2.9-5.5 6.5-5.5s6.5 2.1 6.5 5.5" /><path d="M17 4.2l4 2-4 2" /></svg>,
  visits: <svg {...S}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
  teaching: <svg {...S}><rect x="3" y="4" width="18" height="12.5" rx="1.8" /><line x1="8" y1="20.5" x2="16" y2="20.5" /><line x1="12" y1="16.5" x2="12" y2="20.5" /></svg>,
  activity: <svg {...S}><path d="M3 13h4l2.5-6 4 12 2.5-6H21" /></svg>,
  service: <svg {...S}><path d="M12 20.3s-7.5-4.4-7.5-9.4A4.2 4.2 0 0112 8.4a4.2 4.2 0 017.5 2.5c0 5-7.5 9.4-7.5 9.4z" /></svg>,
  staff: <svg {...S}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8.5 7V5.5A1.5 1.5 0 0110 4h4a1.5 1.5 0 011.5 1.5V7" /><line x1="3" y1="12.5" x2="21" y2="12.5" /></svg>,
  terms: <svg {...S}><rect x="3.5" y="5" width="17" height="16" rx="2" /><line x1="3.5" y1="10" x2="20.5" y2="10" /><line x1="8" y1="3" x2="8" y2="6.5" /><line x1="16" y1="3" x2="16" y2="6.5" /></svg>,
  quizzes: <svg {...S}><circle cx="12" cy="12" r="8.5" /><path d="M9.4 9.4a2.7 2.7 0 015.2 1c0 1.8-2.6 2-2.6 3.6" /><circle cx="12" cy="17.4" r="0.9" fill="currentColor" stroke="none" /></svg>,
  exams: <svg {...S}><path d="M6 3.5h9l4 4v13H6z" /><path d="M14.5 3.5v4.5H19" /><line x1="9" y1="13" x2="15" y2="13" /><line x1="9" y1="16.5" x2="13" y2="16.5" /></svg>,
  assignments: <svg {...S}><path d="M5 4.5h11l3 3v12H5z" /><path d="M8.5 10.5h7" /><path d="M8.5 14h4.5" /></svg>,
  project: <svg {...S}><path d="M4 7.5h5l1.8 2.5H20v8.5H4z" /><path d="M4 7.5V5.5h5l1.5 2" /></svg>,
  attendance: <svg {...S}><rect x="3.5" y="5" width="17" height="16" rx="2" /><path d="M8.6 14.2l2.2 2.2 4.6-4.7" /></svg>,
  participation: <svg {...S}><path d="M20.5 12.5c0 3.6-3.8 6.5-8.5 6.5-1 0-2-.1-2.9-.4L4 20.5l1.4-3.3A6.2 6.2 0 013.5 12.5C3.5 8.9 7.3 6 12 6s8.5 2.9 8.5 6.5z" /></svg>,
  home: <svg {...S}><path d="M4 10.5L12 4l8 6.5" /><path d="M6 10v9.5h12V10" /><path d="M10 19.5v-5h4v5" /></svg>,
  majors: <svg {...S}><path d="M2.5 8.5L12 4l9.5 4.5L12 13z" /><path d="M6.5 10.8v5.4c0 1.6 2.5 2.8 5.5 2.8s5.5-1.2 5.5-2.8v-5.4" /><path d="M21.5 8.5v6" /></svg>,
  load: <svg {...S}><circle cx="12" cy="12" r="8.5" /><path d="M12 12V3.5" /><path d="M12 12l7.3 4.2" /></svg>,
  manage: <svg {...S}><path d="M4 7h10" /><path d="M18 7h2" /><circle cx="16" cy="7" r="2" /><path d="M4 17h4" /><path d="M12 17h8" /><circle cx="10" cy="17" r="2" /></svg>,
  college: <svg {...S}><path d="M3.5 20h17" /><path d="M5.5 20V9.5L12 5.5l6.5 4V20" /><path d="M10 20v-4.5h4V20" /></svg>,
  site: <svg {...S}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17" /><path d="M12 3.5c2.5 2.4 3.8 5.4 3.8 8.5S14.5 18.1 12 20.5c-2.5-2.4-3.8-5.4-3.8-8.5S9.5 5.9 12 3.5z" /></svg>,
}
// the label in, a shape out: matched on the words the app actually uses, then on a family word
export function tabIconName(label: string): string {
  const t = label.toLowerCase()
  if (/^home$/.test(t)) return 'home'
  if (/^majors?$/.test(t)) return 'majors'
  if (/load distribution|^load$/.test(t)) return 'load'
  if (/^manage$/.test(t)) return 'manage'
  if (/^college$/.test(t)) return 'college'
  if (/college overview|^overview$/.test(t)) return 'overview'
  if (/analytic/.test(t)) return 'analytics'
  if (/grade/.test(t)) return 'grades'
  if (/group/.test(t)) return 'groups'
  if (/resource/.test(t)) return 'resources'
  if (/site visit/.test(t)) return 'visits'
  if (/instructor|doctor/.test(t)) return 'instructors'
  if (/student/.test(t)) return 'students'
  if (/staff/.test(t)) return 'staff'
  if (/semester|term/.test(t)) return 'terms'
  if (/course/.test(t)) return 'courses'
  if (/teaching/.test(t)) return 'teaching'
  if (/professional|activity/.test(t)) return 'activity'
  if (/service/.test(t)) return 'service'
  if (/quiz/.test(t)) return 'quizzes'
  if (/exam|midterm|final/.test(t)) return 'exams'
  if (/assign/.test(t)) return 'assignments'
  if (/project/.test(t)) return 'project'
  if (/attend/.test(t)) return 'attendance'
  if (/particip/.test(t)) return 'participation'
  return 'overview'
}
export function TabIcon({ label }: { label: string }) {
  return <span className="tabico" aria-hidden="true">{ICONS[tabIconName(label)] ?? ICONS.overview}</span>
}
