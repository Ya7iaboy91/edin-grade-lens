// The dashboard has a database-free sample build; the Lens never uses it, but the shared pages
// import the name, so it exists here and is never called.
import { api } from './api'
export const fakeApi = api as any
export function renameSampleCourse(_id: number, _name: string, _code: string) { /* not used in the Lens */ }
