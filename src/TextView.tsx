import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { clamp, joinText, loc, type Place, type Pos, type Row } from './core'
import type { Paper } from './paper'
import { Icon } from './widgets'

// Group adjacent PDF lines, preserving a jump back to the source for every paragraph.
function paragraphs(rows: Row[]) {
  const out: Row[][] = []
  for (const r of rows) {
    const prev = out.at(-1)?.at(-1)
    if (
      !prev ||
      r.y < prev.y - 0.008 ||
      r.y - prev.y > prev.h * 1.62 ||
      r.x > prev.x + prev.w + 0.025 ||
      r.x + r.w < prev.x - 0.025 ||
      Math.abs(r.h - prev.h) > 0.004 ||
      out.at(-1)!.length === 7
    )
      out.push([r])
    else out.at(-1)!.push(r)
  }
  return out
}

export function TextView({
  book,
  to,
  initial,
  zoom,
  onPage,
  showPdf,
}: {
  book: Paper
  to: Place
  initial: Pos
  zoom: number
  onPage: (p: Pos) => void
  showPdf: (p: Pos) => void
}) {
  const [position, setPosition] = useState(initial)
  const list = useRef<HTMLDivElement>(null)
  const sheet = book.sheets[position.page]
  const chunks = useMemo(() => paragraphs(sheet.rows), [sheet.rows])
  const nearest = chunks.findIndex((group) => group.some((r) => r.y + r.h >= position.y))
  const nextCitation = book.places.find(
    (t) => t.kind === 'citation' && t.page === to.page && t.y > to.y + 0.007,
  )
  const isTarget = (r: Row, current: Place) => {
    if (current.page !== position.page) return false
    if (current.boxes?.length)
      return current.boxes.some((b) => Math.abs(r.y - b.y) < 0.009 && r.x < b.x + b.w && b.x < r.x + r.w)
    if (current.kind === 'citation')
      return r.y >= current.y - 0.006 && r.y < (nextCitation?.y || current.y + 0.105) - 0.006
    return current.kind !== 'page' && Math.abs(r.y - current.y) < 0.017
  }
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const target = el.children[Math.max(0, nearest)] as HTMLElement
    if (target) el.scrollTop = target.offsetTop - 14
  }, [nearest, position.page, loc(to)])
  const go = (page: number) => {
    const pos = { page, y: 0 }
    onPage(pos)
    setPosition(pos)
  }
  return (
    <div className="textview">
      <div
        ref={list}
        className="transcript"
        style={{ fontSize: clamp(18 * zoom, 14, 36) }}
        onScroll={(e) => {
          const root = e.currentTarget
          const i = Array.from(root.children).findIndex(
            (el) => (el as HTMLElement).offsetTop >= root.scrollTop - 6,
          )
          if (i >= 0 && chunks[i])
            onPage({ page: position.page, y: Math.max(0, chunks[i][0].y - 0.018) })
        }}
      >
        {chunks.map((group, i) => (
          <p key={i} className={group.some((r) => isTarget(r, to)) ? 'here' : ''}>
            {joinText(group)}{' '}
            <button
              className="inline-link"
              onClick={() => showPdf({ page: position.page, y: Math.max(0, group[0].y - 0.032) })}
            >
              View in PDF
            </button>
          </p>
        ))}
        {!chunks.length && (
          <p>
            {book.ready
              ? 'No text layer on this page. Switch to the PDF to see the original.'
              : 'Reading text…'}
          </p>
        )}
      </div>
      <div className="read-nav">
        <Icon
          icon={ChevronLeft}
          label="Previous text page"
          disabled={position.page === 0}
          onClick={() => go(position.page - 1)}
        />
        <span>
          Extracted text · {position.page + 1} / {book.sheets.length}
        </span>
        <Icon
          icon={ChevronRight}
          label="Next text page"
          disabled={position.page >= book.sheets.length - 1}
          onClick={() => go(position.page + 1)}
        />
      </div>
    </div>
  )
}
