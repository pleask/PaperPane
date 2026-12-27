import { clamp, joinText, normal, type Jump, type Place, type Row, type Sheet } from './core.ts'

const symbol = /^(\d{1,3}|[*∗†‡§¶‖⁎]+)$/
const beginning = /^(\d{1,3}|[*∗†‡§¶‖⁎]+)(?=[.)\s\p{L}“"'(])/u
const mark = (text: string) => normal(text).replace(/[⁎∗]/g, '*')
const end = (r: Row) => r.y + r.h
const right = (r: Row) => r.x + r.w
type Start = { first: Row; line: Row; number: string }

// Some PDFs link "4" to Hfootnote.1, or have no destination coordinates
// at all. The printed superscript is a better identifier than the PDF key.
function linkedMark({ rect }: Jump, { rows }: Sheet) {
  for (const row of rows) {
    const x = row.x + row.w / 2
    const y = row.y + row.h / 2
    if (
      x < rect.x - 0.002 ||
      x > rect.x + rect.w + 0.002 ||
      y < rect.y - 0.002 ||
      y > rect.y + rect.h + 0.002
    )
      continue
    const number = mark(row.text)
    if (symbol.test(number)) return number
  }
  // An affiliation and star may share a single run.
  const tail = rows.find(
    (r) =>
      Math.abs(right(r) - rect.x - rect.w) < 0.009 &&
      Math.abs(r.y - rect.y) < 0.005 &&
      /[†‡*∗]$/.test(r.text.trim()),
  )
  return tail && mark(tail.text.trim().slice(-1))
}

function starts(sheet: Sheet) {
  const rows = sheet.rows.filter((r) => r.y > 0.42 && r.y < 0.985)
  const candidates: Start[] = []
  for (const first of rows) {
    const text = mark(first.text)
    const merged = beginning.exec(text)
    if (merged && first.w > 0.025) {
      candidates.push({ first, line: first, number: merged[1] })
      continue
    }
    if (!symbol.test(text) || first.w > 0.036) continue
    // A raised marker and the text next to it often occupy separate PDF runs.
    const line = rows.find(
      (r) =>
        r !== first &&
        r.x >= right(first) - 0.003 &&
        r.x <= right(first) + 0.018 &&
        r.y < end(first) &&
        r.y >= first.y - 0.003 &&
        r.h >= first.h &&
        r.w > 0.012,
    )
    if (line) candidates.push({ first, line, number: text })
  }
  return candidates
}

function matchStart(sheet: Sheet, all: Start[], to: Place, printed?: string) {
  const wanted = printed || to.key?.match(/(\d+)$/)?.[1]
  if (!to.y) {
    const found = all.filter(
      (c) => c.number === wanted && c.first.y > 0.55 && c.line.h * sheet.height <= 11,
    )
    // A high superscript in the text can be the link itself. Prefer
    // raised markers at the start of a lower line with no text to its left.
    const leading = found.filter(
      ({ first, line }) =>
        first !== line &&
        first.h < line.h &&
        !sheet.rows.some(
          (r) =>
            r !== first &&
            r.x < first.x &&
            right(r) > first.x - 0.035 &&
            Math.abs(r.y - line.y) < line.h * 0.5,
        ),
    )
    return leading.length === 1 ? leading[0] : found.length === 1 ? found[0] : undefined
  }
  let best: Start | undefined,
    score = Infinity
  for (const c of all) {
    const dy = (c.first.y - to.y) * sheet.height
    const dx = to.x === undefined ? 0 : Math.abs(c.first.x - to.x) * sheet.width
    if (Math.abs(dy) > 18 || dx > 22) continue
    // Some documents put the link at the baseline or even one line below
    // the note. Prefer a matching printed mark over an adjacent anchor.
    const distance = Math.abs(dy - 1.5) + dx * 0.25 + (c.number === wanted ? 0 : printed ? 20 : 5)
    if (distance < score) {
      best = c
      score = distance
    }
  }
  return best
}

function measure(sheet: Sheet, start: Start, all: Start[]) {
  const { first, line } = start
  const rows = sheet.rows
  // In a two-column article a neighbouring column can contain both body
  // text and a separate footnote at almost exactly the same height.
  const onRight = first.x > 0.48
  const paired =
    onRight ||
    (right(line) <= 0.515 &&
      rows.some((r) => r.y > first.y - 0.12 && r.x > 0.48 && r.x < 0.63 && r.w > 0.15))
  const sameColumn = (r: Row) => !paired || (onRight ? r.x + r.w / 2 > 0.5 : r.x + r.w / 2 <= 0.5)
  const next = Math.min(
    1,
    ...all
      .filter(
        (c) =>
          c.first.y > first.y + line.h * 0.64 &&
          Math.abs(c.first.x - first.x) < 0.027 &&
          sameColumn(c.first),
      )
      .map((c) => c.first.y),
  )
  const selected = [first]
  if (line !== first) selected.push(line)
  let bottom = end(line)
  let boundary = next
  const sorted = rows
    .filter(
      (r) =>
        r !== first &&
        r !== line &&
        r.y >= first.y - 0.0015 &&
        r.y < next - 0.0005 &&
        end(r) <= next + line.h * 0.32 &&
        sameColumn(r),
    )
    .sort((a, b) => a.y - b.y || a.x - b.x)
  for (const r of sorted) {
    if (
      r.y > bottom + line.h * 0.78 ||
      (r.h > line.h * 1.25 && r.y >= bottom) ||
      (r.y >= bottom && r.x > 0.45 && r.x < 0.55 && /^\d+$/.test(r.text))
    ) {
      boundary = r.y
      break
    }
    selected.push(r)
    bottom = Math.max(end(r), bottom)
  }
  // Leave a little breathing room without borrowing ink from the next note.
  const x = clamp(Math.min(...selected.map((r) => r.x)) - 4 / sheet.width)
  const previous = Math.max(
    0,
    ...rows
      .filter((r) => sameColumn(r) && r.y < first.y - line.h * 0.65 && end(r) <= first.y + 0.0006)
      .map(end),
  )
  const y = clamp(
    Math.min(first.y, Math.max(first.y - 1.6 / sheet.height, previous + 0.27 / sheet.height)),
  )
  const w = clamp(Math.max(...selected.map(right)) + 4 / sheet.width) - x
  const h = clamp(Math.min(bottom + 1.8 / sheet.height, boundary - 0.25 / sheet.height)) - y
  return { rect: { x, y, w, h }, text: joinText(selected.slice(first === line ? 0 : 1)) }
}

// A hyphen at the bottom of a column can split a note across pages.
// Only keep the continuation if the next column has an unnumbered block
// of the same small type at its foot, separate from the body above it.
function continuation(sheets: Sheet[], page: number, first: Start, text: string) {
  if (!/\p{L}[-‐]$/u.test(text) || first.first.y < 0.78) return
  const next = sheets[page + 1]
  if (!next?.indexed) return
  const size = first.line.h * sheets[page].height
  const rows = next.rows
    .filter((r) => r.y > 0.72 && r.x < 0.48 && r.h * next.height <= size + 0.5)
    .sort((a, b) => a.y - b.y)
  const line = rows.find(
    (r) =>
      r.y > 0.8 &&
      r.x < 0.3 &&
      r.w > 0.12 &&
      /^\p{Ll}/u.test(r.text) &&
      Math.abs(r.h * next.height - size) < 0.45 &&
      !next.rows.some((a) => a !== r && a.x < 0.48 && end(a) > r.y - r.h * 0.6 && a.y <= r.y),
  )
  if (!line) return
  const part = measure(next, { first: line, line, number: '' }, starts(next))
  return { page: page + 1, ...part }
}

// Resolve links once the two relevant pages are indexed. The preview, pinned
// clip and evidence reader all consume the same page-normalised rectangle.
export function locateFootnotes(sheets: Sheet[], sources = sheets) {
  const cache = new Map<Sheet, Start[]>()
  for (const origin of sources)
    for (const link of origin.links) {
      const to = link.to
      if (!to || (to.kind !== 'footnote' && to.kind !== 'page')) continue
      if (to.regions && !/[-‐]$/u.test(to.detail || '')) continue
      const named = to.kind === 'footnote'
      if (!named && (to.key || to.y < 0.55 || link.rect.w > 0.035 || link.rect.h > 0.032)) continue
      const page = !to.y && named ? sheets.indexOf(origin) : to.page
      const sheet = sheets[page]
      if (!sheet?.indexed) continue
      const printed = linkedMark(link, origin)
      if (!named && !printed) continue
      const all = cache.get(sheet) ?? starts(sheet)
      cache.set(sheet, all)
      const found = matchStart(sheet, all, to, printed)
      if (
        !found ||
        (!named &&
          (found.number !== printed ||
            found.line === found.first ||
            found.first.h >= found.line.h ||
            Math.abs(found.first.y - to.y) > 0.01))
      )
        continue
      const { rect, text } = measure(sheet, found, all)
      if (!(rect.h > 0 && rect.w > 0)) continue
      to.kind = 'footnote'
      to.label = 'Footnote ' + found.number
      to.detail = text
      to.page = page
      to.x = found.first.x
      to.y = found.first.y
      to.regions = [{ page, rect }]
      const extra = continuation(sheets, page, found, text)
      if (extra) {
        to.regions.push({ page: extra.page, rect: extra.rect })
        to.detail = text.slice(0, -1) + extra.text
      }
    }
}
