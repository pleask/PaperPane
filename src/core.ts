// PDFs use fractions of a rotated page with its origin at top left.
// Saved webpages project logical paragraphs onto one continuous sheet.
export type Rect = { x: number; y: number; w: number; h: number }
export type Pos = { page: number; y: number; x?: number }
export type Kind =
  | 'figure'
  | 'table'
  | 'section'
  | 'appendix'
  | 'equation'
  | 'citation'
  | 'passage'
  | 'region'
  | 'footnote'
  | 'page'
export type Place = Pos & {
  label: string
  kind: Kind
  key?: string
  // Older saved-page annotations used printed page numbers and PDF boxes.
  layout?: 'html' | 'unplaced'
  doi?: string
  paperTitle?: string
  arxiv?: string
  publication?: import('../desktop/publications.mjs').Publication
  landing?: string
  detail?: string
  boxes?: Rect[]
  // An answer's source opens as a bounded PDF. Plain-text selections
  // also have boxes but keep the format the reader chose.
  asPrinted?: boolean
  regions?: { page: number; rect: Rect }[]
  depth?: number
}
export type Jump = { rect: Rect; to?: Place; url?: string; guessed?: boolean; excerpt: string }
export type Row = Rect & { text: string }
export type Sheet = {
  width: number
  height: number
  rows: Row[]
  links: Jump[]
  indexed: boolean
  label: string
}
export type Hit = Place & { snippet: string; score: number }
export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(n, hi))
export const normal = (v: string) =>
  v
    .normalize('NFKC')
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .trim()
export const shorten = (v: string, n = 100) => (v.length <= n ? v : v.slice(0, n - 1).trimEnd() + '…')
export const pagePlace = (page: number, y = 0): Place => ({
  page,
  y,
  kind: 'page',
  label: 'Page ' + (page + 1),
})
export const loc = (p: Place) => p.key || [p.page, p.y.toFixed(3), p.label].join('/')
export const inOrder = (a: Pos, b: Pos) => a.page - b.page || a.y - b.y

export function sourceExcerpt(to: Place): Place {
  if (to.kind !== 'passage' || !to.boxes?.length) return to
  const boxes = to.boxes.filter(
    ({ x, y, w, h }) =>
      Number.isFinite(x + y + w + h) && w > 0 && h > 0 && x < 1 && y < 1 && x + w > 0 && y + h > 0,
  )
  return boxes.length ? { ...to, boxes, asPrinted: true } : to
}

export const footnoteKey = /^(?:h?footnote[.:_-]|_?ftn(?=\d)|fn[.:_-]?)(\d+[a-z]?|[*†‡∗]+)$/i

export function named(key: string, page: number, y: number): Place {
  const [type, ...rest] = key.split('.')
  const no = rest.join('.')
  let kind: Kind = 'page',
    label = 'Page ' + (page + 1)
  const footnote = footnoteKey.exec(key)
  if (footnote) {
    kind = 'footnote'
    label = 'Footnote ' + footnote[1]
  } else if (/^fig(ure)?/i.test(type)) {
    kind = 'figure'
    label = 'Figure ' + no
  } else if (/^tab(le)?/i.test(type)) {
    kind = 'table'
    label = 'Table ' + no
  } else if (/^eq/i.test(type)) {
    kind = 'equation'
    label = 'Equation ' + no
  } else if (/^(?:cite|bib|ref-)/i.test(type)) {
    kind = 'citation'
    label = 'Reference'
  } else if (/^appendix/i.test(type)) {
    kind = 'appendix'
    label = 'Appendix ' + no
  } else if (/section|chapter/i.test(type)) {
    kind = 'section'
    label = 'Section ' + no
  }
  return { key, kind, label: label.trim(), y, page }
}

export function joinText(rows: Row[]) {
  return normal(
    rows
      .map((r) => r.text)
      .join('\n')
      .replace(/(\p{Ll})[-‐]\n(?=\p{Ll})/gu, '$1'),
  )
}
// Consecutive words in one column stay together. Never join across a gutter.
export function makeRows(items: Row[], gapLimit = 0.036) {
  const rows: Row[] = []
  for (const word of items) {
    if (!word.text.trim() || word.w <= 0) continue
    const last = rows.at(-1),
      gap = last ? word.x - last.x - last.w : Infinity
    if (
      last &&
      Math.abs(last.y + last.h - word.y - word.h) < 0.4 * Math.max(last.h, word.h) &&
      gap >= -0.01 &&
      gap < gapLimit
    ) {
      last.text += (gap > 0.001 ? ' ' : '') + word.text.trim()
      last.w = Math.max(last.w, word.x + word.w - last.x)
      last.h = Math.max(last.h, word.h)
    } else rows.push({ ...word, text: word.text.trim() })
  }
  return rows
}

