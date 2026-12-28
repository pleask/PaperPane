import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FocusEvent,
  type MouseEvent,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'
import { clamp, type Rect } from './core.ts'
import { attribution } from './folderNotes.ts'
import type { Note } from './notes.ts'

type Preview = { note: Note; anchor: HTMLElement; line?: Rect }
type Hints = {
  show: (note: Note, anchor: HTMLElement, line?: Rect, keyboard?: boolean) => void
  hide: () => void
}
const HintsContext = createContext<Hints>({ show: () => {}, hide: () => {} })

export function useNoteHints() {
  const hints = useContext(HintsContext)
  return {
    ...hints,
    onNote: (note: Note) => ({
      onMouseEnter: (e: MouseEvent<HTMLElement>) => hints.show(note, e.currentTarget),
      onMouseLeave: hints.hide,
      onFocus: (e: FocusEvent<HTMLElement>) => {
        if (e.currentTarget.matches(':focus-visible')) hints.show(note, e.currentTarget, undefined, true)
      },
      onBlur: hints.hide,
      onClickCapture: hints.hide,
    }),
  }
}

export function NotePreviews({ children }: { children: ReactNode }) {
  // One timer for the entire workspace. Crossing a run of pins shouldn't
  // leave a stack of delayed previews over the document.
  const [shown, setShown] = useState<Preview>()
  const timer = useRef(0)
  const hints = useMemo(() => {
    function hide() {
      window.clearTimeout(timer.current)
      setShown(undefined)
    }
    function show(note: Note, anchor: HTMLElement, line?: Rect, keyboard?: boolean) {
      hide()
      const open = () => {
        if (anchor.isConnected && !window.getSelection()?.toString().trim())
          setShown({ note, anchor, line })
      }
      if (keyboard) open()
      else timer.current = window.setTimeout(open, line ? 310 : 180)
    }
    return { show, hide }
  }, [])
  useEffect(() => {
    const events = ['scroll', 'pointerdown', 'resize', 'blur', 'keydown', 'dragstart']
    for (const event of events) window.addEventListener(event, hints.hide, true)
    return () => {
      for (const event of events) window.removeEventListener(event, hints.hide, true)
      window.clearTimeout(timer.current)
    }
  }, [hints])
  return (
    <HintsContext.Provider value={hints}>
      {children}
      {shown && createPortal(<PreviewCard {...shown} close={hints.hide} />, document.body)}
    </HintsContext.Provider>
  )
}

function PreviewCard({ note, anchor, line, close }: Preview & { close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current!
    const place = () => {
      if (!anchor.isConnected || !anchor.getClientRects().length) return close()
      const r = anchor.getBoundingClientRect()
      const x = r.left + (line ? line.x * r.width : 0)
      const y = r.top + (line ? line.y * r.height : 0)
      const width = line ? line.w * r.width : r.width
      const height = line ? line.h * r.height : r.height
      const pad = 12
      const w = el.offsetWidth,
        h = el.offsetHeight
      let left = x + width + pad,
        top = y - 8
      if (line || (left + w > innerWidth - pad && x < w + 2 * pad)) {
        left = x + (width - w) / 2
        top = y + height + pad
        if (top + h > innerHeight - pad) top = y - h - pad
      } else if (left + w > innerWidth - pad) left = x - w - pad
      el.style.left = clamp(left, pad, innerWidth - w - pad) + 'px'
      el.style.top = clamp(top, pad, innerHeight - h - pad) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    observer.observe(el)
    return () => observer.disconnect()
  }, [anchor, line, close])
  const comment = note.text.trim().replace(/^#{1,6}\s+/gm, '')
  const quote = note.quote.trim()
  return (
    <div
      className="note-hover-card"
      role="tooltip"
      ref={box}
      data-note-colour={note.colour}
      style={note.origin?.tint ? ({ '--stripe': note.origin.tint } as CSSProperties) : undefined}
    >
      <div className="note-hover-credit">
        {attribution(note) || (comment ? 'Your note' : 'Highlight')}
      </div>
      {comment && <div className="note-hover-comment">{comment.slice(0, 1800)}</div>}
      {quote && quote !== comment && <div className="note-hover-excerpt">{quote.slice(0, 1200)}</div>}
      {!comment && !quote && <div className="note-hover-comment">{note.to.detail || note.to.label}</div>}
    </div>
  )
}
