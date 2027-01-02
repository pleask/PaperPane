import { loc } from './core.ts'
import type { CitationRequest } from './Citation.tsx'

// Bibliography destinations point at the reference list, not the sentence
// the reader followed. Only offer a jump if the latter has one source page.
export function discoverySource({ book, to, excerpt }: CitationRequest) {
  const pages = book.sheets.flatMap((sheet, page) =>
    excerpt &&
    sheet.links.some(
      (l) =>
        l.excerpt === excerpt && ((l.to && loc(l.to) === loc(to)) || (l.url && l.url === to.landing)),
    )
      ? [page]
      : [],
  )
  return {
    id: book.id,
    title: book.title,
    quote: excerpt,
    sha256: book.contentId,
    page: pages.length === 1 ? pages[0] : undefined,
  }
}
