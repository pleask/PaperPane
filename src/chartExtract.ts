import type { PDFPageProxy } from 'pdfjs-dist'
import type { Rect, Row } from './core.ts'
import {
  blank,
  inferHeader,
  manual,
  maxColumns,
  maxLength,
  maxRows,
  printed,
  quantity,
  type Cell,
  type Grid,
} from './chartData.ts'

type PdfObject = 'table' | 'figure' | 'region'
const right = (r: Rect) => r.x + r.w
const centre = (r: Rect) => r.x + r.w / 2
const mid = (r: Rect) => r.y + r.h / 2
const caption = /^(?:fig(?:ure)?\.?|table)\s*[A-Z]?\d+[\s.:)]/i
const tooLarge =
  'Choose a smaller area. Review supports up to 120 rows, 16 columns and 500 characters per cell.'

// Work in points, not fractions of the page, so font metrics and gaps use
// the same scale. Joining two adjacent numbers can change the result.
function groupLines(words: Row[]) {
  const groups: Row[][] = []
  for (const word of [...words].sort((a, b) => mid(a) - mid(b) || a.x - b.x)) {
    const top = groups.at(-1)?.[0]
    if (!top || mid(word) - mid(top) > 0.54 * Math.max(word.h, top.h)) groups.push([word])
    else groups.at(-1)!.push(word)
  }
  return groups.map((line) => {
    const cells: Row[] = []
    for (const word of line.sort((a, b) => a.x - b.x)) {
      const prev = cells.at(-1)
      const gap = prev ? word.x - right(prev) : Infinity
      if (!prev || gap > Math.max(word.h, prev.h) * 0.66) {
        cells.push({ ...word })
        continue
      }
      const separate = gap > 0.1 * word.h || (/\d$/.test(prev.text) && /^\d/.test(word.text))
      prev.text += (separate ? ' ' : '') + word.text
      prev.w = Math.max(prev.w, right(word) - prev.x)
      const bottom = Math.max(prev.y + prev.h, word.y + word.h)
      prev.y = Math.min(prev.y, word.y)
      prev.h = bottom - prev.y
    }
    return cells
  })
}

// Align left-, right- and centre-justified cells with their printed columns.
// Never close a gap in an incomplete row. A collision requires manual review.
function table(lines: Row[][]) {
  if (lines.length < 2) return
  const model = lines.reduce((a, b) => (a.length >= b.length ? a : b))
  if (model.length < 2 || model.length > maxColumns) return
  const rows: (Row | undefined)[][] = []
  for (const line of lines) {
    const cells: (Row | undefined)[] = Array(model.length).fill(undefined)
    for (const word of line) {
      const byDistance = model
        .map((ref, i) => ({
          i,
          d: Math.min(
            Math.abs(ref.x - word.x),
            Math.abs(right(ref) - right(word)),
            Math.abs(centre(ref) - centre(word)),
          ),
        }))
        .sort((a, b) => a.d - b.d)
      const { i, d } = byDistance[0]
      if (cells[i] || d > Math.max(word.h, model[i].h) * 0.85 || byDistance[1].d - d < 0.18 * word.h)
        return
      if (model.some((other, j) => i !== j && word.x < centre(other) && right(word) > centre(other)))
        return
      cells[i] = word
    }
    rows.push(cells)
  }
  return rows
}

function categories(c: Row) {
  return c.text.length < 90 && /\p{L}/u.test(c.text) && !quantity(c.text)
}

// Read printed data labels only. Ticks normally sit in one numeric row or
// outside the band of category centres. Two series on the same bar are ambiguous.
function barLabels(lines: Row[][]) {
  const pairs = lines.filter(
    (line) => line.length === 2 && categories(line[0]) && quantity(line[1].text),
  )
  if (
    pairs.length >= 2 &&
    pairs.every(
      ([a]) => Math.min(Math.abs(a.x - pairs[0][0].x), Math.abs(right(a) - right(pairs[0][0]))) <= a.h,
    )
  ) {
    if (new Set(pairs.map(([category]) => category.text)).size !== pairs.length) return
    const first = lines.indexOf(pairs[0])
    const last = lines.indexOf(pairs.at(-1)!)
    if (last - first + 1 !== pairs.length) return
    if (lines.some((l) => !pairs.includes(l) && l.length >= 2 && l.some(categories))) return
    // A standalone label beside the other categories may be an unlabelled
    // bar. Keep an all-caps plot title, but don't silently drop a category.
    if (
      [lines[first - 1], lines[last + 1]].some((line) => {
        if (line?.length !== 1 || !categories(line[0])) return false
        const { x, h, text } = line[0]
        return Math.abs(x - pairs[0][0].x) < h && !(text === text.toUpperCase() && text.includes(' '))
      })
    )
      return
    return pairs
  }
  const numbers = lines.flat().filter((c) => quantity(c.text))
  const labels = lines.filter((line) => line.length >= 2 && line.every(categories))
  if (labels.length !== 1 || new Set(labels[0].map((l) => l.text)).size !== labels[0].length) return
  const found: Row[][] = []
  for (const label of labels[0]) {
    const matches = numbers.filter(
      (n) => n.y < label.y && Math.abs(centre(n) - centre(label)) <= Math.max(n.h, label.h),
    )
    if (matches.length !== 1 || found.some((pair) => pair[1] === matches[0])) return
    found.push([label, matches[0]])
  }
  // An entire horizontal row of numbers could just be a scale.
  if (found.every(([, value]) => Math.abs(mid(value) - mid(found[0][1])) < value.h * 0.55)) return
  return found
}

