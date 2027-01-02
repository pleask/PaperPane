import { clamp, makeRows, type Row, type Rect } from './core.ts'
import type { PDFPageProxy } from 'pdfjs-dist'

const right = (r: Rect) => r.x + r.w
const bottom = (r: Rect) => r.y + r.h
const middle = (r: Rect) => r.y + r.h / 2
const percentile = (values: number[], q: number) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)] || 0

export function estimateGutter(rows: Row[]) {
  // Estimate the gutter from long lines of prose. Tables can also have a
  // central gutter but usually have few such lines and plenty of wide ones.
  const prose = rows.filter(
    (t) => t.w > 0.12 && t.h > 0.008 && t.text.length >= 15 && /\p{L}{3}/u.test(t.text),
  )
  const left = prose.filter((t) => t.x < 0.24 && right(t) <= 0.515)
  const rightLines = prose.filter((t) => t.x >= 0.46 && t.x <= 0.62)
  const wide = prose.filter((t) => t.x < 0.4 && right(t) > 0.567)
  const pairs = Math.min(left.length, rightLines.length)
  const narrowLayout = pairs >= 2 && pairs >= wide.length
  // Even a short abstract can share a page with another column.
  const shortColumns =
    !wide.length &&
    !narrowLayout &&
    rows.filter((t) => t.x < 0.24 && t.w > 0.1 && right(t) < 0.505).length >= 2 &&
    rows.filter((t) => t.x >= 0.49 && t.x < 0.6 && t.w > 0.1).length >= 2 &&
    !rows.some((t) => t.x < 0.4 && right(t) > 0.565)
  if (!narrowLayout && !shortColumns) return
  const starts = (shortColumns ? rows.filter((t) => t.x >= 0.49 && t.x < 0.6) : rightLines).map(
    (t) => t.x,
  )
  const ends = (shortColumns ? rows.filter((t) => t.x < 0.24 && right(t) < 0.505) : left).map(right)
  const edge = percentile(starts, 0.15)
  const leftEdge = percentile(ends, ends.length < 12 ? 1 : 0.95)
  const gutter = clamp((Math.max(edge - 0.065, leftEdge) + edge) / 2, 0.45, 0.55)
  return { prose, left, rightLines, wide, gutter }
}

type ColumnBand = { top: number; bottom: number; gutter: number }

const cache = new WeakMap<Row[], ColumnBand[]>()

// A tentative split is useful for showing a whole section. Cutting out a
// reader's selection needs stronger evidence that neither side will be lost.
// Stop at a spanning line, a caption or a gap in the two streams of prose.
export function columnBands(rows: Row[]): ColumnBand[] {
  const saved = cache.get(rows)
  if (saved) return saved
  const bands: ColumnBand[] = []
  cache.set(rows, bands)
  const layout = estimateGutter(rows)
  if (!layout || layout.left.length < 3 || layout.rightLines.length < 3) return bands
  const { gutter } = layout
  const candidates = new Set([...layout.left, ...layout.rightLines])
  let left: Row[] = [],
    rightRows: Row[] = []
  let first: Row | undefined, last: Row | undefined
  function finish() {
    if (first && last && left.length >= 3 && rightRows.length >= 3) {
      const firstLeft = left[0],
        firstRight = rightRows[0]
      const lastLeft = left.at(-1)!,
        lastRight = rightRows.at(-1)!
      // Two successive indented paragraphs aren't two columns.
      if (Math.max(firstLeft.y, firstRight.y) < Math.min(lastLeft.y, lastRight.y)) {
        bands.push({
          top: Math.min(first.y, firstLeft.y, firstRight.y),
          bottom: Math.max(bottom(last), bottom(lastLeft), bottom(lastRight)),
          gutter,
        })
      }
    }
    left = []
    rightRows = []
    first = last = undefined
  }
  for (const r of [...rows].sort((a, b) => middle(a) - middle(b))) {
    if (
      (r.x < gutter + 0.002 && right(r) > gutter - 0.002) ||
      /^(?:fig(?:ure)?\.?|table)\s+\d+\s*[:.]/i.test(r.text)
    ) {
      finish()
      continue
    }
    // A heading or short final line belongs with an adjacent paragraph.
    // It may extend a band but can't count towards detecting one.
    if (r.h > 0.045 || !/\p{L}/u.test(r.text) || (r.x >= 0.24 && (r.x < gutter || r.x > 0.62))) continue
    if (last && r.y - bottom(last) > 1.7 * Math.min(last.h, r.h)) finish()
    first ??= r
    last = r
    // Long numeric cells (e.g. percentages and confidence intervals)
    // can also be wide enough to look like prose.
    if (!candidates.has(r) || r.text.replace(/[^\p{L}]/gu, '').length < 10) continue
    const col = r.x < gutter ? left : rightRows
    if (!col.length || middle(r) - middle(col.at(-1)!) > r.h * 0.55) col.push(r)
  }
  finish()
  return bands
}

