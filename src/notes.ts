import { attribution, webLocation } from './folderNotes.ts'
import { clamp, normal, pagePlace, shorten, type Place, type Pos, type Row } from './core.ts'
import type { Paper } from './paper.ts'

export const colours = ['Honey', 'Lilac', 'Sage', 'Sky', 'Rose'] as const
export type Colour = (typeof colours)[number]
export type Note = {
  id: string
  source: string
  sourceContent?: string
  contextContent?: string
  title: string
  file: string
  // Also find a note on a cited PDF in the notebook of the paper being read.
  context: string
  to: Place
  stamp: number
  line?: { text: string; x: number; y: number }
  quote: string
  text: string
  colour: Colour
  pinned: boolean
  created: number
  updated: number
  deleted?: number
  origin?: {
    kind: 'zotero' | 'folder'
    readOnly: boolean
    author: string
    owner?: string
    uuid?: string
    tint?: string
    tags?: string[]
    unplaced?: boolean
    web?: boolean
  }
  folderPending?: boolean
}

export function pageNote(at: Pos): Place {
  return { ...pagePlace(at.page, clamp(at.y)), label: 'Page ' + (at.page + 1) }
}

// A margin selection is one note, even when its ink spans several PDF pages.
// Project the geometry for the viewer and PDF export, leaving the note intact.
export function notePages(to: Place): Place[] {
  if (to.layout === 'unplaced') return []
  if (to.kind !== 'region' || !to.regions?.length) return [to]
  const pages = new Map<number, Place & { boxes: NonNullable<Place['boxes']> }>()
  for (const { page, rect } of to.regions) {
    if (rect.w <= 0 || rect.h <= 0) continue
    const existing = pages.get(page)
    if (existing) existing.boxes.push(rect)
    else pages.set(page, { ...to, page, x: rect.x, y: rect.y, boxes: [rect] })
  }
  return [...pages.values()]
}

export function newNote(
  book: Paper,
  context: string,
  to: Place,
  quote = '',
  colour: Colour = 'Honey',
): Note {
  const now = Date.now()
  const first = to.boxes?.[0] ?? to.regions?.[0]?.rect ?? to
  const candidates =
    book.sheets[to.page]?.rows.filter((r) => r.text.length >= 12 && Math.abs(first.y - r.y) < 0.055) ??
    []
  const distance = (row: Row) =>
    Math.abs(row.y - first.y) +
    (first.x === undefined ? 0 : Math.max(0, row.x - first.x, first.x - row.x - row.w) * 0.35)
  const row = candidates.sort((a, b) => distance(a) - distance(b))[0]
  // Persist the location and excerpt, never the PDF, pages, assistant
  // history, annotation URLs or any live document objects.
  const { page, x, y, label, kind, key, boxes, regions, detail } = to
  return {
    id: crypto.randomUUID(),
    source: book.id,
    sourceContent: book.contentId,
    context,
    title: book.title,
    file: book.name,
    stamp: book.stamp,
    to: {
      page,
      x,
      y,
      label,
      kind,
      key,
      boxes,
      regions,
      detail: detail?.slice(0, 1500),
      ...(book.web ? { layout: 'html' } : {}),
    },
    line: row ? { text: normal(row.text).slice(0, 95), x: row.x, y: row.y } : undefined,
    quote: quote.trim(),
    text: '',
    colour,
    pinned: false,
    created: now,
    updated: now,
  }
}

// Named links survive re-typesetting. For a selected passage, track an
// adjacent printed line and shift the original boxes with it. Keep the
// stored anchor intact in case a temporary draft lacks the passage.
export function location(note: Note, book: Paper): Place {
  const { to, line } = note
  if (book.web) {
    const changed = note.sourceContent && note.sourceContent !== book.contentId
    return webLocation(book, changed ? { ...to, layout: undefined } : to, note.quote, line?.text)
  }
  if (!book.ready || note.stamp === book.stamp) return to
  const named = to.key && book.destinations.get(to.key)
  if (named && named.kind === to.kind && to.kind !== 'passage') return named
  const fallback = { ...to, page: clamp(to.page, 0, book.sheets.length - 1) }
  if (!line || to.regions) return fallback
  const start = fallback.page
  for (let i = 0; i < book.sheets.length; i++) {
    const pages = i === 0 ? [start] : [start - i, start + i]
    for (const page of pages) {
      const rows = book.sheets[page]?.rows.filter((r) => normal(r.text).startsWith(line.text))
      if (!rows?.length) continue
      const cost = (r: Row) => Math.abs(r.y - line.y) + Math.abs(r.x - line.x)
      const row = rows.sort((a, b) => cost(a) - cost(b))[0]
      const dy = row.y - line.y,
        dx = row.x - line.x
      return {
        ...to,
        page,
        y: clamp(to.y + dy),
        x: to.x === undefined ? undefined : clamp(to.x + dx),
        boxes: to.boxes?.map((r) => ({
          ...r,
          x: clamp(r.x + dx, 0, 1 - r.w),
          y: clamp(r.y + dy, 0, 1 - r.h),
        })),
      }
    }
  }
  return fallback
}

