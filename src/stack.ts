import { webLocation } from './folderNotes.ts'
import { sectionAt } from './sections.ts'
import { loc, shorten, type Place, type Pos } from './core.ts'
import type { Research } from './researchTypes.ts'
import type { Paper } from './paper.ts'
import type { Progress } from './Citation.tsx'

// A reference keeps its own identity while its PDF downloads. Its parent may be a
// different paper from the document in the main viewer.
export type Card = {
  uid: string
  id: string
  to: Place
  at: Pos
  zoom: number
  excerpt: string
  fold?: boolean
  text?: boolean
  full?: boolean
  citation?: { from: string; ref: Place }
  lookup?: Progress
  study?: Research
  followUp?: boolean
}
export const isQuestion = (card: Card) => !!card.study && !card.study.explain
// Before 0.4 questions were stacked newest first amongst the reference cards.
export function chronological(items: Card[]) {
  return [...items.filter((c) => !isQuestion(c)), ...items.filter(isQuestion).reverse()]
}
export function stamp(book: Paper, to: Place, excerpt: string, y = 0): Card {
  if (book.web && !to.layout) to = { ...to, layout: 'html' }
  return { id: book.id, uid: crypto.randomUUID(), to, at: { page: to.page, y }, zoom: 1, excerpt }
}
// Older sessions retained PDF rectangles from the printed archive. Resolve
// the quotation against the saved HTML instead of pointing at unrelated text.
export function restoreWebCard(card: Card, book: Paper, books?: ReadonlyMap<string, Paper>): Card {
  function locate(source: Paper, to: Place, quote: string): Place {
    if (to.layout) return to
    const mapped = webLocation(source, to, quote)
    if (mapped.layout === 'html') return mapped
    return { kind: 'passage', label: 'Saved text', page: 0, y: 0, layout: 'unplaced' }
  }
  const study = card.study
  if (study) {
    const source = (id: string) => (id === book.id ? book : books?.get(id))
    const owner = source(study.anchorBookId ?? study.mainId)
    const anchor =
      study.anchor && owner?.web ? locate(owner, study.anchor, study.selected || '') : study.anchor
    const evidence = study.evidence.map((e) => {
      const paper = source(e.bookId)
      if (e.web || !paper?.web || e.to.layout) return e
      const to = locate(paper, e.to, e.text)
      return { ...e, to, section: to.layout === 'html' ? sectionAt(paper, to) : undefined }
    })
    if (anchor === study.anchor && evidence.every((e, i) => e === study.evidence[i])) return card
    return { ...card, study: { ...study, anchor, evidence } }
  }
  if (!book.web || card.to.layout) return card
  const excerpt =
    'snippet' in card.to && typeof card.to.snippet === 'string' ? card.to.snippet : card.excerpt
  const to: Place =
    card.to.kind === 'page'
      ? { kind: 'page', label: book.title, page: 0, y: 0, layout: 'html' }
      : locate(book, card.to, excerpt || card.to.detail || card.to.label)
  return {
    ...card,
    to,
    excerpt: excerpt || card.to.detail || card.to.label,
    text: false,
    at: { page: 0, y: to.y },
  }
}

export function slotKey(card: Card) {
  if (card.study) return 'study:' + card.uid
  if (card.to.regions) return JSON.stringify([card.id, 'region', card.to.key || card.to.regions])
  const origin = card.citation
  if (origin) return JSON.stringify([origin.from, 'citation', loc(origin.ref)])
  return JSON.stringify([
    card.id,
    card.to.kind,
    card.to.layout === 'html' && card.to.kind === 'passage'
      ? [card.to.y, card.to.boxes?.[0]?.x]
      : loc(card.to),
    card.to.kind === 'passage' ? card.excerpt : '',
  ])
}
export function raise(items: Card[], card: Card) {
  const key = slotKey(card)
  return [card, ...items.filter((row) => slotKey(row) !== key)]
}
export function isClip(to: Place) {
  return ['figure', 'table', 'equation', 'passage', 'region', 'footnote'].includes(to.kind)
}
export function describe(card: Card, book: Paper, printed?: { label: string; detail?: string }) {
  const { to, citation } = card
  if (citation) {
    const ref = citation.ref
    const name =
      ref.label === 'Reference' || ref.key?.startsWith('url:')
        ? ref.paperTitle || (card.lookup ? ref.label : book.title)
        : ref.label
    const title =
      ref.paperTitle ||
      (!card.lookup && book.title !== book.name.replace(/\.pdf$/i, '') ? book.title : '')
    return {
      name: !card.lookup && book.localCopy ? name + ' · local copy' : name,
      summary: title !== name ? title : '',
    }
  }
  if (to.kind === 'region')
    return { name: to.label, summary: shorten(card.excerpt || to.detail || '', 90) }
  if (to.kind === 'passage') return { name: 'Passage', summary: shorten(card.excerpt, 90) }
  const name = printed?.label || to.label
  const detail = printed?.detail || to.detail || ''
  if (to.kind === 'equation') {
    const section = book.outline.findLast((t) => t.page < to.page || (t.page === to.page && t.y <= to.y))
    return {
      name: name.replace(/^Equation ([\w.]+)$/, 'Equation ($1)'),
      summary: [section?.detail, section?.label].find((s) => s && /\p{L}/u.test(s)) || '',
    }
  }
  if (to.kind === 'page') return { name, summary: '' }
  return { name, summary: detail === name ? '' : shorten(detail, 120) }
}
