import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  Download,
  Expand,
  Highlighter,
  Minimize2,
  NotebookPen,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { shorten, type Place } from './core.ts'
import {
  colours,
  findNotes,
  anchors,
  markdown,
  newNote,
  noteLabel,
  noteTags,
  sourceLabel,
  type Note,
  type NoteScope,
  type NoteFilter,
  type NoteOrder,
} from './notes.ts'
import type { Paper } from './paper.ts'
import { Icon } from './widgets.tsx'
import { mod, native, save, stored } from './platform.ts'
import { eraseNote, retryNotes, saveNote, useNotes } from './noteStore.ts'
import { NoteField, NoteText } from './NoteText.tsx'
import { annotatedCopy } from './annotate.ts'
import { noteMarks } from './NoteLayer.tsx'
import './notes.css'

type Panel = { mode: 'list' } | { mode: 'edit'; initial: Note; fromList: boolean }
// The PDF watcher can replace the viewer while the author is typing.
// Keep the open editor and caret in memory for that refresh only.
export type NotebookSession = {
  book?: string
  panel?: Panel
  expanded?: boolean
  caret?: { id: string; start: number; end: number; top: number }
}
const touch = (note: Note, patch: Partial<Note>) => ({ ...note, ...patch, updated: Date.now() })
export function useNotebook(
  book: Paper,
  books: Map<string, Paper>,
  version: number,
  session: { current: NotebookSession },
  show: () => void,
  tell: (message: string) => void,
) {
  const state = useNotes()
  useEffect(() => {
    if (state.error && state.ready)
      tell('A note couldn’t be saved. Open Notes to retry before closing PaperPane.')
  }, [state.error, state.ready])
  const [panel, setPanel] = useState<Panel | undefined>(() =>
    session.current.book === book.id ? session.current.panel : undefined,
  )
  const [expanded, expand] = useState(
    () => session.current.book === book.id && !!session.current.expanded,
  )
  useLayoutEffect(() => {
    const previous = session.current
    session.current = { book: book.id, panel, expanded }
    if (panel?.mode !== 'edit') return
    const field = document.querySelector<HTMLTextAreaElement>('.note-entry')
    const id = panel.initial.id
    if (field && previous.caret?.id === id && previous.book === book.id) {
      const { start, end, top } = previous.caret
      field.setSelectionRange(start, end)
      field.scrollTop = top
    }
    return () => {
      const input = document.querySelector<HTMLTextAreaElement>('.note-entry')
      if (input)
        session.current.caret = {
          id,
          start: input.selectionStart,
          end: input.selectionEnd,
          top: input.scrollTop,
        }
    }
  }, [panel, expanded, book.id, session])
  // Keep the identity at capture time and the latest revision separately.
  // Rebuilding a PDF should not forget notes on an unchanged older copy.
  const [revisions] = useState(() => stored<Record<string, string>>('noteVersions', {}))
  useEffect(() => {
    if (!state.ready) return
    let changed = false
    const ids = new Set(state.items.flatMap((n) => [n.source, n.context]))
    for (const id of ids) {
      const contentId = books.get(id)?.contentId
      if (contentId && contentId !== revisions[id]) {
        revisions[id] = contentId
        changed = true
      }
    }
    for (const id of Object.keys(revisions)) {
      if (!ids.has(id)) {
        delete revisions[id]
        changed = true
      }
    }
    if (changed) save('noteVersions', revisions)
  }, [state.items, state.ready, book, version])
  const visible = useMemo(
    () => anchors(state.items, books, revisions),
    [state.items, books, version, revisions],
  )
  const marks = useMemo(() => noteMarks(visible), [visible])
  function list() {
    show()
    setPanel({ mode: 'list' })
  }
  function close() {
    setPanel(undefined)
  }
  function edit(note: Note, fromList = false) {
    show()
    expand(false)
    setPanel({ mode: 'edit', initial: note, fromList })
  }
  function begin(source: Paper, to: Place, quote = '', highlight = false) {
    if (!state.ready) {
      list()
      return
    }
    const colour = stored('note-colour', colours[0])
    const note = newNote(source, book.id, to, quote, colour)
    note.contextContent = book.contentId
    const existing =
      quote &&
      visible.find(
        (n) =>
          n.source === source.id &&
          !n.deleted &&
          n.quote === quote &&
          n.to.page === to.page &&
          Math.abs(n.to.y - to.y) < 0.003,
      )
    if (highlight) {
      if (!existing) saveNote(note)
      tell(existing ? 'This passage is already highlighted.' : 'Highlight saved in Notes.')
    } else {
      edit(existing || note, panel?.mode === 'list')
    }
  }
  const editing =
    panel?.mode === 'edit'
      ? (visible.find((n) => n.id === panel.initial.id) ?? panel.initial)
      : undefined
  function finish() {
    if (panel?.mode === 'edit' && panel.fromList) list()
    else close()
  }
  return { panel, state, visible, marks, editing, expanded, expand, begin, edit, list, close, finish }
}
export type NotebookState = ReturnType<typeof useNotebook>

