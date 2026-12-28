import { printedHeadings } from './headings.ts'
import { clamp, normal, type Place, type Pos, type Rect, type Row, type Sheet } from './core.ts'

type Book = {
  sheets: Sheet[]
  places?: Place[]
  outline?: Place[]
  ready?: boolean
  web?: { rowAt(y: number): number }
}

// Each slice is a rectangle in the original PDF. One page can contribute a
// full-width table, then the left column, then the right column.
export type SectionSlice = { page: number; rect: Rect; rows: Row[] }
type Heading = { part: number; to: Place; depth: number }
type Layout = { parts: SectionSlice[]; headings: Heading[]; keys: Map<string, Heading> }
const cache = new WeakMap<Book, Layout>()
const right = (r: Rect) => r.x + r.w
const bottom = (r: Rect) => r.y + r.h
const centre = (r: Rect) => r.y + r.h / 2
const percentile = (values: number[], q: number) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)] || 0
const textHeight = (rows: Row[]) =>
  percentile(
    rows.filter((r) => r.w > 0.14 && /\p{L}/u.test(r.text)).map((r) => r.h),
    0.5,
  ) || 0.012
const byPosition = (a: Heading, b: Heading) => a.part - b.part || a.to.y - b.to.y || a.depth - b.depth
const marker = (t: Place) =>
  /^(?:chapter|(?:sub)*section|appendix)\.([\dA-Z]+(?:\.\d+)*)$/i.exec(t.key || '')?.[1]
const printed =
  /^(?:(?:section|appendix|chapter)\s+)?([1-9]\d?|[A-Z])((?:\.\d+)*)(?:[.:])?(?:\s+|$)(.*)$/u
const running = (r: Row) =>
  (r.y < 0.08 || r.y > 0.9) && r.text.length > 5
    ? Math.round(r.y * 50) + '/' + r.text.toLowerCase().replace(/\d+/g, '#')
    : ''

function pageParts(sheet: Sheet, page: number, headers: Set<string>) {
  // Marginal line numbers and recurring running heads are common in the
  // review copies of conference papers. Keep numbered headings in the body.
  let top = 0.025,
    end = 0.975
  // A page number centred *on its own line* may precede a proceedings
  // notice. Do not mistake a number in a table for the page number.
  const footer = sheet.rows.find(
    (r) =>
      r.y > 0.86 &&
      Math.abs(r.x + r.w / 2 - 0.5) < 0.02 &&
      /^\d+$/.test(r.text) &&
      !sheet.rows.some((t) => t !== r && Math.abs(centre(t) - centre(r)) < r.h * 0.7),
  )
  if (footer) end = footer.y - 0.004
  const rows = sheet.rows
    .filter((r) => {
      if (r.x < 0.067 && /^(?:\d+$|arxiv:)/i.test(r.text)) return false
      if (footer && r.y >= footer.y - 0.002) return false
      if (headers.has(running(r))) {
        if (r.y < 0.08) top = Math.max(top, bottom(r) + 0.001)
        else end = Math.min(end, r.y - 0.001)
        return false
      }
      return true
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)
  if (rows.length) {
    top = Math.max(0, Math.min(top, rows[0].y - 0.003))
    end = Math.min(1, Math.max(end, Math.max(...rows.map(bottom)) + 0.003))
  }
  const l = Math.max(0, Math.min(0.071, ...rows.map((r) => r.x - 0.01)))
  const r = Math.min(1, Math.max(0.929, ...rows.map((r) => right(r) + 0.01)))
  const parts: SectionSlice[] = []
  function add(x: number, y: number, x1: number, y1: number, lines: Row[]) {
    if (y1 - y > 0.0001 && (lines.length || !rows.length))
      parts.push({ page, rect: { x, y, w: x1 - x, h: y1 - y }, rows: lines })
  }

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
  if (!narrowLayout && !shortColumns) {
    add(l, top, r, end, rows)
    return parts
  }
  const starts = (shortColumns ? rows.filter((t) => t.x >= 0.49 && t.x < 0.6) : rightLines).map(
    (t) => t.x,
  )
  const ends = (shortColumns ? rows.filter((t) => t.x < 0.24 && right(t) < 0.505) : left).map(right)
  const edge = percentile(starts, 0.15)
  const leftEdge = percentile(ends, ends.length < 12 ? 1 : 0.95)
  const gutter = clamp((Math.max(edge - 0.065, leftEdge) + edge) / 2, 0.45, 0.55)
  // Full-width floats placed above BOTH columns are only read once. A
  // caption can be above the float, so locate the first prose below it.
  const lastWide = Math.max(0, ...wide.map(bottom).filter((y) => y < 0.6))
  if (lastWide > top) {
    const after = prose.filter((t) => t.y >= lastWide - 0.001)
    const height = textHeight(after)
    const first = after.find((t) => t.h >= height * 0.95 && t.w > 0.15 && t.text.length > 16)
    const abstract =
      page === 0
        ? rows.find((r) => /^abstract[.:]?$/i.test(r.text) && r.y >= lastWide && r.x < gutter)
        : undefined
    const split = Math.max(lastWide + 0.001, (abstract?.y ?? first?.y ?? lastWide) - 0.012)
    add(
      l,
      top,
      r,
      split,
      rows.filter((t) => centre(t) < split),
    )
    top = split
  }
  const body = rows.filter((t) => centre(t) >= top)
  add(
    l,
    top,
    gutter,
    end,
    body.filter((t) => t.x + t.w / 2 < gutter),
  )
  add(
    gutter,
    top,
    r,
    end,
    body.filter((t) => t.x + t.w / 2 >= gutter),
  )
  return parts
}

function contains(part: SectionSlice, t: Pos) {
  return (
    part.page === t.page &&
    t.y >= part.rect.y - 0.001 &&
    t.y < bottom(part.rect) &&
    (t.x === undefined || (t.x >= part.rect.x - 0.001 && t.x < right(part.rect)))
  )
}
function partAt(parts: SectionSlice[], t: Pos) {
  let closest = -1,
    distance = Infinity
  for (let i = 0; i < parts.length; i++) {
    const { page, rect } = parts[i]
    if (page !== t.page) continue
    if (contains(parts[i], t)) return i
    const d =
      Math.abs(clamp(t.y, rect.y, bottom(rect)) - t.y) +
      (t.x == null ? 0 : Math.abs(clamp(t.x, rect.x, right(rect)) - t.x))
    if (d < distance) {
      closest = i
      distance = d
    }
  }
  return closest
}
function numberOf(row: Row) {
  const m = printed.exec(row.text)
  return m ? m[1] + m[2] : undefined
}
const canon = (s: string) => normal(s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' '))
function headingTitle(rows: Row[], row: Row) {
  const text = rows
    .filter((r) => Math.abs(r.y - row.y) < row.h * 0.25)
    .sort((a, b) => a.x - b.x)
    .map((r) => r.text)
    .join(' ')
  return printed.exec(text)?.[3] || text
}

