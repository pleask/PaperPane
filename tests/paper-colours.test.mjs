import test from 'node:test'
import assert from 'node:assert/strict'
import { recolour, pictures, isDarkPage } from '../src/paperColours.ts'
import { figureAnchors, figureArt } from '../src/clipGeometry.ts'

test('image bounds handle rotation, cropping, full-page scans and tiny glyph masks', () => {
  const coords = [
    0.25, 0.25, 0.25, 0.5, 0.5, 0.25, 0.5, 0.125, 0.625, 0.25, 0.375, 0.25, 0, 0, 1, 0, 0, 1, 0, 0,
    0.004, 0, 0, 0.006,
  ]
  assert.deepEqual(pictures(coords), [
    { x: 0.25, y: 0.25, w: 0.25, h: 0.25 },
    { x: 0.375, y: 0.125, w: 0.25, h: 0.25 },
  ])
  assert.deepEqual(pictures(null), [])
  assert.deepEqual(pictures([-0.25, 0.125, -0.25, 0.25, 0.25, 0.125]), [
    { x: 0, y: 0.125, w: 0.25, h: 0.125 },
  ])
})
test('caption recognition accepts supplement, Roman and nested labels but rejects prose and tables', () => {
  const rows = [
    'Figure 1: score',
    'Fig. A.1: zoom',
    'Figure 3.1. Response',
    'Fig. III — data',
    'Figure 2',
    'Figure 1 shows results',
    'Figure 1.3 shows a change',
    'Table 3: data',
  ].map((text) => ({ text, x: 0, y: 0.2 }))
  assert.deepEqual(
    figureAnchors(rows, 4).map((p) => p.key),
    ['figure.1', 'figure.A.1', 'figure.3.1', 'figure.III', 'figure.2'],
  )
})
test('dark paper maps ink and whitespace while leaving a clipped figure and alpha values alone', () => {
  const image = new Uint8ClampedArray(4 * 4 * 4).fill(255)
  image.set([0, 0, 0, 119], 0)
  const at = (x, y) => Array.from(image.slice((y * 4 + x) * 4, (y * 4 + x + 1) * 4))
  image.set([100, 155, 229, 255], (4 * 1 + 1) * 4)
  const box = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
  recolour(
    image,
    4,
    4,
    [
      { x: 0.125, y: 0.375, w: 0.375, h: 0.25 },
      { x: 0.375, y: 0.375, w: 0.25, h: 0.25 },
      { x: 0.875, y: 0.125, w: 0.1, h: 0.1 },
    ],
    box,
  )
  assert.deepEqual(at(0, 0), [240, 233, 238, 119])
  assert.deepEqual(at(1, 1), [100, 155, 229, 255])
  assert.deepEqual(at(0, 2), [255, 255, 255, 255])
  assert.deepEqual(at(2, 1), [255, 255, 255, 255])
  assert.deepEqual(at(3, 2), [36, 31, 41, 255])
  assert.deepEqual(at(1, 3), [36, 31, 41, 255])
})
test('do not make a dark slide deck bright again', () => {
  const data = new Uint8ClampedArray(78 * 96 * 4).fill(35)
  assert.equal(isDarkPage(data, 78, 96), true)
  data.fill(247)
  assert.equal(isDarkPage(data, 78, 96), false)
})

const row = (x, y, w, text) => ({ x, y, w, h: 0.013, text })
function mask(boxes) {
  const width = 500,
    height = 800,
    ink = new Uint8Array(width * height)
  for (const [x, y, w, h] of boxes)
    for (let n = Math.round(y * height); n < Math.round((y + h) * height); n++) {
      ink.fill(1, n * width + Math.round(x * width), n * width + Math.round((x + w) * width))
    }
  return { width, height, ink }
}
test('separate panels retain colour without protecting the preceding table or the prose caption', () => {
  const rows = [
    row(0.12, 0.19, 0.72, 'Table 1. Scores for four models'),
    row(0.22, 0.38, 0.33, '(a) The first panel shows latency'),
    row(0.1, 0.61, 0.75, 'Figure 2. Two comparisons'),
  ]
  const ink = mask([
    [0.14, 0.07, 0.7, 0.1],
    [0.12, 0.19, 0.72, 0.012],
    [0.2, 0.24, 0.5, 0.13],
    [0.22, 0.38, 0.33, 0.01],
    [0.2, 0.44, 0.5, 0.13],
    [0.1, 0.61, 0.75, 0.01],
  ])
  const f = figureArt(rows, figureAnchors(rows, 0)[0], ink)
  assert.ok(f.y > 0.2 && f.y < 0.25)
  assert.ok(f.y + f.h > 0.56 && f.y + f.h < 0.61)
})
test('a diagram wrapped into the edge of a paragraph leaves the prose in dark mode', () => {
  const lines = Array.from({ length: 9 }, (_, i) =>
    row(0.13, 0.4 + i * 0.016, 0.48, 'The surrounding paragraph runs alongside this narrow figure.'),
  )
  const rows = [...lines, row(0.62, 0.56, 0.23, 'Figure 3: Results')]
  const ink = mask([
    [0.64, 0.4, 0.22, 0.15],
    [0.62, 0.56, 0.23, 0.011],
    ...lines.map((r) => [r.x, r.y, r.w, 0.009]),
  ])
  const f = figureArt(rows, figureAnchors(rows, 0)[0], ink)
  assert.ok(f.x > 0.61 && f.x < 0.65)
  assert.ok(f.y <= 0.4 && f.y + f.h > 0.54)
})
