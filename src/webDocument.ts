import { clamp, normal, shorten, type Hit, type Place, type Rect, type Row, type Sheet } from './core.ts'
import { directPaper } from './references.ts'

// Only the offline snapshot reader creates these nodes. Raw archive HTML,
// author scripts and network resources never enter the app's document.
export type SnapshotNode = string | SnapshotElement
export type SnapshotElement = {
  tag: string
  attrs: Record<string, string>
  children: SnapshotNode[]
  row: number
  end: number
}

type Article = { nodes: SnapshotNode[]; url?: string; captured?: string }
const blocks = new Set(
  'div main article section header p h1 h2 h3 h4 h5 h6 hr br blockquote pre ol ul li dl dt dd figure figcaption address table caption thead tbody tfoot tr th td'.split(
    ' ',
  ),
)
const visit = (nodes: SnapshotNode[], fn: (node: SnapshotElement) => void) => {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    fn(node)
    visit(node.children, fn)
  }
}
const element = (tag: string, children: SnapshotNode[]): SnapshotElement => ({
  tag,
  children,
  attrs: {},
  row: 0,
  end: 0,
})
const textOf = (n: SnapshotNode): string => (typeof n === 'string' ? n : n.children.map(textOf).join(''))

// Assign each paragraph a logical row before layout. The x coordinate is a
// fraction of its DOM text length, y a fraction of the total row count. Both
// survive zoom and reflow. A paragraph can include arbitrary inline markup.
function indexRows(nodes: SnapshotNode[]) {
  const root = element('article', nodes)
  const split = new Set<SnapshotElement>()
  const divided = (n: SnapshotElement) =>
    split.has(n) || blocks.has(n.tag) || (n.tag === 'math' && n.attrs.display === 'block')
  function prepare(n: SnapshotNode): boolean {
    if (typeof n === 'string') return false
    n.attrs ??= {}
    n.children ??= []
    for (const child of n.children) if (prepare(child)) split.add(n)
    return divided(n)
  }
  prepare(root)
  const rows: Row[] = []
  const spans = new Map<SnapshotElement, { start: number; end: number }>()
  function paragraph(n: SnapshotElement) {
    let text = '',
      media = false
    function collect(el: SnapshotNode) {
      if (typeof el === 'string') {
        text += el
        return
      }
      el.row = rows.length
      if (el.tag === 'img' || el.tag === 'hr') media = true
      const start = text.length
      for (const child of el.children) collect(child)
      if (text.length > start && (el.attrs.href || el.attrs['data-pp-marks']))
        spans.set(el, { start, end: text.length })
    }
    collect(n)
    if (media || text.trim()) {
      n.attrs['data-pp-row'] = String(rows.length)
      rows.push({ text, x: 0, w: 1, y: 0, h: 0 })
    }
    visit([n], (el) => {
      el.end = rows.length
    })
  }
  function layout(n: SnapshotElement) {
    if (n !== root && !split.has(n)) return paragraph(n)
    n.row = rows.length
    // Text beside a nested list or between two blocks needs its own
    // measurable element, without introducing a paragraph break.
    const out: SnapshotNode[] = []
    let inline: SnapshotNode[] = []
    function flush() {
      if (!inline.length) return
      const span = element('span', inline)
      paragraph(span)
      if (span.end > span.row) out.push(span)
      else out.push(...inline)
      inline = []
    }
    for (const child of n.children) {
      if (typeof child === 'string' || !divided(child)) {
        inline.push(child)
      } else {
        flush()
        layout(child)
        out.push(child)
      }
    }
    flush()
    n.children = out
    n.end = rows.length
  }
  layout(root)
  if (!rows.length) throw Error('This saved page has no readable content.')
  rows.forEach((r, i) => {
    r.y = i / rows.length
    r.h = 1 / rows.length
  })
  return { nodes: root.children, rows, spans }
}

// An excerpt beginning in the middle of a numbered list should keep the
// original number, including explicit jumps and countdowns.
function listStart(list: SnapshotElement, start: number) {
  const items = list.children.filter(
    (n): n is SnapshotElement => typeof n !== 'string' && n.tag === 'li',
  )
  const reversed = list.attrs.reversed !== undefined
  let number = Number(list.attrs.start ?? (reversed ? items.length : 1))
  for (const item of items) {
    if (item.attrs.value !== undefined) number = Number(item.attrs.value)
    if (item.end > start) break
    number += reversed ? -1 : 1
  }
  return String(number)
}

