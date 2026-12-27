import { titleKey } from '../desktop/publications.mjs'
import type { Row } from './core.ts'

const key = (s: string) => titleKey(s.replace(/\u00ad/g, ''))

function prominentLines(rows: Row[]): string | undefined {
  // PDF extraction order can put line numbers and footers before the heading.
  const top = rows
    .filter(
      (r) =>
        r.y >= 0 &&
        r.y < 0.32 &&
        r.h > 0 &&
        /[\p{L}\d]/u.test(r.text) &&
        !((r.x < 0.08 || r.x > 0.9) && /^\d+$/.test(r.text)),
    )
    .sort((a, b) => a.y - b.y || a.x - b.x)
  const body = top.findIndex((r) =>
    /^(?:abstract|(?:1\.?\s+)?introduction)\s*(?:$|[:.\u2013\u2014-])/i.test(r.text),
  )
  const heading = body < 0 ? top : top.slice(0, body)
  if (!heading.length) return

  // Compare the entire prominent block, so a matching line of a longer
  // title (or a reference further down the page) cannot pass on its own.
  const height = heading.reduce((max, r) => Math.max(max, r.h), 0)
  const title: Row[] = []
  for (const row of heading) {
    if (row.h < 0.8 * height) continue
    const prev = title.at(-1)
    if (prev && row.y > prev.y + 1.65 * height) break
    // Some proceedings have an unusually large author line. A smaller
    // line with separate superscript affiliations is a byline, not a
    // continuation of the heading. Preserve subtitles without those marks.
    if (
      prev &&
      row.y > prev.y + 0.8 * height &&
      row.h < 0.9 * height &&
      heading.some(
        (other) =>
          other !== row &&
          Math.abs(other.y - row.y) < 0.35 * height &&
          other.h < row.h &&
          /^[\d,†‡∗* ]+$/.test(other.text),
      )
    )
      break
    title.push(row)
  }
  if (title[0].y > 0.25) return ''
  return title.map((r) => r.text).join('\n')
}

// A previously opened local PDF may have no title metadata. Keep a title
// index for the library only. Still verify the visible heading before reuse.
export function firstPageHeading(rows: Row[]) {
  const heading = prominentLines(rows)
    ?.replace(/[-‐\u00ad]\n/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (heading && heading.length <= 300 && key(heading).length >= 8 && /\p{L}/u.test(heading))
    return heading
}

export function confirmsTitle(expected: string, pdfTitle: string, rows: Row[]): boolean {
  const wanted = key(expected)
  if (wanted.length < 8 || !/\p{L}/u.test(wanted)) return false
  const text = prominentLines(rows)
  if (text === undefined) return key(pdfTitle) === wanted
  // PDFs can break a word at a line-end hyphen or after the first full-size
  // letter of a small-caps word ("R ELATIVE"). Only those gaps are optional.
  const parts = text.split(/[-‐\u00ad]\n|(?<=\b[A-Z]) +(?=[A-Z])/).map(key)
  const matches = (candidate: string) =>
    parts.reduce((a, b) => a + (candidate.startsWith(a + ' ') ? ' ' : '') + b) === candidate
  if (matches(wanted)) return true
  // Small caps can separate an acronym from a neighbouring word
  // ("V ISUAL BERT") or a plural suffix ("GELU S"). Only allow a
  // boundary where the citation has the corresponding change of case.
  const spaced = key(
    expected.replace(/(\p{Ll})(\p{Lu}{2,})/gu, '$1 $2').replace(/(\p{Lu}{2,})s\b/gu, '$1 s'),
  )
  return spaced !== wanted && matches(spaced)
}
