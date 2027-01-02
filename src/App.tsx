import { Suggestions, SuggestionSwitch, type PreviewControls } from './Suggestions.tsx'
import { referenceKey } from './suggestions.ts'
import { TabStrip } from './TabStrip.tsx'
import {
  lastTabs,
  TabHost,
  useDocumentTabs,
  type DocumentTab,
  type OpenDocument,
} from './documentTabs.tsx'
import { toggleOriginal, useDarkPaper, useSystemDark } from './appearance.ts'
import { Notebook, useNotebook, type NotebookSession } from './Notebook.tsx'
import { NoteProvider } from './NoteLayer.tsx'
import { resolveNoteJump, type LinkedPlace, type NoteTarget, type OpenRequest } from './noteJump.ts'
import { pageNote, location, type Note } from './notes.ts'
import { ProviderSettings } from './ProviderSettings.tsx'
import './providers.css'
import {
  currentModel,
  codexModel,
  manageProviders,
  useProviders,
  useModel,
  providerFor,
  sameProvider,
  readyForRequests,
} from './model.ts'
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
  Server,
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
  WandSparkles,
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
import { load, save, stored, fromFile, native, mod, shiftMod, explain, type Recent } from './platform.ts'
import { Drawer, Help, Icon, Modal, Pages, Zoom } from './widgets.tsx'
import { Peek, Viewer, type Anchor, type Hover, type ViewHandle, type Selected } from './Viewer.tsx'
import { CardView, External, type Pick } from './side.tsx'

import { useStack } from './useStack.ts'
import { chronological, isClip, restoreWebCard, type Card } from './stack.ts'
import { AnswerView } from './AnswerView.tsx'
import { AskComposer, ModelPicker } from './sources.tsx'

