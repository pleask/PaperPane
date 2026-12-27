import { useSyncExternalStore } from 'react'
import { type Rect } from './core.ts'
import type { Paper } from './paper.ts'
import { artwork } from './clips.ts'
import { recolour, isDarkPage } from './paperColours.ts'
import { save, stored } from './platform.ts'

// Match macOS on every window, including changes made while a PDF is open.
// Original colours are useful for unusual layouts and scanned illustrations.
const media = window.matchMedia('(prefers-color-scheme: dark)')
let original = stored('original-paper', false)
function notify() {
  document.documentElement.toggleAttribute('data-dark-paper', media.matches && !original)
  for (const fn of listeners) fn()
}
const listeners = new Set<() => void>()
media.addEventListener('change', notify)
notify()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const useDarkPaper = () => useSyncExternalStore(subscribe, () => media.matches && !original)
export const useSystemDark = () => useSyncExternalStore(subscribe, () => media.matches)
export function toggleOriginal() {
  original = !original
  save('original-paper', original)
  notify()
}

// Change display canvases only. The PDF, original page masks, exported
// snippets and images used as evidence are independent of appearance.
export async function displayPaper(
  canvas: HTMLCanvasElement,
  book: Paper,
  n: number,
  cut: Rect,
  active: () => boolean,
) {
  // Leave the printed PDF usable if an unusual graphic cannot be analysed.
  const keep = await artwork(book, n).catch(() => undefined)
  if (!keep) return
  if (!active() || book.stopped) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  if (!isDarkPage(image.data, canvas.width, canvas.height)) {
    recolour(image.data, canvas.width, canvas.height, keep, cut)
    ctx.putImageData(image, 0, 0)
  }
  canvas.dataset.dark = 'true'
}
