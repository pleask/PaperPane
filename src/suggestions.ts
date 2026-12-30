import { loc, type Place, type Rect, type Sheet } from './core.ts'
import { sectionDestination } from './sections.ts'

// The entire viewport in the coordinates of each page it intersects. The
// origin can be negative, e.g. when looking at the end of one page and the
// beginning of the next. Keep horizontal bounds for zoomed, two-column PDFs.
export type PageView = Rect & { page: number }
export type Suggestion = { to: Place; from: number; rect: Rect }

export function visual(to: Place) {
  return to.kind === 'figure' || to.kind === 'table' || to.kind === 'equation'
}

// A PDF can have more than one internal destination for a single printed
// figure (e.g. the top of the artwork and the caption).
export function referenceKey(to: Place) {
  return visual(to) && to.label.includes(' ') ? [to.kind, to.page, to.label].join('/') : loc(to)
}

export function selectReferences(
  ranked: Suggestion[],
  kept: Set<string>,
  dismissed: ReadonlySet<string>,
) {
  return (
    ranked
      .filter(({ to }) => !kept.has(referenceKey(to)) && !dismissed.has(referenceKey(to)))
      .slice(0, 3)
      // Use proximity to select the best three, but keep them in page order
      // so they don't trade places as the reader moves down the paragraph.
      .sort(
        (a, b) =>
          Number(visual(b.to)) - Number(visual(a.to)) ||
          a.from - b.from ||
          a.rect.y - b.rect.y ||
          a.rect.x - b.rect.x,
      )
  )
}

function contains(view: Rect, x: number, y: number) {
  return x >= view.x && x <= view.x + view.w && y >= view.y && y <= view.y + view.h
}

export function rankReferences(
  book: { sheets: Sheet[]; places?: Place[]; outline?: Place[] },
  views: PageView[],
): Suggestion[] {
  const found = new Map<string, Suggestion & { score: number }>()
  for (const view of views) {
    for (const { rect, to: target, guessed } of book.sheets[view.page].links) {
      if (!target || (!visual(target) && target.kind !== 'section' && target.kind !== 'appendix'))
        continue
      const x = rect.x + rect.w / 2,
        y = rect.y + rect.h / 2
      if (!contains(view, x, y) || !book.sheets[target.page]) continue
      const to = visual(target) ? target : sectionDestination(book, target)
      const visible = views.find((v) => v.page === to.page)
      // A reference to the current equation or heading is rarely useful.
      if (visible && contains(visible, to.x ?? visible.x, to.y)) continue
      // Prefer explicit links and mentions near the middle of the reading
      // area. Group close scores to keep neighbouring links in reading order.
      const distance = Math.abs((y - view.y) / view.h - 0.45)
      const score = (visual(to) ? 10 : 0) + (guessed ? 0 : 1) - Math.floor(distance * 8)
      const key = referenceKey(to)
      const previous = found.get(key)
      if (!previous || previous.score < score) found.set(key, { to, from: view.page, rect, score })
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score)
}
