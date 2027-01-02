import { useNoteHints } from './NotePreview.tsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { device, mod, native, save, stored } from './platform.ts'
import { attribution, folderId, folderItems } from './folderNotes.ts'
import { eraseNote, retryNotes, saveNote, useNotes, folderStatus, retryFolder } from './noteStore.ts'
import { NoteField, NoteText } from './NoteText.tsx'
import { annotatedCopy } from './annotate.ts'
import { noteMarks } from './NoteLayer.tsx'
import './notes.css'

type Panel =
  | { mode: 'storage'; note: Note; highlight: boolean; fromList: boolean; source: Paper }
  | { mode: 'list' }
  | { mode: 'edit'; initial: Note; fromList: boolean }
// The PDF watcher can replace the viewer while the author is typing.
// Keep the open editor and caret in memory for that refresh only.
export type NotebookSession = {
  book?: string
  panel?: Panel
  expanded?: boolean
  caret?: { id: string; start: number; end: number; top: number }
}
// Every tab shares the same local note store. Keep one revision map so
// refreshing a tab cannot overwrite revisions learned in another.
const revisions = stored<Record<string, string>>('noteVersions', {})
const keyFor = (source: Paper) => 'save-beside-' + source.folder?.scope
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
  const editor = useRef<HTMLTextAreaElement>(null)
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
    const field = editor.current
    const id = panel.initial.id
    if (field && previous.caret?.id === id && previous.book === book.id) {
      const { start, end, top } = previous.caret
      field.setSelectionRange(start, end)
      field.scrollTop = top
    }
    return () => {
      const input = editor.current ?? field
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
  const [edition, refresh] = useState(0)
  useEffect(() => {
    const loadFolder = native?.folderNotes
    if (!loadFolder) return
    let alive = true
    let sequence = 0
    const read = async () => {
      const cycle = ++sequence
      for (const paper of books.values()) {
        if (!paper.folder || !paper.contentId || !alive) continue
        try {
          const group = await loadFolder(paper.id, paper.contentId)
          if (!alive || cycle !== sequence || paper.stopped) return
          if (
            group.skipped !== paper.folder.skipped ||
            JSON.stringify(group.notes) !== JSON.stringify(paper.folder.notes)
          ) {
            Object.assign(paper.folder, group)
            refresh((e) => e + 1)
          }
        } catch {
          /* Keep the last good copy when a synced folder is offline. */
        }
      }
    }
    const onFocus = () => void read()
    window.addEventListener('focus', onFocus)
    window.addEventListener('folder-notes-saved', onFocus)
    const interval = setInterval(() => {
      if (!document.hidden) void read()
    }, 12000)
    return () => {
      alive = false
      clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('folder-notes-saved', onFocus)
    }
  }, [book, books])
  const visible = useMemo(() => {
    const items = new Map(
      anchors(state.items, books, revisions)
        .filter(
          (n) => !n.origin || !books.has(n.source) || books.get(n.source)?.contentId === n.sourceContent,
        )
        .map((n) => [n.id, n]),
    )
    for (const paper of books.values())
      for (const n of [...paper.imported, ...folderItems(paper)]) {
        const local = items.get(n.id)
        if (!local || (!local.folderPending && n.updated > local.updated)) items.set(n.id, n)
      }
    return [...items.values()]
  }, [state.items, books, version, revisions, edition, book])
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
  function samePrintedLine(a: Place, b: Place) {
    if (Math.abs(a.y - b.y) >= 0.003) return false
    const first = a.boxes?.[0] ?? a.regions?.[0]?.rect
    const second = b.boxes?.[0] ?? b.regions?.[0]?.rect
    return !first || !second || (first.x < second.x + second.w && second.x < first.x + first.w)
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
          !n.origin?.readOnly &&
          !n.deleted &&
          n.quote === quote &&
          n.to.page === to.page &&
          (source.web
            ? source.web.rowAt(n.to.y) === source.web.rowAt(to.y) &&
              n.to.boxes?.[0]?.x === to.boxes?.[0]?.x
            : samePrintedLine(n.to, to)),
      )
    if (existing) {
      if (highlight) tell('This passage is already highlighted.')
      else edit(existing, panel?.mode === 'list')
      return
    }
    const fromList = panel?.mode === 'list'
    const pref = stored<boolean | null>(keyFor(source), null)
    if (source.folder?.writable && source.folder.label && pref === null) {
      show()
      setPanel({ mode: 'storage', note, highlight, fromList, source })
      return
    }
    create(note, highlight, fromList, source, !!pref)
  }
  function create(note: Note, highlight: boolean, fromList: boolean, source: Paper, share: boolean) {
    const folder = source.folder
    if (folder?.writable && share) {
      note.origin = {
        kind: 'folder',
        author: folder.author,
        readOnly: false,
        owner: folder.owner,
        uuid: note.id,
      }
      note.id = folderId(source.id, folder.owner, note.id)
    }
    if (highlight) {
      saveNote(note)
      tell(note.origin ? 'Highlight added to folder notes.' : 'Highlight saved in Notes.')
      if (panel?.mode === 'storage') {
        if (fromList) list()
        else close()
      }
    } else edit(note, fromList)
  }
  function preference(source: Paper, share: boolean) {
    save(keyFor(source), share)
    refresh((x) => x + 1)
    if (panel?.mode === 'storage') create(panel.note, panel.highlight, panel.fromList, source, share)
  }
  const editing =
    panel?.mode === 'edit'
      ? (visible.find((n) => n.id === panel.initial.id) ?? panel.initial)
      : undefined
  function finish() {
    if (panel?.mode === 'edit' && panel.fromList) list()
    else close()
  }
  return {
    editor,
    panel,
    state,
    visible,
    marks,
    editing,
    preference,
    expanded,
    expand,
    begin,
    edit,
    list,
    close,
    finish,
  }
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
  if (note.to.layout === 'unplaced')
    return <span className="note-credit">Original position unavailable</span>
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
  const hints = useNoteHints()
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
  const pending = state.items.find(
    (n) => n.source === (editing?.source || book.id) && folderStatus(n) === 'failed',
  )
  const problem = pending ? (
    <div className="note-error" role="alert">
      Couldn’t update the shared file. Your edit is pending on this {device}.{' '}
      <button onClick={() => retryFolder(pending)}>Retry</button>
    </div>
  ) : book.folder?.skipped ? (
    <div className="note-error" role="alert">
      Some folder notes belong to another revision or couldn’t be read.
    </div>
  ) : (
    state.error && (
      <div className="note-error" role="alert">
        {state.error} <button onClick={retryNotes}>Retry</button>
      </div>
    )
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
    if (n.origin?.readOnly) return
    const source = n.origin ? n : (state.items.find((s) => s.id === n.id) ?? n)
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
  const inPaper = items.filter((n) => n.source === book.id && !n.origin?.unplaced)
  async function exportPdf() {
    if (book.web || !native?.exportAnnotations || exporting || !inPaper.length) return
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
  if (panel.mode === 'storage')
    return (
      <section className="notebook" aria-label="Save new notes">
        <div className="note-head">
          <h2>New notes</h2>
          <span className="note-space" />
          {close}
        </div>
        <div className="note-choice">
          <h3>Where should notes in {panel.source.folder?.label} go?</h3>
          <p>
            Saving beside the document lets everyone with folder access read your new notes and
            highlights in PaperPane and PaperLedge. Existing private notes stay on this {device}.
          </p>
          <button className="primary" onClick={() => nb.preference(panel.source, true)}>
            Save beside each document
          </button>
          <button className="tlink" onClick={() => nb.preference(panel.source, false)}>
            Keep on this {device}
          </button>
          <p>You can change this choice in Notes.</p>
        </div>
      </section>
    )
  if (editing) {
    const note = editing
    if (note.origin?.readOnly)
      return (
        <section
          className={'note-editor' + (shared && !nb.expanded ? ' docked' : '')}
          aria-label="Read note"
        >
          <div className="note-head">
            <button className="note-back" onClick={nb.list}>
              <ArrowLeft size={14} />
              Notes
            </button>
            <span className="note-space" />
            <Icon
              label="Copy note with source"
              icon={Copy}
              size={14}
              onClick={() => void copyNotes([note], tell)}
            />
            {shared && (
              <Icon
                label={nb.expanded ? 'Show references' : 'Expand note'}
                size={15}
                icon={nb.expanded ? Minimize2 : Expand}
                onClick={() => nb.expand(!nb.expanded)}
              />
            )}
            {close}
          </div>
          <div className="note-readonly">
            <div className="note-credit">{attribution(note)}</div>
            {!note.origin.unplaced && (
              <SourceLink note={note} other={note.source !== book.id} go={() => reveal(note)} />
            )}
            {note.quote && <div className="note-quote">{note.quote}</div>}
            <NoteText value={note.text || (note.quote ? '' : 'This marker has no comment.')} />
            {!!note.origin.tags?.length && <p className="note-credit">{note.origin.tags.join(' · ')}</p>}
          </div>
        </section>
      )
    const exists = visible.some((n) => n.id === note.id)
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
          area={nb.editor}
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
            {note.origin?.kind === 'folder' && !state.error
              ? folderStatus(note) === 'failed'
                ? `On this ${device} only`
                : folderStatus(note) === 'saving'
                  ? 'Saving…'
                  : exists
                    ? 'Saved beside file'
                    : 'Shared with folder'
              : state.error
                ? 'Save failed'
                : state.saving
                  ? 'Saving…'
                  : exists
                    ? `Saved on this ${device}`
                    : note.quote
                      ? 'Done saves the highlight'
                      : `Private to this ${device}`}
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
      {book.folder?.writable && scope === 'paper' && !removed && (
        <label
          className="note-storage"
          title="Anyone with folder access can read these notes. Existing notes keep their original location."
        >
          <input
            type="checkbox"
            checked={stored(keyFor(book), false)}
            onChange={(e) => nb.preference(book, e.target.checked)}
          />
          <span>
            Share new notes {book.folder.label ? 'in ' + book.folder.label : 'beside this file'}
          </span>
        </label>
      )}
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
                <option value="page">{book.web ? 'Reading order' : 'Page order'}</option>
                <option value="recent">Recently edited</option>
              </select>
              <ChevronDown size={11} />
            </label>
          </div>
        )}
        {items.map((note) => (
          <article className="note-result" key={note.id} data-note-colour={note.colour}>
            <div className="note-row">
              {note.origin?.unplaced ? (
                <span className="note-credit">{note.to.label}</span>
              ) : (
                <SourceLink
                  note={note}
                  other={scope === 'all' || note.source !== book.id}
                  go={() => reveal(note)}
                />
              )}
              <span className="note-space" />
              {note.origin?.readOnly ? null : !removed ? (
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
                    disabled={!!note.folderPending}
                    onClick={() => ask(note.id)}
                  />
                </>
              )}
            </div>
            <div className="note-body">
              {note.origin && <div className="note-credit">{attribution(note)}</div>}
              {note.quote && <div className="note-quote">{shorten(note.quote, 500)}</div>}
              {note.text && (
                <NoteText
                  compact
                  value={note.text}
                  change={
                    removed || note.origin?.readOnly ? undefined : (text) => update(note, { text })
                  }
                />
              )}
              {!note.quote && !note.text && (
                <div className="note-blank">{note.to.detail || note.to.label}</div>
              )}
            </div>
            {!removed && (
              <button
                className="note-open"
                {...hints.onNote(note)}
                aria-label={(note.origin?.readOnly ? 'Read note: ' : 'Edit note: ') + noteLabel(note)}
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
        {!book.web &&
        native?.exportAnnotations &&
        scope === 'paper' &&
        !removed &&
        inPaper.length > 0 ? (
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
            {removed
              ? 'Deleted notes stay here until you remove them.'
              : book.folder?.writable && stored(keyFor(book), false)
                ? 'Visible to folder readers'
                : `Private to this ${device}`}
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
