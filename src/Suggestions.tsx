import { useEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react'
import { WandSparkles } from 'lucide-react'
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

export function SuggestionSwitch({ enabled, toggle }: { enabled: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className="suggestions-switch"
      role="switch"
      aria-checked={enabled}
      aria-label="Suggest references as I read"
      title="Suggest figures, tables, equations and sections as you read. Works offline."
      onClick={toggle}
    >
      <WandSparkles size={14} aria-hidden="true" />
      <span className="switch-label">Suggestions</span>
      <span className="switch-track" aria-hidden="true" />
    </button>
  )
}

export type PreviewControls = {
  from: number
  collapse: () => void
  record: (card: Card) => void
}
type Render = (card: Card, controls: PreviewControls) => ReactNode

// A preview has its own short-lived reading state. In particular it never
// enters the saved stack, the notebook, or the context of an Ask request.
function Preview({ book, item, render }: { book: Paper; item: Suggestion; render: Render }) {
  const { to } = item
  const [initial] = useState(() => stamp(book, to, '', Math.max(0, to.y - 0.022)))
  const current = useRef(initial)
  const [folded, fold] = useState(!visual(to))
  return render(
    { ...current.current, fold: folded },
    {
      from: item.from,
      collapse: () => fold(!folded),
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
  render,
}: {
  book: Paper
  pos: Anchor
  view: RefObject<ViewHandle | null>
  cards: Card[]
  dismissed: ReadonlySet<string>
  render: Render
}) {
  const [items, setItems] = useState<Suggestion[]>([])
  const [revision, resume] = useReducer((n) => n + 1, 0)
  const results = useRef<HTMLDivElement>(null)
  // Pinning or dismissing the last hovered item can remove it without
  // dispatching mouseleave or blur. Catch up with any deferred scroll.
  useEffect(() => {
    // Allow trackpad momentum to settle before starting new PDF renders.
    const timer = window.setTimeout(() => {
      if (book.stopped) return
      // Only a preview in use should defer updates. The saved cards and
      // composer share the sidebar but don't affect this check.
      const list = results.current
      if (list?.matches(':hover') || list?.querySelector(':focus-visible, dialog[open]')) return
      const next = rankReferences(book, view.current?.pagesInView?.() ?? [])
      setItems((prev) => {
        if (
          next.length === prev.length &&
          next.every((v, i) => v.to === prev[i].to && v.rect === prev[i].rect)
        )
          return prev
        return next
      })
    }, 320)
    return () => clearTimeout(timer)
  }, [book, pos, view, revision, cards.length, dismissed])

  const kept = new Set(cards.filter((card) => card.id === book.id).map((card) => referenceKey(card.to)))
  const shown = selectReferences(items, kept, dismissed)
  if (!shown.length) return null
  return (
    <div
      className="suggestions"
      role="group"
      aria-label="Reading suggestions"
      ref={results}
      onMouseLeave={resume}
      onBlur={resume}
    >
      {shown.map((item) => (
        <Preview key={referenceKey(item.to)} book={book} item={item} render={render} />
      ))}
    </div>
  )
}
