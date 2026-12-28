import { clamp, type Rect } from './core.ts'
import type { WebDocument } from './webDocument.ts'

// A saved anchor measures a fraction of the characters in each paragraph.
// Rebuild the glyph positions on every reflow, leaving the stored anchor intact.
export function webSelection(article: HTMLElement, web: WebDocument, range: Range) {
  const boxes: Rect[] = []
  for (const node of article.querySelectorAll('[data-pp-row]')) {
    if (!range.intersectsNode(node)) continue
    const row = web.sheet.rows[Number(node.getAttribute('data-pp-row'))]
    if (!row.text) continue
    const prefix = document.createRange()
    prefix.selectNodeContents(node)
    function offset(edge: Node, index: number, fallback: number) {
      if (!node.contains(edge)) return fallback
      prefix.setEnd(edge, index)
      return prefix.toString().length
    }
    const a = offset(range.startContainer, range.startOffset, 0)
    const b = offset(range.endContainer, range.endOffset, row.text.length)
    if (b > a && row.text.slice(a, b).trim())
      boxes.push({ x: a / row.text.length, w: (b - a) / row.text.length, y: row.y, h: row.h })
    if (boxes.length === 80) break
  }
  return boxes
}

function fragments(el: Element, length: number, box: Rect) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  const start = Math.round(clamp(box.x) * length)
  const end = Math.round(clamp(box.x + box.w) * length)
  const rects: DOMRect[] = []
  let i = 0
  // Asking for a range across an inline link or bold word includes its
  // enclosing rectangle as well, doubling the highlight. Use text runs.
  while (i < end && walker.nextNode()) {
    const part = walker.currentNode as Text
    if (i + part.length > start && part.length) {
      range.setStart(part, Math.max(0, start - i))
      range.setEnd(part, Math.min(part.length, end - i))
      for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) rects.push(r)
    }
    i += part.length
  }
  return rects
}

export function webLayout(flow: HTMLElement, web: WebDocument) {
  const frame = flow.getBoundingClientRect()
  const entries = [...flow.querySelectorAll('[data-pp-row]')].map((node) => ({
    node,
    i: Number(node.getAttribute('data-pp-row')),
    top: node.getBoundingClientRect().top - frame.top,
  }))
  const byIndex = new Map(entries.map((row) => [row.i, row]))
  const count = web.sheet.rows.length
  const first = entries[0]?.i ?? 0
  const last = entries.at(-1)?.i ?? first
  // A table row can have several cells at the same offset. For the inverse
  // mapping use the first cell so that a resize does not skip the whole row.
  const offsets: { i: number; top: number }[] = []
  for (const entry of entries)
    if (!offsets.length || entry.top > offsets.at(-1)!.top) offsets.push(entry)
  offsets.push({ i: last + 1, top: frame.height })

  function map(value: number, key: 'i' | 'top', result: 'i' | 'top') {
    let low = 0,
      high = offsets.length - 1
    if (!high || value <= offsets[0][key]) return offsets[0][result]
    while (high - low > 1) {
      const mid = (low + high) >> 1
      if (offsets[mid][key] <= value) low = mid
      else high = mid
    }
    const from = offsets[low],
      to = offsets[high]
    const part = clamp((value - from[key]) / Math.max(0.01, to[key] - from[key]))
    return from[result] + part * (to[result] - from[result])
  }

  const at = (pixels: number) => map(pixels, 'top', 'i') / count
  function top(y: number) {
    if (y <= first / count) return 0
    const i = web.rowAt(y)
    const row = byIndex.get(i)
    if (row && Math.abs(y * count - i) < 1e-6) return row.top
    return map(y * count, 'i', 'top')
  }

  const scrollable = 'table,pre,math[display="block"]'
  function reveal(box: Rect) {
    const i = web.rowAt(box.y)
    const node = byIndex.get(i)?.node
    if (!node) return top(box.y)
    const target = fragments(node, web.sheet.rows[i].text.length, box)[0] ?? node.getBoundingClientRect()
    // A search result can be several columns outside a wide table. Pan
    // only that table, leaving the article and sidebar in their own frames.
    const viewport = node.closest(scrollable)
    if (viewport && viewport.scrollWidth > viewport.clientWidth) {
      const bounds = viewport.getBoundingClientRect()
      if (target.left < bounds.left || target.right > bounds.right)
        viewport.scrollLeft += target.left - bounds.left - Math.max(8, (bounds.width - target.width) / 2)
    }
    return target.top - flow.getBoundingClientRect().top
  }

  function project(box: Rect) {
    const i = web.rowAt(box.y)
    const node = byIndex.get(i)?.node
    if (!node) return []
    const view = flow.getBoundingClientRect()
    if (!view.width || !view.height) return []
    // New note without a selection records the reading position. In a
    // paragraph several screens long, preserve the offset into that paragraph.
    if (!box.w && !box.h && Math.abs(box.y * count - i) > 1e-6)
      return [{ x: 0, w: 0, y: top(box.y) / view.height, h: 0 }]
    const pieces = fragments(node, web.sheet.rows[i].text.length, box)
    if (!pieces.length) pieces.push(node.getBoundingClientRect())
    const container = node.closest(scrollable)?.getBoundingClientRect()
    const left = container ? Math.max(view.left, container.left) : view.left
    const right = container ? Math.min(view.right, container.right) : view.right
    return pieces.map((r) => ({
      x: (clamp(r.left, left, right) - view.left) / view.width,
      w: Math.max(0, Math.min(right, r.right) - Math.max(left, r.left)) / view.width,
      y: (r.top - view.top) / view.height,
      h: r.height / view.height,
    }))
  }
  return { at, top, project, reveal, height: frame.height }
}