type Session = {
  position: Pos
  zoom: number
  items: Card[]
  chronological?: boolean
  show: boolean
  bookmark?: Bookmark
  stamp?: number
  html?: boolean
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
    position:
      book.web && !s.html
        ? { page: 0, y: 0 }
        : resume(book.sheets, s.position, book.stamp !== s.stamp ? s.bookmark : undefined),
  }
}
function adjustCard(c: Card, p: Paper) {
  if (p.web) return restoreWebCard(c, p)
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
  const tabs = useDocumentTabs()
  const account = useAccount()
  const activeSide = useRef<(source: Promise<Source | null>) => void>(() => {})
  const watches = useRef(new Map<string, () => void>())
  const [message, tell] = useState('')
  const [dragging, drag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const fileAction = useRef<OpenAs>('main')

  function fail(e: unknown) {
    tell(explain(e))
  }
  async function choose(mode: OpenAs = 'main') {
    if (!native) {
      fileAction.current = mode
      if (input.current) {
        input.current.multiple = mode === 'main'
        input.current.click()
      }
      return
    }
    try {
      if (mode === 'side') activeSide.current(native.open())
      else if (native.openTabs) tabs.show(await native.openTabs())
      else {
        const source = await native.open()
        if (source) tabs.show([{ id: source.id, source }])
      }
    } catch (e) {
      fail(e)
    }
  }
  async function files(selected: File[], mode: OpenAs) {
    if (!selected.length) return
    if (mode === 'side') {
      activeSide.current(fromFile(selected[0]))
      return
    }
    const docs: OpenDocument[] = []
    for (const file of selected) {
      try {
        if (native?.registerFile) docs.push(await native.registerFile(file))
        else {
          const source = await fromFile(file)
          docs.push({ id: source.id, source, file })
        }
      } catch (e) {
        fail(e)
      }
    }
    tabs.show(docs)
  }
  useEffect(() => {
    const receive = (request: OpenRequest) =>
      tabs.show([typeof request === 'string' ? { id: request } : request])
    const off = native?.onOpen(receive)
    const change = native?.changed((id) => watches.current.get(id)?.())
    const init = async () => {
      const requests = await native?.initial()
      const previous = lastTabs()
      const docs = requests
        ? (Array.isArray(requests) ? requests : [requests]).map((r) =>
            typeof r === 'string' ? { id: r } : r,
          )
        : []
      if (native && docs.length > 1) {
        const names = new Map((await native.recent().catch(() => [])).map((r) => [r.id, r.name]))
        for (const doc of docs) Object.assign(doc, { name: names.get(doc.id) })
      }
      // Documents explicitly opened with Finder or PaperLedge take focus.
      // Restore other tabs lazily, retaining only their names until selected.
      const remembered = previous?.tabs.filter((t) => !docs.length || t.id !== 'guide') ?? []
      const active = tabs.latest.active || docs[0]?.id || previous?.active
      if (remembered.length || docs.length) tabs.show([...remembered, ...docs], active)
      else if (!active) receive(native ? stored<string>('last', 'guide') : 'guide')
    }
    void init().catch(() => {
      if (!tabs.latest.tabs.length) receive('guide')
    })
    const command = (action: string) => {
      if (action === 'open-tab') void choose()
      else tabs.navigate(action)
    }
    const commands = native?.command(command)
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.altKey ||
        document.querySelector('dialog[open]') ||
        !(e.ctrlKey || e.metaKey)
      )
        return
      const key = e.key.toLowerCase()
      if (/^[1-9]$/.test(key) && !e.shiftKey) {
        const target = tabs.latest.tabs.at(key === '9' ? -1 : Number(key) - 1)
        if (target) {
          e.preventDefault()
          tabs.select(target.id)
        }
        return
      }
      let action
      if (key === 't') action = e.shiftKey ? 'reopen-tab' : 'open-tab'
      if (key === 'w' && !e.shiftKey) action = 'close-tab'
      if (key === 'tab' && e.ctrlKey) action = e.shiftKey ? 'previous-tab' : 'next-tab'
      if (e.shiftKey && e.code === 'BracketRight') action = 'next-tab'
      if (e.shiftKey && e.code === 'BracketLeft') action = 'previous-tab'
      if (action) {
        e.preventDefault()
        command(action)
      }
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      drag(false)
      const asSide = (e.target as HTMLElement)?.closest?.('.rail') || e.shiftKey
      void files(Array.from(e.dataTransfer?.files || []), asSide ? 'side' : 'main')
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
    window.addEventListener('keydown', keys)
    window.addEventListener('drop', drop)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    return () => {
      off?.()
      change?.()
      commands?.()
      window.removeEventListener('keydown', keys)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
    }
  }, [])
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => tell(''), 4800)
      return () => clearTimeout(timer)
    }
  }, [message])
  return (
    <>
      <input
        type="file"
        ref={input}
        hidden
        multiple
        accept="application/pdf,.pdf,.htm,.html"
        onChange={(e) => {
          void files(Array.from(e.target.files || []), fileAction.current)
          e.target.value = ''
          fileAction.current = 'main'
        }}
      />
      {tabs.tabs.length === 0 && <Splash />}
      {/* Reordering the strip must not detach the focused note editor. */}
      {tabs.tabs
        .filter((t) => t.visited)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((tab) => (
          <TabHost key={tab.id} visible={tabs.active === tab.id}>
            <Workspace {...{ tab, tabs, account, activeSide, choose, watches, fail }} />
          </TabHost>
        ))}
      {dragging && (
        <div className="drop">
          <span>
            <FilePlus2 /> Drop to open in tabs
          </span>
          <span>Drop alongside</span>
        </div>
      )}
      {message && (
        <div className="toast" role="status">
          <span className="dot" />
          {message}
        </div>
      )}
    </>
  )
}

