import { useSyncExternalStore } from 'react'
import type { Note } from './notes.ts'

// Separate from recent PDFs and AI context. IndexedDB commits per note so
// one edit never rewrites the library or competes for localStorage space.
type State = { items: Note[]; ready: boolean; saving: boolean; error?: string }
let state: State = { items: [], ready: false, saving: false }
let database: Promise<IDBDatabase> | undefined
let loading = false
const listeners = new Set<() => void>()
const dirty = new Map<string, Note | null>()
function emit(patch: Partial<State>) {
  state = { ...state, ...patch }
  for (const update of listeners) update()
}
function db() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('paperpane-notes', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('notes', { keyPath: 'id' })
      open.onsuccess = () => {
        const db = open.result
        db.onversionchange = () => {
          db.close()
          database = undefined
        }
        resolve(db)
      }
      open.onerror = () => reject(open.error)
    })
    database.catch(() => {
      database = undefined
    })
  }
  return database
}
async function read() {
  if (loading || state.ready) return
  loading = true
  try {
    const store = (await db()).transaction('notes').objectStore('notes')
    const items = await new Promise<Note[]>((resolve, reject) => {
      const request = store.getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    emit({ items, ready: true, error: undefined })
  } catch {
    emit({ error: 'Couldn’t load notes from this Mac.' })
  } finally {
    loading = false
  }
}
async function flush(id: string, note: Note | null) {
  try {
    const connection = await db()
    if (dirty.get(id) !== note) return
    const tx = connection.transaction('notes', 'readwrite', { durability: 'strict' })
    const store = tx.objectStore('notes')
    if (note) store.put(note)
    else store.delete(id)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    if (dirty.get(id) === note) dirty.delete(id)
    if (!dirty.size) emit({ saving: false, error: undefined })
  } catch {
    if (dirty.get(id) === note)
      emit({
        saving: false,
        error: 'Couldn’t save to this Mac. Keep PaperPane open and retry or export your notes.',
      })
  }
}
function record(id: string, note: Note | null) {
  if (!state.ready) return
  const items = state.items.filter((n) => n.id !== id)
  if (note) items.push(note)
  dirty.set(id, note)
  emit({ items, saving: true })
  void flush(id, note)
}
export function saveNote(note: Note) {
  record(note.id, note)
}
export function eraseNote(id: string) {
  if (state.items.find((n) => n.id === id)?.deleted) record(id, null)
}
export function retryNotes() {
  if (!state.ready) void read()
  else for (const [id, note] of dirty) void flush(id, note)
}
function subscribe(callback: () => void) {
  listeners.add(callback)
  void read()
  return () => {
    listeners.delete(callback)
  }
}
export function useNotes() {
  return useSyncExternalStore(subscribe, () => state)
}
