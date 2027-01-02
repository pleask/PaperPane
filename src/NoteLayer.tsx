import { NotePreviews, useNoteHints } from './NotePreview.tsx'
import { createContext, useContext, type CSSProperties, type ReactNode } from 'react'
import { MessageSquareText } from 'lucide-react'
import type { Jump, Rect, Row } from './core.ts'
import { selectedColumn } from './columns.ts'
import type { Note } from './notes.ts'
import { noteLabel, notePages } from './notes.ts'

type Mark = Jump & { note: Note; first: boolean; ink: boolean }
type Marks = Map<string, Map<number, Mark[]>>

const NoteContext = createContext<{ marks: Marks; edit: (note: Note) => void }>({
  marks: new Map(),
  edit: () => {},
})
export function NoteProvider({
  marks,
  edit,
  children,
}: {
  marks: Marks
  edit: (note: Note) => void
  children: ReactNode
}) {
  return (
    <NoteContext.Provider value={{ marks, edit }}>
      <NotePreviews>{children}</NotePreviews>
    </NoteContext.Provider>
  )
}

export function noteMarks(notes: Note[]) {
  const marks: Marks = new Map()
  for (const note of notes) {
    if (note.deleted || note.origin?.unplaced) continue
    const source = marks.get(note.source) ?? new Map<number, Mark[]>()
    marks.set(note.source, source)
    for (const to of notePages(note.to)) {
      const items = source.get(to.page) ?? []
      source.set(to.page, items)
      const rects = to.boxes?.length
        ? to.boxes
        : [to.regions?.[0]?.rect ?? { x: to.x ?? 0.1, y: to.y, w: 0, h: 0 }]
      // Viewer uses ink for hit testing. Keep wide strips transparent to clicks
      // on underlying content and let the pin on each page open the same note.
      const ink = !!to.boxes?.length && to.kind !== 'region'
      rects.forEach((rect, i) =>
        items.push({ to, rect, excerpt: note.quote, note, first: i === 0, ink }),
      )
    }
  }
  return marks
}

export function usePageNotes(id: string, page: number, clip?: Rect) {
  const { marks, edit } = useContext(NoteContext)
  const pageMarks = marks.get(id)?.get(page)
  const points = clip
    ? pageMarks?.filter(
        ({ rect: r }) =>
          r.y + r.h / 2 >= clip.y &&
          r.y + r.h / 2 <= clip.y + clip.h &&
          r.x + r.w / 2 >= clip.x &&
          r.x + r.w / 2 <= clip.x + clip.w,
      )
    : pageMarks
  return { points, edit }
}

export function NoteLayer({
  points,
  rows,
  linked,
  edit,
  height,
  clipped,
  trimmed,
}: {
  points: Mark[]
  rows?: Row[]
  linked?: string
  edit: (note: Note) => void
  height: number
  clipped: boolean
  trimmed: boolean
}) {
  const hints = useNoteHints()
  const margins: Record<'left' | 'right', number[]> = { left: [], right: [] }
  const pinned: { x: number; y: number }[] = []
  return (
    <>
      {points.map(({ note, to, rect, first, ink }, i) => {
        // Text remains selectable. Only the small margin button consumes a click.
        const position: CSSProperties = {
          left: rect.x * 100 + '%',
          top: rect.y * 100 + '%',
          width: rect.w * 100 + '%',
          height: rect.h * 100 + '%',
        }
        const label = noteLabel(note)
        let top = Math.max(2, Math.min(rect.y * height - 2, height - 23))
        const anchored =
          note.origin?.kind === 'zotero' && !ink && !note.origin?.web && note.to.x !== undefined
        if (first && anchored) {
          const taken = () =>
            pinned.some((p) => Math.abs(p.x - rect.x) < 0.038 && Math.abs(p.y - top) < 21)
          while (taken() && top < height - 43) top += 21
          while (taken() && top > 22) top -= 21
          pinned.push({ x: rect.x, y: top })
        }
        // Notes aligned on opposite sides have independent margin tracks.
        const side = (first && rows && selectedColumn(rows, rect)) || 'left'
        if (first && !anchored) {
          const occupied = margins[side]
          while (occupied.some((y) => Math.abs(y - top) < 21) && top < height - 43) top += 21
          while (occupied.some((y) => Math.abs(y - top) < 21) && top > 22) top -= 21
          occupied.push(top)
        }
        return (
          <span
            key={note.id + '-' + i}
            data-note-colour={note.colour}
            style={
              note.origin?.tint
                ? ({ '--tint': note.origin.tint, '--stripe': note.origin.tint } as CSSProperties)
                : undefined
            }
          >
            {!!to?.boxes?.length && <span className="note-ink" style={position} />}
            {first && !clipped && (
              <button
                type="button"
                className={
                  'note-pin' +
                  (trimmed && !anchored ? ' slim' : '') +
                  (linked === note.id ? ' linked-note' : '')
                }
                style={{
                  top,
                  [anchored ? 'left' : side]: anchored
                    ? 'clamp(0px, ' + rect.x * 100 + '%, calc(100% - 19px))'
                    : trimmed
                      ? '6.6%'
                      : '3.6%',
                }}
                {...hints.onNote(note)}
                aria-label={'Read note: ' + label}
                onClick={(e) => {
                  e.stopPropagation()
                  edit(note)
                }}
              >
                <MessageSquareText size={13} />
              </button>
            )}
          </span>
        )
      })}
    </>
  )
}