// PDF named destinations often lie in the gap above the heading. Bookmarks
// can point just *below* it, or supply nothing but the page number.
function locate(parts: SectionSlice[], to: Place): Heading | undefined {
  const no = marker(to)
  // Some generators emit a flat bookmark list even for nested sections.
  const depth = Math.max(
    to.depth ?? 0,
    no ? no.split('.').length - 1 : 0,
    (/^(?:sub)+/.exec(to.key || '')?.[0].length ?? 0) / 3,
  )
  let part = partAt(parts, to)
  if (part < 0) return
  const label = canon(/^Section |^Appendix /.test(to.label) ? to.detail || '' : to.label)
  let row: Row | undefined,
    score = Infinity
  for (const [i, slice] of parts.entries()) {
    if (slice.page !== to.page) continue
    for (const line of slice.rows) {
      const dy = line.y - to.y
      if (to.y !== 0 && (dy < -0.045 || dy > 0.075)) continue
      const same = no && numberOf(line) === no
      const title = label.length >= 4 && canon(printed.exec(line.text)?.[3] || line.text)
      const match = title && title.length >= 4 && (title.startsWith(label) || label.startsWith(title))
      if (!same && !match && (dy < -0.004 || dy > 0.023 || i !== part || !to.y)) continue
      const dx = to.x == null ? 0 : Math.abs(to.x - line.x)
      const penalty = Math.abs(dy) + Math.min(0.04, dx * 0.14) + (same || match ? 0 : 0.12)
      if (penalty < score) {
        part = i
        score = penalty
        row = line
      }
    }
  }
  // A TeX \phantomsection linked from a comparison table can land above
  // the associated run-in paragraph, even across a page break.
  const paragraph = /^section\*\./.test(to.key || '') && to.depth === undefined
  if (paragraph && !row && to.y > 0.8 && parts[part + 1]?.rows.length) {
    part++
    row = parts[part].rows[0]
  }
  const band = parts[part]
  const place = {
    ...to,
    page: band.page,
    depth: paragraph ? 10 : depth,
    y: row?.y ?? clamp(to.y, band.rect.y, bottom(band.rect)),
    x: row?.x ?? to.x,
  }
  if (row && no && /^(?:Section|Appendix) /.test(place.label)) {
    if (!place.detail || /^\d+(?:\s+\d+)*\b/.test(place.detail) || place.detail === no)
      place.detail = headingTitle(band.rows, row)
    else if (place.detail.startsWith(no + ' ')) place.detail = place.detail.slice(no.length + 1)
  }
  if (paragraph && row) {
    const code = /^([A-Z]+\d+)\.\s+(.+?)(?:\.\s|$)/.exec(row.text)
    if (code) {
      place.label = code[1]
      place.detail = code[2]
    } else place.label = row.text.split(/\.\s/)[0].slice(0, 96)
  }
  return { part, to: place, depth: place.depth }
}

