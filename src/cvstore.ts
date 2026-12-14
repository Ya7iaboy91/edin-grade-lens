// The files the teacher attaches to the appraisal, the CV and anything that supports it, kept in the
// browser against a term so the page can hand them back with the submission. They are files of their
// own: none of them is ever put inside the Word form.
// `cv` marks the one file that is the curriculum vitae, `any` the one catch-all file that can be of
// any kind at all; everything else is an ordinary supporting file
export type StoredFile = { id: string; name: string; type: string; blob: Blob; cv?: boolean; any?: boolean }

const DB_NAME = 'appraisal-files'
const STORE = 'cv'

// a blob with no type will not open in a new tab, so fall back to the extension
const guessType = (name: string) => {
  const n = name.toLowerCase()
  if (n.endsWith('.pdf')) return 'application/pdf'
  if (n.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  if (n.endsWith('.png')) return 'image/png'
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg'
  return 'application/octet-stream'
}

const newId = () => {
  try { return crypto.randomUUID() } catch { return 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) }
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open the file store.'))
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      req.onsuccess = () => resolve(req.result as T)
      req.onerror = () => reject(req.error ?? new Error('The file store refused that.'))
    })
  } finally {
    db.close()
  }
}

// the first version of this store kept one file per term, so read that shape as a list of one
type Legacy = { name: string; type: string; blob: Blob }
const asList = (value: StoredFile[] | Legacy | undefined): StoredFile[] => {
  if (!value) return []
  if (Array.isArray(value)) return value
  // the older shape held the CV alone
  return [{ id: 'kept-' + (value.name || 'file'), name: value.name, type: value.type, blob: value.blob, cv: true }]
}

export async function listFiles(term: string): Promise<StoredFile[]> {
  return asList(await run<StoredFile[] | Legacy | undefined>('readonly', s => s.get(term)))
}

// adds a file, or replaces the file already listed under `id` and keeps its place in the list.
// The CV is kept first in the list so it always reads as the main file.
export async function saveFile(term: string, file: File, opts: { id?: string; cv?: boolean; any?: boolean } = {}): Promise<StoredFile[]> {
  const list = await listFiles(term)
  const keep = opts.id ? list.find(f => f.id === opts.id) : undefined
  const rec: StoredFile = {
    id: opts.id ?? newId(),
    name: file.name,
    type: file.type || guessType(file.name),
    blob: file,
    cv: keep ? keep.cv : !!opts.cv,
    any: keep ? keep.any : !!opts.any,
  }
  const next = opts.id
    ? list.map(f => (f.id === opts.id ? rec : f))
    : rec.cv ? [rec, ...list] : [...list, rec]
  await run<void>('readwrite', s => s.put(next, term))
  return next
}

export async function delFile(term: string, id: string): Promise<StoredFile[]> {
  const next = (await listFiles(term)).filter(f => f.id !== id)
  await run<void>('readwrite', s => s.put(next, term))
  return next
}
