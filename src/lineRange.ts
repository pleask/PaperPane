import { columnBands } from './columns.ts'
import { clamp, type Place, type Row } from './core.ts'

type Band = { top: number; bottom: number }
export type Line = Band & { centre: number; printed?: string }
export type Edge = Line & { page: number; line?: number }
export type Side = 'left' | 'right'

// A little whitespace between lines keeps the top and bottom of a rendered
// clip away from ascenders and descenders. Never run into the next line.
function padded(rows: Line[], i: number): Line {
  const row = rows[i]
  const pad = Math.min(0.005, (row.bottom - row.top) * 0.24)
  const before = rows[i - 1]?.bottom ?? 0
  const after = rows[i + 1]?.top ?? 1
  return {
    centre: row.centre,
    top: row.top - clamp((row.top - before) / 2, 0, pad),
    bottom: row.bottom + clamp((after - row.bottom) / 2, 0, pad),
  }
}

// Adjacent PDF runs may be table cells, an equation number or superscripts.
// Count a horizontal band once, independent of the PDF's internal reading order.
function textBands(rows: Row[]) {
  const sorted = rows
    .filter((r) => r.h > 0 && r.h < 0.1 && r.y >= 0 && r.y + r.h <= 1 && r.text.trim())
    .map((r) => ({ top: r.y, bottom: r.y + r.h, centre: r.y + r.h / 2 }))
    .sort((a, b) => a.centre - b.centre)
  const bands: Line[] = []
  for (const row of sorted) {
    const last = bands.at(-1)
    const h = row.bottom - row.top
    if (last) {
      const oldHeight = last.bottom - last.top
      const overlap = Math.min(last.bottom, row.bottom) - Math.max(last.top, row.top)
      // Limit the distance from the dominant baseline, so raised and lowered
      // characters cannot form a chain across neighbouring lines.
      if (
        overlap >= Math.min(h, oldHeight) * 0.34 &&
        row.centre - last.centre <= Math.max(h, oldHeight) * 0.56
      ) {
        if (h > oldHeight) last.centre = row.centre
        last.top = Math.min(row.top, last.top)
        last.bottom = Math.max(row.bottom, last.bottom)
        continue
      }
    }
    bands.push(row)
  }
  return bands
}

// Projection is one byte per *scanline* of the visible PDF canvas. This gives
// scans and outlined type usable snap targets without OCR. Leave large blocks
// of ink (images, chart backgrounds) freely selectable.
function rasterBands(ink: Uint8Array) {
  const out: Line[] = []
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue
    const from = i
    while (i < ink.length && ink[i]) i++
    const h = (i - from) / ink.length
    if (h >= 0.004 && h <= 0.045)
      out.push({ top: from / ink.length, bottom: i / ink.length, centre: (i + from) / (2 * ink.length) })
  }
  return out
}
function nearest(y: number, lines: Line[]) {
  let lo = 0,
    hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid].centre < y) lo = mid + 1
    else hi = mid
  }
  if (lo && (lo === lines.length || y - lines[lo - 1].centre < lines[lo].centre - y)) lo--
  return lo
}

// Snap to the column next to the selected margin on staggered baselines.
// Where it is blank, allow the opposite side to supply a full-width target.
function marginRows(rows: Row[], side: Side) {
  let left = 0,
    right = 0
  const printable = rows.filter((r) => r.x + r.w >= 0.085 || !/^\d+$/.test(r.text))
  for (const r of printable) {
    if (r.text.length < 18) continue
    if (r.x < 0.22 && r.x + r.w < 0.53) left++
    if (r.x > 0.47 && r.x < 0.64 && r.x + r.w > 0.74) right++
  }
  const bands = columnBands(rows)
  if (!bands.length && Math.min(left, right) < 3) return printable
  const same = (r: Row) => {
    const y = r.y + r.h / 2
    const gutter = bands.find((b) => b.top <= y && y <= b.bottom)?.gutter
    return side === 'left' ? r.x < (gutter ?? 0.49) : r.x + r.w > (gutter ?? 0.51)
  }
  const lines = textBands(printable.filter(same))
  if (!lines.length) return printable
  return printable.filter((r) => {
    if (same(r)) return true
    const y = r.y + r.h / 2
    const other = lines[nearest(y, lines)]
    return Math.abs(other.centre - y) >= Math.max(r.h, other.bottom - other.top) * 0.88
  })
}

