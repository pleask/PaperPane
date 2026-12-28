import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { native, save, stored, type Recent } from './platform.ts'
import type { NoteTarget } from './noteJump.ts'
import type { Source } from './paper.ts'
import type { Pos } from './core.ts'

export type OpenDocument = {
  id: string
  name?: string
  source?: Source
  target?: NoteTarget
  position?: Pos
  file?: File
}
export type DocumentTab = Recent & {
  title: string
  snapshot: boolean
  visited: boolean
  file?: File
  request: OpenDocument
}
type Panel = { tabs: DocumentTab[]; active: string }
type Saved = { tabs: Recent[]; active: string }
const tabSessionKey = 'paperpane.open-tabs'
function makeTab(request: OpenDocument, visited: boolean, titles: Record<string, string>): DocumentTab {
  const { id, file } = request
  const name = request.name || request.source?.name || (id === 'guide' ? 'Guide.pdf' : 'Opening…')
  const title = titles[id] || name.replace(/\.(pdf|html?)$/i, '')
  return { id, name, title, visited, snapshot: /\.html?$/i.test(name), file, request }
}

export function lastTabs() {
  if (!native?.openTabs) return
  const saved = stored<Saved | null>(tabSessionKey, null)
  if (!Array.isArray(saved?.tabs)) return
  const tabs = saved.tabs.filter(
    (t) => t && typeof t.name === 'string' && /^(?:guide|[a-f0-9]{32})$/.test(t.id),
  )
  if (!tabs.length) return
  return { tabs, active: tabs.some((t) => t.id === saved.active) ? saved.active : tabs[0].id }
}

// Loading a document may take time. Only a user action changes the active tab,
// so a slow open or a file watcher can never take focus back from the reader.
export function useDocumentTabs() {
  const [panel, render] = useState<Panel>({ tabs: [], active: '' })
  const current = useRef(panel)
  const closed = useRef<OpenDocument[]>([])
  const previous = useRef('')
  function update(next: Panel) {
    if (next.active !== current.current.active) previous.current = current.current.active
    current.current = next
    render(next)
  }
  useEffect(() => {
    if (!native || !panel.active) return
    save('last', panel.active)
    save(tabSessionKey, { active: panel.active, tabs: panel.tabs.map(({ id, name }) => ({ id, name })) })
  }, [panel])
  function show(documents: OpenDocument[], active = documents[0]?.id) {
    if (!documents.length) return
    const titles = stored<Record<string, string>>('titles', {})
    const tabs = current.current.tabs.slice()
    for (const doc of documents) {
      const index = tabs.findIndex((t) => t.id === doc.id)
      if (index < 0) tabs.push(makeTab(doc, doc.id === active, titles))
      else {
        const tab = tabs[index]
        const request = doc.target || doc.position ? { ...doc, source: tab.request.source } : tab.request
        tabs[index] = { ...tab, visited: tab.visited || tab.id === active, request }
      }
    }
    update({ tabs, active })
  }
  function select(id: string) {
    if (current.current.active !== id && current.current.tabs.some((t) => t.id === id)) show([{ id }])
  }
  function ready(doc: Recent & { title: string; snapshot: boolean }) {
    const { tabs, active } = current.current
    const index = tabs.findIndex((t) => t.id === doc.id)
    if (index < 0) return
    const tab = tabs[index]
    // PDF.js takes ownership of the original bytes. Don't retain large HTML
    // sources either once the document model has been constructed.
    const request = tab.request.source ? { id: tab.id, position: tab.request.position } : tab.request
    update({ active, tabs: tabs.with(index, { ...tab, ...doc, request }) })
  }
  function move(id: string, destination: number) {
    const { tabs, active } = current.current
    const index = tabs.findIndex((t) => t.id === id)
    if (index < 0 || destination < 0 || destination >= tabs.length || index === destination) return
    const order = tabs.slice()
    order.splice(index, 1)
    order.splice(destination, 0, tabs[index])
    update({ tabs: order, active })
  }
  function close(id: string, failed = false) {
    const { tabs, active } = current.current
    const index = tabs.findIndex((t) => t.id === id)
    if (index < 0) return
    const tab = tabs[index]
    if (!failed) closed.current = [{ id, name: tab.name, file: tab.file }, ...closed.current.slice(0, 9)]
    const remaining = tabs.filter((t) => t.id !== id)
    if (!remaining.length) {
      if (!failed && native?.closeWindow) {
        localStorage.removeItem(tabSessionKey)
        localStorage.removeItem('last')
        void native.closeWindow()
      } else if (id !== 'guide') {
        update({ tabs: [makeTab({ id: 'guide' }, true, {})], active: 'guide' })
      }
      return
    }
    const fallback =
      failed && remaining.some((t) => t.id === previous.current)
        ? previous.current
        : remaining[Math.min(index, remaining.length - 1)].id
    const next = active !== id ? active : fallback
    update({ active: next, tabs: remaining.map((t) => (t.id === next ? { ...t, visited: true } : t)) })
  }
  function navigate(action: string) {
    const { tabs, active } = current.current
    if (action === 'close-tab') close(active)
    else if (action === 'reopen-tab') {
      const last = closed.current.shift()
      if (last) show([last])
    } else if (tabs.length && (action === 'next-tab' || action === 'previous-tab')) {
      const i = tabs.findIndex((t) => t.id === active)
      select(tabs[(i + tabs.length + (action === 'next-tab' ? 1 : -1)) % tabs.length].id)
    }
  }
  return {
    ...panel,
    get latest() {
      return current.current
    },
    select,
    move,
    close,
    show,
    ready,
    navigate,
    forget: () => {
      closed.current = []
    },
  }
}

// Only one workspace is attached to the document. Its siblings retain their
// React state, canvases, note editors and running sidebar tasks in memory.
// Detaching the inactive DOM also removes it from focus order, text selection
// and document-wide keyboard shortcuts.
export function TabHost({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [host] = useState(() => document.createElement('div'))
  const slot = useRef<HTMLDivElement>(null)
  const restore = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    if (!visible) return
    slot.current!.append(host)
    restore.current()
    restore.current = () => {}
    return () => {
      const focused = document.activeElement
      const scrolls = Array.from(
        host.querySelectorAll<HTMLElement>(
          '.mainview,.railcontent,.sideview,.notebook,.note-list,.note-entry,.navlist,.transcript,.section-view,textarea,[data-scroll]',
        ),
        (el) => ({ el, x: el.scrollLeft, y: el.scrollTop }),
      ).filter(({ x, y }) => x || y)
      const input =
        focused instanceof HTMLElement &&
        host.contains(focused) &&
        focused.matches('input,textarea,[contenteditable]')
          ? focused
          : undefined
      restore.current = () => {
        for (const { el, x, y } of scrolls) if (el.isConnected) el.scrollTo(x, y)
        if (input?.isConnected) input.focus({ preventScroll: true })
      }
      host.remove()
    }
  }, [visible, host])
  return (
    <>
      {/* Keep the slot in place until cleanup has measured the old scroll areas. */}
      <div ref={slot} className="document-slot" />
      {createPortal(children, host)}
    </>
  )
}