// Keep the original order of runs within each column, including subscripts
// and inline equations. Full-width content retains its place between blocks.
function streamAt(bands: ColumnBand[], x: number, y: number) {
  let n = 0
  for (const b of bands) {
    if (y < b.top) break
    if (y <= b.bottom) return n + (x < b.gutter ? 1 : 2)
    n += 3
  }
  return n
}

function groups(rows: Row[], bands: ColumnBand[]) {
  const parts: Row[][] = []
  for (const row of rows) {
    const n = streamAt(bands, row.x + row.w / 2, middle(row))
    const part = (parts[n] ??= [])
    part.push(row)
  }
  return parts.filter(Boolean)
}

export function selectedColumn(rows: Row[], box: Rect) {
  const cy = middle(box)
  const band = columnBands(rows).find((b) => cy >= b.top && cy <= b.bottom)
  if (band && right(box) <= band.gutter) return 'left'
  if (band && box.x >= band.gutter) return 'right'
}

export function columnRows(words: Row[]) {
  // A narrow gutter may be smaller than makeRows' normal allowance for
  // gaps between words. Test for it before merging the two sides together.
  const bands = columnBands(makeRows(words, 0.012))
  if (!bands.length) return makeRows(words)
  return groups(words, bands).flatMap((runs) => makeRows(runs))
}

type TextItems = Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items']
type Viewport = ReturnType<PDFPageProxy['getViewport']>

// TextLayer creates native selection ranges in array order. A PDF may store
// L1 R1 L2 R2 even though readers see L1 L2, then R1 R2. Give the browser
// reading order before layout so keyboard copy and the painted range agree.
export function columnText(items: TextItems, viewport: Viewport, bands: ColumnBand[]): TextItems {
  if (!bands.length || viewport.rotation !== 0) return items
  const parts: TextItems[] = []
  for (const item of items) {
    if (!('str' in item)) return items
    const [, , c, d, x, y] = item.transform
    const [cx, cy] = viewport.convertToViewportPoint(
      x + item.width / 2,
      y + (Math.hypot(c, d) || item.height || 10) * 0.325,
    )
    const point = cy / viewport.height
    const n = streamAt(bands, cx / viewport.width, point)
    if (n % 3 && !item.str.trim()) {
      // PDF.js synthesises a space spanning the gutter. Its box would
      // otherwise include the far column when highlighting a whole line.
      const band = bands[Math.floor(n / 3)]
      const [edge] = viewport.convertToViewportPoint(x, y)
      if (edge / viewport.width < band.gutter && (2 * cx - edge) / viewport.width > band.gutter) continue
    }
    const group = (parts[n] ??= [])
    const prev = group.at(-1)
    if (
      n % 3 &&
      prev &&
      'str' in prev &&
      !prev.hasEOL &&
      Math.abs(y - prev.transform[5]) > 0.8 * Math.max(item.height, prev.height)
    ) {
      group[group.length - 1] = { ...prev, hasEOL: true }
    }
    group.push(item)
  }
  const ordered: TextItems = []
  for (const part of parts) {
    if (!part?.length) continue
    const last = ordered.at(-1)
    if (last && 'str' in last && !last.hasEOL) ordered[ordered.length - 1] = { ...last, hasEOL: true }
    for (const run of part) ordered.push(run)
  }
  return ordered
}
