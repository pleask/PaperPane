import { pagePlace, type Place } from './core.ts'
import { folderId, folderItems } from './folderNotes.ts'
import { notePages } from './notes.ts'
import type { Paper } from './paper.ts'

export type NoteTarget = {
  sha256: string
  page: number
  resume?: { uid?: string; y: number }
  missingCompanion?: boolean
  annotation?: { kind: 'zotero'; key: string } | { kind: 'folder'; owner: string; key: string }
}
export type OpenRequest =
  string | { id: string; target: NoteTarget; companions?: { id: string; name: string }[] }
export type LinkedPlace = Place & { noteId?: string }

// A link identifies an annotation, never a rectangle supplied by another app.
// Web annotations follow their selector or quote, even for older links
// whose page number came from a printed copy.
export function resolveNoteJump(book: Paper, target: NoteTarget): { to?: LinkedPlace; notice?: string } {
  if (!book.contentId || book.contentId !== target.sha256)
    return { notice: 'The document has changed. This link belongs to a different copy.' }
  const { page, annotation } = target
  const web = book.snapshot && !!annotation
  if (!Number.isSafeInteger(page) || page < 0 || (!web && page >= book.sheets.length))
    return { notice: 'The linked page is outside this document.' }
  if (!annotation) return { to: pagePlace(page) }

  const zotero = annotation.kind === 'zotero'
  const id = zotero
    ? 'zotero/' + book.id + '/' + annotation.key
    : folderId(book.id, annotation.owner, annotation.key)
  const matches = (zotero ? book.imported : folderItems(book)).filter((note) => note.id === id)
  const note = matches.length === 1 ? matches[0] : undefined
  if (note && !note.deleted && !note.origin?.unplaced) {
    const to = notePages(note.to).find((p) => (web || p.page === page) && !!book.sheets[p.page])
    if (to) return { to: { ...to, noteId: note.id } }
  }
  if (web) return { notice: 'Couldn’t locate this note in the saved webpage.' }
  return {
    to: pagePlace(page),
    notice: 'Opened page ' + (page + 1) + ', but couldn’t locate the exact annotation.',
  }
}
