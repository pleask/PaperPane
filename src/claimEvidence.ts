import { clamp, pagePlace, terms, type Jump, type Rect } from './core.ts'
import { evidenceFor } from './evidence.ts'
import type { LinkedPlace } from './noteJump.ts'
import type { Paper } from './paper.ts'
import { indexPassageRows, passageBoxes, passageText } from './passageMatch.ts'
import { readingColumns, sectionAt } from './sections.ts'

export type CitationClick = {
  id: string
  page?: number
  claim: string
  grouped: boolean
  automatic?: string
}
export type CitationCheck = { claim: string; reference: string; passages: string[][] }
export type CitationMatch = {
  passage: number
  sentence: number
  relation: 'supports' | 'qualifies' | 'conflicts' | 'inconclusive'
}
export type Candidate = { page: number; sentences: string[]; best: number }
export type Finding = { page: number; quote: string; relation?: CitationMatch['relation'] }

const brackets = /\[\s*\d+(?:\s*[,;–−-]\s*\d+)*\s*\]/g
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })
const middle = (b: Rect) => b.y + b.h / 2

// Intl handles initials and most punctuation, but can split the date from
// "Lee et al. 2025" or the number from "Fig. 3" in academic prose.
function sentenceParts(text: string) {
  const parts: { index: number; segment: string }[] = []
  for (const { index, segment } of sentences.segment(text)) {
    const previous = parts.at(-1)
    if (previous && /\b(?:et al|e\.g|i\.e|fig|eq|sec|dr|prof|vs)\.\s*$/i.test(previous.segment))
      previous.segment += segment
    else parts.push({ index, segment })
  }
  return parts
}

// A reference may occur twice in the very same excerpt. Use the actual hit
// rectangle, not the first mention of an author or number in the excerpt.
export function citationClaim(book: Paper, link: Jump, automatic?: string): CitationClick {
  const page = book.sheets.findIndex((s) => s.links.some((l) => l.rect === link.rect))
  const id = crypto.randomUUID()
  const fallback = { id, claim: passageText(link.excerpt).slice(0, 1200), grouped: false }
  if (page < 0 || book.web) return fallback
  const { rect } = link
  const columns = readingColumns(book, page)
  const hit = columns
    .flat()
    .filter(
      (r) =>
        Math.abs(middle(r) - middle(rect)) < 0.7 * Math.max(r.h, rect.h) &&
        r.x <= rect.x + rect.w &&
        r.x + r.w >= rect.x,
    )
    .sort((a, b) => Math.abs(middle(a) - middle(rect)) - Math.abs(middle(b) - middle(rect)))[0]
  if (!hit || !hit.w) return { ...fallback, page }
  // Stay within the clicked paragraph. Section titles and running headers
  // frequently have no final punctuation and would join the first sentence.
  const column = columns.find((rows) => rows.includes(hit))!
  const around = (r: Rect, previous: Rect) =>
    Math.abs(middle(r) - middle(hit)) < 0.095 &&
    Math.abs(middle(r) - middle(previous)) < 1.8 * Math.max(previous.h, r.h) &&
    r.h < hit.h * 1.3
  let first = column.indexOf(hit)
  let last = first
  while (first && around(column[first - 1], column[first])) first--
  while (last + 1 < column.length && around(column[last + 1], column[last])) last++
  const { lines, text } = indexPassageRows(column.slice(first, last + 1))
  const line = lines.find(({ row }) => row === hit)
  if (!line) return { ...fallback, page }
  const offset = line.start + clamp((rect.x + rect.w / 2 - hit.x) / hit.w) * (line.end - line.start)
  // Correct proportional-width drift at the end of long lines, where the
  // estimated hit could otherwise fall just inside an adjacent sentence.
  const label = link.to?.label.match(/\[(\d+)\]/)?.[1]
  const distance = (m: RegExpExecArray) => Math.abs(line.start + m.index + m[0].length / 2 - offset)
  const marker = [...text.slice(line.start, line.end).matchAll(brackets)]
    .filter((m) => !label || m[0].match(/\d+/g)?.includes(label))
    .sort((a, b) => distance(a) - distance(b))[0]
  const nearby = marker && distance(marker) < Math.max(10, (line.end - line.start) * 0.12)
  const target = nearby ? line.start + marker.index : offset
  const parts = sentenceParts(text)
  const i = parts.findLastIndex((s) => s.index <= target)
  let claim = parts[i]?.segment.trim() ?? ''
  // Some styles put the bracket after a full stop.
  if (
    nearby &&
    i > 0 &&
    claim.startsWith(marker[0]) &&
    !/^\s*\p{Ll}/u.test(claim.slice(marker[0].length))
  )
    claim = parts[i - 1].segment + marker[0]
  const grouped = !!(nearby && /[,;–−-]/.test(marker[0])) || /\d{4}[a-z]?\s*;\s*[^)]*\d{4}/.test(claim)
  if (!claim || claim.length > 1200) return { ...fallback, page, grouped }
  // An isolated bibliography entry, fragment or unrecognised link can still
  // be reviewed and edited locally. Do not send it on an automatic click.
  const year = link.to?.label.match(/\b(?:19|20)\d{2}[a-z]?\b/)?.[0]
  const anchored = nearby || (year && claim.includes(year))
  const enough = terms(claim.replace(brackets, '')).length >= 2
  const entry =
    /^\[\d+\]\s.*\b(?:doi|arxiv|https?|(?:19|20)\d{2})\b/i.test(claim) ||
    /^(?:references|bibliography|works cited)$/i.test(
      sectionAt(book, { page, x: hit.x, y: hit.y })?.label ?? '',
    )
  return { id, page, claim, grouped, automatic: anchored && enough && !entry ? automatic : undefined }
}