const compact = (text: string) => text.trim().replace(/\s+/g, ' ')
// Keep a cursor over the original words while matching collapsed whitespace.
// Consecutive hits in a long paragraph should scan it only once.
function domOffsets() {
  const words = /\S+/g
  let previous = '',
    from = 0
  return (text: string, position: number) => {
    if (text !== previous || position < from) {
      previous = text
      words.lastIndex = from = 0
    }
    for (let m; (m = words.exec(text));) {
      if (position <= from + m[0].length) {
        words.lastIndex = m.index
        return m.index + position - from
      }
      from += m[0].length + 1
    }
    return text.length
  }
}

export class WebDocument {
  readonly nodes: SnapshotNode[]
  readonly sheet: Sheet
  readonly url?: string
  readonly captured?: string
  readonly outline: Place[] = []
  readonly citations: Place[]
  readonly anchors = new Map<string, Place>()
  readonly marks = new Map<string, Rect>()
  private markEnds = new Map<string, number>()
  private text?: string
  private offsets: number[] = []

  constructor(bytes: Uint8Array) {
    const article = JSON.parse(new TextDecoder().decode(bytes)) as Article
    const { nodes, rows, spans } = indexRows(article.nodes)
    this.nodes = nodes
    this.sheet = {
      width: 1,
      height: rows.length,
      rows,
      links: [],
      indexed: true,
      label: 'Saved webpage',
    }
    this.url = article.url
    this.captured = article.captured
    const headings = new Map<number, Place>()
    let firstLevel = 6
    visit(nodes, (n) => {
      if (!/^h[1-6]$/.test(n.tag) || n.row === n.end) return
      const label = shorten(normal(textOf(n)), 220)
      if (!label) return
      const depth = Number(n.tag[1])
      firstLevel = Math.min(firstLevel, depth)
      const to: Place = {
        kind: 'section',
        layout: 'html',
        key: 'web/heading/' + n.row,
        label,
        depth,
        page: 0,
        y: rows[n.row].y,
      }
      headings.set(n.row, to)
      this.outline.push(to)
    })
    for (const heading of this.outline) heading.depth = heading.depth! - firstLevel

    const references = new Map<string, Place>()
    visit(nodes, (n) => {
      const index = Math.min(n.row, rows.length - 1)
      const { y, h, text } = rows[index]
      const span = spans.get(n)
      const x = span ? span.start / text.length : 0
      const w = span ? (span.end - span.start) / text.length : 1
      // Index only recognised publication links, using the same allowlist
      // as a click in the reader. Indexing a page makes no network requests.
      const href = n.attrs.href
      if (n.tag === 'a' && href && !href.startsWith('#') && this.sheet.links.length < 1800) {
        const ref = directPaper(href)
        if (ref?.key) {
          const to = references.get(ref.key) ?? { ...ref, layout: 'html', x, y }
          references.set(ref.key, to)
          const excerpt = normal(
            text.slice(Math.max(0, (span?.start ?? 0) - 300), (span?.end ?? 0) + 300),
          )
          this.sheet.links.push({ rect: { x, w, y, h }, to, excerpt: shorten(excerpt, 850) })
        }
      }
      const id = n.attrs['data-pp-anchor']
      if (id && !this.anchors.has(id)) {
        const to = headings.get(index) ?? {
          kind: 'page',
          layout: 'html',
          page: 0,
          y,
          label: shorten(normal(text), 80) || 'Saved webpage',
        }
        this.anchors.set(id, to)
      }
      for (const key of n.attrs['data-pp-marks']?.split(/\s+/) ?? []) {
        if (!key || this.marks.has(key)) continue
        this.marks.set(key, { x, w, y, h })
        this.markEnds.set(key, Math.max(n.end, index + 1))
      }
    })
    this.citations = [...references.values()]
  }

  rowAt(y: number) {
    const count = this.sheet.rows.length
    return clamp(Math.floor(y * count + 1e-8), 0, count - 1)
  }

