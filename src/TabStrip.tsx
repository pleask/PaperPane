import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { FileText, Globe, Plus, X } from 'lucide-react'
import { mod, platformMac } from './platform.ts'
import './tabs.css'

type Tabs = {
  tabs: { id: string; title: string; name: string; snapshot: boolean }[]
  active: string
  select: (id: string) => void
  close: (id: string) => void
  move: (id: string, index: number) => void
  add: () => void
}

type Drag = { pointer: number; slide: (x: number) => void; finish: (commit?: boolean) => void }
const moveHint = 'Drag to reorder · ' + (platformMac ? '⌥⇧← or ⌥⇧→' : 'Alt+Shift+← or Alt+Shift+→')

// The active workspace owns the strip, but its horizontal position follows the window.
let scrollLeft = 0

export function TabStrip({ tabs, active, select, close, move, add }: Tabs) {
  const list = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const dragged = useRef(false)
  const [message, announce] = useState('')
  const titles = new Map<string, number>()
  for (const { title } of tabs) titles.set(title, (titles.get(title) || 0) + 1)
  const labels = tabs.map(({ title, name }) => (title && titles.get(title) === 1 ? title : name))

  useLayoutEffect(() => {
    const rail = list.current!
    const reveal = () => {
      if (!rail.clientWidth) return
      rail.scrollLeft = scrollLeft
      rail.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      scrollLeft = rail.scrollLeft
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(rail)
    reveal()
    const cancel = () => drag.current?.finish()
    window.addEventListener('blur', cancel)
    return () => {
      cancel()
      window.removeEventListener('blur', cancel)
      observer.disconnect()
    }
  }, [active, tabs.length])

  function reorder(from: number, to: number) {
    if (to === from || !tabs[to]) return
    move(tabs[from].id, to)
    announce(labels[from] + ' moved to position ' + (to + 1) + ' of ' + tabs.length)
    requestAnimationFrame(() =>
      list.current?.children[to]?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    )
  }

  // Pointer capture keeps a tab drag separate from native drops of document files.
  // Preview the gap locally, then change the document order once on release.
  function grab(e: PointerEvent<HTMLButtonElement>, from: number) {
    if (!e.isPrimary || e.button !== 0 || tabs.length < 2) return
    const rail = list.current!
    const items = Array.from(rail.children) as HTMLElement[]
    const step = items[1].getBoundingClientRect().left - items[0].getBoundingClientRect().left
    if (step <= 0) return
    const { left, right } = rail.getBoundingClientRect()
    const start = e.clientX,
      initialScroll = rail.scrollLeft
    let x = start,
      to = from,
      frame = 0
    dragged.current = false
    e.currentTarget.setPointerCapture(e.pointerId)

    function preview() {
      const speed = Math.min(16, Math.max(0, x - right + 26)) - Math.min(16, Math.max(0, left + 26 - x))
      const before = rail.scrollLeft
      if (speed) rail.scrollLeft += speed
      const delta = Math.max(left, Math.min(right, x)) - start + rail.scrollLeft - initialScroll
      const dx = Math.max(-from * step, Math.min((items.length - from - 1) * step, delta))
      items[from].style.translate = dx + 'px'
      const next = from + Math.round(dx / step)
      if (next !== to) {
        to = next
        items.forEach((item, i) => {
          if (i === from) return
          const shift = i > from && i <= to ? -step : i < from && i >= to ? step : 0
          item.style.translate = shift ? shift + 'px' : ''
        })
      }
      if (before !== rail.scrollLeft) frame = requestAnimationFrame(preview)
    }
    drag.current = {
      pointer: e.pointerId,
      slide(clientX) {
        if (!dragged.current) {
          if (Math.abs(clientX - start) < 5) return
          dragged.current = true
          items[from].classList.add('moving')
        }
        x = clientX
        cancelAnimationFrame(frame)
        preview()
      },
      finish(commit) {
        drag.current = null
        cancelAnimationFrame(frame)
        if (!dragged.current) return
        items[from].classList.remove('moving')
        for (const item of items) item.style.translate = ''
        if (commit) reorder(from, to)
      },
    }
  }

  function navigate(e: KeyboardEvent, index: number) {
    if (e.metaKey || e.ctrlKey) return
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (drag.current && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      drag.current.finish()
      return
    }
    if (e.altKey) {
      if (!e.shiftKey || !step) return
      reorder(index, index + step)
    } else if (step) select(tabs[(index + tabs.length + step) % tabs.length].id)
    else if (e.key === 'Home') select(tabs[0].id)
    else if (e.key === 'End') select(tabs[tabs.length - 1].id)
    else if (e.key === 'Delete' || e.key === 'Backspace') close(tabs[index].id)
    else return
    e.preventDefault()
    // Switching documents replaces this strip with the next document's strip.
    requestAnimationFrame(() => document.getElementById('reading-tab')?.focus())
  }

  return (
    <div className="document-tabs">
      <div
        ref={list}
        role="tablist"
        aria-label="Open documents"
        onPointerMove={(e) => {
          if (drag.current?.pointer === e.pointerId) drag.current.slide(e.clientX)
        }}
        onPointerUp={(e) => {
          if (drag.current?.pointer === e.pointerId) drag.current.finish(true)
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.pointer === e.pointerId) drag.current.finish()
        }}
        onScroll={(e) => {
          if (e.currentTarget.clientWidth) scrollLeft = e.currentTarget.scrollLeft
        }}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.shiftKey && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {tabs.map((tab, index) => {
          const current = tab.id === active
          const label = labels[index]
          const Glyph = tab.snapshot ? Globe : FileText
          return (
            <div
              key={tab.id}
              className="document-tab"
              role="presentation"
              onAuxClick={(e) => {
                if (e.button === 1) close(tab.id)
              }}
            >
              <button
                role="tab"
                id={current ? 'reading-tab' : undefined}
                aria-selected={current}
                aria-controls={current ? 'reading-panel' : undefined}
                aria-keyshortcuts={
                  tabs.length > 1 ? 'Alt+Shift+ArrowLeft Alt+Shift+ArrowRight' : undefined
                }
                tabIndex={current ? 0 : -1}
                title={[tab.title !== tab.name && tab.title, tab.name, tabs.length > 1 && moveHint]
                  .filter(Boolean)
                  .join('\n')}
                onPointerDown={(e) => grab(e, index)}
                onClick={(e) => {
                  if (!e.detail || !dragged.current) select(tab.id)
                }}
                onKeyDown={(e) => navigate(e, index)}
              >
                <Glyph size={14} aria-hidden />
                <span dir="auto">{label}</span>
              </button>
              <button
                className="tab-close"
                aria-label={'Close ' + label}
                tabIndex={-1}
                title={current ? 'Close tab (' + mod + 'W)' : 'Close tab'}
                onClick={() => close(tab.id)}
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          )
        })}
      </div>
      <button className="tab-add" aria-label="New tab" title={'New tab (' + mod + 'T)'} onClick={add}>
        <Plus size={16} aria-hidden />
      </button>
      <span className="tab-announcement" role="status">
        {message}
      </span>
    </div>
  )
}
