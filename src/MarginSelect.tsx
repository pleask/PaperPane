import { useRef, useState, useEffect, type PointerEvent, type RefObject } from 'react'
import { ScanLine } from 'lucide-react'
import { clamp, type Place, type Row } from './core.ts'
import { edgeAt, lineBands, marginRegions, type Edge, type Side } from './lineRange.ts'
import type { Paper } from './paper.ts'
import './margin.css'

export type MarginScope = { side: Side; fullWidth: boolean; choose: (fullWidth: boolean) => void }

type Props = {
  book: Paper
  scroll: RefObject<HTMLDivElement | null>
  pages: { top: number; height: number }[]
  width: number
  crop?: number
  side?: boolean
  range: number[]
  onStart: () => void
  selected?: Place
  onPick: (to: Place, bounds: DOMRect, scope?: MarginScope) => void
}
type Drag = { id: number; start: Edge; side: Side; at: number; clientY: number; fullWidth: boolean }
type Preview = { from: Edge; to: Edge; side: Side; dragging: boolean; fullWidth: boolean }

const indexed = new WeakMap<
  HTMLCanvasElement,
  { rows: Row[]; lines: Record<Side, ReturnType<typeof lineBands>> }
>()

// Reuse the visible page. The tiny vertical projection supplements font
// metrics for snapping only. It never becomes the saved image.
function scan(canvas: HTMLCanvasElement, rows: Row[]) {
  const cache = indexed.get(canvas)
  if (cache?.rows === rows) return cache.lines
  let ink: Uint8Array | undefined
  try {
    const tmp = document.createElement('canvas')
    tmp.width = Math.min(540, canvas.width)
    tmp.height = Math.min(1800, canvas.height)
    const ctx = tmp.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(canvas, 0, 0, tmp.width, tmp.height)
    const data = ctx.getImageData(0, 0, tmp.width, tmp.height).data
    ink = new Uint8Array(tmp.height)
    for (let y = 0; y < tmp.height; y++) {
      const base = y * tmp.width * 4
      for (let i = base; i < base + tmp.width * 4; i += 4) {
        if (
          data[i + 3] > 64 &&
          (canvas.dataset.dark
            ? Math.max(data[i], data[i + 1], data[i + 2]) > 98
            : Math.min(data[i], data[i + 1], data[i + 2]) < 190)
        ) {
          ink[y] = 1
          break
        }
      }
    }
  } catch {
    /* PDF text geometry is enough for ordinary pages. */
  }
  const lines = { left: lineBands(rows, ink, 'left'), right: lineBands(rows, ink, 'right') }
  indexed.set(canvas, { rows, lines })
  return lines
}

function gutters(rows: Row[], crop: number, width: number, side: boolean) {
  // Leave both text and links reachable, including narrow page designs.
  let left = 0.085,
    right = 0.085
  for (const r of rows) {
    if (/^\d+$/.test(r.text) && r.x + r.w < 0.08) continue
    left = Math.min(left, r.x)
    right = Math.min(right, 1 - r.x - r.w)
  }
  const inset = (x: number) => clamp((x - crop) * width - 3, 0, side ? 28 : 74)
  return { left: inset(left), right: inset(right) }
}

