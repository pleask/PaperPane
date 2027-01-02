import { WebPeek, WebViewer } from './WebViewer.tsx'
import { useNoteHints } from './NotePreview.tsx'
import type { LinkedPlace } from './noteJump.ts'
import { measuredPassage } from './passageMatch.ts'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
  type CSSProperties,
  type MouseEvent as Mouse,
} from 'react'
import { TextLayer, type RenderTask } from 'pdfjs-dist'
import { clamp, loc, type Jump, type Pos, type Place, type Rect } from './core.ts'
import { displayPaper, useDarkPaper } from './appearance.ts'
import { NoteLayer, usePageNotes } from './NoteLayer.tsx'
import { ClipPreview } from './ClipView.tsx'
import { clipBounds, clipLabel } from './clips.ts'
import { citationPreview, directPaper } from './references.ts'
import { Paper } from './paper.ts'
import { AlertCircle, BookOpen, PanelRightOpen } from 'lucide-react'
import { regionQuote } from './cardEvidence.ts'
import type { PageView } from './suggestions.ts'
import { MarginSelect, type MarginScope } from './MarginSelect.tsx'
import { selectedColumn } from './columns.ts'

export type Anchor = Pos & { span: number }
export type Target = { book: Paper; to: Place; excerpt: string }
export type Hover = Target & { bounds: DOMRect }
export type Selected = {
  book: Paper
  at: Place
  quote: string
  bounds: DOMRect
  // A document can also be open in the sidebar. Paint a margin selection
  // only in the viewer where the drag began.
  viewer?: { id: string; top: number; left: number }
  scope?: MarginScope
}
export type ViewHandle = {
  jump: (to: Pos) => void
  current: () => Anchor
  pagesInView?: () => PageView[]
  select: (point: DOMRect, text: string, page: number) => Selected | undefined
}
type Events = {
  follow: (jump: Jump, move: boolean, pin: boolean) => void
  hover: (target?: Hover) => void
  select: (s?: Selected) => void
  active?: string
}
const cssBox = (r: Rect) => ({
  left: r.x * 100 + '%',
  top: r.y * 100 + '%',
  height: r.h * 100 + '%',
  width: r.w * 100 + '%',
})
// Clipped views keep page coordinates so links and highlights still point to
// the same text. Hide out-of-range links from the keyboard and text from copy.
function inside(rect: Rect, x: number, y: number) {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
}
export const Page = memo(function Page({
  book,
  n,
  width,
  height,
  visible,
  events,
  highlight,
  saved,
  version,
  active,
  clip,
}: {
  book: Paper
  n: number
  width: number
  height: number
  visible: boolean
  version: number
  events: { current: Events }
  highlight?: LinkedPlace
  saved?: Jump[]
  active?: string
  clip?: Rect
}) {
  const el = useRef<HTMLDivElement>(null),
    [error, setError] = useState(false)
  const sheet = book.sheets[n]
  const dark = useDarkPaper()
  const hints = useNoteHints()
  const [done, setDone] = useState(false)
  const [typeset, setTypeset] = useState<HTMLDivElement>()
  const notes = usePageNotes(book.id, n, clip)
  const marks = useMemo(() => {
    const boxes = highlight?.boxes
    if (!typeset?.isConnected || !highlight?.evidenceQuote || !boxes) return boxes
    return measuredPassage(typeset, highlight.evidenceQuote, boxes) ?? boxes
  }, [typeset, highlight])
  const statusPosition = clip
    ? { left: (clip.x + clip.w / 2) * 100 + '%', top: (clip.y + clip.h / 2) * 100 + '%' }
    : undefined
  const inView = ({ rect }: Jump) => !clip || inside(clip, rect.x + rect.w / 2, rect.y + rect.h / 2)
  const [objects, setObjects] = useState<Jump[]>([])
  const [over, setOver] = useState<Jump>()
  useEffect(() => {
    if (!done || !book.ready || !visible) return
    let live = true
    const places = book.places.filter(
      (t) => t.page === n && ['figure', 'table', 'equation'].includes(t.kind) && clipLabel(book, t),
    )
    if (places.length)
      void Promise.all(
        places.map(async (to) => {
          const rect = await clipBounds(book, to)
          return { rect, to, excerpt: '' }
        }),
      )
        .then((items) => {
          if (live) setObjects(items)
        })
        .catch(() => {})
    return () => {
      live = false
    }
  }, [book, n, visible, done, version])
  function underMouse(e: Mouse<HTMLDivElement>) {
    if (
      (!objects.length && !saved?.length && !notes.points?.length) ||
      (e.target as HTMLElement).closest('button.pdf-link')
    )
      return
    const box = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width,
      y = (e.clientY - box.top) / box.height
    const hit = ({ rect: r }: Jump) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h
    return (
      notes.points?.find((item) => item.ink && hit(item)) ||
      saved?.find(hit) ||
      objects.find((item) => inView(item) && hit(item))
    )
  }
  useEffect(() => {
    const host = el.current
    if (!visible || !host || book.stopped) return
    let alive = true,
      task: RenderTask | undefined,
      layer: TextLayer | undefined
    async function draw() {
      const page = await book.pdf.getPage(n + 1)
      if (!alive || !host) return
      const scale = width / page.getViewport({ scale: 1 }).width
      const v = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      const cut = clip ?? { x: 0, y: 0, w: 1, h: 1 }
      const w = v.width * cut.w,
        h = v.height * cut.h
      const ratio = Math.min(
        Math.max(1.5, window.devicePixelRatio),
        2.5,
        Math.sqrt(14e6 / (w * h)),
        8192 / Math.max(w, h),
      )
      canvas.width = Math.max(1, Math.floor(w * ratio))
      canvas.height = Math.max(1, Math.floor(h * ratio))
      if (clip) Object.assign(canvas.style, cssBox(clip))
      const sx = canvas.width / w,
        sy = canvas.height / h
      const text = document.createElement('div')
      text.className = 'textLayer'
      text.style.setProperty('--total-scale-factor', String(scale * page.userUnit))
      task = page.render({
        canvas,
        viewport: v,
        // Embedded image coordinates are reusable only from a full page.
        recordImages: dark && !clip,
        transform: [sx, 0, 0, sy, -sx * cut.x * v.width, -sy * cut.y * v.height],
      })
      await task.promise
      if (dark && alive) await displayPaper(canvas, book, n, cut, () => alive)
      if (!alive) return
      host.replaceChildren(canvas, text)
      setDone(true)
      setError(false)
      // A two-column page can appear twice, one slice per column. Filter at
      // the source so dragging a selection across slices never copies a whole
      // page in between or includes text from the next section.
      const content = await (clip ? page.getTextContent() : book.selectionText(page, sheet)).catch(
        () => null,
      )
      if (content === null || !alive) return
      if (clip && 'items' in content) {
        content.items = content.items.filter((item) => {
          if (!('str' in item)) return false
          const [, , c, d, e, f] = item.transform
          const [x, y] = v.convertToViewportPoint(e + item.width / 2, f + Math.hypot(c, d) * 0.32)
          return inside(clip, x / v.width, y / v.height)
        })
      }
      layer = new TextLayer({
        container: text,
        textContentSource: content,
        viewport: v,
      })
      try {
        await layer.render()
      } catch {
        // A missing text layer still leaves a readable page and indexed marks.
        return
      }
      if (alive) {
        text.dataset.typeset = 'true'
        setTypeset(text)
      }
    }
    void draw().catch(() => {
      if (alive && !book.stopped) setError(true)
    })
    return () => {
      alive = false
      task?.cancel()
      layer?.cancel()
    }
  }, [book, n, width, height, visible, clip, dark, dark && sheet.indexed])
  useEffect(() => {
    if (!visible) {
      el.current?.replaceChildren()
      setTypeset(undefined)
      setDone(false)
    }
  }, [visible])
  function follow(e: Mouse, l: Jump) {
    e.preventDefault()
    e.stopPropagation()
    events.current.hover()
    const direct = l.url && directPaper(l.url)
    if (direct && !e.metaKey && !e.ctrlKey)
      events.current.follow({ ...l, url: undefined, to: direct }, false, e.shiftKey)
    else events.current.follow(l, e.metaKey || e.ctrlKey, e.shiftKey)
  }
  return (
    <div
      className={over ? 'page object-hover' : 'page'}
      data-page={n + 1}
      data-ready={done}
      data-index={version}
      style={{ width, height }}
      onMouseMove={(e) => {
        if (!e.buttons && (objects.length || saved?.length || notes.points?.length || over)) {
          if ((e.target as HTMLElement).closest('.note-pin')) {
            if (over) setOver(undefined)
            return
          }
          const hit = underMouse(e)
          if (hit !== over) {
            const mark = hit && notes.points?.find((p) => p === hit)
            if (mark) hints.show(mark.note, e.currentTarget, mark.rect)
            else if (over && 'note' in over) hints.hide()
            setOver(hit)
          }
        }
      }}
      onMouseLeave={() => {
        if (over && 'note' in over) hints.hide()
        if (over) setOver(undefined)
      }}
      onClick={(e) => {
        if (e.detail > 1 || window.getSelection()?.toString().trim()) return
        const item = underMouse(e)
        const annotated = notes.points?.find((p) => p === item)
        if (annotated) notes.edit(annotated.note)
        else if (item) events.current.follow(item, e.metaKey || e.ctrlKey, e.shiftKey)
      }}
    >
      {visible && (
        <>
          {!done && !error && (
            <span className="pageload" style={statusPosition}>
              {sheet.label}
            </span>
          )}
          <div className="render" ref={el} />
          {error && (
            <div className="rendererror" style={statusPosition}>
              <AlertCircle size={16} />
              Couldn’t render this page
            </div>
          )}
          {(clip ? sheet.links.filter(inView) : sheet.links).map((l, i) => (
            <button
              key={i}
              className={
                'pdf-link ' +
                (l.guessed ? 'inferred ' : '') +
                (active && l.to && loc(l.to) === active ? 'origin' : '')
              }
              data-target={l.to?.key || l.to?.label}
              aria-label={
                l.to?.kind === 'citation'
                  ? 'Read cited paper ' + l.to.label
                  : l.to
                    ? 'Preview ' + l.to.label
                    : l.url && directPaper(l.url)
                      ? 'Read paper ' + l.url
                      : 'External link ' + l.url
              }
              style={cssBox(l.rect)}
              title={l.url}
              onClick={(e) => follow(e, l)}
              onMouseEnter={(e) =>
                l.to &&
                events.current.hover({
                  to: l.to,
                  book,
                  excerpt: l.excerpt,
                  bounds: e.currentTarget.getBoundingClientRect(),
                })
              }
              onMouseLeave={() => events.current.hover()}
            />
          ))}
          {(clip ? objects.filter(inView) : objects).map((item, i) => (
            <button
              key={'object-' + i}
              className={'object-target' + (over === item ? ' hovered' : '')}
              style={cssBox(item.rect)}
              aria-label={'Add ' + item.to?.label + ' to sidebar'}
              onClick={(e) => follow(e, item)}
            />
          ))}
          {!!notes.points?.length && (
            <NoteLayer
              points={notes.points}
              rows={sheet.rows}
              linked={highlight?.noteId}
              edit={notes.edit}
              height={height}
              clipped={!!clip}
              trimmed={!!(events.current as ViewerProps).side && !(events.current as ViewerProps).full}
            />
          )}
          {saved?.map(({ rect }, i) => (
            <div key={'saved-' + i} className="saved-highlight" style={cssBox(rect)} />
          ))}
          {marks?.map((box, i) => (
            <div key={i} className="mark" style={cssBox(box)} />
          ))}
          {highlight &&
            !highlight.boxes &&
            highlight.kind !== 'page' &&
            (highlight.kind === 'region' && highlight.regions?.length ? (
              highlight.regions
                .filter((part) => part.page === n)
                .map(({ rect }, i) => <div key={i} className="mark" style={cssBox(rect)} />)
            ) : (
              <div className="targetline" style={{ top: highlight.y * 100 + '%' }} />
            ))}
        </>
      )}
    </div>
  )
})
export type ViewerProps = Events & {
  book: Paper
  zoom: number
  setZoom: (v: number) => void
  initial: Pos
  onPos: (p: Anchor) => void
  ref?: Ref<ViewHandle>
  highlight?: LinkedPlace
  highlights?: Map<number, Jump[]>
  selection?: Selected
  side?: boolean
  version: number
  full?: boolean
}
export function Viewer(props: ViewerProps) {
  return props.book.web ? <WebViewer {...props} /> : <PdfViewer {...props} />
}
function PdfViewer(props: ViewerProps) {
  const { book, zoom, initial, highlight, side, version, ref } = props
  const viewer = useId()
  const events = useRef(props)
  events.current = props
  const scroll = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const at = useRef<Anchor>({ ...initial, span: 1 }),
    [range, setRange] = useState([0, 1])
  const pad = side ? 10 : 24,
    gap = side ? 12 : 20
  const pageMargin = Math.max(pad, gap)
  const crop = side && !props.full ? 0.066 : 0
  const layout = useMemo(() => {
    const fit = side ? Math.max(80, size.w - 2 * pad) / (1 - 2 * crop) : Math.max(100, size.w - 2 * pad)
    const width = Math.floor(fit * zoom),
      boxW = Math.round(width * (1 - 2 * crop))
    let y = pad
    const pages = book.sheets.map((p) => {
      const top = y,
        height = (width * p.height) / p.width
      y += height + gap
      return { top, height }
    })
    return { pages, width, boxW, total: y + pad - gap }
  }, [book, pad, side, crop, gap, zoom, size.w, version])
  const { pages, width, boxW, total } = layout
  useLayoutEffect(() => {
    const s = scroll.current!
    const onsize = () => {
      if (!s.isConnected) return
      const w = s.clientWidth,
        h = s.clientHeight
      if (w > 0 && h > 0) setSize((old) => (old.w === w && old.h === h ? old : { w, h }))
    }
    const observer = new ResizeObserver(onsize)
    observer.observe(s)
    onsize()
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        events.current.setZoom(clamp(events.current.zoom * Math.exp(-e.deltaY * 0.007), 0.6, 3))
      }
    }
    s.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      s.removeEventListener('wheel', wheel)
    }
  }, [])
  // The browser changes scrollTop immediately but dispatches its scroll
  // event on a later frame. Read the element when a card is about to fold.
  function measure(): Anchor {
    const s = scroll.current
    if (!s?.isConnected || !size.w || !s.clientWidth || !s.clientHeight) return at.current
    let n = 0
    while (n < pages.length - 1 && pages[n + 1].top <= s.scrollTop + pageMargin + 1) n++
    const page = pages[n],
      y = (s.scrollTop - page.top) / page.height
    return { page: n, y, span: size.h / page.height, x: s.scrollLeft / width }
  }
  function update() {
    const s = scroll.current
    if (!s?.isConnected || !size.w || !s.clientWidth || !s.clientHeight) return
    at.current = measure()
    const n = at.current.page
    let end = n
    while (end < pages.length - 1 && pages[end + 1].top < s.scrollTop + size.h + 180) end++
    const start = Math.max(n - 1, 0)
    setRange((prev) => (prev[0] === start && prev[1] === end ? prev : [start, end]))
    events.current.onPos(at.current)
  }
  function jump(pos: Pos, previousHeight?: number) {
    const s = scroll.current
    if (!s?.isConnected || !size.w || !s.clientWidth || !s.clientHeight) {
      // A note can arrive during first layout, before the observer measures us.
      at.current = { ...pos, span: at.current.span }
      return
    }
    const index = clamp(pos.page, 0, pages.length - 1),
      p = pages[index]
    // Negative offsets measure the gap above the page. Keep that gap in
    // screen pixels when the sidebar or window changes width. Scaling it
    // with the PDF can put the reading position on the preceding page.
    const offset = pos.y * (pos.y < 0 ? (previousHeight ?? p.height) : p.height)
    const start = pos.y === 0 && pos.x == null ? -pad : Math.max(-pageMargin, offset)
    s.scrollTop = p.top + start
    s.scrollLeft = pos.x == null ? (s.scrollWidth - s.clientWidth) / 2 : pos.x * width
    update()
  }
  const prevZoom = useRef(zoom)
  const previousLayout = useRef<typeof layout | undefined>(undefined)
  useLayoutEffect(() => {
    if (!size.w) return
    const center = prevZoom.current !== zoom
    const pos = at.current
    const prev = previousLayout.current
    previousLayout.current = layout
    // Indexing any open document can refresh version in the middle of a
    // scroll. Never replay a stale anchor if the page geometry hasn't moved.
    if (
      !center &&
      prev?.width === width &&
      prev.boxW === boxW &&
      prev.pages[pos.page]?.top === pages[pos.page]?.top &&
      prev.pages[pos.page]?.height === pages[pos.page]?.height
    ) {
      update()
      return
    }
    jump(
      center
        ? {
            ...pos,
            x: undefined,
            y: Math.max(0, pos.y + pos.span * 0.35 * (1 - prevZoom.current / zoom)),
          }
        : pos,
      prev?.pages[pos.page]?.height,
    )
    prevZoom.current = zoom
  }, [layout, size.h])
  function selection(bounds: DOMRect, quote: string, page: number) {
    const root = scroll.current
      ?.querySelector<HTMLElement>('[data-page="' + (page + 1) + '"]')
      ?.getBoundingClientRect()
    if (!root) return
    const r = {
      x: (bounds.left - root.left) / root.width,
      y: (bounds.top - root.top) / root.height,
      w: bounds.width / root.width,
      h: bounds.height / root.height,
    }
    const place: Place = {
      page,
      y: r.y,
      label: 'Selection · p. ' + (page + 1),
      kind: 'passage',
      boxes: [r],
      detail: quote.slice(0, 120),
    }
    return { at: place, book, quote, bounds }
  }
  function selected() {
    const s = window.getSelection(),
      text = s?.toString().trim().replace(/\s+/g, ' ')
    const root = s?.anchorNode?.parentElement?.closest<HTMLElement>('[data-page]')
    if (!s?.rangeCount || !text || !root || !scroll.current?.contains(root)) {
      events.current.select()
      return
    }
    const range = s.getRangeAt(0),
      page = Number(root.dataset.page) - 1
    const r = root.getBoundingClientRect()
    const data = selection(range.getBoundingClientRect(), text, page)
    if (data) {
      const boxes = [...range.getClientRects()]
        .filter((b) => b.width > 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1)
        .map((b) => ({
          x: (b.left - r.left) / r.width,
          y: (b.top - r.top) / r.height,
          w: b.width / r.width,
          h: b.height / r.height,
        }))
      if (boxes.length) {
        data.at.boxes = boxes.slice(0, 80)
        // The same quoted words can appear at the same height on both sides.
        const side = selectedColumn(book.sheets[page].rows, boxes[0])
        if (side) {
          data.at.x = boxes[0].x
          data.at.key = loc(data.at) + ':' + side
        }
      }
    }
    events.current.select(data)
  }
  function pagesInView() {
    const s = scroll.current
    const views: PageView[] = []
    if (!s?.isConnected || !s.clientWidth || !s.clientHeight || !width) return views
    for (let n = range[0]; n <= range[1] && n < pages.length; n++) {
      const { top, height } = pages[n]
      if (top + height <= s.scrollTop || top >= s.scrollTop + s.clientHeight) continue
      views.push({
        page: n,
        x: s.scrollLeft / width,
        y: (s.scrollTop - top) / height,
        w: s.clientWidth / width,
        h: s.clientHeight / height,
      })
    }
    return views
  }
  useImperativeHandle(ref, () => ({ jump, current: measure, select: selection, pagesInView }))
  const state = { width: boxW, height: total, margin: '0 auto', position: 'relative' } as CSSProperties
  return (
    <div
      className={'pdfscroll ' + (side ? 'sideview' : 'mainview')}
      ref={scroll}
      tabIndex={0}
      aria-label={side ? 'Reference pages' : 'Paper pages'}
      onScroll={(e) => {
        update()
        events.current.hover()
        // Auto-scroll sets scrollTop during the drag, but its final event
        // can arrive after pointerup. Dismiss only when the viewport moves.
        const origin = events.current.selection?.viewer
        const { scrollTop, scrollLeft } = e.currentTarget
        if (origin && (origin.id !== viewer || (scrollTop === origin.top && scrollLeft === origin.left)))
          return
        events.current.select()
      }}
      onMouseUp={selected}
    >
      {size.w > 0 && (
        <div style={state}>
          {pages.slice(range[0], range[1] + 1).map(({ height, top }, i) => {
            const n = i + range[0]
            return (
              <div
                style={{ position: 'absolute', top, width: boxW, height, overflow: 'clip' }}
                className="paperwrap"
                key={n}
              >
                <div style={{ marginLeft: -width * crop }}>
                  <Page
                    {...{ book, n, width, height, events }}
                    version={book.sheets[n].indexed ? (book.ready ? 2 : 1) : 0}
                    visible={true}
                    highlight={highlight?.page === n ? highlight : undefined}
                    active={props.active}
                    saved={props.highlights?.get(n)}
                  />
                </div>
              </div>
            )
          })}
          <MarginSelect
            crop={crop}
            side={side}
            book={book}
            scroll={scroll}
            pages={pages}
            width={width}
            range={range}
            onStart={() => {
              events.current.hover()
              events.current.select()
            }}
            selected={props.selection?.viewer?.id === viewer ? props.selection.at : undefined}
            onPick={(at, bounds, scope) =>
              events.current.select({
                book,
                at,
                quote: regionQuote(book.sheets, at),
                scope,
                bounds,
                viewer: { id: viewer, top: scroll.current!.scrollTop, left: scroll.current!.scrollLeft },
              })
            }
          />
        </div>
      )}
    </div>
  )
}