export function lineBands(rows: Row[], ink?: Uint8Array, side: Side = 'left'): Line[] {
  const bands = textBands(marginRows(rows, side))
  if (ink?.length) {
    const raster = rasterBands(ink)
    if (!bands.length) return raster.map((_, i) => padded(raster, i))
    // Account for a tall delimiter or accent missing from the PDF text layer.
    let i = 0
    for (const band of bands) {
      while (i < raster.length && raster[i].bottom < band.centre) i++
      const r = raster[i]
      if (!r || r.top > band.centre) continue
      const tolerance = (band.bottom - band.top) * 0.45
      if (band.top - r.top < tolerance && r.bottom - band.bottom < tolerance) {
        band.top = Math.min(band.top, r.top)
        band.bottom = Math.max(band.bottom, r.bottom)
      }
    }
  }
  const lines = bands.map((_, i) => padded(bands, i))
  // A review PDF may already have line numbers. Only trust a consecutive
  // sequence in the margin and keep its original zero padding.
  const labels = rows
    .filter((r) => r.x + r.w < 0.085 && /^\d{1,6}$/.test(r.text))
    .sort((a, b) => a.y - b.y)
  if (
    lines.length &&
    labels.length >= 5 &&
    labels.every((r, i) => Number(r.text) === Number(labels[0].text) + i)
  ) {
    const marks = labels.map((r) => ({
      centre: r.y + r.h / 2,
      top: r.y,
      bottom: r.y + r.h,
      printed: r.text,
    }))
    for (const line of lines) {
      const mark = marks[nearest(line.centre, marks)]
      if (Math.abs(line.centre - mark.centre) <= (mark.bottom - mark.top) * 0.7)
        line.printed = mark.printed
    }
  }
  return lines
}

export function edgeAt(page: number, y: number, lines: Line[]): Edge {
  y = clamp(y)
  const lo = nearest(y, lines)
  const line = lines[lo]
  if (line) {
    const extra = Math.min(0.003, (line.bottom - line.top) * 0.2)
    if (y >= line.top - extra && y <= line.bottom + extra) return { page, ...line, line: lo + 1 }
  }
  return { page, top: y, bottom: y, centre: y }
}

// Store only normalised PDF coordinates. The sidebar re-renders these bands
// from the original PDF, even for artwork or pages without extractable text.
export function regionBetween(a: Edge, b: Edge): Place | undefined {
  const [start, end] = a.page > b.page || (a.page === b.page && a.top > b.top) ? [b, a] : [a, b]
  const regions: NonNullable<Place['regions']> = []
  for (let page = start.page; page <= end.page; page++) {
    const y = page === start.page ? start.top : 0
    const bottom = page === end.page ? Math.max(end.bottom, page === start.page ? start.bottom : 0) : 1
    if (bottom - y >= 0.001) regions.push({ page, rect: { x: 0, w: 1, y, h: bottom - y } })
  }
  if (!regions.length) return
  const first = regions[0],
    last = regions.at(-1)!
  const [aLine, bLine] =
    start.printed && end.printed ? [start.printed, end.printed] : [start.line, end.line]
  const label =
    first.page !== last.page
      ? 'Pages ' + (first.page + 1) + '–' + (last.page + 1)
      : aLine && bLine
        ? aLine === bLine
          ? 'Line ' + aLine
          : 'Lines ' + aLine + '–' + bLine
        : 'Page clip'
  // Raster padding can vary at different zoom levels. The PDF baseline stays fixed.
  const id = (edge: Edge) => edge.page + '/' + edge.centre.toFixed(4)
  return {
    kind: 'region',
    label,
    key: 'region:' + id(start) + '-' + id(end),
    page: first.page,
    y: first.rect.y,
    regions,
  }
}

// Retain the original strip as an explicit alternative. Don't cut across a
// page boundary, a full-width float or a selection made in empty space.
export function marginRegions(a: Edge, b: Edge, rows: Row[], side: Side) {
  const full = regionBetween(a, b)
  const rect = full?.regions?.[0]?.rect
  if (!full || !rect || a.page !== b.page || !a.line || !b.line) return { full }
  const band = columnBands(rows).find(
    ({ top, bottom }) => Math.min(a.centre, b.centre) >= top && Math.max(a.centre, b.centre) <= bottom,
  )
  if (!band) return { full }
  const { gutter } = band
  const x = side === 'left' ? 0 : gutter
  const w = side === 'left' ? gutter : 1 - gutter
  // The opposite side sometimes supplies a snap in a blank margin. Never
  // turn that into an empty selection or silently clip a spanning row.
  let start = false,
    end = false
  for (const r of rows) {
    const y = r.y + r.h / 2
    if (y < rect.y || y >= rect.y + rect.h) continue
    if (r.x < gutter && r.x + r.w > gutter) return { full }
    if (r.x < x || r.x + r.w > x + w || !/\p{L}/u.test(r.text)) continue
    if (y >= a.top && y <= a.bottom) start = true
    if (y >= b.top && y <= b.bottom) end = true
  }
  if (!start || !end) return { full }
  const column: Place = {
    ...full,
    x,
    label: full.label + (side === 'left' ? ' · Left column' : ' · Right column'),
    key: full.key + ':' + side,
    regions: [{ page: full.page, rect: { ...rect, x, w } }],
  }
  return { full, column }
}