function Splash() {
  return (
    <div className="splash">
      <Logo />
      PaperPane <LoaderCircle size={20} className="spinner" />
    </div>
  )
}
type WorkspaceProps = {
  tab: DocumentTab
  tabs: ReturnType<typeof useDocumentTabs>
  account: ReturnType<typeof useAccount>
  activeSide: { current: (source: Promise<Source | null>) => void }
  choose: (mode?: OpenAs) => Promise<void>
  watches: { current: Map<string, () => void> }
  fail: (e: unknown) => void
}
function Workspace({ tab, tabs, account, activeSide, choose, watches, fail }: WorkspaceProps) {
  const visible = tab.id === tabs.active
  const disposed = useRef(false)
  const dirty = useRef(false)
  const [revision, bump] = useState(0)
  const [book, setBook] = useState<Paper>(),
    [visit, setVisit] = useState<NoteTarget | Pos>(),
    [version, tick] = useState(0),
    [generation, inc] = useState(0)
  const [message, tell] = useState(''),
    [working, busy] = useState(''),
    [recents, recent] = useState<Recent[]>([])
  const books = useRef(new Map<string, Paper>()),
    loading = useRef(new Map<Paper, Promise<void>>())
  const owner = useRef<Paper | undefined>(undefined),
    serial = useRef(0)
  const inputHandler = useRef<(p: Paper) => void>(() => {})
  const [alongside, queue] = useState<Source[]>([])
  const notebookSession = useRef<NotebookSession>({})
  const activeSave = useRef<() => void>(() => {})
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
    if (disposed.current) {
      void p.close()
      throw Error('Tab closed.')
    }
    const task = p
      .scan(() => {
        if (!p.stopped) tick((i) => i + 1)
      })
      .catch(() => {
        if (!p.stopped) tell('Some references could not be indexed. You can still read this document.')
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
  async function start(source: Promise<Source>, reload: boolean, target?: NoteTarget) {
    const token = ++serial.current
    try {
      const file = await source
      if (token !== serial.current || disposed.current) return
      busy(reload ? 'Updating document…' : 'Opening document…')
      const p = await register(file, reload)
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
          setVisit({ ...target })
          return
        }
      }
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
          tell('Reopen the source document to see its saved reference.')
        }
      }
      if (reload || state.items.length || (state.bookmark && state.stamp !== p.stamp))
        await loading.current.get(p)
      if (token !== serial.current) return
      activeSave.current()
      owner.current = p
      if (target) setVisit(target)
      setBook(p)
      inc((i) => i + 1)
      tabs.ready({ id: p.id, title: p.title, name: p.name, snapshot: p.snapshot })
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
      fresh()
    } catch (e) {
      if (token !== serial.current) return
      if (!owner.current) {
        fail(e)
        tabs.close(tab.id, true)
        return
      }
      if (reload) tell('Couldn’t refresh this document yet. Keeping the current copy.')
      else err(e)
    } finally {
      if (token === serial.current) busy('')
    }
  }
  function open(mode: OpenAs = 'main', id?: string, position?: Pos) {
    if (!id) {
      void choose(mode)
      return
    }
    if (mode === 'side') {
      activeSide.current(load(id))
      return
    }
    const p = books.current.get(id)
    if (!native && p && id !== 'guide' && !tabs.tabs.some((t) => t.id === id)) {
      void p.pdf
        .getData()
        .then((data) => tabs.show([{ id, position, source: { id, data, name: p.name } }]))
        .catch(fail)
    } else tabs.show([{ id, name: p?.name, position }])
  }
  // Shift-dropping a second file during startup must neither replace nor
  // cancel the document that owns this tab. Queue each side open for its desk.
  const sideFile = alongside[0]
  useEffect(() => {
    if (!visible || !book || !sideFile) return
    let live = true
    const pending = sideFile.id === book.id ? Promise.resolve(book) : register(sideFile)
    void pending
      .then((p) => {
        if (!live || disposed.current) return
        inputHandler.current(p)
        fresh()
      })
      .catch((e) => {
        if (live) err(e)
      })
      .finally(() => {
        if (live) queue((q) => q.slice(1))
      })
    return () => {
      live = false
    }
  }, [visible, book, sideFile])
  const received = useRef<OpenDocument | undefined>(undefined)
  useEffect(() => {
    let timer = 0
    watches.current.set(tab.id, () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        dirty.current = true
        bump((i) => i + 1)
      }, 480)
    })
    return () => {
      disposed.current = true
      ++serial.current
      clearTimeout(timer)
      watches.current.delete(tab.id)
      activeSave.current()
      void native?.unwatch?.(tab.id)
      for (const paper of books.current.values()) void paper.close()
      books.current.clear()
      loading.current.clear()
    }
  }, [])
  useEffect(() => {
    if (!visible) return
    activeSide.current = (source) => {
      void source
        .then((file) => {
          if (file && !disposed.current) queue((q) => [...q, file])
        })
        .catch(err)
    }
    const request = tab.request
    const freshRequest = received.current !== request
    if (request.position && received.current?.position !== request.position) setVisit(request.position)
    received.current = request
    const reload = dirty.current && !!owner.current
    dirty.current = false
    if (reload || (freshRequest && (!owner.current || request.target))) {
      const source = request.source
        ? Promise.resolve(request.source)
        : tab.file && !native
          ? fromFile(tab.file)
          : load(tab.id)
      void start(source, reload, freshRequest ? request.target : undefined)
    }
  }, [visible, tab.request, revision])
  useEffect(() => {
    if (message && visible) {
      const t = setTimeout(() => tell(''), 4800)
      return () => clearTimeout(t)
    }
  }, [message, visible])
  const strip = visible ? (
    <TabStrip
      tabs={tabs.tabs}
      active={tabs.active}
      select={tabs.select}
      move={tabs.move}
      close={tabs.close}
      add={() => void choose()}
    />
  ) : (
    <div />
  )
  return (
    <>
      {book ? (
        <Desk
          key={generation}
          visit={visit}
          visited={() => setVisit(undefined)}
          notebookSession={notebookSession}
          {...{
            book,
            version,
            open,
            tell,
            recents,
            fresh,
            activeSave,
            inputHandler,
            visible,
            strip,
            account,
            tabs,
          }}
          books={books.current}
          obtain={register}
          indexed={async (p) => {
            await loading.current.get(p)
          }}
        />
      ) : (
        <main className={native?.mac ? 'mac' : ''}>
          <header className="toolbar" />
          {strip}
          <div id="reading-panel" role="tabpanel" aria-labelledby="reading-tab">
            <Splash />
          </div>
        </main>
      )}
      {book && (message || working) && (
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
  visit?: NoteTarget | Pos
  visited: () => void
  version: number
  open: (mode?: OpenAs, id?: string, position?: Pos) => void
  visible: boolean
  account: WorkspaceProps['account']
  strip: React.ReactNode
  tabs: WorkspaceProps['tabs']
  tell: (s: string) => void
  recents: Recent[]
  fresh: () => void
  books: Map<string, Paper>
  obtain: (src: Source) => Promise<Paper>
  indexed: (p: Paper) => Promise<void>
  notebookSession: { current: NotebookSession }
  activeSave: { current: () => void }
  inputHandler: { current: (p: Paper) => void }
}
function Desk({
  visible,
  account,
  strip,
  tabs,
  book,
  visit,
  visited,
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
  const restore = (c: Card) => {
    const source = books.get(c.id)
    if (!source) return
    return c.study ? restoreWebCard(c, source, books) : adjustCard(c, source)
  }
  const [pos, move] = useState<Anchor>({ ...setup.position, span: book.web ? 0 : 1 }),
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
  const [suggest, setSuggest] = useState(() => stored('suggestReferences', false))
  const [dismissed, dismiss] = useState(new Set<string>())
  function toggleSuggestions() {
    save('suggestReferences', !suggest)
    setSuggest(!suggest)
    if (!suggest) toggle(true)
    dismiss(new Set())
    documentMenu(false)
    focus(undefined)
  }
  const model = useModel()
  const providers = useProviders()
  const provider = providerFor(model.id)
  const externalModel = model.id.startsWith('provider:')
  const scope = externalModel ? model.id : ''
  const autoKey = scope ? 'explainSelections:' + scope : 'explainSelections'
  const [choice, setChoice] = useState(() => ({ key: autoKey, value: stored(autoKey, !externalModel) }))
  const auto = choice.key === autoKey ? choice.value : stored(autoKey, !externalModel)
  const setAuto = (value: boolean) => setChoice({ key: autoKey, value })
  const [providerPanel, showProviders] = useState(false)
  const [retry, confirmRetry] = useState<{ uid: string; destination: string }>()
  const webAllowed = !externalModel || (!!provider?.online && provider.search !== 'none')
  const lastScope = useRef(scope)
  const switched = lastScope.current !== scope
  useEffect(() => {
    if (lastScope.current !== scope) {
      lastScope.current = scope
      confirmRetry(undefined)
      select(undefined)
      window.getSelection()?.removeAllRanges()
    }
  }, [scope])
  const [lookUpTerms, setLookUpTerms] = useState(() => stored('lookUpTerms', true))
  const [lookUpWeb, setLookUpWeb] = useState(() => stored('lookUpWeb', true))
  const connected =
    readyForRequests() &&
    (externalModel ? !!provider && !provider.locked : account.status === 'signedIn')
  const [accountPanel, showAccount] = useState<'account' | 'ask' | 'explain'>()
  const lastStatus = useRef(account.status)
  const explanation = useExplanation(
    connected && !switched ? selection : undefined,
    auto && connected,
    lookUpTerms,
    lookUpTerms && lookUpWeb && webAllowed,
    {
      books,
      indexed,
      obtain,
    },
  )
  useEffect(() => {
    const prev = lastStatus.current
    lastStatus.current = account.status
    if (prev === 'pending' && account.status === 'signedIn') {
      showAccount(undefined)
      tell('ChatGPT connected.')
      if (accountPanel === 'ask') askAbout(selection)
      if (accountPanel === 'explain' && !auto) explanation.run()
    }
    if (prev === 'signingOut' && account.status === 'signedOut' && !account.error) {
      showAccount(undefined)
      select(undefined)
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
      html: book.snapshot,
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
    if (visible) {
      document.title = book.title + ' — PaperPane'
      setSuggest(stored('suggestReferences', false))
      setAuto(stored(autoKey, !externalModel))
      setLookUpTerms(stored('lookUpTerms', true))
      setLookUpWeb(stored('lookUpWeb', true))
    } else {
      activeSave.current()
      hover()
      select(undefined)
      documentMenu(false)
      helpMenu(false)
      showAccount(undefined)
      showProviders(false)
      confirmRetry(undefined)
      external('')
    }
  }, [visible, book.title])
  useEffect(() => {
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
    else
      nb.begin(
        book,
        book.web
          ? { ...pageNote(latest.current), layout: 'html', label: where?.label || 'Saved webpage' }
          : pageNote(latest.current),
      )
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
  function focusSidebar() {
    if (nb.panel?.mode === 'list') nb.close()
    if (nb.expanded) nb.expand(false)
    focus(undefined)
    hover()
    select(undefined)
    toggle(true)
    window.getSelection()?.removeAllRanges()
  }
  const pick: Pick = (p, t, q = '') => {
    focusSidebar()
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
          book.web
            ? to
            : to.noteId
              ? { page: to.page, y: Math.max(0, y - 0.06), x: Math.max(0, (to.x ?? 0) - 0.08) }
              : { page: to.page, y },
        )
      })
  }
  // Consume a link once, after the tab is attached. Switching away during
  // indexing or refreshing a file must not lose or replay a requested jump.
  useEffect(() => {
    if (!visible || !visit) return
    visited()
    // A focused page field temporarily holds its draft value during navigation.
    document.getElementById('page-input')?.blur()
    if ('sha256' in visit) {
      const { to, notice } = resolveNoteJump(book, visit)
      if (to) {
        draw(undefined)
        documentMenu(false)
        mainJump(to)
      }
      if (notice) tell(notice)
    } else {
      jumpNumber.current++
      setTrail((prev) => [...prev.slice(-19), latest.current])
      mark(undefined)
      view.current?.jump(visit)
    }
  }, [book, visit, visible])
  function jumpBack() {
    jumpNumber.current++
    const to = trail.at(-1)
    if (to) {
      setTrail(trail.slice(0, -1))
      view.current?.jump(to)
      mark(undefined)
    }
  }
  inputHandler.current = (p) => pick(p, { ...pagePlace(0), label: p.title })
  function askAbout(at?: Selected) {
    if (!native) return
    if (!connected) {
      documentMenu(false)
      if (externalModel) showProviders(true)
      else showAccount('ask')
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
      open('main', c.id, { page: at.page, y: at.y, x: at.x })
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
    if (id === 'goto') {
      if (book.web) draw('outline')
      else document.getElementById('page-input')?.focus()
    }
    if (id === 'in' || id === 'out' || id === 'fit')
      setZoom((z) => (id === 'fit' ? 1 : clamp(z + (id === 'in' ? 0.12 : -0.12), 0.6, 3)))
    if (id === 'rail') toggle((s) => !s)
    if (id === 'find' || id === 'outline') draw((d) => (d === id ? undefined : id))
  }
  useEffect(() => {
    if (!visible) return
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
  function card(c: Card, preview?: PreviewControls) {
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
            if (!c.study) return
            if (!connected) {
              if (externalModel) showProviders(true)
              else showAccount('account')
              return
            }
            if (!sameProvider(c.study.providerId, model.id)) {
              confirmRetry({ uid: c.uid, destination: model.id })
              return
            }
            stack.research(b, c.study, c)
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
        {...{ version, pick, hover, external, select, selection }}
        record={preview?.record ?? record}
        suggestion={
          preview
            ? {
                from: preview.from,
                pin: (item) => {
                  focusSidebar()
                  stack.keep(item)
                },
              }
            : undefined
        }
        annotate={(page) => {
          const at = current(c).at
          const anchor = c.to.kind === 'page' ? pageNote(at.page === page ? at : { page, y: 0 }) : c.to
          nb.begin(b, anchor, anchor.kind === 'passage' || anchor.kind === 'region' ? c.excerpt : '')
        }}
        promote={showMain}
        close={() => {
          focus(undefined)
          if (suggest && b === book) dismiss((old) => new Set(old).add(referenceKey(c.to)))
          if (!preview) stack.remove(c)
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
        collapse={preview?.collapse ?? (() => stack.fold(c))}
        setActive={focus}
      />
    )
  }
  const first = cards[0]
  const selected =
    first &&
    (first.citation?.from === book.id ? first.citation.ref : first.id === book.id ? first.to : undefined)
  const shown = show ? clamp(ratio * window.innerWidth, 340, window.innerWidth - 460) : 0
  const progress = book.web
    ? Math.round(100 * clamp(pos.y + pos.span >= 0.9999 ? 1 : pos.y))
    : ((pos.page + 1) / book.sheets.length) * 100
  const railStyle = {
    '--side': show ? 'clamp(340px, ' + ratio * 100 + 'vw, 100vw - 460px)' : '0px',
  } as CSSProperties
  const menuClose = () => {
    documentMenu(false)
    select(undefined)
  }
  const suggestionSwitch = !book.web && <SuggestionSwitch enabled={suggest} toggle={toggleSuggestions} />
  return (
    <main
      className={(native?.mac ? 'mac ' : '') + (show ? 'split ' : '') + (sizing ? 'resizing' : '')}
      style={railStyle}
      data-book={book.id}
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
              select(undefined)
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
                Open alongside…<kbd>{shiftMod}O</kbd>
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
                      const ids = tabs.tabs.map((t) => t.id)
                      await native?.clear(ids)
                      tabs.forget()
                      for (const k of Object.keys(localStorage))
                        if (
                          k.startsWith('source:') ||
                          k === 'titles' ||
                          (/^paperpane\.v[12]:/.test(k) && !ids.some((id) => k === sessionKey(id)))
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
                        {account.status === 'signedIn'
                          ? 'ChatGPT account…'
                          : account.status === 'pending'
                            ? 'Finish signing in…'
                            : 'Sign in with ChatGPT…'}
                      </span>
                    </button>
                  )}
                  <ModelPicker menu tell={tell} />
                  {native.providers && (
                    <button
                      onClick={() => {
                        documentMenu(false)
                        showProviders(true)
                      }}
                    >
                      <Server />
                      <span>AI providers…</span>
                    </button>
                  )}
                  <button
                    role="menuitemcheckbox"
                    aria-checked={auto}
                    title={
                      externalModel
                        ? 'Send highlighted text and relevant context to ' + model.name
                        : 'Send highlighted text and relevant context to OpenAI using your ChatGPT plan'
                    }
                    onClick={() => {
                      save(autoKey, !auto)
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
                    title={
                      provider && !provider.online
                        ? 'Check locally available references only'
                        : 'For missing definitions, check the references and look for an original paper online by title'
                    }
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
                      aria-checked={webAllowed && lookUpTerms && lookUpWeb}
                      disabled={!lookUpTerms || !webAllowed}
                      title={
                        !webAllowed
                          ? 'Set up a search service in AI providers to enable web search'
                          : lookUpTerms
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
                      {webAllowed && lookUpTerms && lookUpWeb && <Check />}
                    </button>
                  )}
                </>
              )}
              <hr />
              {!book.web && (
                <button
                  role="menuitemcheckbox"
                  aria-checked={suggest}
                  title="Show references mentioned in the visible PDF text, without using ChatGPT"
                  onClick={toggleSuggestions}
                >
                  <WandSparkles />
                  <span>Suggest references as I read</span>
                  {suggest && <Check />}
                </button>
              )}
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
        <Icon
          label={'Open PDF or saved webpage (' + mod + 'O)'}
          icon={FolderOpen}
          onClick={() => command('open')}
        />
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
        {book.web ? (
          <span className="web-kind" title={book.web.url || book.name}>
            <Globe size={15} />
            Saved page
          </span>
        ) : (
          <Pages book={book} page={pos.page} go={(n) => mainJump(pagePlace(n))} />
        )}
        <div className="sep" />
        <Zoom value={zoom} on={setZoom} web={!!book.web} />
        <div className="sep" />
        <Icon
          label="Keyboard shortcuts"
          icon={CircleHelp}
          className="help-icon"
          onClick={() => command('help')}
        />
        <Icon
          label={'Notes (' + shiftMod + 'N)'}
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
      {strip}
      <NoteProvider marks={nb.marks} edit={nb.edit}>
        <div className="workarea" id="reading-panel" role="tabpanel" aria-labelledby="reading-tab">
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
                {book.web ? 'Return to passage' : 'Return to p. ' + (trail.at(-1)!.page + 1)}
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
                {book.web ? progress + '%' : pos.page + 1 + ' / ' + book.sheets.length}
              </span>
              <div className="progressbar">
                <i style={{ width: progress + '%' }} />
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
                {cards.map((c) => card(c))}
                {visible && suggest && book.ready && !nb.panel && !book.web && (
                  <Suggestions {...{ book, pos, view, cards, dismissed }} render={card} />
                )}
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
            {!nb.panel && (native ? !connected : !book.web) && (
              <div className="ask-form">
                <div className="ask-compose ask-connect">
                  {native &&
                    (externalModel ? (
                      <button className="connect-chat" type="button" onClick={() => showProviders(true)}>
                        <Server size={20} />
                        <span>
                          <strong>Open AI providers</strong>
                          <small>
                            {provider?.locked
                              ? 'Unlock ' + model.name + ' to ask a question'
                              : 'Choose a model to ask a question'}
                          </small>
                        </span>
                      </button>
                    ) : (
                      <ConnectButton state={account} show={() => showAccount('ask')} />
                    ))}
                  {suggestionSwitch}
                </div>
              </div>
            )}
            {native && (
              <AskComposer
                enabled={connected}
                book={book}
                suggestions={suggestionSwitch}
                area={questionField}
                tell={tell}
                hasConversation={cards.some(
                  (c) =>
                    c.study?.status === 'complete' &&
                    !c.study.explain &&
                    sameProvider(c.study.providerId, model.id),
                )}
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
          explain={
            connected
              ? explanation.run
              : externalModel
                ? () => showProviders(true)
                : () => showAccount('explain')
          }
        />
      )}
      {retry && connected && retry.destination === model.id && (
        <Modal title={'Retry with ' + model.name + '?'} onClose={() => confirmRetry(undefined)}>
          <div className="account-dialog">
            <p>
              This question was sent to a different provider. Retrying sends the question, selected text
              and relevant excerpts{!provider || provider.vision ? ' and images' : ''} to {model.name} (
              {model.version}).
            </p>
            <footer>
              <button onClick={() => confirmRetry(undefined)}>Cancel</button>
              <button
                className="primary"
                onClick={() => {
                  const item = cards.find((card) => card.uid === retry.uid)
                  const origin = item && books.get(item.id)
                  confirmRetry(undefined)
                  if (item?.study && origin && retry.destination === currentModel())
                    stack.research(origin, item.study, item)
                }}
              >
                Send to {model.name}
              </button>
            </footer>
          </div>
        </Modal>
      )}
      {providerPanel && native?.providers && (
        <Modal title="AI providers" wide onClose={() => showProviders(false)}>
          <ProviderSettings
            app="PaperPane"
            state={providers}
            manage={manageProviders}
            codexId={codexModel()}
          />
        </Modal>
      )}
      {accountPanel && (
        <AccountDialog
          state={account}
          close={() => showAccount(undefined)}
          providers={
            native?.providers
              ? () => {
                  showAccount(undefined)
                  showProviders(true)
                }
              : undefined
          }
          auto={externalModel ? stored('explainSelections', true) : auto}
          setAuto={(value) => {
            save('explainSelections', value)
            setChoice({ key: 'explainSelections', value })
          }}
        />
      )}
      {help && <Help close={() => helpMenu(false)} />}
      {url && <External url={url} close={() => external('')} />}
    </main>
  )
}
