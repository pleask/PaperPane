import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Columns2,
  MoveHorizontal,
  Globe,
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
import type { PublicReview } from './useExplanation.ts'
import type { Research } from './researchTypes.ts'
import { clamp, sourceExcerpt } from './core.ts'
import { mod, native } from './platform.ts'
import { modelName } from './model.ts'
import { regionClipboardImage } from './visualEvidence.ts'
import { ClipView } from './ClipView.tsx'
import './selection.css'

type Props = {
  selection: Selected
  study?: Research
  review?: PublicReview
  books: Map<string, Paper>
  auto: boolean
  add: () => void
  note: (highlight?: boolean) => void
  ask: () => void
  pin: () => void
  explain: () => void
  close: () => void
  pick: Pick
  external: (url: string) => void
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
        ((
          root.closest('main')?.querySelector('.document-tabs') ??
          root.closest('main')?.querySelector('.toolbar')
        )?.getBoundingClientRect().bottom || 0) + gap,
        h / 4,
      )
      const above = bounds.top - gap - top,
        below = h - bounds.bottom - 2 * gap
      const up = above >= (withPanel ? Math.min(320, h * 0.45) : root.offsetHeight) || above > below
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
  external,
  pin,
}: {
  study: Research
  books: Map<string, Paper>
  pick: Pick
  external: (url: string) => void
  pin: () => void
}) {
  const cited = study.findings.flatMap((f) => f.evidence)
  const web = study.evidence.filter((e) => e.web && cited.includes(e.id))
  const evidence = study.evidence
    .filter((e) => (!cited.length || cited.includes(e.id)) && books.has(e.bookId))
    .sort((a, b) => cited.indexOf(a.id) - cited.indexOf(b.id))
  const visual = evidence.find((e) => e.to.kind !== 'passage')
  const original = evidence.find((e) => e.bookId !== study.mainId)
  // Keep the most useful source first, but also show the page that supports
  // a paper-specific fact when the definition came from somewhere else.
  const first = original ?? visual ?? evidence[0]
  const links = first
    ? [
        first,
        ...evidence.filter(
          (e) => e.bookId !== first.bookId || e.to.page !== first.to.page || e.to.kind !== first.to.kind,
        ),
      ]
    : []
  const visualBook = visual && books.get(visual.bookId)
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
        {web.map((e) => (
          <button
            type="button"
            key={e.id}
            className="selection-source web-link"
            title={e.title}
            aria-label={'Open web source ' + e.title}
            onClick={() => external(e.web!)}
          >
            <Globe size={12} />
            <span>{e.source}</span>
            <ArrowUpRight size={12} />
          </button>
        ))}
        {links.map((item) => {
          const book = books.get(item.bookId)
          return (
            book && (
              <button
                key={item.id}
                type="button"
                className="selection-source"
                title={'Open ' + (item.title || book.title) + ' excerpt in the sidebar'}
                onClick={() => pick(book, sourceExcerpt(item.to), item.text)}
              >
                <span>{item.source || item.title || book.title}</span>
                {item.to.kind !== 'passage' && <span>· {item.to.label}</span>}
                {book.web ? 'Webpage' : 'p. ' + (item.to.page + 1)} <ArrowUpRight size={12} />
              </button>
            )
          )
        })}
        {visual && visualBook && <ClipView book={visualBook} to={visual.to} excerpt={visual.text} />}
      </div>
    </div>
  )
}

export function SelectionPopover({
  selection,
  study,
  review,
  books,
  auto,
  add,
  note,
  ask,
  pin,
  explain,
  close,
  external,
  pick,
}: Props) {
  const panel = !!native && !!(study || auto)
  const anchor = useAnchor(selection.bounds, panel)
  const [copyError, setCopyError] = useState<Selected>()
  const selected = useRef(selection)
  selected.current = selection
  const state = panel ? study?.status || 'waiting' : 'idle'
  const pending = state === 'waiting' || state === 'working'
  const region = selection.at.kind === 'region'
  const imageOnly = region && !selection.quote
  const { scope } = selection
  async function copy() {
    try {
      if (imageOnly) {
        const image = regionClipboardImage(selection.book, selection.at)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])
      } else await navigator.clipboard.writeText(selection.quote)
      if (anchor.current && selected.current === selection) close()
    } catch {
      setCopyError(selection)
    }
  }
  useLayoutEffect(() => {
    if (!region) return
    // Unlike a browser text selection, the selected bands have no DOM Range.
    function copySelection(e: KeyboardEvent) {
      if (!anchor.current?.isConnected) return
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'c' || e.shiftKey || e.altKey) return
      if (window.getSelection()?.toString() || document.querySelector('dialog[open]')) return
      if ((e.target as Element)?.closest?.('input,textarea,[contenteditable=true]')) return
      e.preventDefault()
      if (!e.repeat) void copy()
    }
    document.addEventListener('keydown', copySelection)
    return () => document.removeEventListener('keydown', copySelection)
  }, [selection])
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
      {scope && (
        <div className="selection-scope" role="group" aria-label="Selection width">
          <button
            type="button"
            aria-pressed={!scope.fullWidth}
            onClick={() => scope.fullWidth && scope.choose(false)}
          >
            <Columns2 size={13} aria-hidden="true" />
            {scope.side === 'left' ? 'Left column' : 'Right column'}
          </button>
          <button
            type="button"
            aria-pressed={scope.fullWidth}
            onClick={() => !scope.fullWidth && scope.choose(true)}
            title="Include both columns. Shift-drag in the margin to select the full width."
          >
            <MoveHorizontal size={13} aria-hidden="true" />
            Full width
          </button>
        </div>
      )}
      <div className="selection-toolbar">
        <button
          onClick={add}
          title={
            region
              ? 'Keep the original PDF strip in the sidebar'
              : selection.book.web
                ? 'Keep this passage in the sidebar'
                : 'Save just the selected text in the sidebar'
          }
        >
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
          <button onClick={explain} title={'Explain this passage with ' + modelName()}>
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
        <button
          onClick={copy}
          title={imageOnly ? 'Copy selection as an image' : 'Copy selection'}
          aria-label="Copy selection"
        >
          {copyError === selection ? region ? 'Retry copy' : 'Use ' + mod + 'C' : <Copy size={14} />}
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
        (pending && review ? (
          <form
            key={review.kind + review.suggestion}
            className="selection-explanation public-review"
            onSubmit={(event) => {
              event.preventDefault()
              review.finish(String(new FormData(event.currentTarget).get('query') || ''))
            }}
          >
            <label>
              Review the {review.kind} to search publicly
              <input
                name="query"
                aria-label="Public search"
                required
                maxLength={review.kind === 'name' ? 90 : review.kind === 'term' ? 100 : 220}
                defaultValue={review.suggestion}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <p>The search can use this text and related public terms. Leave out private details.</p>
            <div>
              <button type="button" onClick={() => review.finish('')}>
                Keep private
              </button>
              <button type="submit" className="primary">
                Search publicly
              </button>
            </div>
          </form>
        ) : state === 'complete' && study ? (
          <Explanation {...{ study, books, pick, pin, external }} />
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