export function readingParts(sheets: Sheet[]): SectionSlice[] {
  const seen = new Set<string>(),
    headers = new Set<string>()
  for (const sheet of sheets) {
    for (const key of new Set(sheet.rows.map(running))) {
      if (!key) continue
      if (seen.has(key)) headers.add(key)
      seen.add(key)
    }
  }
  return sheets.flatMap((s, page) => pageParts(s, page, headers))
}
function layout(book: Book): Layout {
  const saved = cache.get(book)
  if (saved) return saved
  const parts = readingParts(book.sheets)
  const headings: Heading[] = [],
    keys = new Map<string, Heading>()
  const linked = book.sheets.flatMap(
    (s) => s.links?.flatMap((l) => (l.to?.key?.startsWith('section*.') ? [l.to] : [])) || [],
  )
  const places = [...new Set([...(book.places || []), ...(book.outline || []), ...linked])].filter(
    (t) => t.kind === 'section' || t.kind === 'appendix',
  )
  const extras = printedHeadings(parts)
  const known = new Set(places.map(marker))
  for (const heading of extras) {
    const id = marker(heading)
    if (!id || !known.has(id)) places.push(heading)
  }
  const found = places.map((t) => locate(parts, t)).filter((h): h is Heading => !!h)
  // Multiple anchors (e.g. an ICML outline title and section.3) may name
  // exactly the same printed heading. They must share their end boundary.
  for (const head of found.sort(byPosition)) {
    const last = headings.at(-1)
    const same = last && head.part === last.part && Math.abs(head.to.y - last.to.y) < 0.006
    if (!same) headings.push(head)
    else if (marker(last.to) && !marker(head.to) && canon(last.to.label) !== canon(head.to.label))
      last.to.detail = head.to.label
    if (head.to.key) keys.set(head.to.key, same ? last : head)
  }
  const result = { parts, headings, keys }
  if (book.ready !== false) cache.set(book, result)
  return result
}

export function sectionHeadings(book: Book): Place[] {
  if (book.web) return book.outline ?? []
  return layout(book).headings.map((h) => h.to)
}

export function sectionAt(book: Book, point: Pos): Place | undefined {
  if (book.web) return book.outline?.findLast((h) => h.y <= point.y)
  const { parts, headings } = layout(book)
  const part = partAt(parts, point)
  return headings.findLast((h) => h.part < part || (h.part === part && h.to.y <= point.y + 0.002))?.to
}

// Use the same reading-order columns for the context sent to the reader
// as for the original page shown with the answer.
export function columnAt(book: Book, point: Pos) {
  const { parts } = layout(book)
  return parts[partAt(parts, point)]
}

// PDF producers sometimes emit the left and right line on each baseline
// in turn. Keep the file's ordering within a column (including maths), but
// prevent a search passage from continuing into a different column.
export function readingColumns(book: Book, page: number): Row[][] {
  if (book.web) return [book.sheets[page].rows]
  const cols = layout(book).parts.filter((p) => p.page === page)
  const rows = book.sheets[page].rows
  if (cols.length < 2) return [rows]
  return cols.map((part) => {
    const within = new Set(part.rows)
    return rows.filter((r) => within.has(r))
  })
}

export function sectionDestination(book: Book, to: Place): Place {
  if (book.web) return to
  const { parts, keys } = layout(book)
  return (to.key && keys.get(to.key)?.to) || locate(parts, to)?.to || to
}

