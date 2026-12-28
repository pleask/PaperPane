import { toggleOriginal, useDarkPaper, useSystemDark } from './appearance.ts'
import { Notebook, useNotebook, type NotebookSession } from './Notebook.tsx'
import { NoteProvider } from './NoteLayer.tsx'
import { resolveNoteJump, type LinkedPlace, type NoteTarget, type OpenRequest } from './noteJump.ts'
import { pageNote, location, type Note } from './notes.ts'
import { AccountDialog, ConnectButton, useAccount } from './Account.tsx'
import { firstPageHeading } from './identity.ts'
import { useExplanation } from './useExplanation.ts'
import { SelectionPopover } from './SelectionPopover.tsx'
import { sectionDestination } from './sections.ts'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Globe,
  Check,
  ChevronDown,
  CircleHelp,
  FilePlus2,
  MessageCircleQuestion,
  NotebookPen,
  CircleUserRound,
  FolderOpen,
  History,
  List,
  LoaderCircle,
  PanelRight,
  PanelRightOpen,
  Search,
} from 'lucide-react'
import { Paper, type Source } from './paper.ts'
import {
  clamp,
  loc,
  pagePlace,
  bookmark,
  sourceExcerpt,
  resume,
  type Bookmark,
  type Jump,
  type Pos,
} from './core.ts'
import { load, save, stored, fromFile, native, mod, explain, type Recent } from './platform.ts'
import { Drawer, Help, Icon, Pages, Zoom } from './widgets.tsx'
import { Peek, Viewer, type Anchor, type Hover, type ViewHandle, type Selected } from './Viewer.tsx'
import { CardView, External, type Pick } from './side.tsx'

import { useStack } from './useStack.ts'
import { chronological, isClip, type Card } from './stack.ts'
import { AnswerView } from './AnswerView.tsx'
import { AskComposer } from './sources.tsx'