export function surrounding(rows: Row[], r: Rect, radius = 0.043) {
  const fits = rows.filter(
    (a) =>
      a.y + a.h >= r.y - radius &&
      a.y < r.y + r.h + radius &&
      a.x <= r.x + r.w + 0.035 &&
      a.x + a.w >= r.x - 0.035,
  )
  return joinText(fits).slice(0, 850)
}

const noise = new Set(
  'the and for that this are with not from using use you can all have had how she his them they more has been when what also these those such which than were that their there where paper one two method our model models over into text page results about other between each would then when most some only may first show shown when per want section figure table appendix come some after may before during other without well yet instance many also were very particularly even same while such have which should from our only their does when will than been would those between about could into these through where then them make with must based there above below'.split(
    ' ',
  ),
)
export const terms = (s: string) =>
  normal(s)
    .toLowerCase()
    .replace(/\b(behavi|col|fav|lab|hon|neighb)our/g, '$1or')
    .replace(/\b(\p{L}{3,})is(e|es|ed|ing|ation|ations)\b/gu, '$1iz$2')
    .match(/[\p{L}\p{N}]{2,}/gu)
    ?.filter((w) => !noise.has(w) && (w.length > 2 || /\d/.test(w))) ?? []
const strip = ({ x, y, w, h }: Rect) => ({ x, y, w, h })
function passage(page: number, rows: Row[], score: number): Hit {
  return {
    kind: 'passage',
    label: 'Passage · p. ' + (page + 1),
    page,
    y: rows[0].y,
    boxes: rows.map(strip),
    snippet: joinText(rows),
    score,
  }
}

// Search can span line breaks and discretionary hyphens. Keep the PDF bounds with every hit.
export function find(sheets: Sheet[], query: string, limit = 180) {
  const q = normal(query).toLowerCase()
  const hits: Hit[] = []
  if (!q) return hits
  for (let p = 0; p < sheets.length; p++) {
    const rows = sheets[p].rows
    for (let i = 0; i < rows.length; i++) {
      const part = [rows[i]]
      let t = joinText(part).toLowerCase()
      const end = t.length
      for (
        let j = i + 1;
        j < rows.length && j <= i + 6 && !t.includes(q) && t.length < end + q.length + 3;
        j++
      ) {
        part.push(rows[j])
        t = joinText(part).toLowerCase()
      }
      const idx = t.indexOf(q)
      if (idx < 0 || idx >= end) continue
      const hit = passage(p, part, 1)
      hit.snippet = shorten(joinText(rows.slice(Math.max(0, i - 1), i + part.length + 1)), 310)
      hit.label = shorten(query, 40)
      hits.push(hit)
      if (hits.length === limit) return hits
    }
  }
  return hits
}