// Keep a few lines around a quotation, stopping at headings. A selection
// that spans columns needs separate slices in reading order.
export function passageSlices(book: Book, to: Place): SectionSlice[] {
  if (!to.boxes?.length || !book.sheets[to.page]) return []
  const { parts, headings } = layout(book)
  const groups = new Map<number, Rect[]>()
  for (const box of to.boxes) {
    const i = partAt(parts, { page: to.page, x: box.x + box.w / 2, y: centre(box) })
    if (i < 0) continue
    const group = groups.get(i) ?? []
    group.push(box)
    groups.set(i, group)
  }
  const slices: SectionSlice[] = []
  for (const [i, boxes] of [...groups].sort(([a], [b]) => a - b)) {
    const part = parts[i]
    const top = Math.min(...boxes.map((r) => r.y))
    const end = Math.max(...boxes.map(bottom))
    const before = headings.findLast((h) => h.part === i && h.to.y <= top + 0.001)
    const after = headings.find((h) => h.part === i && h.to.y >= end - 0.001)
    const lo = Math.max(top - 0.115, before?.to.y ?? part.rect.y)
    const hi = Math.min(end + 0.115, after?.to.y ?? bottom(part.rect))
    const rows = part.rows.filter((r) => centre(r) >= lo && centre(r) < hi)
    const content = [...rows, ...boxes]
    // Trim margins without blowing up a few words to fill a whole column.
    const left = Math.min(...content.map((r) => r.x))
    const edge = Math.max(...content.map(right))
    const width = Math.min(1, Math.max(part.rect.w * 0.64, edge - left + 0.026))
    const x = clamp(
      (left + edge - width) / 2,
      Math.min(part.rect.x, left),
      Math.max(right(part.rect), edge) - width,
    )
    const y = Math.max(0, Math.min(...content.map((r) => r.y)) - 0.0035)
    const h = Math.min(1, Math.max(...content.map(bottom)) + 0.0035) - y
    slices.push({ page: to.page, rows, rect: { x: clamp(x, 0, 1 - width), y, w: width, h } })
  }
  return slices
}

// HTML rows represent document blocks. A section ends at the next heading
// of equal or higher rank, even if two headings fall a tiny fraction of the
// way apart in a long article. Keep the sidebar and its Ask context in sync.
export function webRange(book: Book, to: Place) {
  const web = book.web
  const count = book.sheets[0]?.rows.length
  if (!web || !count || to.page !== 0 || to.layout === 'unplaced') return
  const start = web.rowAt(to.y)
  if (to.kind === 'section' || to.kind === 'appendix') {
    const next = book.outline?.find((h) => h.y > to.y && (h.depth ?? 0) <= (to.depth ?? 0))
    return { start, end: next ? web.rowAt(next.y) : count }
  }
  // Include each paragraph touched by a selection, regardless of line wrapping.
  let first = start,
    last = start
  for (const box of to.boxes ?? []) {
    first = Math.min(first, web.rowAt(box.y))
    last = Math.max(last, web.rowAt(box.y + box.h / 2))
  }
  return { start: first, end: last + 1 }
}

export function sectionSlices(book: Book, to: Place): SectionSlice[] {
  if (book.web) {
    const range = webRange(book, to)
    if (!range) return []
    const { start, end } = range
    const rows = book.sheets[0].rows
    const rect = { x: 0, y: start / rows.length, w: 1, h: (end - start) / rows.length }
    return [{ page: 0, rect, rows: rows.slice(start, end) }]
  }
  const { parts, headings, keys } = layout(book)
  const start = (to.key && keys.get(to.key)) || locate(parts, to)
  if (!start) return []
  const end = headings.find(
    (h) =>
      (h.part > start.part || (h.part === start.part && h.to.y > start.to.y + 0.006)) &&
      h.depth <= start.depth,
  )
  const slices: SectionSlice[] = []
  // A lone destination without a heading or a following anchor is not
  // evidence that every remaining page belongs to that destination.
  const lone = !end && !headings.length
  for (let i = start.part; i < parts.length && i <= (end?.part ?? Infinity); i++) {
    const { page, rect, rows } = parts[i]
    if (lone && page !== start.to.page) break
    const y0 = i === start.part ? start.to.y : rect.y
    const y1 = i === end?.part ? end.to.y : bottom(rect)
    const lines = rows.filter((r) => centre(r) >= y0 - 0.0005 && centre(r) < y1)
    if (!lines.length && rows.length) continue
    const y = Math.max(rect.y, y0 - (i === start.part ? 0.004 : 0))
    const last = lines.length ? Math.max(...lines.map(bottom)) + 0.007 : y1
    const limit = i === end?.part ? y1 - 0.0025 : bottom(rect)
    const h = Math.min(last, limit, bottom(rect)) - y
    if (h > 0.001) slices.push({ page, rect: { ...rect, y, h }, rows: lines })
  }
  return slices
}