type Session = {
  position: Pos
  zoom: number
  items: Card[]
  chronological?: boolean
  show: boolean
  bookmark?: Bookmark
  stamp?: number
}
type OpenAs = 'main' | 'side'
const sessionKey = (id: string) => 'paperpane.v2:' + id
function getSession(book: Paper) {
  const legacy = stored<Partial<Session> & { pins?: Card[] }>('paperpane.v1:' + book.id, {})
  const s = stored<Session>(sessionKey(book.id), {
    position: { page: 0, y: 0 },
    zoom: 1,
    show: true,
    ...legacy,
    items: legacy.pins?.filter((c) => c.to.kind !== 'citation') ?? [],
  })
  return {
    ...s,
    items: s.chronological ? s.items : chronological(s.items),
    chronological: true,
    position: resume(book.sheets, s.position, book.stamp !== s.stamp ? s.bookmark : undefined),
  }
}
function adjustCard(c: Card, p: Paper) {
  const raw = (c.to.key && p.destinations.get(c.to.key)) || c.to
  const t =
    p.ready && (raw.kind === 'section' || raw.kind === 'appendix') ? sectionDestination(p, raw) : raw
  return {
    ...c,
    to: t,
    at: {
      ...c.at,
      page: clamp(c.at.page + t.page - c.to.page, 0, p.sheets.length - 1),
      y: c.at.y + (c.at.page === c.to.page ? t.y - c.to.y : 0),
    },
  }
}
export default function App() {
  const [book, setBook] = useState<Paper>(),
    [linked, setLinked] = useState<NoteTarget>(),
    [version, tick] = useState(0),
    [generation, inc] = useState(0)
  const [message, tell] = useState(''),
    [working, busy] = useState(''),
    [recents, recent] = useState<Recent[]>([])
  const [dragging, drag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const books = useRef(new Map<string, Paper>()),
    loading = useRef(new Map<Paper, Promise<void>>())
  const owner = useRef<Paper | undefined>(undefined),
    serial = useRef(0)
  const fileAction = useRef<{ mode: OpenAs }>({ mode: 'main' })
  const inputHandler = useRef<(mode: OpenAs, p: Paper) => void>(() => {})
  const notebookSession = useRef<NotebookSession>({})
  const activeSave = useRef<() => void>(() => {})
  const ignore = useRef(false)
  const opening = useRef(new Map<string, Promise<Paper>>())
  const fresh = () =>
    native
      ?.recent()
      .then(recent)
      .catch(() => {})
  const err = (e: unknown) => tell(explain(e))
  async function register(src: Source, replace = false) {
    const old = books.current.get(src.id)
    if (
      old &&
      !replace &&
      (!src.stamp || src.stamp === old.stamp) &&
      (!src.contentId || src.contentId === old.contentId)
    )
      return old
    const previous = opening.current.get(src.id)
    if (previous && !replace) return previous
    const pending = registerNew(src, old)
    opening.current.set(src.id, pending)
    try {
      return await pending
    } finally {
      if (opening.current.get(src.id) === pending) opening.current.delete(src.id)
    }
  }
  async function registerNew(src: Source, old?: Paper) {
    const p = await Paper.open(src)
    const task = p
      .scan(() => {
        if (!p.stopped) tick((i) => i + 1)
      })
      .catch(() => {
        if (!p.stopped) tell('Some references could not be indexed. You can still read the PDF.')
      })
    loading.current.set(p, task)
    books.current.set(p.id, p)
    if (native)
      void p.firstPageIndexed.then(() => {
        if (p.stopped || books.current.get(p.id) !== p) return
        const filename = p.name.replace(/\.(pdf|html?)$/i, '')
        const title = p.title === filename ? firstPageHeading(p.sheets[0].rows) : p.title
        if (title) save('titles', { ...stored('titles', {}), [p.id]: title })
      })
    if (old) {
      loading.current.delete(old)
      setTimeout(() => void old.close(), 600)
    }
    return p
  }
  async function start(
    source: Promise<Source | Paper | null>,
    mode: OpenAs = 'main',
    reload = false,
    target?: NoteTarget,
  ) {
    const token = ++serial.current
    try {
      const file = await source
      if (!file || token !== serial.current) return
      busy(reload ? 'Updating document…' : 'Opening document…')
      const same = owner.current?.id === file.id
      if (same && mode !== 'main' && owner.current) {
        inputHandler.current(mode, owner.current)
        return
      }
      const p = file instanceof Paper ? file : await register(file, reload || (same && !target))
      if (token !== serial.current) return
      if (target) {
        // Zotero rectangles need PDF.js's page transforms. Folder notes are
        // already normalised and may have been added since the PDF was opened.
        if (target.annotation?.kind === 'zotero') await loading.current.get(p)
        if (token !== serial.current) return
        if (p.folder !== file.folder) {
          p.folder = file.folder
          tick((i) => i + 1)
        }
        if (owner.current === p) {
          // Keep the editor, in-progress assistant turns and return history.
          setLinked({ ...target })
          return
        }
      }
      if (mode === 'main' || !owner.current) {
        activeSave.current()
        const state = getSession(p)
        const restore = new Set(
          state.items
            .flatMap((c) => [
              c.id,
              ...(c.study?.anchorBookId ? [c.study.anchorBookId] : []),
              ...(c.study?.evidence.filter((e) => !e.web).map((e) => e.bookId) ?? []),
            ])
            .filter((id) => id !== p.id),
        )
        for (const id of restore) {
          if (books.current.has(id)) continue
          try {
            await register(await load(id))
          } catch {
            tell('Reopen the source PDF to see its saved reference.')
          }
        }
        if (reload || state.items.length || (state.bookmark && state.stamp !== p.stamp))
          await loading.current.get(p)
        if (token !== serial.current) return
        activeSave.current()
        owner.current = p
        setLinked(target)
        setBook(p)
        inc((i) => i + 1)
        save('last', p.id)
        await native?.watch(p.id, p.stamp)
        if (token !== serial.current) return
        if (reload) tell('Document refreshed · reading position restored')
        if (p.notice) tell(p.notice)
        const keep = new Set([p.id, ...restore])
        for (const [id, b] of books.current)
          if (!keep.has(id)) {
            books.current.delete(id)
            loading.current.delete(b)
            setTimeout(() => void b.close(), 800)
          }
      } else {
        if (token === serial.current) inputHandler.current(mode, p)
      }
      fresh()
    } catch (e) {
      if (token !== serial.current) return
      if (!owner.current && !ignore.current) {
        ignore.current = true
        void start(load('guide'))
      }
      if (reload) tell('Couldn’t refresh this document yet. Keeping the current copy.')
      else err(e)
    } finally {
      if (token === serial.current) busy('')
    }
  }
  function open(mode: OpenAs = 'main', id?: string) {
    fileAction.current = { mode }
    if (id && !native && books.current.has(id)) void start(Promise.resolve(books.current.get(id)!), mode)
    else if (id) void start(load(id), mode)
    else if (native) void start(native.open(), mode)
    else input.current?.click()
  }
  useEffect(() => {
    let timer = 0
    const receive = (request: OpenRequest) => {
      clearTimeout(timer)
      if (typeof request === 'string') open('main', request)
      else void start(load(request.id), 'main', false, request.target)
    }
    const off = native?.onOpen(receive)
    const change = native?.changed((id) => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (owner.current?.id === id) void start(load(id), 'main', true)
      }, 480)
    })
    const init = async () => {
      const request = (await native?.initial()) || (native ? stored<string>('last', 'guide') : 'guide')
      if (!serial.current) receive(request)
    }
    void init().catch(() => {
      if (!serial.current) open('main', 'guide')
    })
    const drop = (e: DragEvent) => {
      e.preventDefault()
      drag(false)
      const file = e.dataTransfer?.files[0]
      if (!file) return
      const asSide = (e.target as HTMLElement)?.closest?.('.rail') || e.shiftKey
      void start(fromFile(file), asSide ? 'side' : 'main')
    }
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        drag(true)
      }
    }
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) drag(false)
    }
    window.addEventListener('drop', drop)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    return () => {
      off?.()
      change?.()
      clearTimeout(timer)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
    }
  }, [])
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => tell(''), 4800)
      return () => clearTimeout(t)
    }
  }, [message])
  return (
    <>
      <input
        hidden
        type="file"
        ref={input}
        accept="application/pdf,.pdf,.htm,.html"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void start(fromFile(f), fileAction.current.mode)
          e.target.value = ''
        }}
      />
      {book ? (
        <Desk
          key={generation}
          linked={linked}
          notebookSession={notebookSession}
          {...{ book, version, open, tell, recents, fresh, activeSave, inputHandler }}
          books={books.current}
          obtain={register}
          indexed={async (p) => {
            await loading.current.get(p)
          }}
        />
      ) : (
        <div className="splash">
          <Logo />
          PaperPane <LoaderCircle size={20} className="spinner" />
        </div>
      )}
      {dragging && (
        <div className="drop">
          <span>
            <FilePlus2 /> Drop to read
          </span>
          <span>Drop alongside</span>
        </div>
      )}
      {(message || working) && (
        <div className="toast" role="status">
          {working ? <LoaderCircle size={16} className="spinner" /> : <span className="dot" />}
          {working || message}
        </div>
      )}
    </>
  )
}
function Logo() {
  return (
    <svg className="logo" width="27" height="27" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--plum)" />
      <path d="M7 8h7q2 0 2 2v15q-1-2-3-2H7z" fill="var(--paper)" />
      <path d="M18 11l7-3v14l-7 3z" fill="#d5c4da" />
      <path d="M18 7h7v2l-7 3z" fill="#f5b481" />
    </svg>
  )
}
type DeskProps = {
  book: Paper
  linked?: NoteTarget
  version: number
  open: (mode?: OpenAs, id?: string) => void
  tell: (s: string) => void
  recents: Recent[]
  fresh: () => void
  books: Map<string, Paper>
  obtain: (src: Source) => Promise<Paper>
  indexed: (p: Paper) => Promise<void>
  notebookSession: { current: NotebookSession }
  activeSave: { current: () => void }
  inputHandler: { current: (mode: OpenAs, p: Paper) => void }
}
function Desk({
  book,
  linked,
  version,
  open,
  tell,
  books,
  obtain,
  indexed,
  recents,
  fresh,
  activeSave,
  notebookSession,
  inputHandler,
}: DeskProps) {
  const night = useSystemDark(),
    darkPaper = useDarkPaper()
  const setup = useMemo(() => getSession(book), [book])
  const restore = (c?: Card) => (c && books.has(c.id) ? adjustCard(c, books.get(c.id)!) : undefined)
  const [pos, move] = useState<Anchor>({ ...setup.position, span: 1 }),
    [zoom, setZoom] = useState(setup.zoom),
    [marker, mark] = useState<LinkedPlace>()
  const [ratio, resize] = useState(stored('ratio', 0.355)),
    [show, toggle] = useState(setup.show)
  const initial = useMemo(() => setup.items.map(restore).filter((c): c is Card => !!c), [setup])
  const stack = useStack(initial, book, books, obtain, indexed, tell)
  const { cards, current, record } = stack
  const highlights = useMemo(() => {
    const saved = new Map<string, Map<number, Jump[]>>()
    for (const { id, to, excerpt } of cards) {
      if (to.kind !== 'passage' || !to.boxes || 'snippet' in to) continue
      const doc = saved.get(id) ?? new Map<number, Jump[]>()
      const page = doc.get(to.page) ?? []
      for (const rect of to.boxes) page.push({ to, rect, excerpt })
      doc.set(to.page, page)
      saved.set(id, doc)
    }
    return saved
  }, [cards])
  const [active, focus] = useState<string>(),
    [peek, setPeek] = useState<Hover>(),
    [selection, select] = useState<Selected>()
  const nb = useNotebook(
    book,
    books,
    version,
    notebookSession,
    () => {
      toggle(true)
      select(undefined)
      hover()
      documentMenu(false)
      draw(undefined)
      window.getSelection()?.removeAllRanges()
    },
    tell,
  )
  const questionField = useRef<HTMLTextAreaElement>(null)
  const [focusRequest, requestQuestionFocus] = useState(0)
  // The shortcut may also have to reveal the sidebar. Focus once React
  // has committed that change, even on an already open question field.
  useEffect(() => {
    if (focusRequest) questionField.current?.focus({ preventScroll: true })
  }, [focusRequest])
  const [questionContext, setQuestionContext] = useState<Selected>()
  const [auto, setAuto] = useState(() => stored('explainSelections', true))
  const [lookUpTerms, setLookUpTerms] = useState(() => stored('lookUpTerms', true))
  const [lookUpWeb, setLookUpWeb] = useState(() => stored('lookUpWeb', true))
  const account = useAccount()
  const connected = account.status === 'signedIn'
  const [accountPanel, showAccount] = useState<'account' | 'ask' | 'explain'>()
  const lastStatus = useRef(account.status)
  const explanation = useExplanation(
    connected ? selection : undefined,
    auto && connected,
    lookUpTerms,
    lookUpTerms && lookUpWeb,
    {
      books,
      indexed,
      obtain,
    },
  )
  useEffect(() => {
    const prev = lastStatus.current
    lastStatus.current = account.status
    if (prev === 'pending' && connected) {
      showAccount(undefined)
      tell('ChatGPT connected.')
      if (accountPanel === 'ask') askAbout(selection)
      if (accountPanel === 'explain' && !auto) explanation.run()
    }
    if (prev === 'signingOut' && account.status === 'signedOut' && !account.error) {
      showAccount(undefined)
      tell('Signed out of ChatGPT in PaperPane.')
    }
  }, [account.status])
  const [menu, documentMenu] = useState(false),
    [help, helpMenu] = useState(false),
    [url, external] = useState('')
  const [drawer, draw] = useState<'find' | 'outline'>()
  const [trail, setTrail] = useState<Pos[]>([])
  const [sizing, drag] = useState(false)
  const view = useRef<ViewHandle>(null),
    hoverTimer = useRef(0)
  const latest = useRef(pos),
    moveTimer = useRef(0)
  const remember = () =>
    save(sessionKey(book.id), {
      position: latest.current,
      stamp: book.stamp,
      bookmark: bookmark(book.sheets, latest.current),
      show,
      zoom,
      items: stack.serializable(),
      chronological: true,
    })
  activeSave.current = remember
  useEffect(() => {
    const t = setTimeout(remember, 300)
    return () => clearTimeout(t)
  }, [pos, show, zoom, cards])
  useEffect(() => {
    document.title = book.title + ' — PaperPane'
    const saveAll = () => activeSave.current()
    window.addEventListener('pagehide', saveAll)
    window.addEventListener('blur', saveAll)
    return () => {
      window.removeEventListener('blur', saveAll)
      window.removeEventListener('pagehide', saveAll)
      clearTimeout(hoverTimer.current)
      clearTimeout(moveTimer.current)
    }
  }, [])
  const where = book.outline.findLast(
    (p) => p.page < pos.page || (p.page === pos.page && p.y <= pos.y + pos.span * 0.38),
  )
  function hover(h?: Hover) {
    clearTimeout(hoverTimer.current)
    setPeek(undefined)
    if (h && !sizing) hoverTimer.current = window.setTimeout(() => setPeek(h), 390)
  }
  function annotate(s?: Selected, highlight = false) {
    if (s) nb.begin(s.book, s.at, s.quote, highlight)
    else nb.begin(book, pageNote(latest.current))
    if (highlight) {
      select(undefined)
      window.getSelection()?.removeAllRanges()
    }
  }
  async function reveal(note: Note) {
    try {
      const source = books.get(note.source) ?? (await obtain(await load(note.source)))
      if (!source.ready) await indexed(source)
      if (book.stopped || source.stopped) return
      const to = location(nb.state.items.find((n) => n.id === note.id) ?? note, source)
      if (source === book) {
        mainJump(to)
        return
      }
      // Keep the reading session intact when a note cites a second PDF.
      pick(source, to.kind === 'page' ? { ...to, label: source.title } : sourceExcerpt(to), note.quote)
    } catch {
      tell('Reopen ' + note.file + ' to show this note in its paper.')
    }
  }
  const pick: Pick = (p, t, q = '') => {
    if (nb.panel?.mode === 'list') nb.close()
    if (nb.expanded) nb.expand(false)
    focus(undefined)
    hover()
    select(undefined)
    toggle(true)
    window.getSelection()?.removeAllRanges()
    stack.add(p, t, q)
  }
  const jumpNumber = useRef(0)
  function mainJump(to: LinkedPlace, savePoint = true) {
    const turn = ++jumpNumber.current
    select(undefined)
    hover()
    if (savePoint) setTrail((prev) => [...prev.slice(-19), latest.current])
    mark(to)
    void book
      .frame(to)
      .catch(() => to.y)
      .then((y) => {
        if (turn !== jumpNumber.current) return
        view.current?.jump(
          to.noteId
            ? { page: to.page, y: Math.max(0, y - 0.06), x: Math.max(0, (to.x ?? 0) - 0.08) }
            : { page: to.page, y },
        )
      })
  }
  useEffect(() => {
    if (!linked) return
    const { to, notice } = resolveNoteJump(book, linked)
    if (to) {
      draw(undefined)
      documentMenu(false)
      mainJump(to)
    }
    if (notice) tell(notice)
  }, [book, linked])
  function jumpBack() {
    jumpNumber.current++
    const to = trail.at(-1)
    if (to) {
      setTrail(trail.slice(0, -1))
      view.current?.jump(to)
      mark(undefined)
    }
  }
  inputHandler.current = (mode, p) => {
    if (mode === 'side') pick(p, { ...pagePlace(0), label: p.title })
  }
  function askAbout(at?: Selected) {
    if (!native) return
    if (!connected) {
      documentMenu(false)
      showAccount('ask')
      return
    }
    hover()
    draw(undefined)
    documentMenu(false)
    toggle(true)
    if (at) setQuestionContext(at)
    nb.close()
    requestQuestionFocus((n) => n + 1)
    select(undefined)
    window.getSelection()?.removeAllRanges()
  }
  function showMain(c: Card) {
    if (c.id === book.id) {
      if (isClip(c.to)) mainJump(c.to)
      else {
        select(undefined)
        hover()
        setTrail((prev) => [...prev.slice(-19), latest.current])
        mark(undefined)
        const at = current(c).at
        jumpNumber.current++
        view.current?.jump({ page: at.page, y: at.y })
      }
    } else {
      const p = books.get(c.id)
      if (!p) return
      const at = current(c).at
      save(sessionKey(c.id), {
        ...getSession(p),
        position: { page: at.page, y: at.y },
        bookmark: undefined,
      })
      open('main', c.id)
    }
  }
  function command(id: string) {
    documentMenu(false)
    hover()
    if (id === 'ask' && !document.querySelector('dialog[open]')) askAbout(selection)
    if (id === 'notes') {
      if (nb.panel && show) nb.close()
      else nb.list()
    }
    if (id === 'new-note') annotate(selection)
    if (id === 'highlight') {
      if (selection) annotate(selection, true)
      else tell('Select a passage to highlight it in Notes.')
    }
    if (id === 'open') open()
    if (id === 'beside') open('side')
    if (id === 'guide') open('main', 'guide')
    if (id === 'help') helpMenu(true)
    if (id === 'goto') document.getElementById('page-input')?.focus()
    if (id === 'in' || id === 'out' || id === 'fit')
      setZoom((z) => (id === 'fit' ? 1 : clamp(z + (id === 'in' ? 0.12 : -0.12), 0.6, 3)))
    if (id === 'rail') toggle((s) => !s)
    if (id === 'find' || id === 'outline') draw((d) => (d === id ? undefined : id))
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      const k = e.key.toLowerCase(),
        ctrl = e.metaKey || e.ctrlKey
      if (k === 'escape') {
        if (menu) documentMenu(false)
        else if (selection) select(undefined)
        else if (drawer) draw(undefined)
        else if (peek) hover()
        else if (nb.panel && show) nb.finish()
        return
      }
      if (ctrl) {
        const cmd = (
          {
            n: e.shiftKey ? 'notes' : 'new-note',
            h: e.shiftKey ? 'highlight' : '',
            o: e.shiftKey ? 'beside' : 'open',
            g: 'goto',
            f: 'find',
            k: native ? 'ask' : '',
            l: e.shiftKey ? 'outline' : '',
            '\\': 'rail',
            '/': 'help',
            '+': 'in',
            '=': 'in',
            '-': 'out',
            '0': 'fit',
          } as Record<string, string>
        )[k]
        if (cmd) {
          e.preventDefault()
          command(cmd)
        }
      } else if (
        e.target === document.body &&
        [' ', 'arrowdown', 'arrowup', 'pagedown', 'pageup'].includes(k)
      ) {
        e.preventDefault()
        const root = document.querySelector('.mainview')
        root?.scrollBy(
          0,
          (k.startsWith('arrow') ? 80 : root.clientHeight * 0.85) * (k.endsWith('up') ? -1 : 1),
        )
      }
    }
    window.addEventListener('keydown', handler)
    const off = native?.command(command)
    return () => {
      window.removeEventListener('keydown', handler)
      off?.()
    }
  })
  function card(c: Card) {
    const b = books.get(c.id)
    if (!b) return null
    if (c.study)
      return (
        <AnswerView
          key={c.uid}
          uid={c.uid}
          study={c.study}
          books={books}
          reader={{ hover, select, external }}
          fold={!!c.fold}
          pick={pick}
          collapse={() => stack.fold(c)}
          close={() => stack.remove(c)}
          stop={() => stack.stop(c)}
          retry={() => {
            if (c.study) stack.research(b, c.study, c)
          }}
        />
      )
    const origin = stack.origin(c)
    return (
      <CardView
        key={c.uid + ':' + c.id}
        card={current(c)}
        book={b}
        highlights={highlights.get(b.id)}
        {...{ version, pick, record, hover, external, select, selection }}
        annotate={(page) => {
          const at = current(c).at
          const anchor = c.to.kind === 'page' ? pageNote(at.page === page ? at : { page, y: 0 }) : c.to
          nb.begin(b, anchor, anchor.kind === 'passage' || anchor.kind === 'region' ? c.excerpt : '')
        }}
        promote={() => showMain(c)}
        close={() => {
          focus(undefined)
          stack.remove(c)
        }}
        replace={
          origin
            ? () => {
                void stack.attach(c)
              }
            : undefined
        }
        retry={() => {
          if (origin) void stack.fetchCitation(c, origin)
        }}
        stop={() => stack.stop(c)}
        collapse={() => stack.fold(c)}
        setActive={focus}
      />
    )
  }
  const first = cards[0]
  const selected =
    first &&
    (first.citation?.from === book.id ? first.citation.ref : first.id === book.id ? first.to : undefined)
  const shown = show ? clamp(ratio * window.innerWidth, 340, window.innerWidth - 460) : 0
  const railStyle = {
    '--side': show ? 'clamp(340px, ' + ratio * 100 + 'vw, 100vw - 460px)' : '0px',
  } as CSSProperties
  const menuClose = () => {
    documentMenu(false)
    select(undefined)
  }
  return (
    <main
      className={(native?.mac ? 'mac ' : '') + (show ? 'split ' : '') + (sizing ? 'resizing' : '')}
      style={railStyle}
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest('.filegroup,.selection,dialog')) menuClose()
      }}
    >
      <header className="toolbar">
        <div className="filegroup">
          <button
            className="titlebutton"
            title={book.title + ' · ' + book.name}
            onClick={() => {
              fresh()
              documentMenu((v) => !v)
            }}
          >
            <Logo />
            <span>{book.title}</span>
            <ChevronDown size={14} />
          </button>
          {menu && (
            <section className="filemenu pop">
              <button onClick={() => command('open')}>
                <FolderOpen />
                Open PDF or saved page…<kbd>{mod}O</kbd>
              </button>
              <button onClick={() => command('beside')}>
                <PanelRightOpen />
                Open alongside…<kbd>⇧{mod}O</kbd>
              </button>
              {recents.length > 0 && (
                <>
                  <div className="eyebrow">Recent papers</div>
                  {recents.slice(0, 8).map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        documentMenu(false)
                        open('main', r.id)
                      }}
                    >
                      <History />
                      <span>{r.name}</span>
                      {r.id === book.id && <Check />}
                    </button>
                  ))}
                  <button
                    className="subtle"
                    onClick={async () => {
                      await native?.clear()
                      for (const k of Object.keys(localStorage))
                        if (
                          k.startsWith('source:') ||
                          k === 'titles' ||
                          (/^paperpane\.v[12]:/.test(k) && k !== sessionKey(book.id))
                        )
                          localStorage.removeItem(k)
                      fresh()
                    }}
                  >
                    Clear recent list
                  </button>
                </>
              )}
              {native && (
                <>
                  <hr />
                  {native.account && (
                    <button
                      onClick={() => {
                        documentMenu(false)
                        showAccount('account')
                      }}
                    >
                      <CircleUserRound />
                      <span>
                        {connected
                          ? 'ChatGPT account…'
                          : account.status === 'pending'
                            ? 'Finish signing in…'
                            : 'Sign in with ChatGPT…'}
                      </span>
                    </button>
                  )}
                  <button
                    role="menuitemcheckbox"
                    aria-checked={auto}
                    title="Send highlighted text and relevant context to Terra using your ChatGPT plan"
                    onClick={() => {
                      save('explainSelections', !auto)
                      setAuto(!auto)
                      documentMenu(false)
                    }}
                  >
                    <MessageCircleQuestion />
                    <span>Explain selections automatically</span>
                    {auto && <Check />}
                  </button>
                  <button
                    role="menuitemcheckbox"
                    aria-checked={lookUpTerms}
                    title="For missing definitions, check the references and look for an original paper online by title"
                    onClick={() => {
                      save('lookUpTerms', !lookUpTerms)
                      setLookUpTerms(!lookUpTerms)
                      documentMenu(false)
                    }}
                  >
                    <BookOpen />
                    <span>Look up terms in other papers</span>
                    {lookUpTerms && <Check />}
                  </button>
                  {(native?.searchConcept || native?.searchAuthor) && (
                    <button
                      role="menuitemcheckbox"
                      aria-checked={lookUpTerms && lookUpWeb}
                      disabled={!lookUpTerms}
                      title={
                        lookUpTerms
                          ? 'Search the web for a selected author’s name and field or for a term the papers don’t explain'
                          : 'Enable paper lookup to use web sources'
                      }
                      onClick={() => {
                        save('lookUpWeb', !lookUpWeb)
                        setLookUpWeb(!lookUpWeb)
                        documentMenu(false)
                      }}
                    >
                      <Globe />
                      <span>Search the web if needed</span>
                      {lookUpTerms && lookUpWeb && <Check />}
                    </button>
                  )}
                </>
              )}
              <hr />
              {night && (
                <button
                  role="menuitemcheckbox"
                  aria-checked={!darkPaper}
                  onClick={() => {
                    toggleOriginal()
                    documentMenu(false)
                  }}
                >
                  <BookOpen />
                  <span>
                    {book.snapshot ? 'Keep original page colours' : 'Keep original PDF colours'}
                  </span>
                  {!darkPaper && <Check />}
                </button>
              )}
              <button onClick={() => command('guide')}>
                <BookOpen />
                Interactive guide
              </button>
              <button onClick={() => command('help')}>
                <CircleHelp />
                Keyboard shortcuts<kbd>{mod}/</kbd>
              </button>
            </section>
          )}
        </div>
        <Icon label={'Open PDF (' + mod + 'O)'} icon={FolderOpen} onClick={() => command('open')} />
        <div className="sep" />
        <Icon
          label="Contents"
          icon={List}
          className={drawer === 'outline' ? 'on' : ''}
          onClick={() => command('outline')}
        />
        <Icon
          label={'Find in paper (' + mod + 'F)'}
          icon={Search}
          className={drawer === 'find' ? 'on' : ''}
          onClick={() => command('find')}
        />
        <div className="sep" />
        <Pages book={book} page={pos.page} go={(n) => mainJump(pagePlace(n))} />
        <div className="sep" />
        <Zoom value={zoom} on={setZoom} />
        <div className="sep" />
        <Icon
          label="Keyboard shortcuts"
          icon={CircleHelp}
          className="help-icon"
          onClick={() => command('help')}
        />
        <Icon
          label={'Notes (⇧' + mod + 'N)'}
          icon={NotebookPen}
          onClick={() => command('notes')}
          className={show && nb.panel ? 'on' : ''}
          aria-pressed={!!(show && nb.panel)}
        />
        <Icon
          label={show ? 'Hide side pane' : 'Show side pane'}
          icon={PanelRight}
          className={show ? 'on' : ''}
          onClick={() => command('rail')}
        />
      </header>
      <NoteProvider marks={nb.marks} edit={nb.edit}>
        <div className="workarea">
          <section className="document">
            <Viewer
              book={book}
              ref={view}
              version={version}
              zoom={zoom}
              setZoom={setZoom}
              initial={setup.position}
              active={active ?? (show && selected ? loc(selected) : undefined)}
              highlight={marker}
              highlights={highlights.get(book.id)}
              selection={selection}
              onPos={(a) => {
                latest.current = a
                clearTimeout(moveTimer.current)
                moveTimer.current = window.setTimeout(() => move(a), 85)
              }}
              follow={(jump, m) => {
                if (jump.url) external(jump.url)
                else if (jump.to) {
                  if (m) mainJump(jump.to)
                  else {
                    pick(book, jump.to, jump.excerpt)
                  }
                }
              }}
              hover={hover}
              select={select}
            />
            {drawer && (
              <Drawer
                key={drawer}
                mode={drawer}
                book={book}
                version={version}
                onClose={() => draw(undefined)}
                onJump={(t) => mainJump(t, drawer === 'outline' || !marker)}
                openSide={(t) => {
                  draw(undefined)
                  pick(book, t)
                }}
              />
            )}
            {!!trail.length && (
              <button className="return" onClick={jumpBack}>
                <ArrowLeft size={15} />
                Return to p. {trail.at(-1)!.page + 1}
              </button>
            )}
            <div className="statusbar">
              <span className="statusmark" />
              <span>
                {where?.detail && where.label.startsWith('Section ')
                  ? where.detail
                  : where?.label || book.name}
              </span>
              <span>
                {book.ready
                  ? book.sheets.some((p) => p.rows.length)
                    ? ''
                    : 'No searchable text'
                  : 'Indexing…'}
              </span>
              <span className="progresscount">
                {pos.page + 1} / {book.sheets.length}
              </span>
              <div className="progressbar">
                <i style={{ width: ((pos.page + 1) / book.sheets.length) * 100 + '%' }} />
              </div>
            </div>
          </section>
          {show && (
            <div
              className="resize"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize side pane"
              tabIndex={0}
              title="Drag to resize · Double-click to reset"
              onDoubleClick={() => {
                resize(0.355)
                save('ratio', 0.355)
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                drag(true)
                hover()
              }}
              onPointerMove={(e) => {
                if (sizing)
                  resize(
                    clamp(
                      (window.innerWidth - e.clientX) / window.innerWidth,
                      340 / window.innerWidth,
                      1 - 460 / window.innerWidth,
                    ),
                  )
              }}
              onPointerUp={() => {
                drag(false)
                save('ratio', ratio)
              }}
              onLostPointerCapture={() => drag(false)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
                  resize(
                    clamp((shown + (e.key === 'ArrowLeft' ? 30 : -30)) / window.innerWidth, 0.24, 0.65),
                  )
              }}
            >
              <div />
            </div>
          )}
          <aside className="rail" aria-label="Alongside" data-writing={!!nb.panel} hidden={!show}>
            {show && (
              <div
                className="railcontent"
                ref={stack.rail}
                hidden={!!nb.panel && (nb.panel.mode !== 'edit' || nb.expanded || !cards.length)}
              >
                {cards.map(card)}
              </div>
            )}
            <Notebook
              notebook={nb}
              book={book}
              blank={() => annotate()}
              reveal={reveal}
              tell={tell}
              shared={cards.length > 0}
            />
            {native && !nb.panel && !connected && (
              <ConnectButton state={account} show={() => showAccount('ask')} />
            )}
            {native && connected && (
              <AskComposer
                book={book}
                area={questionField}
                hasConversation={cards.some((c) => c.study?.status === 'complete' && !c.study.explain)}
                context={questionContext}
                clear={() => setQuestionContext(undefined)}
                submit={(paper, input) => stack.research(paper, input)}
              />
            )}
          </aside>
        </div>
      </NoteProvider>
      {!native && (
        <input
          type="file"
          className="citationFile"
          hidden
          ref={stack.citationFile}
          accept="application/pdf,.pdf,.htm,.html"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) stack.accept(f)
            e.target.value = ''
          }}
        />
      )}
      {peek && !menu && !selection && !drawer && <Peek data={peek} />}
      {selection && (
        <SelectionPopover
          selection={selection}
          study={explanation.study}
          external={external}
          books={books}
          auto={auto && connected}
          pick={pick}
          note={(highlight) => annotate(selection, highlight)}
          add={() => pick(selection.book, selection.at, selection.quote)}
          ask={() => askAbout(selection)}
          close={() => {
            select(undefined)
            window.getSelection()?.removeAllRanges()
          }}
          pin={() => {
            if (explanation.study) {
              toggle(true)
              nb.close()
              stack.pin(selection.book, explanation.study)
              select(undefined)
              window.getSelection()?.removeAllRanges()
            }
          }}
          explain={connected ? explanation.run : () => showAccount('explain')}
        />
      )}
      {accountPanel && (
        <AccountDialog
          state={account}
          close={() => showAccount(undefined)}
          auto={auto}
          setAuto={(value) => {
            save('explainSelections', value)
            setAuto(value)
          }}
        />
      )}
      {help && <Help close={() => helpMenu(false)} />}
      {url && <External url={url} close={() => external('')} />}
    </main>
  )
}
