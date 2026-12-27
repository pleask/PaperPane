import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Copy,
  LoaderCircle,
  MessageCircleQuestion,
  NotebookPen,
  Highlighter,
  Pin,
  Plus,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react'
import type { Selected } from './Viewer.tsx'
import type { Paper } from './paper.ts'
import type { Pick } from './side.tsx'
import type { Research } from './researchTypes.ts'
import { clamp, sourceExcerpt } from './core.ts'
import { mod, native } from './platform.ts'
import { ClipView } from './ClipView.tsx'
import './selection.css'

type Props = {
  selection: Selected
  study?: Research
  books: Map<string, Paper>
  auto: boolean
  add: () => void
  note: (highlight?: boolean) => void
  ask: () => void
  pin: () => void
  explain: () => void
  close: () => void
  pick: Pick
}

// Keep the toolbar at the selection's edge while the answer grows away from it.
function useAnchor(bounds: DOMRect, withPanel: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = ref.current!
    function position() {
      const gap = 9
      const w = window.innerWidth,
        h = window.innerHeight
      const top = Math.min(
        (document.querySelector('.toolbar')?.getBoundingClientRect().bottom || 0) + gap,
        h / 4,
      )
      const above = bounds.top - gap - top,
        below = h - bounds.bottom - 2 * gap
      const up = above >= (withPanel ? Math.min(320, h * 0.45) : 48) || above > below
      const min = withPanel ? 168 : root.offsetHeight
      const maxHeight = Math.min(h - top - gap, Math.max(min, up ? above : below))
      root.dataset.side = up ? 'above' : 'below'
      root.style.maxHeight = maxHeight + 'px'
      const x = bounds.left + (bounds.width - root.offsetWidth) / 2
      root.style.left = clamp(x, gap, w - root.offsetWidth - gap) + 'px'
      root.style.top = up ? 'auto' : clamp(bounds.bottom + gap, top, h - maxHeight - gap) + 'px'
      root.style.bottom = up ? clamp(h - bounds.top + gap, gap, h - maxHeight - top) + 'px' : 'auto'
    }
    position()
    const resize = new ResizeObserver(position)
    resize.observe(root)
    window.addEventListener('resize', position)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', position)
    }
  }, [bounds, withPanel])
  return ref
}

function Explanation({
  study,
  books,
  pick,
  pin,
}: {
  study: Research
  books: Map<string, Paper>
  pick: Pick
  pin: () => void
}) {
  const cited = study.findings.flatMap((f) => f.evidence)
  const evidence = study.evidence
    .filter((e) => (!cited.length || cited.includes(e.id)) && books.has(e.bookId))
    .sort((a, b) => cited.indexOf(a.id) - cited.indexOf(b.id))
  const visual = evidence.find((e) => e.to.kind !== 'passage')
  const original = evidence.find((e) => e.bookId !== study.mainId)
  const item = original ?? visual ?? evidence[0]
  const book = item && books.get(item.bookId)
  const findings = study.findings.filter((f) => f.answer && f.answer !== study.summary)
  return (
    <div className="selection-explanation">
      <div className="selection-title">
        <strong>Explanation</strong>
        <button
          className="selection-pin"
          title="Pin the explanation and its sources to the sidebar"
          onClick={pin}
        >
          <Pin size={13} /> Pin explanation
        </button>
      </div>
      <div
        className="selection-content"
        tabIndex={0}
        aria-label="Explanation and supporting evidence"
        aria-live="polite"
      >
        {study.summary && <p>{study.summary}</p>}
        {findings.map(({ heading, answer }, i) => (
          <p key={i}>
            {heading && <strong>{heading} </strong>}
            {answer}
          </p>
        ))}
        {!study.summary && !findings.length && !study.limitation && (
          <p>No explanation was available for this selection.</p>
        )}
        {study.limitation && <small>{study.limitation}</small>}
        {item && book && (
          <>
            <button
              className="selection-source"
              title={'Open ' + (item.title || book.title) + ' excerpt in the sidebar'}
              onClick={() => pick(book, sourceExcerpt(item.to), item.text)}
            >
              <span>{item.source || item.title || book.title}</span>
              {item.to.kind !== 'passage' && <span>· {item.to.label}</span>}
              p. {item.to.page + 1} <ArrowUpRight size={12} />
            </button>
            {item.to.kind !== 'passage' && <ClipView book={book} to={item.to} excerpt={item.text} />}
          </>
        )}
      </div>
    </div>
  )
}

export function SelectionPopover({
  selection,
  study,
  books,
  auto,
  add,
  note,
  ask,
  pin,
  explain,
  close,
  pick,
}: Props) {
  const panel = !!native && !!(study || auto)
  const anchor = useAnchor(selection.bounds, panel)
  const [copyError, setCopyError] = useState<Selected>()
  const selected = useRef(selection)
  selected.current = selection
  const state = panel ? study?.status || 'waiting' : 'idle'
  const pending = state === 'waiting' || state === 'working'
  async function copy() {
    try {
      await navigator.clipboard.writeText(selection.quote)
      if (anchor.current && selected.current === selection) close()
    } catch {
      setCopyError(selection)
    }
  }
  return (
    <div
      ref={anchor}
      className={'selection selection-popover' + (panel ? ' with-panel' : '')}
      data-status={state}
      role="group"
      aria-label="Selected passage"
      onMouseDown={(e) => {
        if (e.button === 0 && (e.target as Element).closest('button')) e.preventDefault()
      }}
    >
      <div className="selection-toolbar">
        <button onClick={add} title="Save just the selected text in the sidebar">
          <Plus size={15} />
          Add to sidebar
        </button>
        <button onClick={() => note()} title="Write a note about this passage">
          <NotebookPen size={14} />
          Note
        </button>
        <button onClick={() => note(true)} title="Highlight in Notes" aria-label="Highlight in Notes">
          <Highlighter size={14} />
        </button>
        {native && !panel && (
          <button onClick={explain} title="Explain this passage with Terra">
            <Sparkles size={14} />
            Explain
          </button>
        )}
        {native && (
          <button onClick={ask} title="Ask about the selected passage">
            <MessageCircleQuestion size={15} />
            Ask
          </button>
        )}
        <button onClick={copy} title="Copy selection" aria-label="Copy selection">
          {copyError === selection ? 'Use ' + mod + 'C' : <Copy size={14} />}
        </button>
        {panel && (
          <button
            onClick={close}
            aria-label={pending ? 'Cancel explanation' : 'Close explanation'}
            title={pending ? 'Cancel explanation' : 'Close explanation'}
          >
            <X size={15} />
          </button>
        )}
      </div>
      {panel &&
        (state === 'complete' && study ? (
          <Explanation {...{ study, books, pick, pin }} />
        ) : pending && study?.preview ? (
          <div className="selection-explanation" aria-busy="true">
            <div className="selection-title">
              <strong>Explanation</strong>
              <LoaderCircle size={14} className="spinner" />
            </div>
            <div className="selection-content explanation-preview">
              <p>{study.preview}</p>
            </div>
          </div>
        ) : (
          <div className="selection-progress">
            {pending && <LoaderCircle size={14} className="spinner" />}
            <span role="status">
              {study?.progress ||
                (pending ? 'Explaining this passage…' : 'Couldn’t explain this passage.')}
            </span>
            {!pending && (
              <button className="selection-retry" onClick={explain}>
                <RotateCw size={13} />
                Try again
              </button>
            )}
          </div>
        ))}
    </div>
  )
}
