import { clamp, type Rect, type Row } from './core.ts'

export type PassageLine = { row: Row; start: number; end: number }

// Keep case, punctuation, superscripts and mathematical symbols significant.
// Only expand common typographic ligatures, not every compatibility character.
export function passageText(input: string): string {
  return input
    .normalize('NFC')
    .replace(/[ﬀ-ﬆ]/g, (glyph) => glyph.normalize('NFKC'))
    .replace(/\u00ad[ \t]*\r?\n[ \t]*/g, '')
    .replace(/\u00ad/g, '')
    .replace(/(\p{L})[-‐][ \t]*\r?\n[ \t]*(?=\p{Ll})/gu, '$1')
    .replace(/[\s\u0000-\u001f]+/g, ' ')
    .trim()
}

// Positions are offsets into the returned string, with end exclusive. Keep
// the original PDF boxes even when a line break splits a hyphenated word.
export function indexPassageRows(rows: Row[]) {
  const parts: string[] = []
  const lines: PassageLine[] = []
  let length = 0
  for (const row of rows) {
    const text = passageText(row.text)
    if (!text) continue
    const previous = lines.at(-1)
    if (previous) {
      const last = parts.at(-1)!
      if (/\p{L}[-‐]$/u.test(last) && /^\p{Ll}/u.test(text)) {
        parts[parts.length - 1] = last.slice(0, -1)
        previous.end--
        length--
      } else if (!/\u00ad\s*$/.test(previous.row.text)) {
        parts.push(' ')
        length++
      }
    }
    parts.push(text)
    lines.push({ row, start: length, end: length + text.length })
    length += text.length
  }
  return { text: parts.join(''), lines }
}

// The page index knows line boxes, not glyph widths. This first projection
// also works for pages that have no rendered text layer yet.
export function passageBoxes(lines: PassageLine[], start: number, end: number): Rect[] {
  const boxes: Rect[] = []
  if (!(start >= 0 && end > start)) return boxes
  for (const line of lines) {
    if (line.start >= end) break
    if (line.end <= start || line.start === line.end) continue
    const { x, y, w, h } = line.row
    const fraction = (offset: number) => clamp((offset - line.start) / (line.end - line.start))
    const left = fraction(start)
    boxes.push({ x: x + left * w, y, w: (fraction(end) - left) * w, h })
  }
  return boxes
}

// Refine the indexed line boxes once PDF.js has laid out the actual glyphs.
// The layer can split a line at every word, with the spaces represented by
// gaps between spans. Ignore spacing here only to locate glyph boundaries
// for an already verified quote, never to decide whether the text matches.
export function measuredPassage(
  layer: HTMLElement,
  quote: string,
  projected: Rect[],
): Rect[] | undefined {
  const needle = passageText(quote).replace(/\s/g, '')
  if (!needle || !projected.length) return
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  const runs: { node: Text; start: number; end: number }[] = []
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    const start = text.length
    text += node.data.replace(/\s/g, '')
    if (text.length > start) runs.push({ node, start, end: text.length })
  }
  const start = text.indexOf(needle)
  if (start < 0 || text.lastIndexOf(needle) !== start) return
  const end = start + needle.length
  const frame = layer.getBoundingClientRect()
  if (!frame.width || !frame.height) return
  const range = document.createRange()
  const boxes: Rect[] = []
  for (const run of runs) {
    if (run.start >= end) break
    if (run.end <= start) continue
    // Measure text nodes separately. A range spanning multiple inline
    // elements also returns their parent boxes, doubling the highlight.
    const offsets = Array.from(run.node.data.matchAll(/\S/g), (m) => m.index)
    range.setStart(run.node, offsets[Math.max(0, start - run.start)])
    range.setEnd(run.node, offsets[Math.min(run.end, end) - run.start - 1] + 1)
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue
      const y = (rect.top - frame.top) / frame.height
      const h = rect.height / frame.height
      if (!projected.some((line) => line.y < y + h && y < line.y + line.h)) return
      boxes.push({ x: (rect.left - frame.left) / frame.width, y, w: rect.width / frame.width, h })
    }
  }
  return boxes.length ? boxes : undefined
}
