import { useSyncExternalStore } from 'react'
import type { Note } from './notes.ts'
import { native } from './platform.ts'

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
    emit({ error: 'Couldn’t load your local notes.' })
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
        error: 'Couldn’t save your notes locally. Keep PaperPane open and retry or export your notes.',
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
// Keep an on-device recovery copy if the folder is read-only, offline or
// changes while writing. Only explicitly shared notes use this path.
const sending = new Set<Note>()
async function mirror(note: Note) {
  if (!note.folderPending || sending.has(note)) return
  sending.add(note)
  try {
    if (!native?.saveFolderNote || !note.sourceContent || !note.origin?.uuid)
      throw Error('Missing document')
    const { to, created, updated, pinned, colour, text, quote } = note
    await native.saveFolderNote(note.source, note.sourceContent, {
      id: note.origin.uuid,
      remove: !!note.deleted,
      to,
      created,
      updated,
      pinned,
      colour,
      text,
      quote,
    })
    if (state.items.includes(note)) {
      record(note.id, { ...note, folderPending: false })
      window.dispatchEvent(new Event('folder-notes-saved'))
    }
  } catch {
    // The pending flag remains in IndexedDB. Do not retry without the user
    // explicitly requesting it, particularly if the folder is shared.
  } finally {
    sending.delete(note)
    if (note.folderPending && state.items.includes(note)) emit({})
  }
}
export function saveNote(note: Note) {
  if (note.origin?.readOnly || !state.ready) return
  if (note.origin?.kind === 'folder') {
    const pending = { ...note, folderPending: true }
    record(note.id, pending)
    void mirror(pending)
  } else record(note.id, note)
}
export function folderStatus(note: Note) {
  return note.folderPending ? (sending.has(note) ? 'saving' : 'failed') : 'saved'
}
export function retryFolder(note: Note) {
  void mirror(note)
  emit({})
}

export function eraseNote(id: string) {
  const note = state.items.find((n) => n.id === id)
  if (note?.deleted && !note.folderPending && !note.origin?.readOnly) record(id, null)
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

// Revision history also contains the paper open beside an annotation and
// notes held in Trash. Only the actual annotated source can break a tie.
export function annotatedSources(items = state.items) {
  return [...new Set(items.filter((n) => !n.deleted).map((n) => n.source))]
}
