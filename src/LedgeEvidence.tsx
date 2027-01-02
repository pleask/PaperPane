import { ArrowUpLeft, ChevronDown, ChevronRight, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { LedgePassage, LinkedPlace } from './noteJump.ts'
import './ledge-evidence.css'

export type EvidenceLink = {
  passage: LedgePassage
  to?: LinkedPlace
  notice?: string
}

// Keep this view outside the saved sidebar, notebook and Ask context. It
// belongs to this tab alone and vanishes on close, reload or quit.
export function LedgeEvidence({
  link,
  jump,
  close,
  snapshot,
}: {
  link: EvidenceLink
  jump: (place: LinkedPlace) => void
  close: () => void
  snapshot: boolean
}) {
  const [folded, fold] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    fold(false)
    if (content.current) content.current.scrollTop = 0
  }, [link])
  const { passage, to, notice } = link
  const { question, title, quote, other } = passage
  return (
    <section className="ledge-evidence" aria-label="Evidence from PaperLedge">
      <header>
        <button aria-expanded={!folded} onClick={() => fold(!folded)}>
          {folded ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          {other ? 'Comparing passages' : 'Question from PaperLedge'}
        </button>
        <button className="icon" aria-label="Close PaperLedge evidence" onClick={close}>
          <X size={15} />
        </button>
      </header>
      {!folded && (
        <div ref={content} className="ledge-passages">
          <h2>{question}</h2>
          <div className="ledge-source">
            <strong>{title}</strong>
            {to && (
              <button onClick={() => jump(to)} title="Return to the source">
                <ArrowUpLeft size={14} />
                {snapshot ? 'Snapshot' : 'p. ' + (to.page + 1)}
              </button>
            )}
          </div>
          <blockquote>{quote}</blockquote>
          {notice && <small>{notice}</small>}
          {other && (
            <>
              <div className="ledge-source">
                <strong>{other.title}</strong>
                <span>{other.page === undefined ? 'Snapshot' : 'p. ' + (other.page + 1)}</span>
              </div>
              <blockquote>{other.quote}</blockquote>
            </>
          )}
        </div>
      )}
    </section>
  )
}