export function MarginSelect({
  scroll,
  book,
  pages,
  width,
  crop = 0,
  side = false,
  range,
  onPick,
  onStart,
  selected,
}: Props) {
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const [preview, paint] = useState<Preview>()
  const raf = useRef(0)
  const view = useRef({ pages, book })
  view.current = { pages, book }
  const visibleWidth = width * (1 - 2 * crop)
  const outside = Math.min(
    side ? 9 : 19,
    Math.max(0, ((scroll.current?.clientWidth ?? 0) - visibleWidth) / 2),
  )
  function locate(clientY: number, side: Side): Edge {
    // Page nodes are virtualised. The complete layout still tells us where a
    // drag ends when it crosses a page gap or its starting page unmounts.
    const { pages, book } = view.current
    const y = clientY - root.current!.getBoundingClientRect().top
    let lo = 0,
      hi = pages.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (y < (pages[mid].top + pages[mid].height + pages[mid + 1].top) / 2) hi = mid
      else lo = mid + 1
    }
    const sheet = book.sheets[lo]
    const canvas = scroll.current?.querySelector<HTMLCanvasElement>(
      '.page[data-page="' + (lo + 1) + '"] .render > canvas',
    )
    return edgeAt(
      lo,
      (y - pages[lo].top) / pages[lo].height,
      canvas ? scan(canvas, sheet.rows)[side] : lineBands(sheet.rows, undefined, side),
    )
  }
  function update(d: Drag) {
    const to = locate(d.clientY, d.side)
    paint((prev) =>
      prev?.dragging && prev.to.page === to.page && prev.to.top === to.top
        ? prev
        : { from: d.start, to, side: d.side, dragging: true, fullWidth: d.fullWidth },
    )
  }
  function stop() {
    const active = drag.current
    drag.current = undefined
    cancelAnimationFrame(raf.current)
    if (active && root.current?.hasPointerCapture(active.id))
      root.current.releasePointerCapture(active.id)
    paint(undefined)
  }
  useEffect(() => {
    const scroller = scroll.current
    const scrollMove = () => {
      if (drag.current) update(drag.current)
      else paint(undefined)
    }
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && drag.current) {
        e.preventDefault()
        e.stopPropagation()
        stop()
      }
    }
    window.addEventListener('keydown', cancel, true)
    window.addEventListener('blur', stop)
    scroller?.addEventListener('scroll', scrollMove, { passive: true })
    return () => {
      stop()
      window.removeEventListener('keydown', cancel, true)
      window.removeEventListener('blur', stop)
      scroller?.removeEventListener('scroll', scrollMove)
    }
  }, [book, scroll])

  function autoScroll(last: number) {
    const d = drag.current,
      scroller = scroll.current
    if (!d || !scroller) return
    const box = scroller.getBoundingClientRect()
    const band = Math.min(54, box.height * 0.16)
    const speed =
      clamp((d.clientY - box.bottom + band) / band) - clamp((box.top + band - d.clientY) / band)
    const now = performance.now()
    if (speed && Math.abs(d.clientY - d.at) > 3)
      scroller.scrollTop += Math.sign(speed) * speed * speed * Math.min(35, now - last) * 0.88
    raf.current = requestAnimationFrame(() => autoScroll(now))
  }
  function start(e: PointerEvent, side: Side) {
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    e.preventDefault()
    e.stopPropagation()
    onStart()
    window.getSelection()?.removeAllRanges()
    const d = {
      id: e.pointerId,
      start: locate(e.clientY, side),
      side,
      fullWidth: e.shiftKey,
      at: e.clientY,
      clientY: e.clientY,
    }
    // Keep capture on the persistent wrapper, not the virtual page handle.
    root.current!.setPointerCapture(e.pointerId)
    drag.current = d
    update(d)
    autoScroll(performance.now())
  }
  function move(e: PointerEvent) {
    const d = drag.current
    if (d) {
      if (e.pointerId !== d.id) return
      d.clientY = e.clientY
      update(d)
    } else if (!selected && e.isPrimary && !e.buttons && e.pointerType !== 'touch') {
      const side = (e.target as HTMLElement).dataset.edge as Side
      if (!side) return
      const hit = locate(e.clientY, side)
      paint((prev) =>
        prev &&
        !prev.dragging &&
        prev.side === side &&
        prev.fullWidth === e.shiftKey &&
        prev.from.page === hit.page &&
        prev.from.top === hit.top
          ? prev
          : { from: hit, to: hit, side, dragging: false, fullWidth: e.shiftKey },
      )
    }
  }
  function horizontal(rect: { x: number; w: number }) {
    const visible = (x: number) => width * clamp(x - crop, 0, 1 - 2 * crop)
    return { left: visible(rect.x), right: visible(rect.x + rect.w) }
  }
  function finish(e: PointerEvent) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const { full, column } = marginRegions(
      d.start,
      locate(e.clientY, d.side),
      book.sheets[d.start.page].rows,
      d.side,
    )
    stop()
    if (!full) return
    const choose = (fullWidth: boolean) => {
      const clip = fullWidth || !column ? full : column
      const port = scroll.current?.getBoundingClientRect()
      const area = root.current?.getBoundingClientRect()
      if (!clip.regions?.length || !port || !area) return
      // Anchor to the visible portion, even after auto-scrolling the start of
      // a long drag off screen. Keep uncropped PDF coordinates on the Place.
      const first = clip.regions[0]
      const last = clip.regions.at(-1)!
      const start = pages[first.page]
      const end = pages[last.page]
      const top = Math.max(port.top, area.top + start.top + start.height * first.rect.y)
      const bottom = Math.min(port.bottom, area.top + end.top + end.height * (last.rect.y + last.rect.h))
      const edges = horizontal(first.rect)
      const left = Math.max(port.left, area.left + edges.left)
      const right = Math.min(port.right, area.left + edges.right)
      onPick(
        clip,
        new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top)),
        column && { side: d.side, fullWidth, choose },
      )
    }
    choose(d.fullWidth)
  }

  const choices =
    preview && marginRegions(preview.from, preview.to, book.sheets[preview.from.page].rows, preview.side)
  const clip = selected ?? (preview?.fullWidth ? choices?.full : (choices?.column ?? choices?.full))
  const target = preview?.to
  return (
    <div
      ref={root}
      className={'margin-select' + (preview?.dragging ? ' dragging' : selected ? ' selected' : '')}
      onPointerMove={move}
      onPointerUp={finish}
      // The compatibility mouseup must not also run the viewer’s text selection handler.
      onMouseUp={(e) => e.stopPropagation()}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onPointerLeave={() => {
        if (!drag.current) paint(undefined)
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {pages.slice(range[0], range[1] + 1).map(({ top, height }, i) => {
        const n = range[0] + i
        const inside = gutters(book.sheets[n].rows, crop, width, side)
        return (['left', 'right'] as const).map((edge) => (
          <div
            className="margin-handle"
            data-page-index={n}
            data-edge={edge}
            key={n + '-' + edge}
            style={{ top, height, [edge]: -outside, width: outside + inside[edge] }}
            title="Click or drag to select lines. Hold Shift to select the full width."
            onPointerDown={(e) => start(e, edge)}
          />
        ))
      })}
      {clip?.regions?.map(
        ({ page, rect }) =>
          page >= range[0] &&
          page <= range[1] && (
            <div
              key={page}
              className="margin-band"
              style={{
                top: pages[page].top + rect.y * pages[page].height,
                left: horizontal(rect).left,
                right: visibleWidth - horizontal(rect).right,
                height: rect.h * pages[page].height,
              }}
            />
          ),
      )}
      {preview && target && (
        <span
          className="margin-marker"
          data-edge={preview.side}
          style={{
            top: pages[target.page].top + ((target.top + target.bottom) / 2) * pages[target.page].height,
            [preview.side]: -Math.min(8, outside / 2),
          }}
        >
          <ScanLine size={13} strokeWidth={2.2} />
        </span>
      )}
    </div>
  )
}
