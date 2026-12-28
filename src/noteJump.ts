import { pagePlace, type Place } from './core.ts'
import { folderId, folderItems } from './folderNotes.ts'
import { notePages } from './notes.ts'
import type { Paper } from './paper.ts'

export type NoteTarget = {
  sha256: string
  page: number
  annotation?: { kind: 'zotero'; key: string } | { kind: 'folder'; owner: string; key: string }
}
export type OpenRequest = string | { id: string; target: NoteTarget }
export type LinkedPlace = Place & { noteId?: string }

// A link identifies an annotation, never a rectangle supplied by another app.
// Reuse PaperPane's rotated PDF coordinates and its own printed web anchors.
export function resolveNoteJump(book: Paper, target: NoteTarget): { to?: LinkedPlace; notice?: string } {
  if (!book.contentId || book.contentId !== target.sha256)
    return { notice: 'The document has changed. This link belongs to a different copy.' }
  const { page, annotation } = target
  if (!Number.isSafeInteger(page) || page < 0 || page >= book.sheets.length)
    return { notice: 'The linked page is outside this document.' }
  if (!annotation) return { to: pagePlace(page) }

  const zotero = annotation.kind === 'zotero'
  const id = zotero
    ? 'zotero/' + book.id + '/' + annotation.key
    : folderId(book.id, annotation.owner, annotation.key)
  const matches = (zotero ? book.imported : folderItems(book)).filter((note) => note.id === id)
  const note = matches.length === 1 ? matches[0] : undefined
  if (note && !note.deleted && !note.origin?.unplaced) {
    // A webpage is paginated by PaperPane. Its Zotero selector can land
    // anywhere, regardless of the placeholder page in the request.
    const printed = book.snapshot && note.origin?.web
    const to = notePages(note.to).find((p) => (printed || p.page === page) && !!book.sheets[p.page])
    if (to) return { to: { ...to, noteId: note.id } }
  }
  if (book.snapshot && zotero) return { notice: 'Couldn’t locate this note in the saved webpage.' }
  return {
    to: pagePlace(page),
    notice: 'Opened page ' + (page + 1) + ', but couldn’t locate the exact annotation.',
  }
}
