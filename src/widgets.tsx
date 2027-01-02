import { useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  FileText,
  Hash,
  Image as FigureIcon,
  List,
  Minus,
  PanelRightOpen,
  Plus,
  Quote,
  Search,
  Sigma,
  Superscript,
  Table2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { clamp, find, shorten, loc, type Kind, type Place } from './core.ts'
import type { Paper } from './paper.ts'
import { mod, native, shiftMod } from './platform.ts'
export function Icon({
  icon: Glyph,
  label,
  className = '',
  size = 16,
  ...props
}: { icon: LucideIcon; label: string; size?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={'icon ' + className} aria-label={label} title={label} {...props}>
      <Glyph size={size} />
    </button>
  )
}
export function Mark({ kind }: { kind: Kind }) {
  const Glyph = {
    footnote: Superscript,
    region: FigureIcon,
    figure: FigureIcon,
    table: Table2,
    section: Hash,
    appendix: BookOpen,
    equation: Sigma,
    citation: Quote,
    page: FileText,
    passage: ChartNoAxesCombined,
  }[kind]
  return (
    <span className={'kind ' + kind}>
      <Glyph size={16} />
    </span>
  )
}
export function Zoom({
  value,
  on,
  small = false,
  web = false,
}: {
  value: number
  on: (z: number) => void
  small?: boolean
  web?: boolean
}) {
  const reset = web ? 'Reset text size' : 'Fit width'
  return (
    <div className={'zoom ' + (small ? 'compact' : '')}>
      <Icon
        icon={Minus}
        label="Zoom out"
        disabled={value <= 0.6}
        onClick={() => on(clamp(value - 0.12, 0.6, 3))}
      />
      <button className="pct" title={reset} aria-label={reset} onClick={() => on(1)}>
        {value === 1 && !web ? (small ? 'Fit' : 'Fit width') : Math.round(value * 100) + '%'}
      </button>
      <Icon
        icon={Plus}
        label="Zoom in"
        disabled={value >= 3}
        onClick={() => on(clamp(value + 0.12, 0.6, 3))}
      />
    </div>
  )
}
export function Pages({ book, page, go }: { book: Paper; page: number; go: (n: number) => void }) {
  const [draft, setDraft] = useState<string>()
  const v = draft ?? String(page + 1)
  return (
    <div className="pages">
      <Icon
        size={15}
        icon={ChevronLeft}
        label="Previous page"
        disabled={!page}
        onClick={() => go(page - 1)}
      />
      <input
        id="page-input"
        aria-label="Go to page"
        value={v}
        onFocus={(e) => {
          // The scroll counter updates after the paper settles. Hold the
          // selected number steady until the reader finishes typing.
          setDraft(e.currentTarget.value)
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const n = parseInt(v, 10)
            if (n >= 1 && n <= book.sheets.length) go(n - 1)
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') e.currentTarget.blur()
        }}
        onBlur={() => setDraft(undefined)}
      />
      <span>/</span>
      <span>{book.sheets.length}</span>
      <Icon
        size={15}
        icon={ChevronRight}
        label="Next page"
        disabled={page === book.sheets.length - 1}
        onClick={() => go(page + 1)}
      />
    </div>
  )
}
export function Modal({
  children,
  onClose,
  title,
  wide = false,
}: {
  children: ReactNode
  onClose: () => void
  title: string
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className={wide ? 'wide' : ''}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
      aria-label={title}
    >
      <div className="modal-body">
        <div className="modal-title">
          <h2>{title}</h2>
          <Icon icon={X} label="Close" onClick={onClose} />
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Help({ close }: { close: () => void }) {
  return (
    <Modal title="Reading in PaperPane" onClose={close}>
      <p>
        Open one or more documents in tabs with the + button. Each tab keeps its place, notes and
        sidebar. To read two documents side by side, choose <strong>Open alongside</strong> in the title
        menu or drop a file on the sidebar.
      </p>
      <p>
        Click a reference to open it at the top of the sidebar. Click its name to collapse or expand it,
        or × to remove it. Select text or drag in either page margin to open the same menu. Choose{' '}
        <strong>Add to sidebar</strong> to keep the words you selected or, after a margin drag, the
        original strip of the PDF, including any diagrams and equations.
      </p>
      <p>
        Click a figure, table or equation in the sidebar to enlarge it. Click the page number at the top
        right to open that page in the main pane.
      </p>
      <p>
        Use the wand at the bottom of the sidebar to turn on <strong>Suggestions</strong>. Previews
        appear below your items and change as you scroll the PDF. Choose <strong>Pin</strong> to keep one
        at the top or × to dismiss it for this tab. Suggestions work offline.
      </p>
      {native && (
        <>
          <p>
            Sections end at the next heading of the same or higher level. Click a citation to open the
            full paper. When the bibliography gives no direct link, PaperPane can look up a published
            title on OpenAlex and arXiv when online lookups are enabled. ChatGPT or a configured search
            service can also look for open copies.
          </p>
          <p>
            {native?.providers && (
              <>
                Choose <strong>AI providers</strong> in the document title menu to add a model.{' '}
              </>
            )}
            {native?.account && <>You can also sign in with ChatGPT in the sidebar. </>}
            Ask a question at the bottom of the sidebar. You can refer to earlier answers, open PDFs and
            saved items, even when folded. Close an item to leave it out of future questions.{' '}
            <strong>Follow citations</strong> lets PaperPane look up additional papers.
            {native.model && (
              <>
                {' '}
                To change the model for all tabs, click its name below the question or choose{' '}
                <strong>AI model</strong> in the document title menu.
              </>
            )}
          </p>
        </>
      )}
      <p>
        Select a passage to highlight it or write a note. Use the notebook icon to search your notes,
        follow a page number back to its source or export a copy. In dark mode, the document menu lets
        you keep the original PDF colours.
      </p>
      <div className="keylist">
        {[
          [mod + 'O / ' + mod + 'T', 'Open documents in new tabs'],
          [mod + 'W', 'Close the current tab'],
          [shiftMod + 'T', 'Reopen a closed tab'],
          ['Ctrl+Tab', 'Next tab (add Shift for previous)'],
          [mod + '1–9', 'Switch tabs (9 selects the last)'],
          [shiftMod + 'O', 'Open a document alongside'],
          [mod + 'F', 'Find text'],
          [mod + 'N', 'Note on selection or current page'],
          [shiftMod + 'N', 'Show notes'],
          [shiftMod + 'H', 'Highlight in Notes'],
          ...(native ? [[mod + 'K', 'Ask about this paper']] : []),
          [mod + 'G', 'Go to a page'],
          [shiftMod + 'L', 'Show contents, figures and tables'],
          [mod + '\\', 'Show or hide the sidebar'],
          [mod + '+ / −', 'Zoom in or out'],
          [mod + '0', 'Fit width'],
          [mod + 'click', 'Jump within the main paper'],
          ['Esc', 'Dismiss a preview or dialogue'],
          [mod + '/', 'Show keyboard shortcuts'],
        ].map(([k, d]) => (
          <div key={k}>
            <span>{d}</span>
            <kbd>{k}</kbd>
          </div>
        ))}
      </div>
      {native && (
        <>
          <p>
            Highlight text to see an explanation, then choose <strong>Pin explanation</strong> to keep it
            alongside. If the paper leaves a term unexplained, PaperPane can check its references and
            look for an original paper online. If those sources leave a gap, it searches the web for the
            concept. Select an author’s name to look up their research and see the sources. You can turn
            these options off in the document title menu.
          </p>
          <p>
            Your selected model receives your question or selection, relevant excerpts and, if enabled,
            PDF crops. Follow-ups include earlier answers from the same provider profile. Web searches
            use a paper title, a short public term or a selected author’s name and field. PaperPane
            checks the pages it cites.
          </p>
        </>
      )}
    </Modal>
  )
}
export function Drawer({
  book,
  mode,
  version,
  onClose,
  onJump,
  openSide,
  initial,
}: {
  book: Paper
  mode: 'find' | 'outline'
  version: number
  initial?: string
  onClose: () => void
  onJump: (t: Place) => void
  openSide: (to: Place) => void
}) {
  const [tab, setTab] = useState('Contents'),
    [query, setQuery] = useState(initial || ''),
    [cursor, setCursor] = useState(-1)
  const [matches, setMatches] = useState<ReturnType<typeof find>>([])
  const results = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const t = setTimeout(() => {
      setMatches(book.web?.find(query) ?? find(book.sheets, query))
      setCursor(-1)
      results.current?.scrollTo(0, 0)
    }, 130)
    return () => clearTimeout(t)
  }, [book, version, query])
  const nav =
    tab === 'Contents'
      ? book.outline
      : book.places.filter((t) => t.kind === 'figure' || t.kind === 'table')
  const hits = mode === 'find' ? matches : nav
  function choose(i: number) {
    if (!hits.length) return
    const target = (i + hits.length) % hits.length
    setCursor(target)
    onJump(hits[target])
    results.current?.children[target]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <section className="drawer">
      <div className="drawer-head">
        <h2>{mode === 'find' ? 'Find in paper' : 'Navigate'}</h2>
        <Icon label="Close navigation" icon={X} onClick={onClose} />
      </div>
      {mode === 'find' ? (
        <>
          <label className="searchbox">
            <Search size={16} />
            <input
              placeholder="Find a word or phrase"
              autoFocus
              aria-label="Find in paper"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') choose(e.shiftKey ? cursor - 1 : cursor + 1)
              }}
            />
          </label>
          <div className="searchstatus">
            <span>
              {!query.trim()
                ? 'Search across all pages'
                : hits.length
                  ? (cursor >= 0 ? cursor + 1 + ' of ' : '') +
                    hits.length +
                    (hits.length >= 180 ? '+' : '') +
                    (hits.length === 1 ? ' result' : ' results')
                  : book.ready
                    ? 'No matches'
                    : 'Indexing…'}
            </span>
            <Icon
              label="Previous result"
              icon={ChevronLeft}
              disabled={!hits.length}
              onClick={() => choose(cursor - 1)}
            />
            <Icon
              label="Next result"
              icon={ChevronRight}
              disabled={!hits.length}
              onClick={() => choose(cursor + 1)}
            />
          </div>
        </>
      ) : (
        <>
          <div className="tabbar">
            {(book.web ? ['Contents'] : ['Contents', 'Figures & tables']).map((t) => (
              <button
                key={t}
                className={tab === t ? 'active' : ''}
                onClick={() => {
                  setTab(t)
                  setCursor(-1)
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="navlist" ref={results}>
        {hits.map((to, i) => (
          <div className={'navrow ' + (i === cursor ? 'chosen' : '')} key={loc(to) + i}>
            <button
              onClick={() => {
                choose(i)
                if (mode === 'outline') onClose()
              }}
              style={{ paddingLeft: 12 + Math.min(to.depth || 0, 3) * 14 }}
            >
              {mode === 'find' ? (
                <span>
                  <strong>
                    {book.web
                      ? book.outline.findLast((h) => h.y <= to.y)?.label || 'Saved webpage'
                      : 'Page ' + (to.page + 1)}
                  </strong>
                  <small>{matches[i].snippet}</small>
                </span>
              ) : (
                <span>
                  {to.detail && to.kind === 'section' && to.label.startsWith('Section ')
                    ? to.detail
                    : to.label}
                  {tab !== 'Contents' && <small>{shorten(to.detail || '', 125)}</small>}
                </span>
              )}
              {mode === 'outline' && !book.web && <em>{to.page + 1}</em>}
            </button>
            <Icon
              icon={PanelRightOpen}
              label={'Open ' + to.label + ' alongside'}
              onClick={() => openSide(to)}
            />
          </div>
        ))}
        {!hits.length && mode === 'outline' && (
          <div className="hint">
            {!book.ready
              ? 'Indexing…'
              : tab === 'Contents'
                ? book.web
                  ? 'No headings found. Try searching the text.'
                  : 'This PDF has no outline. Try searching for a heading.'
                : 'No figure or table destinations found.'}
          </div>
        )}
      </div>
      <div className="drawer-foot">
        {mode === 'find' ? <ArrowDownLeft size={14} /> : <List size={14} />}
        <span>{mode === 'find' ? 'Enter to go to the next match' : 'Click a title to go to it'}</span>
        <ArrowUpRight size={14} /> <span>Read alongside</span>
      </div>
    </section>
  )
}
