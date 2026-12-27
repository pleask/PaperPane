import test from 'node:test'
import assert from 'node:assert/strict'
import { lineBands, edgeAt, regionBetween } from '../src/lineRange.ts'

const row = (y, h = 0.014, x = 0.15) => ({ text: 'Private draft', x, y, h, w: 0.26 })
const ink = (...pairs) => {
  const mask = new Uint8Array(1000)
  for (const [a, b] of pairs) mask.fill(1, a, b)
  return mask
}
test('margin clicks snap to a complete printed line without the next line or extracted text', () => {
  const bands = lineBands([row(0.1), row(0.12), row(0.14)])
  const start = edgeAt(6, 0.1201, bands)
  const end = edgeAt(6, 0.1339, bands)
  const clip = regionBetween(start, end)
  assert.deepEqual(clip, regionBetween(start, start))
  assert.equal(clip.kind, 'region')
  assert.equal(clip.label, 'Line 2')
  assert.equal(clip.regions.length, 1)
  assert.equal(clip.regions[0].page, 6)
  assert.equal(clip.regions[0].rect.x, 0)
  assert.equal(clip.regions[0].rect.w, 1)
  const { y, h } = clip.regions[0].rect
  assert.ok(0.114 < y && y < 0.12)
  assert.ok(0.134 < y + h && y + h < 0.14)
  assert.ok(!JSON.stringify(clip).includes('Private draft'))
})
test('aligned table cells, both columns and raised superscripts share one line', () => {
  const bands = lineBands([
    row(0.32),
    row(0.3, 0.014, 0.62),
    row(0.296, 0.009, 0.25),
    row(0.3),
    row(0.3, 0.014, 0.5),
  ])
  assert.equal(bands.length, 2)
  const clip = regionBetween(edgeAt(0, 0.3, bands), edgeAt(0, 0.323, bands))
  assert.equal(clip.label, 'Lines 1–2')
  const { y, h } = clip.regions[0].rect
  assert.ok(y < 0.296 && y + h > 0.334)
})
test('reverse and cross-page drags keep the exact first and last boundaries and full pages between them', () => {
  const from = edgeAt(5, 0.835, lineBands([row(0.83)]))
  const to = edgeAt(7, 0.14, lineBands([row(0.138)]))
  const clip = regionBetween(from, to)
  assert.deepEqual(clip, regionBetween(to, from))
  assert.equal(clip.page, 5)
  assert.equal(clip.label, 'Pages 6–8')
  assert.deepEqual(clip.regions, [
    { page: 5, rect: { x: 0, y: from.top, w: 1, h: 1 - from.top } },
    { page: 6, rect: { x: 0, y: 0, w: 1, h: 1 } },
    { page: 7, rect: { x: 0, y: 0, w: 1, h: to.bottom } },
  ])
  assert.notEqual(clip.key, regionBetween(from, from).key)
})
test('scanned lines snap but a dense figure permits free vertical cropping', () => {
  const lines = lineBands([], ink([30, 31], [100, 111], [120, 134], [300, 520]))
  assert.equal(lines.length, 2)
  assert.equal(edgeAt(0, 0.127, lines).line, 2)
  const from = edgeAt(1, 0.375, lines)
  const to = edgeAt(1, 0.5, lines)
  assert.equal(regionBetween(from, from), undefined)
  assert.deepEqual(regionBetween(from, to).regions, [
    { page: 1, rect: { x: 0, y: 0.375, w: 1, h: 0.125 } },
  ])
})
test('the raster projection keeps tall equation delimiters outside the font box', () => {
  const lines = lineBands([row(0.2), row(0.228)], ink([195, 219], [230, 240]))
  const eq = edgeAt(0, 0.209, lines)
  assert.ok(eq.top <= 0.195 && eq.bottom >= 0.219 && eq.bottom < 0.228)
})
test('a drag ending in the page gap omits any zero-height slices', () => {
  assert.deepEqual(regionBetween(edgeAt(0, 0.5, []), edgeAt(1, -1, [])).regions, [
    { page: 0, rect: { x: 0, y: 0.5, w: 1, h: 0.5 } },
  ])
})
test('the starting margin chooses which column sets the boundaries for staggered baselines', () => {
  const rows = []
  for (let i = 0; i < 7; i++) {
    const y = 0.1 + i * 0.016
    rows.push(
      { ...row(y, 0.014, 0.1), text: 'A line of prose on the left.' },
      { ...row(y + 0.007, 0.014, 0.54), text: 'Another line on the right.' },
      { ...row(y, 0.012, 0.03), w: 0.024, text: String(180 + i) },
    )
  }
  const a = edgeAt(0, 0.154, lineBands(rows, undefined, 'left'))
  const b = edgeAt(0, 0.162, lineBands(rows, undefined, 'right'))
  assert.equal(a.line, 4)
  assert.equal(b.line, 4)
  assert.ok(a.top < 0.148 && a.bottom > 0.162 && a.bottom < 0.164)
  assert.ok(b.top < 0.155 && b.bottom > 0.169 && b.bottom < 0.171)
  assert.notEqual(regionBetween(a, a).key, regionBetween(b, b).key)
})
test('consecutive printed review line numbers take priority in sidebar labels', () => {
  const rows = []
  for (let i = 0; i < 6; i++) {
    const y = 0.124 + 0.018 * i
    rows.push(row(y), { ...row(y, 0.011, 0.036), w: 0.027, text: '0' + (55 + i) })
  }
  const lines = lineBands(rows)
  assert.equal(regionBetween(edgeAt(0, 0.129, lines), edgeAt(0, 0.166, lines)).label, 'Lines 055–057')
  rows[3].text = '753'
  const unlabeled = lineBands(rows)
  assert.equal(
    regionBetween(edgeAt(0, 0.129, unlabeled), edgeAt(0, 0.166, unlabeled)).label,
    'Lines 1–3',
  )
})
test('the same line has one identity across differences in zoom-dependent ink padding', () => {
  const rows = [row(0.2)]
  const a = edgeAt(1, 0.205, lineBands(rows))
  const b = edgeAt(1, 0.21, lineBands(rows, ink([195, 215])))
  assert.notEqual(a.top, b.top)
  assert.equal(regionBetween(a, a).key, regionBetween(b, b).key)
})