export function Peek({ data }: { data: Hover }) {
  if (data.book.web) return <WebPeek data={data} />
  if (['footnote', 'figure', 'table', 'equation'].includes(data.to.kind))
    return <ClipPreview key={data.book.id + '/' + loc(data.to)} {...data} />
  if (data.to.kind === 'citation' && (data.to.detail || data.to.paperTitle))
    return <CitationPeek {...data} />
  return <PagePeek data={data} />
}

function peekFrame(bounds: DOMRect) {
  const width = Math.min(440, window.innerWidth - 36)
  const left = clamp(bounds.left + (bounds.width - width) / 2, 14, window.innerWidth - width - 14)
  return { width, left }
}

function CitationPeek({ to, bounds }: Hover) {
  const { label, title, authors, venue, source, text } = citationPreview(to)
  const below = window.innerHeight - bounds.bottom
  const position =
    bounds.top > below ? { bottom: window.innerHeight - bounds.top + 10 } : { top: bounds.bottom + 10 }
  // Keep compound words and individual names together when wrapping the preview.
  const byline = authors
    ?.split(', ')
    .map((name) => name.replaceAll(' ', '\u00a0'))
    .join(', ')
  return (
    <aside
      className="peek citation-peek"
      role="tooltip"
      style={{ ...peekFrame(bounds), ...position, maxHeight: Math.max(bounds.top, below) - 20 }}
    >
      <header>
        <BookOpen size={15} aria-hidden="true" />
        <strong>{label}</strong>
      </header>
      {title && <cite dir="auto">{title.replaceAll('-', '\u2011')}</cite>}
      {(byline || text) && <p dir="auto">{byline || text}</p>}
      <div>
        <small>
          {venue && source && <bdi>{venue}</bdi>}
          {source ? <bdi>{source}</bdi> : venue || 'Reference on p. ' + (to.page + 1)}
        </small>
        <span>
          <PanelRightOpen size={14} aria-hidden="true" />
          Click to read
        </span>
      </div>
    </aside>
  )
}

