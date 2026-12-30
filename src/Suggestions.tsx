import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { ScanLine } from 'lucide-react'
import { loc } from './core.ts'
import type { Paper } from './paper.ts'
import { stamp, type Card } from './stack.ts'
import {
  rankReferences,
  referenceKey,
  selectReferences,
  visual,
  type Suggestion,
} from './suggestions.ts'
import type { Anchor, ViewHandle } from './Viewer.tsx'
import './suggestions.css'

export type PreviewControls = {
  collapse: () => void
  record: (card: Card) => void
}
type Render = (card: Card, controls: PreviewControls) => ReactNode

// A preview has its own short-lived reading state. In particular it never
// enters the saved stack, the notebook, or the context of an Ask request.
function Preview({
  book,
  item,
  compact,
  render,
}: {
  book: Paper
  item: Suggestion
  compact: boolean
  render: Render
}) {
  const { to } = item
  const [initial] = useState(() => stamp(book, to, '', Math.max(0, to.y - 0.022)))
  const current = useRef(initial)
  const [folded, fold] = useState<boolean>()
  const collapsed = folded ?? (compact || !visual(to))
  return render(
    { ...current.current, fold: collapsed },
    {
      collapse: () => fold(!collapsed),
      record: (card) => {
        current.current = card
      },
    },
  )
}

export function Suggestions({
  book,
  pos,
  view,
  cards,
  dismissed,
  enabled,
  toggle,
  render,
}: {
  book: Paper
  pos: Anchor
  view: RefObject<ViewHandle | null>
  cards: Card[]
  dismissed: ReadonlySet<string>
  enabled: boolean
  toggle: () => void
  render: Render
}) {
  const [items, setItems] = useState<Suggestion[]>()
  const [revision, resume] = useReducer((n) => n + 1, 0)
  const results = useRef<HTMLDivElement>(null)
  const ready = book.ready && enabled
  useEffect(() => {
    if (!ready) {
      setItems(undefined)
      return
    }
    // The viewer reports a new anchor after scrolling pauses. Allow another
    // beat for trackpad momentum before starting any new PDF renders.
    const timer = window.setTimeout(() => {
      const list = results.current
      if (book.stopped || !list) return
      // Don't move the target under a pointer, a keyboard reader or an
      // enlarged preview. Check the DOM here as removing a focused button
      // (Keep, Dismiss) does not always dispatch blur.
      if (list.matches(':hover') || list.querySelector(':focus-visible, dialog[open]')) return
      const views = view.current?.pagesInView?.() ?? []
      const next = rankReferences(book, views)
      setItems((prev) => {
        if (
          next.length === prev?.length &&
          next.every((v, i) => v.to === prev[i].to && v.rect === prev[i].rect)
        )
          return prev
        return next
      })
    }, 320)
    return () => clearTimeout(timer)
  }, [ready, book, pos, view, revision])

  const kept = new Set(cards.filter((card) => card.id === book.id).map((card) => referenceKey(card.to)))
  const shown = selectReferences(items ?? [], kept, dismissed)
  const first = shown[0] && referenceKey(shown[0].to)
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0
  }, [first])
  const compact = !!cards.length
  const from = [...new Set(shown.map((item) => item.from + 1))].sort((a, b) => a - b)
  const context =
    from.length === 1 ? 'Mentioned on p. ' + from[0] : 'Mentioned on pp. ' + from.join(', ')
  return (
    <section className="suggestions" aria-label="Reading suggestions" data-compact={compact}>
      <div className="suggestions-heading">
        <ScanLine size={16} />
        <strong>{enabled ? 'Suggested' : 'Suggest references'}</strong>
        {enabled && (
          <span>
            {!ready ? 'Indexing…' : !items ? '' : shown.length ? context : 'No matches in view'}
          </span>
        )}
        <button
          type="button"
          className="suggestions-switch"
          role="switch"
          aria-checked={enabled}
          aria-label="Suggest references as I read"
          title="Suggest figures, tables, equations and sections mentioned on screen. Works offline."
          onClick={toggle}
        >
          <span />
        </button>
      </div>
      {!compact && (!enabled || (ready && items && !shown.length)) && (
        <p>
          {enabled
            ? 'Figures, tables and equations will appear here when the text refers to them.'
            : 'Preview figures, tables and equations as you read. Suggestions stay on this device.'}
        </p>
      )}
      {enabled && (
        <div
          className="suggestions-list"
          data-scroll=""
          ref={results}
          onMouseLeave={resume}
          onBlur={resume}
        >
          {shown.map((item, index) => (
            <Preview
              key={loc(item.to)}
              book={book}
              item={item}
              compact={compact || index >= 2}
              render={render}
            />
          ))}
        </div>
      )}
    </section>
  )
}