export function extractGrid(items: Row[], area: Rect, kind: PdfObject): Grid {
  const words = items.filter(
    (w) =>
      w.text.trim() &&
      centre(w) >= area.x &&
      centre(w) < right(area) &&
      mid(w) >= area.y &&
      mid(w) < area.y + area.h,
  )
  if (!words.length)
    return manual('No selectable text here. Type the printed values or paste cells from a spreadsheet.')
  if (words.length > 3000 || words.some((w) => w.text.length > maxLength)) return manual(tooLarge)
  if (words.some((w) => w.x < area.x - 1 || right(w) > right(area) + 1))
    return manual(
      'Part of the text lies outside this selection. Select the full width or enter values below.',
    )
  const lines = groupLines(words)
  const figure =
    kind === 'figure' ||
    (kind === 'region' && lines.some((row) => /^fig/i.test(row[0].text) && caption.test(row[0].text)))
  const data = lines.filter((row) => !caption.test(row[0].text))
  const cell = (r?: Row): Cell =>
    r
      ? printed(r.text, {
          x: (r.x - area.x) / area.w,
          y: (r.y - area.y) / area.h,
          w: r.w / area.w,
          h: r.h / area.h,
        })
      : blank()
  // A margin crop can omit the caption and Y ticks. Vertical bars then
  // resemble a very sparse table with its text labels in the last row.
  const possibleBars = kind === 'region' && data.at(-1)?.every(categories)
  const vertical = possibleBars && barLabels(data)
  // A single row and column of numbers can be the two axes of an
  // unlabelled plot. Require repeated columns for an unclassified selection.
  const repeated = kind === 'table' || data.filter((row) => row.length > 1).length >= 2
  const grid = !figure && !vertical && repeated && table(data)
  if (grid) {
    const rows = grid.map((line) => line.map(cell))
    if (rows.length > maxRows || rows.some((r) => r.some((c) => c.text.length > maxLength)))
      return manual(tooLarge)
    return { source: 'table', header: inferHeader(rows[0]), rows }
  }
  const pairs = vertical || (kind !== 'table' && barLabels(data))
  if (pairs) {
    if (pairs.length >= maxRows || pairs.some((r) => r.some((c) => c.text.length > maxLength)))
      return manual(tooLarge)
    return {
      source: 'labels',
      header: true,
      rows: [[blank('Category'), blank('Value')], ...pairs.map((r) => r.map(cell))],
    }
  }
  return manual(
    figure
      ? 'No unambiguous printed bar values. PaperPane does not estimate numbers from images. Enter values or paste cells below.'
      : 'Couldn’t separate the columns reliably. Enter values or paste cells below.',
  )
}

// Preserve the PDF runs before makeRows joins neighbouring columns and
// before excerpt normalisation can flatten a superscript such as 10³ to 103.
export async function readPdfData(page: PDFPageProxy, crop: Rect, kind: PdfObject) {
  const view = page.getViewport({ scale: 1 })
  const area = {
    x: crop.x * view.width,
    y: crop.y * view.height,
    w: crop.w * view.width,
    h: crop.h * view.height,
  }
  const { items } = await page.getTextContent({ disableNormalization: true })
  const words: Row[] = []
  for (const item of items) {
    if (!('str' in item) || !item.str.trim()) continue
    const [a, b, c, d, e, f] = item.transform
    const h = Math.hypot(c, d) || item.height || 10
    const [x, y] = view.convertToViewportPoint(e, f)
    const [x2, y2] = view.convertToViewportPoint(e + a, f + b)
    if (x2 <= x || Math.abs(y2 - y) > 0.1 * h || item.dir === 'ttb') continue
    words.push({ text: item.str.trim(), x, y: y - 0.82 * h, w: item.width * view.scale, h })
  }
  return extractGrid(words, area, kind)
}

// Snapshot markup has already been sanitised. Keep only the cell text, and
// make superscripts and subscripts explicit rather than flattening them.
export function webText(parent: Node): string {
  return Array.from(parent.childNodes, (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
    const text = webText(node)
    const align = node instanceof HTMLElement ? node.style.verticalAlign : ''
    if (node.nodeName === 'SUP' || align === 'super') return '^(' + text + ')'
    if (node.nodeName === 'SUB' || align === 'sub') return '_(' + text + ')'
    return /^(BR|P|DIV|LI|PRE|HR)$/.test(node.nodeName) ? ' ' + text + ' ' : text
  }).join('')
}

export function readWebData(source: HTMLTableElement): Grid {
  if (source.rows.length > maxRows) return manual(tooLarge)
  const rows: Cell[][] = []
  for (const row of source.rows) {
    if (row.cells.length > maxColumns) return manual(tooLarge)
    const cells: Cell[] = []
    for (const cell of row.cells) {
      if (cell.colSpan !== 1 || cell.rowSpan !== 1 || cell.querySelector('table,img,math,s,del'))
        return manual('This table contains merged or complex cells. Enter or paste a simple selection.')
      const text = webText(cell).trim().replace(/\s+/g, ' ')
      if (text.length > maxLength) return manual(tooLarge)
      cells.push(printed(text))
    }
    if ((rows.length && cells.length !== rows[0].length) || cells.length < 2)
      return manual('The rows have different numbers of cells. Enter or paste a rectangular table.')
    rows.push(cells)
  }
  if (rows.length < 2) return manual('Enter or paste at least two rows.')
  return { source: 'table', rows, header: !!source.tHead?.rows.length || inferHeader(rows[0]) }
}
