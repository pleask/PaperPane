import type { Paper } from './paper.ts'
import type { Place } from './core.ts'
import { clipBounds, clipContinuations } from './clips.ts'

// A region has explicit user-selected edges. Never infer another crop if its
// coordinates are missing or malformed, even on a page without a text layer.
export function regionParts(book: Paper, to: Place) {
  const parts = to.regions
  if (
    (to.kind !== 'region' && to.kind !== 'footnote') ||
    !Array.isArray(parts) ||
    parts[0]?.page !== to.page
  )
    return
  for (const part of parts) {
    if (!part?.rect) return
    const {
      page,
      rect: { x, y, w, h },
    } = part
    if (
      !Number.isInteger(page) ||
      !book.sheets[page] ||
      ![x, y, w, h].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0 ||
      x + w > 1.000001 ||
      y + h > 1.000001
    )
      return
  }
  return parts
}

async function objectParts(book: Paper, to: Place, signal: AbortSignal) {
  const first = await clipBounds(book, to)
  signal.throwIfAborted()
  return [{ page: to.page, rect: first }, ...(await clipContinuations(book, to, first))]
}

// Render only the printed object with its caption or the selected bands.
export async function visualEvidence(
  book: Paper,
  to: Place,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  signal.throwIfAborted()
  if (book.stopped || !['figure', 'table', 'equation', 'region', 'footnote'].includes(to.kind)) return
  const regions = regionParts(book, to)
  if ((to.kind === 'region' || to.kind === 'footnote') && !regions) return
  const canvas = document.createElement('canvas')
  try {
    const parts = regions ?? (await objectParts(book, to, signal))
    signal.throwIfAborted()
    if (book.stopped) return
    const pages = await Promise.all(
      parts.map(async ({ page, rect }) => {
        const source = await book.pdf.getPage(page + 1)
        const view = source.getViewport({ scale: 1 })
        return { source, rect, w: view.width * rect.w, h: view.height * rect.h }
      }),
    )
    const width = Math.max(...pages.map((p) => p.w)),
      height = pages.reduce((s, p) => s + p.h, 0) + 8 * (pages.length - 1)
    if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return
    const scale = Math.min(6, 1500 / Math.max(width, height))
    canvas.width = Math.min(1500, Math.ceil(width * scale))
    canvas.height = Math.min(1500, Math.ceil(height * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    let y = 0
    for (const { source, rect, w, h } of pages) {
      signal.throwIfAborted()
      if (book.stopped) return
      const viewport = source.getViewport({ scale })
      const x = (canvas.width - w * scale) / 2
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w * scale, h * scale)
      ctx.clip()
      const task = source.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform: [1, 0, 0, 1, x - rect.x * viewport.width, y - rect.y * viewport.height],
      })
      const cancel = () => task.cancel()
      signal.addEventListener('abort', cancel, { once: true })
      try {
        await task.promise
      } finally {
        signal.removeEventListener('abort', cancel)
        ctx.restore()
      }
      y += (h + 8) * scale
    }
    for (const quality of [0.9, 0.74]) {
      signal.throwIfAborted()
      const img = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality))
      if (!img || img.type !== 'image/jpeg') return
      if (img.size <= 1500000) {
        const bytes = new Uint8Array(await img.arrayBuffer())
        signal.throwIfAborted()
        if (!book.stopped) return bytes
        return
      }
    }
  } catch {
    signal.throwIfAborted()
    // Keep the text and the source link available when a figure cannot be rendered.
  } finally {
    canvas.width = canvas.height = 0
  }
}
