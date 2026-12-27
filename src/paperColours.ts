import { clamp, type Rect } from './core.ts'

// PDF.js records three corners per embedded image, including transformed
// and rotated images. Coordinates refer to the full-page analysis canvas.
export function pictures(coords: ArrayLike<number> | null | undefined): Rect[] {
  if (!coords) return []
  const boxes: Rect[] = []
  for (let i = 0; i + 5 < coords.length; i += 6) {
    const a = coords[i],
      b = coords[i + 1],
      c = coords[i + 2],
      d = coords[i + 3],
      e = coords[i + 4],
      f = coords[i + 5]
    const x = clamp(Math.min(a, c, e, c + e - a)),
      y = clamp(Math.min(b, d, f, d + f - b))
    const w = clamp(Math.max(a, c, e, c + e - a)) - x,
      h = clamp(Math.max(b, d, f, d + f - b)) - y
    // An entire scanned page is the paper. Small glyph masks are text.
    if (w > 0.009 && h > 0.009 && w * h < 0.86) boxes.push({ x, y, w, h })
  }
  return boxes
}

// A few slide decks already use white text on a dark background. Sample
// the entire visible area rather than the corner of a single illustration.
export function isDarkPage(data: Uint8ClampedArray, width: number, height: number) {
  let dark = 0
  for (let y = 1; y < 24; y += 2)
    for (let x = 1; x < 24; x += 2) {
      const i = (Math.floor((y * height) / 24) * width + Math.floor((x * width) / 24)) * 4
      if (data[i] + data[i + 1] + data[i + 2] < 240) dark++
    }
  return dark > 108
}

// Map paper white to smoked aubergine and black ink to a warm off-white.
// A lookup table keeps subpixel antialiasing smooth on Retina displays.
const ramp = (ink: number, paper: number) =>
  Uint8ClampedArray.from({ length: 256 }, (_, i) => ink + ((paper - ink) * i) / 255)
const red = ramp(240, 36),
  green = ramp(233, 31),
  blue = ramp(238, 41)
const page = { x: 0, y: 0, w: 1, h: 1 }

// Convert just the pixels outside the protected spans. A sidebar excerpt can
// start halfway through a figure, so its own crop is the coordinate origin.
export function recolour(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  art: Rect[],
  cut: Rect = page,
) {
  const boxes = art
    .map((r) => ({
      x: Math.max(0, Math.floor(((r.x - cut.x) * width) / cut.w)),
      y: Math.max(0, Math.floor(((r.y - cut.y) * height) / cut.h)),
      end: Math.min(width, Math.ceil(((r.x + r.w - cut.x) * width) / cut.w)),
      bottom: Math.min(height, Math.ceil(((r.y + r.h - cut.y) * height) / cut.h)),
    }))
    .filter((r) => r.x < r.end && r.y < r.bottom)
    .sort((a, b) => a.x - b.x)
  const convert = (from: number, to: number) => {
    for (let i = from * 4; i < to * 4; i += 4) {
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2]
      if (r === g && g === b) {
        data[i] = red[r]
        data[i + 1] = green[r]
        data[i + 2] = blue[r]
      } else {
        // Keep hues on coloured text, links and subtle shading.
        const l = (54 * r + 183 * g + 19 * b) >> 8
        data[i] = red[l] + (r - l) * 0.6
        data[i + 1] = green[l] + (g - l) * 0.6
        data[i + 2] = blue[l] + (b - l) * 0.6
      }
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width
    let x = 0
    for (const r of boxes) {
      if (y < r.y || y >= r.bottom || r.end <= x) continue
      if (r.x > x) convert(row + x, row + r.x)
      x = r.end
    }
    convert(row + x, row + width)
  }
}
