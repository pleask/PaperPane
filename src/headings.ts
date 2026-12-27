import { normal, type Place, type Row } from './core.ts'
import type { SectionSlice } from './sections.ts'

// PDFs with no bookmarks often preserve the number and title as separate
// text runs. Work inside the same reading-order columns used by SectionView.
const numbered =
  /^(?:(chapter|section|appendix)\s+)?([1-9]\d?|[A-Z])((?:\.\d{1,2}){0,3})[.:]?(?:\s+(.+))?$/u
const proseHeading =
  /^(?:introduction|related work|background|materials and methods|methods?|methodology|experiments|results(?: and discussion)?|discussion|conclusions?|summary)[.:]?$/i
const standalone =
  /^(?:abstract|references?(?: cited)?|bibliography|works cited|literature cited|acknowledg(?:e)?ments?|ethics(?: statement)?|(?:broader |societal )?impact(?: statement)?|reproducibility statement|(?:author )?contributions|guide to the appendices|appendix|appendices|limitations|supplementary (?:material|information))[.:]?$/i
const backMatter =
  /^(?:references?|bibliography|works cited|literature cited|appendix|appendices|supplementary)/i
const end = (r: Row) => r.y + r.h
const quantile = (values: number[], p: number) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * p)]

type Candidate = { place: Place; code: string; prominent: boolean; explicit: boolean }

function candidates(parts: SectionSlice[]) {
  const result: Candidate[] = []
  const prose = (r: Row) => r.w >= 0.13 && r.text.length >= 18 && /\p{L}{3}/u.test(r.text)
  const height =
    quantile(
      parts.flatMap((part) => part.rows.filter(prose).map((r) => r.h)),
      0.5,
    ) || 0.012
  for (const { page, rows, rect } of parts) {
    const body = rows.filter(prose)
    const margin =
      quantile(
        body.map((r) => r.x),
        0.1,
      ) ??
      quantile(
        rows.map((r) => r.x),
        0.1,
      ) ??
      rect.x
    const size =
      body.length >= 6
        ? quantile(
            body.map((r) => r.h),
            0.5,
          )
        : height
    for (const [i, r] of rows.entries()) {
      const prev = rows[i - 1]
      const prominent = r.h >= size * 1.045
      const unnumbered =
        standalone.test(r.text) ||
        (prominent &&
          proseHeading.test(r.text) &&
          (!prev || r.y - end(prev) > 0.45 * size) &&
          (Math.abs(r.x - margin) < 0.025 || Math.abs(r.x + r.w / 2 - (rect.x + rect.w / 2)) < 0.03))
      if (r.y > 0.962 || r.y < 0.024 || r.h < (unnumbered ? 0.75 : 0.94) * size || r.text.length > 140)
        continue
      if (
        !unnumbered &&
        (!/^(?:[A-Z1-9]|chapter|appendix|section)/.test(r.text) || Math.abs(r.x - margin) > 0.028)
      )
        continue
      // A heading should be separated from the preceding prose. The size
      // check also catches the first line of a new column.
      if (prev && r.y - end(prev) < size * (prominent ? 0.12 : 0.4) && !unnumbered) continue
      let j = i,
        text = normal(r.text)
      while (rows[j + 1] && Math.abs(rows[j + 1].y - r.y) < r.h * 0.25 && j - i < 10) {
        const t = rows[++j]
        if (t.x <= r.x) continue
        text += ' ' + normal(t.text)
      }
      if (unnumbered) {
        if (text !== normal(r.text) || (prev && !prominent && r.y - end(prev) < 0.25 * size)) continue
        const key = 'heading.' + text.toLowerCase().replace(/\W+/g, '-')
        result.push({
          place: { page, x: r.x, y: r.y, key, kind: 'section', label: text, depth: 0 },
          code: '',
          prominent,
          explicit: false,
        })
        continue
      }
      // Keep the prefix case-insensitive without making the appendix letter match prose.
      const match = numbered.exec(text.replace(/^(chapter|section|appendix)\b/i, (s) => s.toLowerCase()))
      if (!match) continue
      const [, prefix, root, sub, first = ''] = match
      const code = root + sub,
        depth = sub.split('.').length - 1
      let title = first
      if (!title && prefix !== 'appendix') continue
      if (
        title &&
        (!/^[“"‘'(]?\p{Lu}/u.test(title) ||
          !/\p{L}{2}/u.test(title) ||
          /\.\s*\.\s*\.|…|[=≤≥]/.test(title))
      )
        continue
      // A hanging second heading line often contains only the smaller
      // letters of a small-cap title. Preserve it, without absorbing prose.
      for (let n = 0; n < 2 && title; n++) {
        const next = rows[j + 1]
        if (
          !next ||
          next.text.length > 95 ||
          next.x - r.x <= 0.014 ||
          next.x - r.x >= 0.095 ||
          next.y - end(rows[j]) >= size * 0.38 ||
          next.y - rows[j].y <= size * 0.82
        )
          break
        const caps =
          title === title.toUpperCase() &&
          next.text === next.text.toUpperCase() &&
          next.h >= r.h * 0.72 &&
          next.h <= r.h
        if (!caps && Math.abs(next.h - r.h) >= size * 0.045) break
        if (!prominent && /[.,;:]$/.test(next.text)) break
        title += ' ' + normal(next.text)
        j++
      }
      // Reject contents rows, numbered lists, page headers and chart labels.
      const after = rows[j + 1]
      if (
        title.length > 140 ||
        /[,;]$/.test(title) ||
        (!prominent && /[.]$/.test(title)) ||
        (!prominent && after && after.y - end(rows[j]) < size * 0.27) ||
        (!prominent && !prefix && /\s+\d+$/.test(text))
      )
        continue
      const appendix = prefix === 'appendix' || (/^[A-Z]$/.test(root) && !depth)
      const kind = appendix ? 'appendix' : 'section'
      const key = (appendix ? 'appendix' : 'sub'.repeat(depth) + 'section') + '.' + code
      result.push({
        place: {
          page,
          x: r.x,
          y: r.y,
          key,
          kind,
          label: (appendix ? 'Appendix ' : 'Section ') + code,
          detail: title,
          depth,
        },
        code,
        prominent,
        explicit: !!prefix,
      })
    }
  }
  return result
}

export function printedHeadings(parts: SectionSlice[]): Place[] {
  const proposed = candidates(parts),
    found: Place[] = []
  const seen = new Set<string>()
  let last = 0,
    appendices = false,
    lastAppendix = 0
  for (const { place, code, prominent, explicit } of proposed) {
    if (seen.has(place.key!)) continue
    const head = code.split('.')[0]
    if (!code) {
      if (backMatter.test(place.label)) appendices = true
      if (last === 1 && !appendices && /^contributions[.:]?$/i.test(place.label)) place.depth = 1
    } else if (/^[A-Z]$/.test(head)) {
      const letter = head.charCodeAt(0) - 64
      // An isolated capital at the start of a paper title or sentence
      // (especially split small caps) is not an appendix identifier.
      if (!explicit && !appendices && (!prominent || !last || letter !== 1)) continue
      if (letter < lastAppendix || (letter > lastAppendix + 1 && !explicit)) continue
      lastAppendix = letter
      appendices = true
    } else {
      const n = Number(head)
      if (explicit && place.kind === 'appendix') {
        appendices = true
      } else if (appendices || n < last || (n > last + 1 && !prominent && !explicit)) continue
      last = n
    }
    seen.add(place.key!)
    found.push(place)
  }
  return found
}