  // Keep formatting and the list/table structure around an excerpt. End is
  // exclusive. Inline children visible in one row always travel together.
  excerpt(start: number, end: number): SnapshotNode[] {
    function take(nodes: SnapshotNode[]): SnapshotNode[] {
      const result: SnapshotNode[] = []
      for (const n of nodes) {
        if (typeof n === 'string' || n.end <= start || n.row >= end) continue
        if (n.row >= start && n.end <= end) result.push(n)
        else {
          const attrs = n.tag === 'ol' ? { ...n.attrs, start: listStart(n, start) } : n.attrs
          result.push({ ...n, attrs, children: take(n.children) })
        }
      }
      return result
    }
    return end <= start ? [] : take(this.nodes)
  }

  // Share the whitespace-collapsed text between Find and note recovery.
  // Keep offsets in UTF-16 units, like a DOM Range.
  private content() {
    if (this.text === undefined) {
      let offset = 0
      const parts: string[] = []
      for (const row of this.sheet.rows) {
        this.offsets.push(offset)
        const text = compact(row.text)
        if (!text) continue
        parts.push(text)
        offset += text.length + 1
      }
      this.offsets.push(offset)
      this.text = parts.join(' ')
    }
    return this.text
  }

  private boxesAt(start: number, end: number, rawOffset = domOffsets()) {
    let first = 0,
      stop = this.sheet.rows.length
    while (stop - first > 1) {
      const mid = (first + stop) >> 1
      if (this.offsets[mid] <= start) first = mid
      else stop = mid
    }
    const boxes: Rect[] = []
    for (let i = first; i < this.sheet.rows.length && this.offsets[i] < end; i++) {
      const { text, y, h } = this.sheet.rows[i]
      const offset = this.offsets[i]
      const length = this.offsets[i + 1] - offset - 1
      if (length <= 0) continue
      const raw = (v: number) => (length === text.length ? v : rawOffset(text, v))
      const a = raw(Math.max(0, start - offset))
      const b = raw(Math.min(length, end - offset))
      if (a < b) boxes.push({ x: a / text.length, w: (b - a) / text.length, y, h })
    }
    return boxes
  }

  // One paragraph might be several screens long. Show and highlight each
  // occurrence, rather than treating the whole paragraph as one printed line.
  find(query: string, limit = 180): Hit[] {
    const needle = compact(query)
    if (!needle || needle.length > 12000 || limit < 1) return []
    const text = this.content()
    const pattern = new RegExp(needle.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&'), 'giu')
    const hits: Hit[] = []
    const rawOffset = domOffsets()
    for (const m of text.matchAll(pattern)) {
      const end = m.index + m[0].length
      const boxes = this.boxesAt(m.index, end, rawOffset)
      if (!boxes.length) continue
      const context = Math.max(0, m.index - 42)
      const snippet = (context ? '…' : '') + text.slice(context, end + 190)
      hits.push({
        layout: 'html',
        kind: 'passage',
        page: 0,
        label: shorten(needle, 40),
        key: 'web/find/' + m.index + '/' + m[0].length,
        x: boxes[0].x,
        y: boxes[0].y,
        boxes,
        score: 1,
        snippet: shorten(snippet, 310),
      })
      if (hits.length === limit) break
    }
    return hits
  }

  // A saved selector identifies an element. A quoted highlight may span
  // only a few words inside it. Old PaperPane notes on printed pages have
  // no selector, so only reattach a quote if it is unique in the article.
  locate(quote: string, key?: string): Rect[] | undefined {
    const mark = key ? this.marks.get(key) : undefined
    if (key && !mark) return
    const fallback = mark && [mark]
    const needle = compact(quote)
    if (!needle) return fallback
    const text = this.content()
    const first = mark ? this.rowAt(mark.y) : 0
    const stop = (key && this.markEnds.get(key)) || this.sheet.rows.length
    const start = text.indexOf(needle, this.offsets[first])
    const end = start + needle.length
    const limit = this.offsets[stop] - 1
    if (start < 0 || end > limit) return fallback
    const second = text.indexOf(needle, start + 1)
    if (second >= 0 && second + needle.length <= limit) return fallback
    const boxes = this.boxesAt(start, end)
    return boxes.length ? boxes : fallback
  }
}
