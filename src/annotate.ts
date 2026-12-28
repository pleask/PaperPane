import { clamp, type Rect } from './core.ts'
import { notePages, type Note } from './notes.ts'
import type { Paper } from './paper.ts'

type Point = [number, number]
type View = { width: number; height: number; convertToPdfPoint: (x: number, y: number) => number[] }
export type Annotation = {
  page: number
  text: string
  colour: number[]
  rect: number[]
  quads: number[]
  id: string
  author?: string
}
const colours = {
  Honey: [242, 195, 92],
  Lilac: [194, 164, 235],
  Sage: [145, 207, 170],
  Sky: [144, 199, 235],
  Rose: [242, 168, 179],
}
function corners(view: View, r: Rect): Point[] {
  const point = (x: number, y: number) =>
    view.convertToPdfPoint(x * view.width, y * view.height) as Point
  // PDF annotation quadrilaterals are ordered top left, top right,
  // bottom left, bottom right in the reader's view of the page.
  return [point(r.x, r.y), point(r.x + r.w, r.y), point(r.x, r.y + r.h), point(r.x + r.w, r.y + r.h)]
}
export function pageAnnotations(notes: Note[], view: View) {
  const marks: Annotation[] = []
  const occupied: number[] = []
  const side = Math.min(18, view.width * 0.042, view.height * 0.06)
  for (const n of notes) {
    if (n.deleted || n.origin?.unplaced) continue
    const { to } = n
    const boxes = to.boxes?.filter((b) => b.h > 0 && b.w > 0) || []
    const quads = boxes.flatMap((b) => corners(view, b))
    let points = quads
    if (!quads.length) {
      // Attach page, figure and section comments in the margin without
      // covering the chart or burning text into the original PDF.
      let y = clamp(to.y * view.height, 2, view.height - side - 2)
      while (occupied.some((old) => Math.abs(old - y) < side + 2) && y < view.height - 2 * side - 5)
        y += side + 3
      while (occupied.some((old) => Math.abs(old - y) < side + 2) && y > side + 4) y -= side + 3
      occupied.push(y)
      points = corners(view, {
        x:
          n.origin?.kind === 'zotero' && !n.origin.web && to.x !== undefined
            ? clamp(to.x, 0, 1 - side / view.width)
            : 0.028,
        y: y / view.height,
        w: side / view.width,
        h: side / view.height,
      })
    }
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1])
    const label = ['page', 'passage', 'region'].includes(to.kind) ? '' : to.label
    marks.push({
      page: to.page,
      id: n.origin ? n.id.split('/').at(-1)! : n.id,
      ...(n.origin?.author ? { author: n.origin.author } : {}),
      text: [label, n.text.trim()].filter(Boolean).join('\n\n') || n.quote || to.label,
      colour: (
        n.origin?.tint?.match(/[a-f0-9]{2}/gi)?.map((x) => parseInt(x, 16)) || colours[n.colour]
      ).map((v) => v / 255),
      rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      quads: quads.flat(),
    })
  }
  return marks
}

export async function documentAnnotations(book: Paper, notes: Note[]) {
  if (book.web) return []
  const byPage = new Map<number, Note[]>()
  for (const n of notes) {
    if (n.deleted || n.source !== book.id) continue
    for (const to of notePages(n.to)) {
      if (to.page < 0 || to.page >= book.pdf.numPages) continue
      const group = byPage.get(to.page) ?? []
      group.push(to === n.to ? n : { ...n, to })
      byPage.set(to.page, group)
    }
  }
  const marks: Annotation[] = []
  for (const [n, items] of byPage) {
    const page = await book.pdf.getPage(n + 1)
    marks.push(...pageAnnotations(items, page.getViewport({ scale: 1 })))
  }
  return marks
}

// Offload PDF parsing and serialisation. The renderer still has the original
// document open, so editing can continue while an export is being prepared.
export async function annotatedCopy(book: Paper, notes: Note[]) {
  const marks = await documentAnnotations(book, notes)
  if (!marks.length) throw Error('No notes on this PDF')
  const bytes = await book.pdf.getData()
  const worker = new Worker(new URL('./annotate.worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      worker.onerror = () => reject(Error('PDF export failed'))
      worker.onmessage = ({ data }) => {
        if (data instanceof Uint8Array) resolve(data)
        else reject(Error('PDF export failed'))
      }
      worker.postMessage({ bytes, marks }, [bytes.buffer])
    })
  } finally {
    worker.terminate()
  }
}
