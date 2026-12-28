import { clamp, joinText, loc, terms, type Place, type Rect, type Row, type Sheet } from './core.ts'
import { printedLabel } from './clipGeometry.ts'
import { labels, nearbyMention, objectExcerpt, refsFor, type Evidence } from './evidence.ts'
import { sectionAt, sectionDestination, sectionSlices, type SectionSlice } from './sections.ts'
import { regionParts } from './visualEvidence.ts'
import type { Card } from './stack.ts'
import type { Paper } from './paper.ts'

const inside = (r: Rect, b: Rect) =>
  r.y + r.h / 2 >= b.y && r.y + r.h / 2 < b.y + b.h && r.x + r.w / 2 >= b.x && r.x + r.w / 2 < b.x + b.w

const excerptLimit = 3200
const visual = (t: Place) => ['figure', 'table', 'equation'].includes(t.kind)

// The shortlist for a card must be drawn from the card itself. In particular,
// never turn a heading or a quotation into a search of the entire document.
function rank(items: Evidence[], query: string, limit: number) {
  const keys = [...new Set(terms(query))].slice(0, 60)
  const names = new Set(labels(query))
  return items
    .map((e) => {
      const words = new Set(terms(e.text))
      const hits = keys.filter((key) => words.has(key)).length
      const named = visual(e.to) && labels(e.to.label).some((id) => names.has(id))
      return { e, score: hits + (named ? 100 : 0) }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ e }) => e)
}

function visualItem(book: Paper, to: Place, allowed?: Set<Row>) {
  const sheet = book.sheets[to.page]
  if (!sheet) return
  const printed = printedLabel(sheet.rows, to)
  const { b, rows, text } = objectExcerpt(sheet, to)
  if (allowed && (!printed || !rows.length || !rows.every((r) => allowed.has(r)))) return
  const target = printed ? { ...to, ...printed } : to
  const nearby = !allowed && nearbyMention(book, to, b)
  const section = nearby && sectionAt(book, { page: nearby.page, x: nearby.rect.x, y: nearby.rect.y })
  const item: Evidence = {
    to: target,
    text: ((printed && text) || target.detail || target.label).slice(0, excerptLimit),
    refs: printed ? refsFor(sheet, rows) : [],
    section: section || sectionAt(book, to),
  }
  return { item, rows }
}

// For very long selections keep a contiguous passage around the strongest
// match. This avoids presenting two separated sentences as one quotation.
function focusText(text: string, query: string) {
  if (text.length <= excerptLimit) return text
  const keys = new Set(terms(query).slice(0, 60))
  let best = 0
  let start = 0
  for (let i = 0; i < text.length; i += 1300) {
    const score = new Set(terms(text.slice(i, i + excerptLimit)).filter((word) => keys.has(word))).size
    if (score > best) {
      start = Math.min(i, text.length - excerptLimit)
      best = score
    }
  }
  const window = text.slice(start, start + excerptLimit)
  const left = start ? Math.max(0, window.indexOf(' ') + 1) : 0
  const last = window.lastIndexOf(' ')
  const right = start + excerptLimit < text.length && last > left ? last : window.length
  return window.slice(left, right) || window
}

// Only quote text inside the selected bands. A chart with no text layer
// is still a valid region, but its title in the UI isn't a quotation.
export function regionQuote(sheets: Sheet[], to: Place): string {
  const parts = regionParts({ sheets }, to)
  if (!parts) return ''
  return parts
    .map(({ page, rect }) => joinText(sheets[page].rows.filter((r) => inside(r, rect))))
    .filter(Boolean)
    .join('\n')
}

export function regionItem(book: Paper, to: Place, query: string): Evidence | undefined {
  const parts = regionParts(book, to)
  if (!parts) return
  const refs = new Map<string, Place>()
  for (const { page, rect } of parts) {
    for (const l of book.sheets[page].links)
      if (l.to?.kind === 'citation' && inside(l.rect, rect)) refs.set(loc(l.to), l.to)
  }
  const text = regionQuote(book.sheets, to) || to.label
  return { to, text: focusText(text, query), section: sectionAt(book, to), refs: [...refs.values()] }
}

