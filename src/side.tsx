import { SectionView } from './SectionView.tsx'
import { TextView } from './TextView'
import { useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileInput,
  Maximize,
  NotebookPen,
  Pin,
  Minimize,
  Type,
  WandSparkles,
  X,
} from 'lucide-react'
import { loc, type Place, type Jump } from './core.ts'
import { native } from './platform.ts'
import { Icon, Modal, Zoom } from './widgets.tsx'
import { Viewer, type Hover, type Selected, type ViewHandle } from './Viewer.tsx'
import type { Paper } from './paper.ts'
import { ClipView } from './ClipView.tsx'
import { clipLabel } from './clips.ts'
import { describe, isClip, type Card } from './stack.ts'
import { CitationStatus } from './Citation.tsx'
import { CitationEvidence, type EvidenceContext } from './CitationEvidence.tsx'
import type { LinkedPlace } from './noteJump.ts'

export type Pick = (book: Paper, to: Place, excerpt?: string, link?: Jump) => void

export function CardView({
  card,
  book,
  evidence,
  highlights,
  version,
  record,
  pick,
  promote,
  annotate,
  suggestion,
  hover,
  setActive,
  close,
  collapse,
  external,
  replace,
  select,
  selection,
  retry,
  stop,
}: {
  card: Card
  evidence?: EvidenceContext
  highlights?: Map<number, Jump[]>
  book: Paper
  version: number
  record: (c: Card) => void
  pick: Pick
  promote: (card: Card) => void
  annotate: (page: number) => void
  suggestion?: { from: number; pin: (card: Card) => void }
  hover: (t?: Hover) => void
  setActive: (id?: string) => void
  close: () => void
  collapse: () => void
  external: (url: string) => void
  replace?: () => void
  select: (s?: Selected) => void
  selection?: Selected
  retry: () => void
  stop: () => void
}) {
  const [reading, setReading] = useState(!book.web && !!card.text)
  const [z, zoom] = useState(card.zoom),
    [full, setFull] = useState(card.full || false),
    [n, page] = useState(card.at.page)
  const current = useRef(card)
  current.current = {
    ...card,
    at: card.id === current.current.id ? current.current.at : card.at,
    zoom: z,
    text: reading,
    full,
  }
  const update = (values: Partial<Card>) => {
    current.current = { ...current.current, ...values }
    record(current.current)
  }
  const pdf = useRef<ViewHandle>(null)
  const [temporary, setTemporary] = useState<LinkedPlace>()
  function previewEvidence(to?: LinkedPlace) {
    setTemporary(to)
    if (!to) return
    const at = {
      page: to.page,
      y: Math.max(0, to.y - 0.055),
      x: to.x == null ? undefined : Math.max(0, to.x - 0.05),
    }
    update({ at, text: false })
    setReading(false)
    pdf.current?.jump(at)
  }
  function capturePosition() {
    const at = pdf.current?.current()
    if (!at) return
    update({ at })
    page(at.page)
  }
  const { to, lookup } = card
  const bounded =
    to.kind === 'section' ||
    to.kind === 'appendix' ||
    !!to.asPrinted ||
    (!!book.web && to.kind === 'passage' && !!to.boxes?.length)
  const clipped = isClip(to) && !bounded && !lookup
  const printed =
    !book.web && clipped && to.kind !== 'passage' && to.kind !== 'region' && to.kind !== 'footnote'
      ? clipLabel(book, to)
      : undefined
  const { name, summary } = describe(card, book, printed)
  const type = card.citation || to.kind === 'page' ? 'paper' : to.kind
  const bodyId = 'item-' + card.uid
  const DocumentView = bounded ? SectionView : Viewer
  return (
    <section
      className={
        'stack-item ' +
        (card.fold ? 'folded' : '') +
        (clipped ? ' clipped' : '') +
        (bounded ? ' bounded' : '') +
        (lookup ? ' pending' : '')
      }
      data-kind={type}
      aria-label={suggestion ? 'Suggested ' + name : name}
      onMouseEnter={() => setActive(loc(card.citation?.ref ?? to))}
      onMouseLeave={() => setActive()}
    >
      <div className="stack-heading">
        <button
          className="stack-toggle"
          aria-expanded={!card.fold}
          aria-controls={bodyId}
          title={[name, summary].filter(Boolean).join(' · ')}
          onClick={() => {
            capturePosition()
            collapse()
          }}
        >
          {card.fold ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          <span className="stack-caption">
            <strong>{name}</strong>
            {to.layout === 'unplaced' ? (
              <span>Original position unavailable</span>
            ) : (
              summary && (card.fold || !clipped) && <span>{summary}</span>
            )}
          </span>
          {suggestion && (
            <span
              className="suggestion-badge"
              title={'Suggested from page ' + (suggestion.from + 1)}
              aria-hidden="true"
            >
              <WandSparkles size={14} />
              <span>Suggested</span>
            </span>
          )}
        </button>
        {!lookup && to.layout !== 'unplaced' && (
          <button
            className="stack-open"
            title="Open in main pane"
            aria-label={'Open ' + name + ' in main pane'}
            onClick={() => {
              capturePosition()
              promote(current.current)
            }}
          >
            <span>{book.web ? 'Webpage' : 'p. ' + (n + 1)}</span>
            <ArrowUpRight size={13} />
          </button>
        )}
        {suggestion ? (
          <button
            className="pin-reference"
            aria-label={'Pin ' + name + ' to sidebar'}
            title="Pin to sidebar"
            onClick={() => {
              capturePosition()
              suggestion.pin(current.current)
            }}
          >
            <Pin size={13} /> Pin
          </button>
        ) : (
          !lookup &&
          to.layout !== 'unplaced' && (
            <Icon
              className="stack-annotate"
              label={'Add note to ' + name}
              icon={NotebookPen}
              size={14}
              onClick={() => {
                capturePosition()
                annotate(n)
              }}
            />
          )
        )}
        <Icon
          className="stack-remove"
          label={(suggestion ? 'Dismiss ' : 'Remove ') + name}
          icon={X}
          size={15}
          onClick={close}
        />
      </div>
      {!card.fold && (
        <div id={bodyId} className="stack-body">
          {lookup ? (
            <CitationStatus
              progress={lookup}
              retry={retry}
              attach={replace!}
              external={external}
              stop={stop}
            />
          ) : clipped ? (
            <ClipView
              book={book}
              to={printed ? { ...to, ...printed } : to}
              excerpt={card.excerpt}
              preview={!!suggestion}
            />
          ) : (
            <>
              <div className="cardmeta">
                <small title={book.title}>{book.title}</small>
                <span className="card-tools">
                  {replace && (
                    <Icon
                      icon={FileInput}
                      label="Choose a different PDF for this citation"
                      size={14}
                      onClick={replace}
                    />
                  )}
                  {!book.web && (
                    <Icon
                      icon={Type}
                      size={14}
                      label={reading ? 'Show original PDF' : 'Read extracted text'}
                      className={reading ? 'on' : ''}
                      onClick={() => {
                        capturePosition()
                        setReading(!reading)
                        update({ text: !reading })
                      }}
                    />
                  )}
                  {!book.web && !reading && (
                    <Icon
                      label={full ? 'Trim page margins' : 'Show full page width'}
                      icon={full ? Minimize : Maximize}
                      size={13}
                      onClick={() => {
                        setFull(!full)
                        update({ full: !full })
                      }}
                    />
                  )}
                  <Zoom
                    web={!!book.web}
                    small
                    value={z}
                    on={(v) => {
                      update({ zoom: v })
                      zoom(v)
                    }}
                  />
                </span>
              </div>
              {evidence && card.citation && !book.web && (
                <CitationEvidence
                  key={[evidence.click?.id, book.stamp, book.contentId].join(':')}
                  {...evidence}
                  book={book}
                  reference={card.citation.ref.label}
                  excerpt={card.excerpt}
                  preview={previewEvidence}
                />
              )}
              {reading && !bounded ? (
                <TextView
                  book={book}
                  to={to}
                  initial={current.current.at}
                  zoom={z}
                  onPage={(at) => {
                    update({ at })
                    page(at.page)
                  }}
                  showPdf={(at) => {
                    update({ at, text: false })
                    setReading(false)
                  }}
                />
              ) : (
                <DocumentView
                  ref={bounded ? undefined : pdf}
                  {...(bounded
                    ? {
                        reading,
                        onShowPdf: (at: import('./core.ts').Pos) => {
                          update({ at, text: false })
                          setReading(false)
                        },
                      }
                    : {})}
                  book={book}
                  highlights={to.asPrinted ? undefined : highlights}
                  key={card.id}
                  version={version}
                  side
                  full={full}
                  initial={current.current.at}
                  zoom={z}
                  setZoom={(v) => {
                    zoom(v)
                    update({ zoom: v })
                  }}
                  highlight={temporary ?? to}
                  onPos={(at) => {
                    update({ at, zoom: z })
                    page(at.page)
                  }}
                  select={select}
                  selection={selection}
                  follow={(l) => {
                    if (l.url) external(l.url)
                    else if (l.to) pick(book, l.to, l.excerpt, l)
                  }}
                  hover={hover}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}

export function External({ url, close }: { url: string; close: () => void }) {
  return (
    <Modal title="Open external link?" onClose={close}>
      <p>This address will open in your default browser.</p>
      <div className="url">{url}</div>
      <footer>
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          onClick={() => {
            if (native) void native.external(url)
            else window.open(url, '_blank', 'noopener,noreferrer')
            close()
          }}
        >
          <ExternalLink size={15} />
          Open link
        </button>
      </footer>
    </Modal>
  )
}
