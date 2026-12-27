import type { Paper } from './paper.ts'
import type { Place, Rect } from './core.ts'
import { pictures } from './paperColours.ts'
import {
  clipGeometry,
  figureAnchors,
  figureArt,
  printedLabel,
  repeatedHeader,
  continuedTable,
  type Ink,
} from './clipGeometry.ts'

// A page can contain several targets, and the same target can be open in multiple panes.
// Share in-flight renders and retain only a few one-byte-per-pixel masks per document.
const masks = new WeakMap<Paper, Map<number, Promise<Ink | undefined>>>()

// Some PDFs explicitly paint the paper colour. A white-only threshold
// treats every pixel in a cream page as ink and turns one figure into a
// full-page clip. Prefer a consistent margin colour when one is available.
export function inkMask(data: Uint8ClampedArray, width: number, height: number): Ink {
  const samples = new Map<number, number>()
  for (let i = 1; i <= 32; i++) {
    const u = i / 33
    for (const [x, y] of [
      [0.02, u],
      [0.98, u],
      [u, 0.02],
      [u, 0.98],
    ]) {
      const offset = (Math.floor(y * height) * width + Math.floor(x * width)) * 4
      const rgb = data[offset] * 65536 + data[offset + 1] * 256 + data[offset + 2]
      samples.set(rgb, 1 + (samples.get(rgb) ?? 0))
    }
  }
  const colour = [...samples].find(([, count]) => count >= 80)?.[0] ?? 0xffffff
  const r = colour >> 16,
    g = (colour >> 8) & 255,
    b = colour & 255
  const ink = new Uint8Array(width * height)
  for (let i = 0; i < ink.length; i++) {
    const j = 4 * i
    if (Math.abs(data[j] - r) > 10 || Math.abs(data[j + 1] - g) > 10 || Math.abs(data[j + 2] - b) > 10)
      ink[i] = 1
  }
  return { width, height, ink }
}

async function renderInk(book: Paper, page: number): Promise<Ink> {
  const pdfPage = await book.pdf.getPage(page + 1)
  const size = pdfPage.getViewport({ scale: 1 })
  const viewport = pdfPage.getViewport({ scale: 1100 / Math.max(size.width, size.height) })
  const canvas = document.createElement('canvas')
  const width = (canvas.width = Math.ceil(viewport.width))
  const height = (canvas.height = Math.ceil(viewport.height))
  try {
    await pdfPage.render({ canvas, viewport, recordImages: true }).promise
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    return inkMask(data, width, height)
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function clipLabel(book: Paper, to: Place): { label: string; detail?: string } | undefined {
  return printedLabel(book.sheets[to.page]?.rows ?? [], to)
}

function pageMask(book: Paper, page: number) {
  let cache = masks.get(book)
  if (!cache) masks.set(book, (cache = new Map()))
  let pending = cache.get(page)
  if (!pending) {
    pending = renderInk(book, page).catch(() => undefined)
    cache.set(page, pending)
    if (cache.size > 4) cache.delete(cache.keys().next().value!)
  }
  return pending
}

export async function clipBounds(book: Paper, to: Place): Promise<Rect> {
  const ink = await pageMask(book, to.page)
  // Page text may have arrived during the render.
  return clipGeometry(book.sheets[to.page]?.rows ?? [], to, ink)
}

export async function clipContinuations(
  book: Paper,
  to: Place,
  first: Rect,
): Promise<Array<{ page: number; rect: Rect }>> {
  const parts: Array<{ page: number; rect: Rect }> = []
  if (to.kind !== 'table') return parts
  let previous = first
  for (
    let page = to.page + 1;
    !book.stopped && previous.y + previous.h > 0.84 && page < book.sheets.length;
    page++
  ) {
    const rows = book.sheets[page].rows
    const repeated = repeatedHeader(book.sheets[to.page].rows, first, rows)
    if (!repeated) break
    const rect = continuedTable(rows, repeated, first, await pageMask(book, page))
    if (!rect) break
    parts.push({ page, rect })
    previous = rect
  }
  return parts
}

// Reuse the PDF renderer’s image bounds. Only a cropped view opening
// first, or a page with a possible vector figure, needs an analysis pass.
const protectedAreas = new WeakMap<Paper, Map<number, Promise<Rect[]>>>()
async function findArt(book: Paper, n: number): Promise<Rect[]> {
  const pdf = await book.pdf.getPage(n + 1)
  const rows = book.sheets[n]?.rows ?? []
  const anchors = figureAnchors(rows, n)
  const ink = anchors.length || !pdf.imageCoordinates ? await pageMask(book, n) : undefined
  if (book.stopped) return []
  const boxes = pictures(pdf.imageCoordinates)
  for (const anchor of anchors) {
    const area = figureArt(rows, anchor, ink)
    if (area) boxes.push(area)
  }
  return boxes
}
export function artwork(book: Paper, n: number) {
  if (!book.sheets[n]?.indexed) return findArt(book, n)
  let cache = protectedAreas.get(book)
  if (!cache) protectedAreas.set(book, (cache = new Map()))
  let areas = cache.get(n)
  if (!areas) {
    areas = findArt(book, n)
    cache.set(n, areas)
    areas.catch(() => cache.delete(n))
  }
  return areas
}
