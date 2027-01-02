import {
  useImperativeHandle,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react'
import type { Note } from './notes.ts'
import { clamp, pagePlace, type Place, type Rect, type Pos, type Jump } from './core.ts'
import { directPaper } from './references.ts'
import { NoteLayer, usePageNotes } from './NoteLayer.tsx'
import { useNoteHints } from './NotePreview.tsx'
import { WebMargin } from './WebMargin.tsx'
import { WebTableActions } from './ChartAction.tsx'
import { WebContent } from './WebContent.tsx'
import { webLayout, webSelection } from './webGeometry.ts'
import type { WebDocument } from './webDocument.ts'
import type { Anchor, Hover, Selected, ViewerProps } from './Viewer.tsx'

type WebProps = ViewerProps & {
  range?: { start: number; end: number }
  scroller?: RefObject<HTMLDivElement | null>
  id?: string
}

function destination(web: WebDocument, href: string) {
  if (!href.startsWith('#')) return
  if (href === '#') return { ...pagePlace(0), label: 'Top of page' }
  let fragment = href.slice(1)
  try {
    fragment = decodeURIComponent(fragment)
  } catch {
    /* an unescaped percent is also a valid ID */
  }
  return web.anchors.get(fragment)
}

function cssBox(r: Rect) {
  return { left: r.x * 100 + '%', width: r.w * 100 + '%', top: r.y * 100 + '%', height: r.h * 100 + '%' }
}

export function WebViewer(props: WebProps) {
  const { book, initial, zoom, side, range, highlight } = props
  const web = book.web!
  const viewer = useId()
  const nodes = useMemo(
    () => (range ? web.excerpt(range.start, range.end) : web.nodes),
    [web, range?.start, range?.end],
  )
  const events = useRef(props)
  events.current = props
  const ownScroll = useRef<HTMLDivElement>(null)
  const scroll = props.scroller ?? ownScroll
  const flow = useRef<HTMLDivElement>(null)
  const at = useRef<Anchor>({ ...initial, span: 1 })
  const pending = useRef<Pos | undefined>(initial)
  const [layout, setLayout] = useState<ReturnType<typeof webLayout>>()
  const active = useRef(layout)
  const notes = usePageNotes(book.id, 0)
  const hints = useNoteHints()

  const lead = side ? 12 : 28
  function measure(): Anchor {
    const s = scroll.current
    const page = active.current
    if (!s?.isConnected || !s.clientWidth || !page) return at.current
    const y = page.at(s.scrollTop + lead)
    return { page: 0, x: 0, y, span: Math.max(0, page.at(s.scrollTop + s.clientHeight) - y) }
  }
  function update() {
    const s = scroll.current
    if (!s?.isConnected || !s.clientWidth || !active.current) return
    at.current = measure()
    events.current.onPos(at.current)
  }
  function jump(to: Pos & Partial<Place>) {
    const s = scroll.current
    const page = active.current
    if (!s?.isConnected || !s.clientWidth || !page) {
      pending.current = to
      at.current = { ...at.current, ...to }
      return
    }
    // Very long paragraphs may cover several screens. Use the first glyph
    // of a linked highlight when available.
    s.scrollTop = (to.boxes?.[0] ? page.reveal(to.boxes[0]) : page.top(to.y)) - lead
    pending.current = undefined
    update()
  }
  useLayoutEffect(() => {
    const s = scroll.current!
    const root = flow.current!
    function reflow() {
      if (!root.isConnected || !root.clientWidth || !s.clientHeight) return
      const next = webLayout(root, web)
      active.current = next
      setLayout(next)
      jump(pending.current ?? at.current)
    }
    const observer = new ResizeObserver(reflow)
    observer.observe(s)
    observer.observe(root)
    reflow()
    const wheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) return
      e.preventDefault()
      events.current.setZoom(clamp(events.current.zoom * Math.exp(-e.deltaY * 0.007), 0.6, 3))
    }
    // Bounded excerpts share their wheel handling with the other section cards.
    if (!range) s.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      s.removeEventListener('wheel', wheel)
    }
  }, [nodes, scroll, web, zoom])

  function selection(bounds: DOMRect, quote: string): Selected | undefined {
    const selection = window.getSelection()
    const root = flow.current
    if (!root || !selection?.rangeCount || !quote) return
    const range = selection.getRangeAt(0)
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return
    const boxes = webSelection(root, web, range)
    if (!boxes.length) return
    return {
      book,
      bounds,
      quote,
      at: {
        kind: 'passage',
        layout: 'html',
        page: 0,
        y: boxes[0].y,
        boxes,
        label: 'Selection',
        detail: quote.slice(0, 120),
      },
    }
  }
  function picked(margin = false) {
    const s = window.getSelection()
    const text = s?.toString().trim().replace(/\s+/g, ' ')
    const selected =
      s?.rangeCount && text ? selection(s.getRangeAt(0).getBoundingClientRect(), text) : undefined
    if (margin && selected) {
      const port = scroll.current!
      selected.viewer = { id: viewer, top: port.scrollTop, left: port.scrollLeft }
    }
    props.select(selected)
  }
  useImperativeHandle(props.ref, () => ({ jump, current: measure, select: selection }))

  function follow(href: string, e: MouseEvent<HTMLElement>) {
    props.hover()
    const rect = { x: 0, y: 0, w: 1, h: 0 }
    const to = destination(web, href)
    if (to) {
      const row = web.sheet.rows[web.rowAt(to.y)]
      const alongside = e.shiftKey || e.button === 1 || !!range
      const place: Place =
        alongside && to.kind === 'page'
          ? { ...to, kind: 'passage', layout: 'html', boxes: [row], asPrinted: true }
          : to
      if (side && !alongside) jump(to)
      else props.follow({ to: place, rect, excerpt: row.text }, !alongside, alongside)
      return
    }
    if (href.startsWith('#')) return
    const direct = !e.metaKey && !e.ctrlKey && directPaper(href)
    props.follow({ ...(direct ? { to: direct } : { url: href }), rect, excerpt: '' }, false, e.shiftKey)
  }
  function hover(href?: string, bounds?: DOMRect) {
    const to = href && destination(web, href)
    props.hover(
      to && bounds ? { book, to, bounds, excerpt: web.sheet.rows[web.rowAt(to.y)].text } : undefined,
    )
  }
  const points = useMemo(
    () =>
      layout &&
      notes.points?.flatMap((point) =>
        layout.project(point.rect).map((rect, i) => ({ ...point, rect, first: point.first && i === 0 })),
      ),
    [layout, notes.points],
  )
  const saved = useMemo(
    () =>
      layout &&
      props.highlights
        ?.get(0)
        ?.flatMap((item) => layout.project(item.rect).map((rect) => ({ ...item, rect }))),
    [layout, props.highlights],
  )
  const marks = useMemo(() => layout && highlight?.boxes?.flatMap(layout.project), [layout, highlight])

  function underMouse(e: MouseEvent<HTMLDivElement>): (Jump & { note?: Note }) | undefined {
    if ((e.target as Element).closest('a[href],.note-pin')) return
    const box = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width,
      y = (e.clientY - box.top) / box.height
    const hit = ({ rect: r }: { rect: Rect }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h
    return points?.find((p) => p.ink && hit(p)) ?? saved?.find(hit)
  }
  const last = useRef<ReturnType<typeof underMouse>>(undefined)
  return (
    <div
      ref={scroll}
      tabIndex={0}
      className={
        'web-view pdfscroll ' + (side ? 'sideview' : 'mainview') + (range ? ' section-view' : '')
      }
      id={props.id}
      aria-label={range ? highlight?.label : 'Saved webpage'}
      data-ready={!!layout}
      onScroll={() => {
        update()
        props.hover()
        const origin = props.selection?.viewer
        if (
          origin &&
          (origin.id !== viewer ||
            (origin.top === scroll.current?.scrollTop && origin.left === scroll.current?.scrollLeft))
        )
          return
        props.select()
      }}
      onScrollCapture={(e) => {
        // Horizontal scrolling inside wide tables changes the visible highlights.
        if (e.target !== e.currentTarget) setLayout((old) => old && { ...old })
      }}
      onMouseUp={() => picked()}
    >
      <div
        className="web-flow"
        style={{ fontSize: clamp((side ? 17 : 20) * zoom, 12, 60) }}
        ref={flow}
        onMouseMove={(e) => {
          if (e.buttons || (!points?.length && !saved?.length)) return
          const hit = underMouse(e)
          if (hit === last.current) return
          if (hit?.note) hints.show(hit.note, e.currentTarget, hit.rect)
          else if (last.current?.note && !(e.target as Element).closest('.note-pin')) hints.hide()
          last.current = hit
        }}
        onMouseLeave={() => {
          if (last.current) hints.hide()
          last.current = undefined
        }}
        onClick={(e) => {
          if (e.detail > 1 || window.getSelection()?.toString().trim()) return
          const hit = underMouse(e)
          if (hit?.note) notes.edit(hit.note)
          else if (hit) props.follow(hit, e.metaKey || e.ctrlKey, e.shiftKey)
        }}
      >
        <WebContent nodes={nodes} onLink={follow} onHover={hover} />
        {!range && !side && <WebTableActions key={book.id} flow={flow} book={book} />}
        {!range && (
          <WebMargin
            scroll={scroll}
            onStart={() => {
              props.hover()
              props.select()
            }}
            onPick={() => picked(true)}
          />
        )}

        {layout && !!points?.length && (
          <NoteLayer
            points={points}
            linked={highlight?.noteId}
            edit={notes.edit}
            height={layout.height}
            clipped={false}
            trimmed={false}
          />
        )}
        {saved?.map(({ rect }, i) => (
          <div key={'saved-' + i} className="saved-highlight" style={cssBox(rect)} />
        ))}
        {marks?.map((b, i) => (
          <div key={i} className="mark" style={cssBox(b)} />
        ))}
        {layout && highlight && !range && !marks?.length && highlight.kind !== 'page' && (
          <div className="targetline" style={{ top: layout.top(highlight.y) }} />
        )}
      </div>
    </div>
  )
}

export function WebPeek({ data }: { data: Hover }) {
  const { book, to, bounds } = data
  const web = book.web!
  const start = web.rowAt(to.y)
  const next = web.outline.find((h) => h.y > to.y)
  const end = Math.min(start + 32, next ? web.rowAt(next.y) : web.sheet.rows.length)
  const width = Math.min(window.innerWidth - 34, 440)
  const above = bounds.bottom + 320 > window.innerHeight
  const style = {
    width,
    left: clamp(bounds.left + (bounds.width - width) / 2, 12, window.innerWidth - width - 12),
    ...(above ? { bottom: window.innerHeight - bounds.top + 10 } : { top: bounds.bottom + 10 }),
  }
  return (
    <aside className="peek web-peek" style={style} inert>
      <div>
        <strong>{to.kind === 'section' ? 'Section preview' : 'Linked passage'}</strong>
        <span>Shift-click to open alongside</span>
      </div>
      <WebContent nodes={web.excerpt(start, end)} />
    </aside>
  )
}
