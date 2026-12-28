import { useEffect, useRef, useState, type RefObject } from 'react'
import { ScanLine } from 'lucide-react'
import { clamp } from './core.ts'
import './margin.css'

// Hit-test the two edges of a real line. This also selects a complete table
// row, even if the cells are separated by wide gaps.
function lineAt(article: HTMLElement, y: number) {
  const { left, right } = article.getBoundingClientRect()
  const a = document.caretPositionFromPoint(left + 1, y)
  const b = document.caretPositionFromPoint(right - 1, y)
  if (!a || !b || !article.contains(a.offsetNode) || !article.contains(b.offsetNode)) return
  const line = document.createRange()
  line.setStart(a.offsetNode, a.offset)
  line.setEnd(b.offsetNode, b.offset)
  if (line.collapsed) {
    // In a right-to-left paragraph the first character is on the right.
    line.setStart(b.offsetNode, b.offset)
    line.setEnd(a.offsetNode, a.offset)
  }
  if (!line.toString().trim()) return
  const r = line.getBoundingClientRect()
  if (y < r.top - 7 || y > r.bottom + 7) return
  return line
}

type Drag = { first: Range; start: number; y: number; id: number }
type Props = {
  scroll: RefObject<HTMLDivElement | null>
  onStart: () => void
  onPick: () => void
}

export function WebMargin({ scroll, onStart, onPick }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const raf = useRef(0)
  const [preview, setPreview] = useState<{ edge: 'left' | 'right'; top: number; height: number }>()
  function locate(y: number) {
    const article = root.current?.parentElement?.querySelector('.web-content')
    const port = scroll.current!.getBoundingClientRect()
    if (article instanceof HTMLElement) return lineAt(article, clamp(y, port.top + 1, port.bottom - 1))
  }
  function stop() {
    const d = drag.current
    drag.current = undefined
    cancelAnimationFrame(raf.current)
    if (d && root.current?.hasPointerCapture(d.id)) root.current.releasePointerCapture(d.id)
    setPreview(undefined)
  }
  function extend(d: Drag) {
    const last = locate(d.y)
    if (!last) return
    const [a, b] =
      d.first.compareBoundaryPoints(Range.START_TO_START, last) <= 0 ? [d.first, last] : [last, d.first]
    getSelection()?.setBaseAndExtent(a.startContainer, a.startOffset, b.endContainer, b.endOffset)
  }
  function tick() {
    const d = drag.current
    const s = scroll.current
    if (!d || !s?.isConnected) return stop()
    const port = s.getBoundingClientRect()
    const speed = clamp((d.y - port.bottom + 40) / 40) - clamp((port.top + 40 - d.y) / 40)
    if (speed && Math.abs(d.y - d.start) > 3) {
      s.scrollTop += speed * 14
      extend(d)
    }
    raf.current = requestAnimationFrame(tick)
  }
  useEffect(() => {
    function cancel() {
      if (drag.current) getSelection()?.removeAllRanges()
      stop()
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && drag.current) cancel()
    }
    const pane = scroll.current!
    const hide = () => setPreview(undefined)
    pane.addEventListener('scroll', hide)
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', cancel)
    return () => {
      pane.removeEventListener('scroll', hide)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', cancel)
      stop()
    }
  }, [scroll])
  return (
    <div
      ref={root}
      className="margin-select web-margin"
      onPointerMove={(e) => {
        const d = drag.current
        if (d?.id !== e.pointerId) return
        d.y = e.clientY
        extend(d)
      }}
      onPointerUp={(e) => {
        if (e.pointerId !== drag.current?.id) return
        stop()
        onPick()
      }}
      onLostPointerCapture={stop}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onPointerLeave={() => setPreview(undefined)}
    >
      {(['left', 'right'] as const).map((edge) => (
        <div
          key={edge}
          data-edge={edge}
          data-page-index={0}
          className="margin-handle"
          title="Click to select a line or drag to select several lines"
          onPointerMove={(e) => {
            if (e.buttons || drag.current) return
            const box = locate(e.clientY)?.getBoundingClientRect()
            setPreview(
              box
                ? {
                    edge,
                    top: box.top - root.current!.getBoundingClientRect().top - 3,
                    height: box.height + 6,
                  }
                : undefined,
            )
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || drag.current) return
            const first = locate(e.clientY)
            if (!first) return
            e.preventDefault()
            setPreview(undefined)
            onStart()
            root.current!.setPointerCapture(e.pointerId)
            drag.current = { first, start: e.clientY, y: e.clientY, id: e.pointerId }
            extend(drag.current)
            tick()
          }}
        />
      ))}
      {preview && (
        <>
          <div className="margin-band" style={{ top: preview.top, height: preview.height }} />
          <span
            className="margin-marker"
            style={{ top: preview.top + preview.height / 2, [preview.edge]: 2 }}
          >
            <ScanLine size={13} />
          </span>
        </>
      )}
    </div>
  )
}