function PagePeek({ data }: { data: Hover }) {
  const { to, book, bounds } = data
  const el = useRef<HTMLCanvasElement>(null)
  const dark = useDarkPaper()
  const { width: w, left } = peekFrame(bounds)
  const h = 248
  const above = bounds.bottom + h + 16 >= window.innerHeight
  const top = above ? Math.max(8, bounds.top - h - 10) : bounds.bottom + 10
  useEffect(() => {
    let stopped = false,
      task: RenderTask | undefined
    async function render() {
      const [p, y] = await Promise.all([book.pdf.getPage(to.page + 1), book.frame(to)])
      if (!el.current || stopped) return
      const sheet = book.sheets[to.page],
        ratio = 2
      const scale = ((w - 26) * ratio) / (sheet.width * 0.84)
      const v = p.getViewport({ scale })
      const canvas = el.current
      delete canvas.dataset.dark
      canvas.width = (w - 26) * ratio
      canvas.height = (h - 60) * ratio
      task = p.render({
        canvas,
        viewport: v,
        transform: [
          1,
          0,
          0,
          1,
          -v.width * 0.08,
          -clamp(y * v.height, 0, Math.max(0, v.height - canvas.height)),
        ],
      })
      await task.promise
      if (dark && !stopped)
        await displayPaper(
          canvas,
          book,
          to.page,
          {
            x: 0.08,
            y: clamp(y, 0, Math.max(0, 1 - canvas.height / v.height)),
            w: 0.84,
            h: canvas.height / v.height,
          },
          () => !stopped,
        )
    }
    void render().catch(() => {})
    return () => {
      stopped = true
      task?.cancel()
    }
  }, [book, to, w, dark])
  return (
    <aside className="peek" style={{ top, left, width: w, height: h }}>
      <div>
        <strong>{to.label}</strong>
        <span>
          {to.kind === 'citation' ? (
            'Click to read the cited paper'
          ) : (
            <>p. {to.page + 1} · Click to open alongside</>
          )}
        </span>
      </div>
      <canvas ref={el} />
    </aside>
  )
}
