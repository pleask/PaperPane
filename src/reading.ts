import { clamp, type Pos, type Place } from './core.ts'
import type { Paper } from './paper.ts'
import type { LibraryProgress } from './platform.ts'
import type { Card } from './stack.ts'

export type ReadingDraft = {
  uid: string
  text: string
  follow: boolean
  sha256: string
  context?: { source: string; sha256: string; quote: string; at: Place }
}

export function unfinished(card: Card) {
  return !!card.study && !card.study.explain && (card.followUp ?? card.study.status !== 'complete')
}

export function readingProgress(
  book: Paper,
  pos: Pos,
  cards: Card[],
  tabs: string[],
  draft?: ReadingDraft,
): LibraryProgress | undefined {
  if (!book.contentId || !book.sheets.length) return
  const page = clamp(pos.page, 0, book.sheets.length - 1)
  const count = book.sheets.length
  const y = clamp(pos.y)
  const progress = 100 * (book.web ? y : (page + 1) / count)
  const questions: LibraryProgress['questions'] = cards
    .flatMap((c) => (c.study && unfinished(c) ? [{ uid: c.uid, text: c.study.question }] : []))
    .slice(-20)
  if (draft?.text.trim() && draft.sha256 === book.contentId)
    questions.unshift({ uid: draft.uid, text: draft.text, draft: true })
  return { sha256: book.contentId, page, y, count, progress, tabs, questions: questions.slice(0, 20) }
}