// Recover case, superscripts and symbols from the exact PDF rows. The
// search index normalises these for ranking and is not a source for quotes.
export function citationCandidates(book: Paper, claim: string): Candidate[] {
  const query = claim.replace(brackets, '').trim()
  const words = new Set(terms(query))
  if (!words.size) return []
  const hits = evidenceFor(book, query, 24, 'explanation').map(({ to }) => to)
  // Very short paragraphs can be omitted from the general question index.
  if (!hits.some((to) => to.kind === 'passage')) hits.push(...(book.index?.rank(query, 12) ?? []))
  const candidates: Candidate[] = []
  const seen = new Set<string>()
  for (const to of hits) {
    if (to.kind !== 'passage' || !to.boxes?.length) continue
    if (/^(?:references|bibliography|works cited)$/i.test(sectionAt(book, to)?.label ?? '')) continue
    const rows = book.sheets[to.page].rows.filter((r) =>
      to.boxes!.some((b) => b.x === r.x && b.y === r.y && b.w === r.w && b.h === r.h),
    )
    if (!readingColumns(book, to.page).some((column) => rows.every((r) => column.includes(r)))) continue
    const { text } = indexPassageRows(rows)
    if (!text || text.length > 1000 || seen.has(text) || /^\[\d+\]\s/.test(text)) continue
    const parts = sentenceParts(text).map((s) => s.segment.trim())
    if (parts.length > 32) continue
    const scores = parts.map((s) => [...new Set(terms(s))].filter((word) => words.has(word)).length)
    const score = Math.max(...scores)
    if (!score) continue
    seen.add(text)
    candidates.push({ page: to.page, sentences: parts, best: scores.indexOf(score) })
    if (candidates.length === 12) break
  }
  return candidates
}

export function citationFindings(candidates: Candidate[], matches: CitationMatch[]): Finding[] {
  const findings: Finding[] = []
  const chosen = new Set<number>()
  for (const { passage, sentence, relation } of matches) {
    const candidate = candidates[passage - 1]
    const quote = candidate?.sentences[sentence - 1]
    if (!quote) throw Error('Unknown sentence.')
    chosen.add(passage - 1)
    findings.push({ page: candidate.page, quote, relation })
  }
  candidates.forEach(({ page, sentences, best }, index) => {
    if (!chosen.has(index)) findings.push({ page, quote: sentences[best] })
  })
  return findings
}

// Resolve only a unique, contiguous quote in one column of this page. Never
// silently select the first duplicate or join two columns into one claim.
export function citationLocation(book: Paper, { page, quote }: Finding): LinkedPlace {
  const fallback = pagePlace(page)
  const needle = passageText(quote)
  if (!needle || !book.sheets[page]) return fallback
  let boxes: Rect[] | undefined
  for (const column of readingColumns(book, page)) {
    const { lines, text } = indexPassageRows(column)
    const start = text.indexOf(needle)
    if (start < 0) continue
    if (boxes || start !== text.lastIndexOf(needle)) return fallback
    boxes = passageBoxes(lines, start, start + needle.length)
  }
  if (!boxes?.length) return fallback
  return {
    kind: 'passage',
    page,
    x: boxes[0].x,
    y: boxes[0].y,
    boxes,
    label: 'Citation evidence',
    evidenceQuote: quote,
  }
}
