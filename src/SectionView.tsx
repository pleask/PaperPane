import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react'
import { clamp, joinText, type Pos, type Place, type Rect, type Row } from './core.ts'
import { passageSlices, sectionSlices, webRange, type SectionSlice } from './sections.ts'
import { Page, type ViewerProps } from './Viewer.tsx'
import { WebViewer } from './WebViewer.tsx'
import './section.css'

type SectionProps = ViewerProps & {
  highlight: Place
  reading?: boolean
  onShowPdf?: (at: Pos) => void
}
type ContentProps = SectionProps & { slices: SectionSlice[] }

// A section is a series of page regions. Neither mode mounts a document
// navigator or includes material before the heading or after the section.
export function SectionView(props: SectionProps) {
  const { book, highlight } = props
  const range = useMemo(() => webRange(book, highlight), [book, highlight])
  if (range) return <WebSection {...props} range={range} />
  if (book.web)
    return (
      <div className="section-view clip-status" role="status">
        This passage is unavailable in the saved webpage.
      </div>
    )
  return <PdfSection {...props} />
}

function WebSection(props: SectionProps & { range: { start: number; end: number } }) {
  const { scroll, id } = usePane(props)
  // A paragraph may fill multiple screens. On first opening, reveal the
  // selected words. A reopened card resumes its own scroll position.
  const initial =
    props.initial.x === undefined && props.highlight.boxes?.length ? props.highlight : props.initial
  return (
    <div
      className={
        'section-frame web-section' + (props.highlight.kind === 'passage' ? ' passage-frame' : '')
      }
    >
      <WebViewer {...props} side initial={initial} scroller={scroll} id={id} />
      <SectionScrollbar owner={scroll} target={id} label={props.highlight.label} />
    </div>
  )
}

function PdfSection(props: SectionProps) {
  const { book, highlight } = props
  const ready = book.ready || book.sheets.every((sheet) => sheet.indexed)
  const slices = useMemo(() => {
    if (!ready) return []
    return highlight.asPrinted ? passageSlices(book, highlight) : sectionSlices(book, highlight)
  }, [book, ready, book.ready, highlight])
  if (!slices.length)
    return (
      <div className="section-view clip-status" role="status">
        {ready
          ? 'Couldn’t isolate this section. Use the page number above to open it in the paper.'
          : 'Finding section boundaries…'}
      </div>
    )
  // A new card starts at its heading. Its unadjusted link may sit a few
  // points above the heading, in the y range of the *second* column.
  const first = slices[0]
  const start = highlight.asPrinted
    ? highlight.boxes?.find((b) => Math.abs(b.y - highlight.y) < 0.001)
    : undefined
  const focus = start && first.rows.findLast((r) => r.y < start.y - 0.018 && r.y > start.y - 0.063)
  const initial =
    props.initial.x === undefined && props.initial.page === highlight.page
      ? {
          page: first.page,
          x: first.rect.x,
          y: start ? Math.max(first.rect.y, focus?.y ?? start.y) : first.rect.y,
        }
      : props.initial
  const Content = props.reading ? SectionText : SectionPages
  return <Content {...props} slices={slices} initial={initial} />
}

function usePane(props: SectionProps) {
  const id = useId()
  const events = useRef(props)
  events.current = props
  const scroll = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = scroll.current!
    const measure = () => {
      const w = el.clientWidth,
        h = el.clientHeight
      if (w > 0) resize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    const frame = el.parentElement!
    const rail = frame.closest<HTMLElement>('.railcontent')
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const { zoom, setZoom } = events.current
        setZoom(clamp(zoom * Math.exp(-event.deltaY * 0.007), 0.6, 3))
        return
      }
      if (!rail) return
      // Keep one continuous wheel gesture on the stack even as the cursor
      // crosses multiple independent excerpts. A zoomed PDF can still pan.
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientHeight : 1
      if (event.deltaX) el.scrollLeft += event.deltaX * unit
      if (event.shiftKey && !event.deltaX && el.scrollWidth > el.clientWidth)
        el.scrollLeft += event.deltaY * unit
      else rail.scrollTop += event.deltaY * unit
    }
    frame.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      frame.removeEventListener('wheel', wheel)
    }
  }, [])
  function onSelection(
    event: MouseEvent<HTMLDivElement>,
    locate: (start: HTMLElement, range: Range) => { page: number; boxes: Rect[] } | undefined,
  ) {
    const selection = window.getSelection()
    const quote = selection?.toString().trim().replace(/\s+/g, ' ')
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
    const parent = range?.startContainer.parentElement
    if (
      !quote ||
      !range ||
      !parent ||
      !event.currentTarget.contains(parent) ||
      !event.currentTarget.contains(range.endContainer)
    )
      return props.select()
    const origin = locate(parent, range)
    if (!origin?.boxes.length) return props.select()
    const { page, boxes } = origin
    props.select({
      book: props.book,
      quote,
      bounds: range.getBoundingClientRect(),
      at: {
        page,
        y: boxes[0].y,
        kind: 'passage',
        boxes: boxes.slice(0, 80),
        label: 'Selection · p. ' + (page + 1),
        detail: quote.slice(0, 120),
      },
    })
  }
  return { events, scroll, size, onSelection, id }
}

