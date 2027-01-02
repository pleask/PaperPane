import { useId, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  Globe,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Plus,
  RotateCw,
  X,
} from 'lucide-react'
import { loc, pagePlace, sourceExcerpt } from './core.ts'
import type { Paper } from './paper.ts'
import type { Pick } from './side.tsx'
import type { EvidenceItem, Research, ResearchSource } from './researchTypes.ts'
import { SectionView } from './SectionView.tsx'
import type { ViewerProps } from './Viewer.tsx'
import { ClipView } from './ClipView.tsx'
import { Icon } from './widgets.tsx'
import './answer.css'

type Props = {
  uid: string
  study: Research
  followUp?: boolean
  onFollowUp?: () => void
  reader: { hover: ViewerProps['hover']; select: ViewerProps['select']; external: (url: string) => void }
  fold: boolean
  books: Map<string, Paper>
  collapse: () => void
  close: () => void
  retry: () => void
  stop: () => void
  pick: Pick
}

function Evidence({
  item,
  book,
  pick,
  reader,
  open,
  toggle,
}: {
  item: EvidenceItem
  book?: Paper
  reader: Props['reader']
  pick: Pick
  open: boolean
  toggle: () => void
}) {
  const id = useId()
  const { to, section, text } = item
  const source = item.source || item.title || book?.title || 'Source paper'
  const title = item.title || book?.title || source
  const page = to.page + 1
  const quote = to.kind === 'passage'
  const target = useMemo(() => sourceExcerpt(to), [to])
  const printed = target.asPrinted && !!book?.sheets[to.page]
  const [plain, setPlain] = useState(false)
  const [zoom, setZoom] = useState(1)
  const sectionName =
    section?.detail &&
    /\p{L}/u.test(section.detail) &&
    /^(Section|Appendix) /.test(section.label) &&
    !section.detail.startsWith(section.label)
      ? section.label + ' · ' + section.detail
      : section?.label
  if (item.web)
    return (
      <div className="answer-evidence" data-evidence={item.id}>
        <button
          type="button"
          className="evidence-web web-link"
          onClick={() => reader.external(item.web!)}
          title={title}
          aria-label={'Open web source ' + title}
        >
          <Globe size={14} />
          <span>
            <strong>{source}</strong>
            {title}
          </span>
          <ArrowUpRight size={14} />
        </button>
      </div>
    )
  return (
    <div className="answer-evidence" data-evidence={item.id}>
      <div className="evidence-line">
        <button
          className="evidence-toggle"
          aria-expanded={open}
          aria-controls={id}
          title={title}
          onClick={toggle}
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>{source}</span>
          {!quote && <span>{to.label}</span>}
        </button>
        {to.layout === 'unplaced' ? (
          <span className="evidence-page">Saved text</span>
        ) : book ? (
          <button
            className="evidence-pdf"
            aria-label={
              book.web ? 'Open ' + source + ' webpage' : 'Open ' + source + ' PDF at page ' + page
            }
            title={'Open ' + title + (book.web ? '' : ' at page ' + page) + ' in the sidebar'}
            onClick={() => {
              // A figure's anchor can be its caption, far below the artwork.
              // Show that page from the top. For text, highlight the exact lines.
              pick(book, {
                ...pagePlace(to.page, to.kind === 'figure' ? 0 : to.y),
                label: title,
                boxes: to.boxes,
              })
            }}
          >
            {book.web ? 'Webpage' : 'p. ' + page} <ArrowUpRight size={12} />
          </button>
        ) : (
          <span className="evidence-page">{to.layout === 'html' ? 'Webpage' : 'p. ' + page}</span>
        )}
      </div>
      {open && (
        <div id={id} className="evidence-body">
          {book ? (
            <>
              {printed && !plain ? (
                <SectionView
                  book={book}
                  initial={{ page: to.page, y: to.y }}
                  highlight={target}
                  zoom={zoom}
                  setZoom={setZoom}
                  onPos={() => {}}
                  version={book.ready ? 2 : 1}
                  select={reader.select}
                  hover={reader.hover}
                  follow={(link) => {
                    if (link.url) reader.external(link.url)
                    else if (link.to) pick(book, link.to, link.excerpt)
                  }}
                />
              ) : (
                <ClipView book={book} to={to} excerpt={text} />
              )}
              <div className="evidence-actions">
                {section && (
                  <button
                    className="evidence-section"
                    title={'Open ' + sectionName + ' in the sidebar'}
                    onClick={() => pick(book, section)}
                  >
                    <BookOpen size={13} />
                    <span>{sectionName}</span>
                  </button>
                )}
                {printed && !book.web && (
                  <button
                    className="evidence-mode"
                    onClick={() => setPlain(!plain)}
                    title={plain ? 'Read in the original PDF' : 'Read or copy the extracted text'}
                  >
                    {plain ? 'Show PDF' : 'Show text'}
                  </button>
                )}
                <button
                  className="evidence-clip"
                  title="Keep this excerpt separately in the sidebar"
                  onClick={() => pick(book, printed ? target : to, text)}
                >
                  <Plus size={13} /> Keep {quote ? 'passage' : to.kind}
                </button>
              </div>
            </>
          ) : (
            <>
              {text && <blockquote className="clip-passage">{text}</blockquote>}
              <small>
                {quote
                  ? 'Reopen the document to see this excerpt in context.'
                  : 'Only the extracted text is available. Reopen the document for the original layout.'}
              </small>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Unavailable({
  sources,
  main,
  books,
  pick,
}: {
  sources: ResearchSource[]
  main: string
  books: Map<string, Paper>
  pick: Pick
}) {
  if (!sources.length) return null
  return (
    <details className="answer-gaps">
      <summary>
        {sources.length === 1 ? '1 paper unavailable' : sources.length + ' papers unavailable'}
      </summary>
      {sources.map(({ ref, topic, error, from }, i) => {
        const owner = books.get(from ?? main)
        const name = ref.paperTitle || (ref.label !== 'Reference' ? ref.label : topic)
        return (
          <div key={i}>
            <div>
              <strong>{name}</strong>
              {error && <span>{error}</span>}
            </div>
            {owner && (
              <button
                className="tlink"
                title={'Try opening ' + name + ' again'}
                aria-label={'Retry ' + name}
                onClick={() => pick(owner, ref)}
              >
                <RotateCw size={13} /> Retry
              </button>
            )}
          </div>
        )
      })}
    </details>
  )
}

export function AnswerView({
  uid,
  study,
  followUp,
  onFollowUp,
  fold,
  books,
  collapse,
  close,
  retry,
  stop,
  pick,
  reader,
}: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const { status, question, summary, progress, sources, limitation, evidence, findings } = study
  const working = status === 'working'
  const interrupted = status === 'failed' || status === 'stopped'
  const bodyId = 'item-' + uid
  const failed = [
    ...new Map(
      sources
        .filter((s) => s.status === 'unavailable')
        .map((s) => [(s.from ?? study.mainId) + '/' + loc(s.ref), s]),
    ).values(),
  ]
  const incoming = working ? evidence.filter((item) => item.bookId !== study.mainId) : []
  const byId = new Map(evidence.map((e) => [e.id, e]))
  // If synthesis stopped, keep the material already retrieved, clearly labelled.
  const rows = findings.length
    ? findings
    : !working && evidence.length
      ? [{ heading: 'Retrieved excerpts', answer: '', evidence: evidence.map((item) => item.id) }]
      : []
  const seen = new Set<string>()
  const groups = rows.map((finding, index) => {
    // Give the original study priority over the paper citing it. A repeated
    // source stays accessible without showing the same passage over and over.
    const entries = Array.from(new Set(finding.evidence))
      .flatMap((id) => {
        const item = byId.get(id)
        return item ? [item] : []
      })
      .sort((a, b) => Number(a.bookId === study.mainId) - Number(b.bookId === study.mainId))
    const excerpts = entries.map((item, n) => {
      const key = index + '-' + item.id
      const first = !seen.has(item.id)
      seen.add(item.id)
      return { key, item, open: expanded[key] ?? (first && (n === 0 || item.to.kind !== 'passage')) }
    })
    return { finding, excerpts }
  })
  const all = groups.flatMap((g) => g.excerpts)
  const visible = all.some((e) => e.open)
  return (
    <section
      className={'stack-item clipped answer-view' + (fold ? ' folded' : '')}
      data-kind="answer"
      data-turn={study.explain ? 'explanation' : 'question'}
      data-status={status}
      aria-label={'Answer to ' + question}
    >
      <div className="stack-heading">
        <button
          className="stack-toggle"
          aria-expanded={!fold}
          aria-controls={bodyId}
          title={question}
          onClick={collapse}
        >
          {fold ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          <span className="stack-caption">
            <strong>{question}</strong>
          </span>
        </button>
        {fold && working && <LoaderCircle className="spinner" size={14} aria-label={progress} />}
        {onFollowUp && !study.explain && !working && (
          <Icon
            className={followUp ? 'on' : ''}
            label={followUp ? 'Mark question resolved in PaperLedge' : 'Follow up in PaperLedge'}
            icon={followUp ? BookmarkCheck : Bookmark}
            size={15}
            onClick={onFollowUp}
          />
        )}
        <Icon className="stack-remove" label="Remove answer" icon={X} size={15} onClick={close} />
      </div>
      {!fold && (
        <div id={bodyId} className="stack-body">
          {(working || interrupted) && (
            <div className="answer-progress">
              {working && <LoaderCircle size={15} className="spinner" />}
              <span role="status">
                {progress ||
                  (working ? 'Searching…' : status === 'failed' ? 'Search failed.' : 'Search stopped.')}
              </span>
              {working ? (
                <button className="tlink answer-cancel" onClick={stop}>
                  Cancel
                </button>
              ) : (
                <button className="tlink answer-retry" onClick={retry}>
                  <RotateCw size={13} /> Try again
                </button>
              )}
            </div>
          )}
          {incoming.length > 0 && (
            <details className="answer-context">
              <summary>
                Read{' '}
                {incoming.length === 1
                  ? 'the first source excerpt'
                  : incoming.length + ' source excerpts'}
              </summary>
              {incoming.map((item) => (
                <Evidence
                  key={item.id}
                  item={item}
                  book={books.get(item.bookId)}
                  reader={reader}
                  pick={pick}
                  open={expanded[item.id] ?? false}
                  toggle={() => setExpanded((old) => ({ ...old, [item.id]: !old[item.id] }))}
                />
              ))}
            </details>
          )}
          {study.selected && (
            <details className="answer-context">
              <summary>Selected passage</summary>
              <blockquote className="clip-passage">{study.selected}</blockquote>
            </details>
          )}
          {summary && <p className="answer-summary">{summary}</p>}
          {status === 'complete' && !summary && !rows.length && !limitation && (
            <p className="answer-limit">No relevant excerpts were found.</p>
          )}
          {limitation && (!interrupted || limitation !== progress) && (
            <p className="answer-limit">{limitation}</p>
          )}
          <Unavailable sources={failed} main={study.mainId} books={books} pick={pick} />
          {all.length > 2 && (
            <div className="answer-count">
              <span>
                {seen.size} {seen.size === 1 ? 'excerpt' : 'excerpts'}
              </span>
              <button
                className="tlink"
                onClick={() => setExpanded(Object.fromEntries(all.map((e) => [e.key, !visible])))}
              >
                {visible ? 'Collapse excerpts' : 'Expand excerpts'}
              </button>
            </div>
          )}
          {groups.map(({ finding, excerpts }, i) => (
            <article key={i} className="answer-finding">
              {finding.heading && <h3>{finding.heading}</h3>}
              {finding.answer && <p>{finding.answer}</p>}
              {excerpts.map(({ key, item, open }) => (
                <Evidence
                  key={key}
                  item={item}
                  book={books.get(item.bookId)}
                  reader={reader}
                  pick={pick}
                  open={open}
                  toggle={() => setExpanded((old) => ({ ...old, [key]: !open }))}
                />
              ))}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
