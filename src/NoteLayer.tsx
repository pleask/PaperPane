import { createContext, useContext, type CSSProperties } from 'react'
import { MessageSquareText } from 'lucide-react'
import type { Jump, Rect } from './core.ts'
import type { Note } from './notes.ts'
import { noteLabel } from './notes.ts'

type Mark = Jump & { note: Note; first: boolean; ink: boolean }
type Marks = Map<string, Map<number, Mark[]>>

export const NoteContext = createContext<{ marks: Marks; edit: (note: Note) => void }>({
  marks: new Map(),
  edit: () => {},
})
export function noteMarks(notes: Note[]) {
  const marks: Marks = new Map()
  for (const note of notes) {
    if (note.deleted) continue
    const { to } = note
    const source = marks.get(note.source) ?? new Map<number, Mark[]>()
    marks.set(note.source, source)
    const items = source.get(to.page) ?? []
    source.set(to.page, items)
    const rects = to.boxes?.length
      ? to.boxes
      : [to.regions?.[0]?.rect ?? { x: to.x ?? 0.1, y: to.y, w: 0, h: 0 }]
    rects.forEach((rect, i) =>
      items.push({ to, rect, excerpt: note.quote, note, first: i === 0, ink: !!to.boxes?.length }),
    )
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
  edit,
  height,
  clipped,
  trimmed,
}: {
  points: Mark[]
  edit: (note: Note) => void
  height: number
  clipped: boolean
  trimmed: boolean
}) {
  const occupied: number[] = []
  return (
    <>
      {points.map(({ note, rect, first, ink }, i) => {
        // Text remains selectable. Only the small margin button consumes a click.
        const position: CSSProperties = {
          left: rect.x * 100 + '%',
          top: rect.y * 100 + '%',
          width: rect.w * 100 + '%',
          height: rect.h * 100 + '%',
        }
        const label = noteLabel(note)
        let top = Math.max(2, Math.min(rect.y * height - 2, height - 23))
        if (first) {
          while (occupied.some((y) => Math.abs(y - top) < 21) && top < height - 43) top += 21
          while (occupied.some((y) => Math.abs(y - top) < 21) && top > 22) top -= 21
          occupied.push(top)
        }
        return (
          <span key={note.id + '-' + i} data-note-colour={note.colour}>
            {ink && <span className="note-ink" style={position} />}
            {first && !clipped && (
              <button
                type="button"
                className={'note-pin' + (trimmed ? ' slim' : '')}
                style={{ top, left: trimmed ? '6.6%' : '3.6%' }}
                title={label}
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
