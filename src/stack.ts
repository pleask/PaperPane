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
}
export const isQuestion = (card: Card) => !!card.study && !card.study.explain
// Before 0.4 questions were stacked newest first amongst the reference cards.
export function chronological(items: Card[]) {
  return [...items.filter((c) => !isQuestion(c)), ...items.filter(isQuestion).reverse()]
}
export function stamp(book: Paper, to: Place, excerpt: string, y = 0): Card {
  return { id: book.id, uid: crypto.randomUUID(), to, at: { page: to.page, y }, zoom: 1, excerpt }
}
export function slotKey(card: Card) {
  if (card.study) return 'study:' + card.uid
  if (card.to.regions) return JSON.stringify([card.id, 'region', card.to.key || card.to.regions])
  const origin = card.citation
  if (origin) return JSON.stringify([origin.from, 'citation', loc(origin.ref)])
  return JSON.stringify([
    card.id,
    card.to.kind,
    loc(card.to),
    card.to.kind === 'passage' ? card.excerpt : '',
  ])
}
export function raise(items: Card[], card: Card) {
  const key = slotKey(card)
  return [{ ...card, fold: false }, ...items.filter((row) => slotKey(row) !== key)]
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