function ColourPicker({ note, update }: { note: Note; update: (patch: Partial<Note>) => void }) {
  return (
    <div className="note-colours" role="group" aria-label="Note colour">
      {colours.map((c) => (
        <button
          key={c}
          data-note-colour={c}
          aria-pressed={note.colour === c}
          aria-label={c}
          title={c}
          onClick={() => {
            save('note-colour', c)
            update({ colour: c })
          }}
        >
          {note.colour === c && <Check size={11} strokeWidth={3} />}
        </button>
      ))}
    </div>
  )
}

function PinButton({ note, update }: { note: Note; update: (patch: Partial<Note>) => void }) {
  return (
    <Icon
      icon={note.pinned ? PinOff : Pin}
      size={14}
      label={note.pinned ? 'Unpin note' : 'Pin note'}
      className={note.pinned ? 'on' : ''}
      onClick={() => update({ pinned: !note.pinned })}
    />
  )
}
const filters: NoteFilter[] = ['All', 'Pinned', 'To do', 'Highlights', 'Trash']
async function copyNotes(items: Note[], tell: (text: string) => void) {
  try {
    await navigator.clipboard.writeText(markdown(items))
    tell(items.length === 1 ? 'Note and source copied.' : 'Notes copied as Markdown.')
  } catch {
    tell('Couldn’t copy the notes. Try exporting instead.')
  }
}
function SourceLink({ note, other, go }: { note: Note; other: boolean; go: () => void }) {
  return (
    <button className="note-source" title={'Show in ' + note.title} onClick={go}>
      <span>
        {other ? note.title + ' · ' : ''}
        {sourceLabel(note)}
      </span>
      <ArrowUpRight size={12} />
    </button>
  )
}
type PanelProps = {
  book: Paper
  notebook: NotebookState
  blank: () => void
  reveal: (note: Note) => void
  tell: (s: string) => void
  shared: boolean
}
export function Notebook({ book, notebook: nb, blank, reveal, tell, shared }: PanelProps) {
  const [query, search] = useState('')
  const [filter, filterBy] = useState<NoteFilter>('All')
  const [scope, scopeBy] = useState<NoteScope>('paper')
  const [order, sort] = useState<NoteOrder>('page')
  const [preview, setPreview] = useState(false)
  const [confirm, ask] = useState('')
  const [exporting, setExporting] = useState(false)
  const { panel, state, editing, visible } = nb
  const items = useMemo(
    () => findNotes(visible, book.id, scope, query, filter, order),
    [visible, book.id, scope, filter, order, query],
  )
  const tags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of findNotes(visible, book.id, scope, '', 'All', 'page'))
      for (const tag of noteTags(n.text)) counts.set(tag, (counts.get(tag) || 0) + 1)
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t)
      .slice(0, 8)
  }, [visible, scope, book.id])
  useEffect(() => {
    setPreview(false)
    ask('')
    // Preserve an existing search after editing a result. A new note
    // should always be visible on return, even if it lacks the old tag.
    if (editing && !state.items.some((n) => n.id === editing.id)) {
      filterBy('All')
      search('')
    }
  }, [editing?.id])
  useEffect(() => {
    ask('')
  }, [filter, scope])
  if (!panel) return null

  const close = <Icon label="Close notes" size={16} icon={X} onClick={nb.close} />
  const problem = state.error && (
    <div className="note-error" role="alert">
      {state.error} <button onClick={retryNotes}>Retry</button>
    </div>
  )
  function trash(n: Note) {
    update(n, { deleted: Date.now() })
    tell('Moved to Notes → Trash.')
  }
  function back() {
    filterBy('All')
    search('')
    nb.list()
  }
  function update(n: Note, patch: Partial<Note>) {
    const source = state.items.find((s) => s.id === n.id) ?? n
    saveNote(
      touch(source, { source: n.source, context: n.context, file: n.file, title: n.title, ...patch }),
    )
  }
  async function exportNotes() {
    if (!items.length) return
    if (!native?.exportNotes) return copyNotes(items, tell)
    try {
      const ok = await native.exportNotes(scope === 'paper' ? book.title : 'PaperPane', markdown(items))
      if (ok) tell('Exported ' + items.length + (items.length === 1 ? ' note.' : ' notes.'))
    } catch {
      tell('Couldn’t export the notes. Check the destination or copy them as Markdown.')
    }
  }
  const inPaper = items.filter((n) => n.source === book.id)
  async function exportPdf() {
    if (!native?.exportAnnotations || exporting || !inPaper.length) return
    setExporting(true)
    try {
      const bytes = await annotatedCopy(book, inPaper)
      const ok = await native.exportAnnotations(book.name.replace(/\.pdf$/i, ''), bytes)
      if (ok)
        tell(
          'Saved a copy of the PDF with ' +
            inPaper.length +
            (inPaper.length === 1 ? ' annotation.' : ' annotations.'),
        )
    } catch (e) {
      tell(
        String(e).includes('preserve the original')
          ? 'Choose a new file to preserve the original PDF.'
          : 'Couldn’t annotate this PDF. Try exporting the notes as Markdown.',
      )
    } finally {
      setExporting(false)
    }
  }
  if (editing) {
    const note = editing
    const exists = state.items.some((n) => n.id === note.id)
    const change = (patch: Partial<Note>) => update(note, patch)
    function finish() {
      if (!exists && note.quote) saveNote(note)
      if (panel?.mode === 'edit' && panel.fromList) nb.list()
      else nb.close()
    }
    const small = shared && !nb.expanded
    return (
      <section
        key={note.id}
        className={'note-editor' + (small ? ' docked' : '')}
        data-note-colour={note.colour}
        aria-label="Edit note"
      >
        <div className="note-head">
          <button className="note-back" onClick={nb.list}>
            <ArrowLeft size={14} /> Notes
          </button>
          <span className="note-space" />
          <PinButton note={note} update={change} />
          <Icon
            label="Copy note with source"
            icon={Copy}
            size={14}
            onClick={() => void copyNotes([note], tell)}
          />
          {exists && (
            <Icon
              icon={Trash2}
              label="Move to trash"
              size={14}
              onClick={() => {
                trash(note)
                back()
              }}
            />
          )}
          {shared && (
            <Icon
              label={small ? 'Expand editor' : 'Show references'}
              size={15}
              icon={small ? Expand : Minimize2}
              onClick={() => nb.expand(!nb.expanded)}
            />
          )}
          <button className="note-done" title={'Done (' + mod + 'Enter)'} onClick={finish}>
            Done
          </button>
        </div>
        {problem}
        <div className="note-anchor">
          <SourceLink note={note} other={note.source !== book.id} go={() => reveal(note)} />
          {(note.quote || note.to.detail) && (
            <div className="note-quote" title={note.quote || note.to.detail}>
              {shorten(note.quote || note.to.detail || '', 600)}
            </div>
          )}
        </div>
        <NoteField
          value={note.text}
          change={(text) => change({ text })}
          done={finish}
          preview={preview}
          toggle={() => setPreview(!preview)}
        />
        <div className="note-bottom">
          <ColourPicker note={note} update={change} />
          <span className="note-space" />
          <span className="note-save">
            {state.error
              ? 'Save failed'
              : state.saving
                ? 'Saving…'
                : exists
                  ? 'Saved on this Mac'
                  : note.quote
                    ? 'Done saves the highlight'
                    : 'Private to this Mac'}
          </span>
        </div>
      </section>
    )
  }
  function empty(): ReactNode {
    if (!state.ready) return state.error ? null : 'Opening your notes…'
    if (query || filter !== 'All')
      return (
        <>
          <p>{filter === 'Trash' && !query ? 'Trash is empty.' : 'No matching notes.'}</p>
          <button className="tlink" onClick={back}>
            Show all notes
          </button>
        </>
      )
    return (
      <>
        <NotebookPen size={26} />
        <h3>{scope === 'paper' ? 'Notes for this paper' : 'Your notes'}</h3>
        <p>
          Select a passage and choose <strong>Note</strong>, or write down a thought about the page
          you’re reading.
        </p>
        <button className="primary" onClick={blank}>
          <Plus size={15} />
          New note
        </button>
      </>
    )
  }
  const removed = filter === 'Trash'
  return (
    <section className="notebook" aria-label="Notes">
      <div className="note-head">
        <h2>Notes</h2>
        <div className="note-scope">
          <select
            aria-label="Which papers"
            value={scope}
            onChange={(e) => scopeBy(e.target.value as NoteScope)}
          >
            <option value="paper">This paper</option>
            <option value="all">All papers</option>
          </select>
          <ChevronDown size={12} />
        </div>
        <span className="note-space" />
        <Icon
          icon={Download}
          disabled={removed || !items.length}
          size={15}
          label={
            native?.exportNotes ? 'Export visible notes as Markdown' : 'Copy visible notes as Markdown'
          }
          onClick={() => void exportNotes()}
        />
        <Icon
          icon={Plus}
          label={'New note (' + mod + 'N)'}
          disabled={!state.ready}
          size={17}
          onClick={blank}
        />
        {close}
      </div>
      {problem}
      <div className="notebook-tools">
        <label className="note-search">
          <Search size={14} />
          <input
            aria-label="Search notes"
            placeholder="Search notes, quotes and #tags"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {!!query && <Icon icon={X} label="Clear notes search" size={13} onClick={() => search('')} />}
        </label>
        <div className="note-filters">
          {filters.map((f) => (
            <button key={f} aria-pressed={f === filter} onClick={() => filterBy(f)}>
              {f === 'Highlights' ? (
                <>
                  <Highlighter size={12} />
                  {f}
                </>
              ) : (
                f
              )}
            </button>
          ))}
        </div>
        {!!tags.length && !removed && (
          <div className="note-tags">
            {tags.map((t) => (
              <button
                key={t}
                aria-pressed={query === '#' + t}
                onClick={() => search(query === '#' + t ? '' : '#' + t)}
              >
                #{t}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="note-results" key={[query, scope, filter].join('/')}>
        {!!items.length && !removed && (
          <div className="note-sort">
            <span>
              {items.length} {items.length === 1 ? 'note' : 'notes'}
            </span>
            <label>
              <select
                aria-label="Sort notes"
                value={order}
                onChange={(e) => sort(e.target.value as NoteOrder)}
              >
                <option value="page">Page order</option>
                <option value="recent">Recently edited</option>
              </select>
              <ChevronDown size={11} />
            </label>
          </div>
        )}
        {items.map((note) => (
          <article className="note-result" key={note.id} data-note-colour={note.colour}>
            <div className="note-row">
              <SourceLink
                note={note}
                other={scope === 'all' || note.source !== book.id}
                go={() => reveal(note)}
              />
              <span className="note-space" />
              {!removed ? (
                <>
                  <PinButton note={note} update={(p) => update(note, p)} />
                  <Icon icon={Trash2} label="Move to trash" size={14} onClick={() => trash(note)} />
                </>
              ) : (
                <>
                  <Icon
                    icon={RotateCcw}
                    size={15}
                    label="Restore note"
                    onClick={() => {
                      update(note, { deleted: undefined })
                      tell('Note restored.')
                    }}
                  />
                  <Icon
                    icon={Trash2}
                    size={14}
                    label="Delete permanently"
                    onClick={() => ask(note.id)}
                  />
                </>
              )}
            </div>
            <div className="note-body">
              {note.quote && <div className="note-quote">{shorten(note.quote, 500)}</div>}
              {note.text && (
                <NoteText
                  compact
                  value={note.text}
                  change={removed ? undefined : (text) => update(note, { text })}
                />
              )}
              {!note.quote && !note.text && (
                <div className="note-blank">{note.to.detail || note.to.label}</div>
              )}
            </div>
            {!removed && (
              <button
                className="note-open"
                aria-label={'Edit note: ' + noteLabel(note)}
                onClick={() => nb.edit(note, true)}
              />
            )}
            {confirm === note.id && removed && (
              <div className="note-confirm">
                Delete forever? <button onClick={() => ask('')}>Cancel</button>
                <button
                  onClick={() => {
                    eraseNote(note.id)
                    ask('')
                  }}
                >
                  Delete
                </button>
              </div>
            )}
          </article>
        ))}
        {!items.length && <div className="note-empty">{empty()}</div>}
      </div>
      <div className="note-bottom">
        {native?.exportAnnotations && scope === 'paper' && !removed && inPaper.length > 0 ? (
          <button
            className="tlink"
            disabled={exporting}
            title={
              'Save a separate PDF with the ' +
              inPaper.length +
              ' visible ' +
              (inPaper.length === 1 ? 'note' : 'notes') +
              ' on ' +
              book.name +
              '. Excludes other papers.'
            }
            onClick={() => void exportPdf()}
          >
            <Download size={13} />
            {exporting ? 'Preparing PDF…' : 'Annotated PDF (' + inPaper.length + ')'}
          </button>
        ) : (
          <span>
            {removed ? 'Deleted notes stay here until you remove them.' : 'Private to this Mac'}
          </span>
        )}
        <span className="note-space" />
        {!removed && !!items.length && (
          <button className="tlink" onClick={() => void copyNotes(items, tell)}>
            Copy as Markdown
          </button>
        )}
      </div>
    </section>
  )
}