type Chunk = { page: number; lines: Row[]; counts: Map<string, number>; size: number }
export class PassageIndex {
  chunks: Chunk[] = []
  frequencies = new Map<string, number>()
  constructor(sheets: Sheet[]) {
    for (const [page, s] of sheets.entries()) {
      const rows = s.rows
      for (let i = 0; i < rows.length;) {
        const lines: Row[] = []
        let len = 0
        for (let j = i; j < rows.length && len < 430 && lines.length < 12; j++) {
          const r = rows[j],
            prev = lines.at(-1)
          if (
            prev &&
            (r.y < prev.y - 0.024 ||
              r.y > prev.y + prev.h + 0.043 ||
              prev.x + prev.w < r.x - 0.035 ||
              r.x + r.w < prev.x - 0.035)
          )
            break
          lines.push(r)
          len += r.text.length
        }
        let advance = Math.max(1, lines.length - (lines.length >= 5 ? 2 : 0))
        if (advance >= 2 && /[-‐]$/.test(lines[advance - 1].text) && advance < lines.length) advance--
        i += advance
        const words = terms(joinText(lines))
        if (!words.length) continue
        const counts = new Map<string, number>()
        for (const w of words) counts.set(w, (counts.get(w) || 0) + 1)
        this.chunks.push({ page, lines, counts, size: words.length })
        for (const w of counts.keys()) this.frequencies.set(w, (this.frequencies.get(w) || 0) + 1)
      }
    }
  }
  // A short, diverse shortlist for an optional second pass. The model never supplies text or coordinates.
  rank(query: string, limit = 10, omitPage = -1) {
    const words = [
      ...new Set(terms(query.replace(/\([^()]{0,85}\b(?:19|20)\d{2}[a-z]?\)/g, ' '))),
    ].slice(0, 96)
    const n = this.chunks.length
    const scored: { item: Chunk; score: number }[] = []
    for (const item of this.chunks) {
      if (item.page === omitPage) continue
      let score = 0
      for (const w of words) {
        const f = item.counts.get(w) || 0
        if (f)
          score +=
            (Math.log((n + 1) / ((this.frequencies.get(w) || 0) + 0.5)) * f * 2.2) /
            (f + 1.2 * (0.25 + (0.75 * item.size) / 40))
      }
      if (score > 0) scored.push({ item, score })
    }
    const hits: Hit[] = []
    for (const { item, score } of scored.sort((a, b) => b.score - a.score)) {
      if (hits.some((h) => h.page === item.page && Math.abs(h.y - item.lines[0].y) < 0.07)) continue
      hits.push(passage(item.page, item.lines, score))
      if (hits.length >= limit) break
    }
    return hits
  }
}

export type Bookmark = { line: string; delta: number; page: number }
// Use a nearby line as a second anchor when typesetting changes the pagination.
export function bookmark(pages: Sheet[], pos: Pos): Bookmark | undefined {
  const s = pages[pos.page]
  if (!s) return
  const target = pos.y + 0.2
  const near = s.rows
    .filter((r) => r.text.length >= 32 && Math.abs(r.y - target) < 0.19)
    .sort((a, b) => Math.abs(a.y - target) - Math.abs(b.y - target))[0]
  if (!near) return
  return { line: normal(near.text).slice(0, 80), delta: near.y - pos.y, page: pos.page }
}
export function resume(pages: Sheet[], pos: Pos, bm?: Bookmark): Pos {
  const fallback = { ...pos, page: clamp(pos.page, 0, pages.length - 1) }
  if (!bm) return fallback
  for (let distance = 0; distance <= Math.min(30, pages.length); distance++) {
    for (const n of distance === 0 ? [bm.page] : [bm.page - distance, bm.page + distance]) {
      const row = pages[n]?.rows.find((r) => normal(r.text).startsWith(bm.line))
      if (row) return { ...pos, page: n, y: Math.max(-0.04, row.y - bm.delta) }
    }
  }
  return fallback
}

// BibTeX keys can contain obsolete authors or dates. A label must come from printed text.
export function citationLabel(key: string, context: string) {
  const hint = key
    .replace(/^(?:cite|bib)\./, '')
    .match(/^\p{L}{2,}/u)?.[0]
    ?.toLowerCase()
  if (!hint) return
  for (const match of context.matchAll(
    /(?:^|[\s([;])([\p{Lu}][\p{L}’'-]+(?:\s+(?:et al\.?|(?:and|&)\s+\p{Lu}[\p{L}’'-]+))?)[\s,(]+((?:19|20)\d{2}[a-z]?)/gu,
  )) {
    if (match[1].toLowerCase().startsWith(hint)) return match[1].trim() + ' (' + match[2] + ')'
  }
}

export function arxivId(text: string) {
  const m =
    /(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|\barxiv\s*[:.]\s*)(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d{0,3})?)\b/i.exec(
      text,
    )
  return m?.[1].toLowerCase()
}

// Prefer the sentence carrying the citation over incidental vocabulary in the next claim.
export function claim(excerpt: string, label: string) {
  const author = label.match(/^([\p{L}'’-]+).*\((\d{4}[a-z]?)\)$/u)
  if (!author) return excerpt
  const sentences = excerpt.split(/(?<=[.?!])\s+(?=[“"'(]?\p{Lu})/u)
  const i = sentences.findIndex((s) => s.includes(author[1]) && s.includes(author[2]))
  if (i < 0) return excerpt
  const line = sentences[i]
  return line.length < 100 && i > 0 ? sentences[i - 1] + ' ' + line : line
}