function viewport(book: Paper, card: Card): SectionSlice[] {
  const { page, y, x = 0 } = card.at
  const sheet = book.sheets[page]
  if (!sheet) return []
  // Viewer measures span in page heights. Text mode reports only the top
  // paragraph, so take a short window starting there in that case.
  const span =
    !card.text && 'span' in card.at && typeof card.at.span === 'number'
      ? card.at.span
      : Math.min(0.55, 1 - y)
  const scale = sheet.height / sheet.width
  const margin = card.text || card.full ? 0 : 0.066
  const left = card.text || book.web ? 0 : clamp(x + margin)
  const width =
    card.text || book.web ? 1 : Math.min(1 - left, (1 - 2 * margin) / Math.max(card.zoom || 1, 1))
  const slices: SectionSlice[] = []
  let end = y + span
  for (let i = page; i < book.sheets.length && end > 0; i++) {
    const current = book.sheets[i]
    const top = i === page ? clamp(y) : 0
    const height = current.height / current.width / scale
    const rect = { x: left, w: width, y: top, h: clamp(end / height) - top }
    if (rect.h > 0 && rect.w > 0)
      slices.push({
        page: i,
        rect,
        rows: current.rows.filter((r) =>
          book.web ? r.y + r.h > top && r.y < top + rect.h : inside(r, rect),
        ),
      })
    end -= height
  }
  return slices
}

function bounded(book: Paper, slices: SectionSlice[], section?: Place) {
  const items: Evidence[] = []
  for (const { page, rect, rows } of slices) {
    if (!rows.length) {
      if (book.web) continue
      // In a scanned section the viewer's slice is the only available source.
      const to: Place = {
        kind: 'region',
        page,
        y: rect.y,
        x: rect.x,
        label: 'Page clip · p. ' + (page + 1),
        regions: [{ page, rect }],
      }
      items.push({ to, text: to.label, section, refs: [] })
      continue
    }
    const sliceItems: Evidence[] = []
    const available = new Set(rows)
    for (const to of book.places ?? []) {
      if (!visual(to) || to.page !== page) continue
      const obj = visualItem(book, to, available)
      if (!obj) continue
      sliceItems.push({ ...obj.item, section: section ?? obj.item.section })
      for (const row of obj.rows) available.delete(row)
    }
    let chunk: Row[] = []
    let size = 0
    function flush() {
      if (!chunk.length) return
      const { x, y } = chunk[0]
      const to: Place = {
        kind: 'passage',
        page,
        x,
        y,
        label: book.web ? 'Passage' : 'Passage · p. ' + (page + 1),
        layout: book.web ? 'html' : undefined,
        boxes: chunk.map(({ x, y, w, h }) => ({ x, y, w, h })),
      }
      const text = joinText(chunk).slice(0, excerptLimit)
      if (text)
        sliceItems.push({
          to,
          text,
          section: section ?? sectionAt(book, to),
          refs: refsFor(book.sheets[page], chunk),
        })
      chunk = []
      size = 0
    }
    for (const r of rows) {
      if (!available.has(r)) {
        flush()
        continue
      }
      const prev = chunk.at(-1)
      if (
        prev &&
        (r.y < prev.y - 0.04 || size + r.text.length > 1450 || (size > 700 && /[.!?]$/.test(prev.text)))
      )
        flush()
      chunk.push(r)
      size += r.text.length + 1
    }
    flush()
    items.push(...sliceItems.sort((a, b) => a.to.y - b.to.y))
  }
  return items
}

// Saved passages and clips keep their original destinations. A chapter or
// open PDF instead returns pinpoint links into the permitted pages/columns.
export function cardEvidence(book: Paper, card: Card, query: string, limit: number): Evidence[] {
  if (
    book.stopped ||
    card.study ||
    card.lookup ||
    card.id !== book.id ||
    !Number.isFinite(limit) ||
    limit < 1
  )
    return []
  const to = card.to
  if (!book.sheets[to.page]) return []
  if (visual(to)) {
    const result = visualItem(book, to)
    return result ? [result.item] : []
  }
  if (to.kind === 'region' || to.kind === 'footnote') {
    const result = regionItem(book, to, query)
    return result ? [result] : []
  }
  if (to.kind === 'passage') {
    // A search result's excerpt is the query. ClipView shows its snippet.
    const text = 'snippet' in to && typeof to.snippet === 'string' ? to.snippet : card.excerpt
    if (!text.trim()) return []
    return [
      {
        to,
        text: focusText(text, query),
        section: to.layout === 'unplaced' ? undefined : sectionAt(book, to),
        refs: refsFor(book.sheets[to.page], to.boxes ?? []),
      },
    ]
  }
  if (to.kind === 'section' || to.kind === 'appendix') {
    const section = sectionDestination(book, to)
    return rank(bounded(book, sectionSlices(book, to), section), query, limit)
  }
  if (to.kind === 'page') return rank(bounded(book, viewport(book, card)), query, limit)
  return []
}
