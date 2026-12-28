import type { Note } from './notes.ts'
import { clamp, type Rect } from './core.ts'
import type { Paper } from './paper.ts'

export type FolderNotes = {
  owner: string
  author: string
  scope: string
  label: string
  writable: boolean
  skipped: boolean
  notes: (Pick<Note, 'id' | 'to' | 'text' | 'quote' | 'colour' | 'pinned' | 'created' | 'updated'> & {
    author: string
    owner: string
    mine: boolean
  })[]
}
export type Imported = {
  general?: { author: string; created: number; text?: string }
  marks: {
    key: string
    author: string
    text: string
    quote: string
    colour: string
    created: number
    updated: number
    tags: string[]
    highlight: boolean
    page?: number
    rects?: number[][]
    selector?: string
  }[]
}
export function folderId(source: string, owner: string, uuid: string) {
  return ['folder', source, owner, uuid].join('/')
}
const sourceFields = (book: Paper) => ({
  source: book.id,
  context: book.id,
  stamp: book.stamp,
  file: book.name,
  title: book.title,
  sourceContent: book.contentId,
})
// A reflowed article has no correspondence to the old printed page bounds.
// Recover old annotations only at unique quotations. Keep the original
// coordinates on unplaced notes, so a future match is still possible.
export function webLocation(book: Paper, to: Note['to'], quote: string, line?: string): Note['to'] {
  if (!book.web || to.layout === 'html') return to
  const boxes = book.web.locate(quote || line || '')
  if (!boxes?.length) return { ...to, layout: 'unplaced' }
  const { x, y } = boxes[0]
  return {
    kind: quote ? 'passage' : 'page',
    label: 'Saved webpage',
    page: 0,
    layout: 'html',
    x,
    y,
    ...(quote ? { boxes } : {}),
  }
}
export function folderItems(book: Paper): Note[] {
  const folder = book.folder
  if (!folder) return []
  return folder.notes
    .filter((n) => book.web || n.to.page < book.sheets.length)
    .map(({ id, owner, mine, author, ...n }) => ({
      ...sourceFields(book),
      ...n,
      to: webLocation(book, n.to, n.quote),
      id: folderId(book.id, owner, id),
      origin: { kind: 'folder', author, readOnly: !mine || !folder.writable, owner, uuid: id },
    }))
}
export function generalNote(book: Paper, data?: Imported['general']): Note | undefined {
  if (!data?.text) return
  return {
    ...sourceFields(book),
    id: 'item/' + book.id,
    pinned: false,
    text: data.text,
    quote: '',
    colour: 'Lilac',
    created: data.created,
    updated: data.created,
    to: { kind: 'page', page: 0, y: 0, label: 'Document note' },
    origin: { kind: 'zotero', author: data.author, readOnly: true, unplaced: true },
  }
}
export function importedNote(
  book: Paper,
  mark: Imported['marks'][number],
  page: number,
  regions: Rect[],
): Note | undefined {
  const boxes = regions
    .filter(
      (r) =>
        Number.isFinite(r.x + r.y + r.w + r.h) && r.x < 1 && r.y < 1 && r.x + r.w > 0 && r.y + r.h > 0,
    )
    .map((r) => ({
      x: clamp(r.x),
      y: clamp(r.y),
      w: clamp(r.x + r.w) - clamp(r.x),
      h: clamp(r.y + r.h) - clamp(r.y),
    }))
  if (!boxes.length) return
  const { x, y } = boxes[0]
  return {
    ...sourceFields(book),
    id: 'zotero/' + book.id + '/' + mark.key,
    pinned: false,
    text: mark.text,
    quote: mark.quote,
    colour: mark.colour === '#ff6666' ? 'Rose' : 'Honey',
    created: mark.created,
    updated: mark.updated,
    to: {
      kind: mark.highlight ? 'passage' : 'page',
      ...(book.web ? { layout: 'html' } : {}),
      page,
      x,
      y,
      label: mark.highlight ? 'Highlight' : 'Zotero note',
      ...(mark.highlight ? { boxes } : {}),
    },
    origin: {
      kind: 'zotero',
      readOnly: true,
      author: mark.author,
      tint: mark.colour,
      tags: mark.tags,
      web: !!mark.selector,
    },
  }
}
export function attribution(n: Note) {
  if (!n.origin) return ''
  const { kind, author } = n.origin
  return [author, kind === 'zotero' ? 'Zotero' : 'Folder note'].filter(Boolean).join(' · ')
}