// Prefer the same path for a revised manuscript. An identical file the
// reader has opened at a new path can also recover its notes. No directory
// scan or fuzzy title match is involved.
const placed = new WeakMap<Paper, WeakMap<Place, Place>>()
export function anchors(
  notes: Note[],
  books: Map<string, Paper>,
  revisions: Record<string, string> = {},
) {
  const opened = new Map<string, Paper>()
  for (const book of books.values()) if (book.contentId) opened.set(book.contentId, book)
  return notes.map((n) => {
    // Folder annotations are bound to this exact document, including when
    // another open file has identical bytes.
    if (n.origin) {
      const book = books.get(n.source)
      if (n.origin.kind === 'folder' && book?.web && n.to.layout !== 'html')
        return { ...n, to: webLocation(book, n.to, n.quote, n.line?.text) }
      return n
    }
    const source =
      books.get(n.source) ??
      opened.get(revisions[n.source]) ??
      (n.sourceContent ? opened.get(n.sourceContent) : undefined)
    const context =
      books.get(n.context) ??
      opened.get(revisions[n.context]) ??
      (n.contextContent ? opened.get(n.contextContent) : undefined)
    const origin = context?.id ?? n.context
    if (!source) return origin === n.context ? n : { ...n, context: origin }
    let to = n.to
    if (source.ready && (n.stamp !== source.stamp || (source.web && n.to.layout !== 'html'))) {
      let cache = placed.get(source)
      if (!cache) placed.set(source, (cache = new WeakMap()))
      to = cache.get(n.to) ?? location(n, source)
      cache.set(n.to, to)
    }
    if (to === n.to && origin === n.context && source.id === n.source) return n
    return { ...n, to, source: source.id, context: origin, file: source.name, title: source.title }
  })
}

export const belongs = (n: Note, id: string) => n.context === id || n.source === id
export const noteTags = (text: string) => [
  ...new Set(Array.from(text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu), (m) => m[1].toLowerCase())),
]
export const taskPattern = /^(\s*[-*]\s+)\[([ xX])\]\s+(.*)$/
export function tasks(text: string) {
  return text.split('\n').filter((line) => taskPattern.exec(line)?.[2] === ' ').length
}
export function checkTask(text: string, index: number) {
  const lines = text.split('\n')
  if (lines[index])
    lines[index] = lines[index].replace(
      taskPattern,
      (_all, before, done, rest) => before + (done === ' ' ? '[x] ' : '[ ] ') + rest,
    )
  return lines.join('\n')
}
export type NoteFilter = 'All' | 'Pinned' | 'To do' | 'Highlights' | 'Trash'
export type NoteScope = 'paper' | 'all'
export type NoteOrder = 'page' | 'recent'
export function findNotes(
  notes: Note[],
  paper: string,
  scope: NoteScope,
  query: string,
  filter: NoteFilter,
  order: NoteOrder,
) {
  const terms = normal(query).toLowerCase().split(/\s+/).filter(Boolean)
  const results = notes.filter((n) => {
    if (scope === 'paper' && !belongs(n, paper)) return false
    if (Boolean(n.deleted) !== (filter === 'Trash')) return false
    if (filter === 'Pinned' && !n.pinned) return false
    if (filter === 'To do' && !tasks(n.text)) return false
    if (filter === 'Highlights' && !n.quote && !(n.to.kind === 'region' && n.to.regions?.length))
      return false
    if (!terms.length) return true
    const searchable = normal(
      [
        n.title,
        n.file,
        n.to.label,
        n.to.detail,
        n.quote,
        n.text,
        n.to.layout || n.origin?.web ? sourceLabel(n) : 'p. ' + (n.to.page + 1),
        n.colour,
        attribution(n),
        ...(n.origin?.tags || []),
      ].join(' '),
    ).toLowerCase()
    return terms.every((t) =>
      t.startsWith('#')
        ? noteTags(n.text).some((tag) => tag.startsWith(t.slice(1)))
        : searchable.includes(t),
    )
  })
  return results.sort((a, b) => {
    if (filter === 'Trash') return (b.deleted || 0) - (a.deleted || 0)
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    if (order === 'recent') return b.updated - a.updated
    if (a.source !== b.source)
      return a.source === paper ? -1 : b.source === paper ? 1 : a.title.localeCompare(b.title)
    return a.to.page - b.to.page || a.to.y - b.to.y || a.created - b.created
  })
}
export function noteLabel(n: Note) {
  return shorten(
    (n.origin?.author ? n.origin.author + ' · ' : '') +
      (n.text
        .trim()
        .split('\n')[0]
        ?.replace(/^#+\s+/, '') ||
        n.quote ||
        n.to.label),
    90,
  )
}
export function sourceLabel(n: Note, to = n.to) {
  if (n.origin?.unplaced) return n.to.label
  if (to.layout === 'unplaced') return 'Original position unavailable'
  if (to.layout === 'html' || n.origin?.web)
    return ['passage', 'page'].includes(to.kind) ? 'Saved webpage' : to.label
  const last = to.kind === 'region' ? to.regions?.at(-1)?.page : undefined
  if (last !== undefined && last > to.page) return 'Pages ' + (to.page + 1) + '–' + (last + 1)
  const page = 'p. ' + (to.page + 1)
  if (['passage', 'page'].includes(to.kind)) return page
  return to.label + ' · ' + page
}

export function markdown(notes: Note[]) {
  const groups = new Map<string, Note[]>()
  for (const n of notes) {
    if (n.deleted) continue
    if (!groups.has(n.source)) groups.set(n.source, [])
    groups.get(n.source)!.push(n)
  }
  const blocks: string[] = []
  for (const group of groups.values()) {
    const { title, file } = group[0]
    blocks.push('# ' + normal(title), normal(file))
    for (const n of group) {
      blocks.push('## ' + normal(sourceLabel(n)) + (n.pinned ? ' · Pinned' : ''))
      if (n.origin) blocks.push(attribution(n))
      const quote = n.quote || (n.to.kind === 'footnote' ? n.to.detail : '')
      if (quote)
        blocks.push(
          quote
            .split(/\r?\n/)
            .map((s) => '> ' + s)
            .join('\n'),
        )
      if (n.text.trim()) blocks.push(n.text.trim())
    }
  }
  return blocks.join('\n\n') + '\n'
}