// Pos.x disambiguates columns with overlapping y ranges. The visible position
// is held in original page coordinates, including across PDF/text mode changes.
function nearest(regions: { page: number; rect: Rect }[], at: Pos) {
  let n = 0,
    best = Infinity
  for (const [i, { page, rect }] of regions.entries()) {
    const x = at.x ?? rect.x
    const dist =
      3 * Math.abs(page - at.page) +
      Math.abs(x - clamp(x, rect.x, rect.x + rect.w)) +
      Math.abs(at.y - clamp(at.y, rect.y, rect.y + rect.h))
    if (dist < best) {
      best = dist
      n = i
    }
  }
  return n
}

const pad = 10,
  gap = 10
function SectionPages(props: ContentProps) {
  const { book, zoom, highlights, initial, slices, full, highlight } = props
  const inset = highlight.asPrinted ? 2 : pad
  const { events, scroll, size, onSelection, id } = usePane(props)
  const at = useRef<Pos>(initial)
  const [range, setRange] = useState([0, 1])
  const layout = useMemo(() => {
    const margin = full ? Math.round(size.w * 0.066) : 0
    const width = Math.max(72, size.w - 2 * (pad + margin)) * zoom
    let top = inset
    const rows = slices.map(({ page, rect }) => {
      const sheet = book.sheets[page]
      const pageW = width / rect.w,
        pageH = (pageW * sheet.height) / sheet.width
      const h = pageH * rect.h
      const item = { page, rect, top, pageW, pageH, h }
      top += h + gap
      return item
    })
    return { rows, width, height: top - gap + inset }
  }, [book, slices, zoom, size.w, full, inset])
  const { rows, width, height } = layout

  function position() {
    const el = scroll.current
    if (!el || !size.w || !el.clientHeight) return
    const y = el.scrollTop + inset
    let n = 0
    while (n < rows.length - 1 && rows[n + 1].top <= y + 0.5) n++
    let end = n
    while (end < rows.length - 1 && rows[end + 1].top < y + el.clientHeight + 160) end++
    const start = Math.max(0, n - 1)
    setRange((old) => (old[0] === start && old[1] === end ? old : [start, end]))
    const row = rows[n]
    const pos = {
      page: row.page,
      y: row.rect.y + (y - row.top) / row.pageH,
      x: row.rect.x + el.scrollLeft / row.pageW,
      span: el.clientHeight / row.pageH,
    }
    at.current = pos
    events.current.onPos(pos)
  }

  const oldZoom = useRef(zoom)
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !size.w) return
    const p = at.current
    const row = rows[nearest(rows, p)]
    const changed = oldZoom.current !== zoom
    oldZoom.current = zoom
    el.scrollTop = row.top - inset + (p.y - row.rect.y) * row.pageH
    el.scrollLeft = changed
      ? (el.scrollWidth - el.clientWidth) / 2
      : ((p.x ?? row.rect.x) - row.rect.x) * row.pageW
    position()
  }, [layout, size.h])

  return (
    <div className={highlight.asPrinted ? 'section-frame passage-frame' : 'section-frame'}>
      <div
        id={id}
        className="pdfscroll sideview section-view"
        ref={scroll}
        tabIndex={0}
        aria-label={highlight.label}
        onScroll={() => {
          position()
          props.hover()
          props.select()
        }}
        onMouseUp={(e) =>
          onSelection(e, (start, range) => {
            const origin = start.closest<HTMLElement>('.page')
            if (!origin) return
            const boxes: Rect[] = []
            const rects = [...range.getClientRects()]
            // A selection across two columns spans separate fragments of one page.
            // Convert each column's visible glyphs using its own page transform.
            const roots = scroll.current!.querySelectorAll<HTMLElement>(
              '.page[data-page="' + origin.dataset.page + '"]',
            )
            for (const root of roots) {
              const r = root.getBoundingClientRect()
              const cut = root.closest('.section-slice')!.getBoundingClientRect()
              for (const b of rects) {
                if (
                  b.width <= 1 ||
                  b.height <= 0 ||
                  b.height > r.height * 0.08 ||
                  b.top + b.height / 2 < cut.top ||
                  b.top + b.height / 2 > cut.bottom ||
                  b.left + b.width / 2 < cut.left ||
                  b.left + b.width / 2 > cut.right
                )
                  continue
                boxes.push({
                  x: (b.left - r.left) / r.width,
                  y: (b.top - r.top) / r.height,
                  w: b.width / r.width,
                  h: b.height / r.height,
                })
              }
            }
            return { page: Number(origin.dataset.page) - 1, boxes }
          })
        }
      >
        {size.w > 0 && (
          <div style={{ position: 'relative', width, height, margin: '0 auto' }}>
            {rows.slice(range[0], range[1] + 1).map(({ page, rect, pageW, pageH, h, top }, i) => (
              <div
                className="paperwrap section-slice"
                key={range[0] + i}
                style={{ top, height: h, width: pageW * rect.w }}
              >
                <div style={{ position: 'absolute', left: -rect.x * pageW, top: -rect.y * pageH }}>
                  <Page
                    book={book}
                    n={page}
                    width={pageW}
                    height={pageH}
                    events={events}
                    version={book.ready ? 2 : 1}
                    visible
                    clip={rect}
                    highlight={highlight.asPrinted ? highlight : undefined}
                    saved={highlights?.get(page)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <SectionScrollbar owner={scroll} target={id} label={highlight.label} />
    </div>
  )
}

// Reflow only the rows inside the slices. A page-based text viewer would let
// the reader accidentally advance past this section on a page shared by two.
function paragraphs({ page, rows }: SectionSlice) {
  const blocks: Row[][] = []
  for (const row of rows) {
    const last = blocks.at(-1)
    const prev = last?.at(-1)
    if (
      !last ||
      !prev ||
      (last.length >= 8 && /[.!?][’”)"']?$/.test(prev.text)) ||
      row.y < prev.y - 0.006 ||
      row.y - prev.y > 1.65 * prev.h ||
      row.x > prev.x + prev.w + 0.025 ||
      row.x + row.w < prev.x - 0.025 ||
      Math.abs(prev.h - row.h) > 0.003
    )
      blocks.push([row])
    else last.push(row)
  }
  return blocks.map((lines) => {
    const x = Math.min(...lines.map((r) => r.x))
    const y = Math.min(...lines.map((r) => r.y))
    const w = Math.max(...lines.map((r) => r.x + r.w)) - x
    const h = Math.max(...lines.map((r) => r.y + r.h)) - y
    return { page, rect: { x, y, w, h }, lines, text: joinText(lines) }
  })
}

function SectionText(props: ContentProps) {
  const { slices, initial, highlight, zoom, onShowPdf } = props
  const { scroll, events, size, onSelection, id } = usePane(props)
  const items = useMemo(() => slices.flatMap(paragraphs), [slices])
  const at = useRef<Pos>(initial)

  function position() {
    const el = scroll.current
    if (!el || !items.length) return
    const y = el.scrollTop + 14
    let i = 0
    while (i < items.length - 1 && (el.children[i + 1] as HTMLElement).offsetTop <= y) i++
    const node = el.children[i] as HTMLElement,
      item = items[i]
    at.current = {
      page: item.page,
      x: item.rect.x,
      y: item.rect.y + item.rect.h * clamp((y - node.offsetTop) / Math.max(node.offsetHeight, 1)),
    }
    events.current.onPos({ ...at.current, span: item.rect.h })
  }
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !items.length) return
    const i = nearest(items, at.current)
    const row = el.children[i] as HTMLElement,
      rect = items[i].rect
    el.scrollTop =
      row.offsetTop - 14 + clamp((at.current.y - rect.y) / Math.max(rect.h, 0.0001)) * row.offsetHeight
    position()
  }, [items, zoom, size.w])

  return (
    <div className="section-frame">
      <div
        id={id}
        className="sideview section-view transcript"
        ref={scroll}
        tabIndex={0}
        aria-label={highlight.label + ' text'}
        style={{ fontSize: clamp(18 * zoom, 14, 36) }}
        onScroll={() => {
          position()
          props.select()
          props.hover()
        }}
        onMouseUp={(e) =>
          onSelection(e, (start, range) => {
            const first = start.closest<HTMLElement>('[data-part]')
            if (!first) return
            const index = Number(first.dataset.part),
              page = items[index].page
            const boxes: Rect[] = []
            for (let i = index; i < items.length && items[i].page === page; i++) {
              const node = scroll.current!.children[i]
              if (!range.intersectsNode(node)) break
              const { lines, text } = items[i]
              // Match the selected characters back to their original PDF lines.
              // Horizontal position in reflow mode is approximate for variable-width type.
              const a = range.startContainer === node.firstChild ? range.startOffset : 0
              const b = range.endContainer === node.firstChild ? range.endOffset : text.length
              for (const [j, r] of lines.entries()) {
                const length = joinText([r]).length
                if (!length) continue
                const start = joinText(lines.slice(0, j + 1)).length - length
                const left = clamp((a - start) / length),
                  right = clamp((b - start) / length)
                if (right > left)
                  boxes.push({ x: r.x + r.w * left, y: r.y, w: r.w * (right - left), h: r.h })
              }
            }
            return { page, boxes }
          })
        }
      >
        {items.map(({ page, rect, text }, i) => (
          <p key={i} data-part={i} data-page={page + 1}>
            {text}{' '}
            {onShowPdf && (
              <button className="inline-link" onClick={() => onShowPdf({ page, x: rect.x, y: rect.y })}>
                View in PDF
              </button>
            )}
          </p>
        ))}
        {!items.length && <p>No text layer in this section. Switch to the PDF to see the original.</p>}
      </div>
      <SectionScrollbar owner={scroll} target={id} label={highlight.label} />
    </div>
  )
}

// Native macOS scrollbars may be invisible at rest. This control remains
// visible beside a section and reflects the actual scroll range after zoom.
function SectionScrollbar({
  owner,
  target,
  label,
}: {
  owner: RefObject<HTMLDivElement | null>
  target: string
  label: string
}) {
  const track = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; offset: number } | undefined>(undefined)
  function dimensions() {
    const el = owner.current!
    const height = track.current!.clientHeight
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    const length = clamp(
      (height * el.clientHeight) / Math.max(1, el.scrollHeight),
      Math.min(32, height),
      height,
    )
    const travel = height - length
    return { max, length, travel, top: max ? travel * clamp(el.scrollTop / max) : 0 }
  }
  function sync() {
    const bar = track.current,
      handle = thumb.current,
      el = owner.current
    if (!bar || !handle || !el) return
    const { max, length, top } = dimensions()
    handle.style.height = length + 'px'
    handle.style.transform = 'translateY(' + top + 'px)'
    const fraction = max ? clamp(el.scrollTop / max) : 0
    bar.setAttribute('aria-valuenow', String(Math.round(fraction * 100)))
    bar.setAttribute('aria-disabled', String(!max))
    bar.tabIndex = max ? 0 : -1
  }
  useLayoutEffect(sync)
  useLayoutEffect(() => {
    const el = owner.current!
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    observer.observe(track.current!)
    const article = el.querySelector('.web-content')
    if (article) observer.observe(article)
    el.addEventListener('scroll', sync)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', sync)
    }
  }, [owner])
  function seek(y: number, offset: number) {
    const { max, travel } = dimensions()
    if (!travel || !max) return
    const local = y - track.current!.getBoundingClientRect().top - track.current!.clientTop
    owner.current!.scrollTop = max * clamp((local - offset) / travel)
    sync()
  }
  return (
    <div
      ref={track}
      className="section-scrollbar"
      role="scrollbar"
      aria-label={'Scroll ' + label}
      aria-orientation="vertical"
      aria-controls={target}
      aria-valuemin={0}
      aria-valuemax={100}
      title="Drag or click to scroll this section"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        const { max, length } = dimensions()
        if (!max) return
        e.preventDefault()
        e.currentTarget.focus({ preventScroll: true })
        const hitThumb = e.target === thumb.current
        const offset = hitThumb ? e.clientY - thumb.current!.getBoundingClientRect().top : length / 2
        drag.current = { pointer: e.pointerId, offset }
        e.currentTarget.setPointerCapture(e.pointerId)
        if (!hitThumb) seek(e.clientY, offset)
      }}
      onPointerMove={(e) => {
        if (drag.current?.pointer === e.pointerId) seek(e.clientY, drag.current.offset)
      }}
      onLostPointerCapture={() => {
        drag.current = undefined
      }}
      onKeyDown={(e) => {
        const el = owner.current!
        const jump = el.clientHeight * 0.9
        const next: Record<string, number> = {
          Home: 0,
          End: el.scrollHeight,
          ArrowUp: el.scrollTop - 36,
          ArrowDown: el.scrollTop + 36,
          PageUp: el.scrollTop - jump,
          PageDown: el.scrollTop + jump,
          ' ': el.scrollTop + (e.shiftKey ? -jump : jump),
        }
        if (!Object.hasOwn(next, e.key)) return
        e.preventDefault()
        e.stopPropagation()
        el.scrollTop = next[e.key]
        sync()
      }}
    >
      <div ref={thumb} className="section-thumb" />
    </div>
  )
}
