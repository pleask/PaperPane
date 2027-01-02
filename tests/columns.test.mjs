import test from 'node:test'
import assert from 'node:assert/strict'
import { columnBands, columnRows, columnText, selectedColumn } from '../src/columns.ts'
import { edgeAt, lineBands, marginRegions } from '../src/lineRange.ts'
import { cardEvidence, regionQuote } from '../src/cardEvidence.ts'
import { named } from '../src/core.ts'
import { slotKey } from '../src/stack.ts'
import { notePages } from '../src/notes.ts'

const line = (text, x, y, w) => ({ text, x, y, w, h: 0.014 })
const columns = ({ count = 7, stagger = 0, gap = 0.064, top = 0.2 } = {}) =>
  Array.from({ length: count }, (_, i) => [
    line('Left finding ' + i + ' showed improvement.', 0.08, top + 0.02 * i, 0.42 - gap / 2),
    line(
      'Right result ' + i + ' showed a decline.',
      0.5 + gap / 2,
      top + 0.02 * i + stagger,
      0.42 - gap / 2,
    ),
  ])
const selection = (rows, side, y1, y2 = y1, ink) => {
  const lines = lineBands(rows, ink, side)
  return marginRegions(edgeAt(0, y1, lines), edgeAt(0, y2, lines), rows, side)
}
const card = (to) => ({ id: 'doc', to, at: { page: 0, y: to.y }, excerpt: '' })

test('interleaved and column-major prose keep each stream intact even with a narrow gutter', () => {
  for (const gap of [0.018, 0.05, 0.1]) {
    const pairs = columns({ gap })
    const inOrder = [...pairs.map(([l]) => l), ...pairs.map(([, r]) => r)]
    for (const input of [pairs.flat(), inOrder]) {
      const rows = columnRows(input)
      assert.deepEqual(rows, inOrder)
      const [band] = columnBands(rows)
      assert.ok(band.gutter > 0.5 - gap / 2 && band.gutter < 0.5 + gap / 2)
      assert.equal(selectedColumn(rows, pairs[1][0]), 'left')
      assert.equal(selectedColumn(rows, pairs[1][1]), 'right')
    }
  }
})

test('adjacent short closing lines stay with the appropriate column', () => {
  const pairs = columns()
  pairs.push([line('for both.', 0.08, 0.34, 0.08), line('by one.', 0.53, 0.34, 0.07)])
  const rows = columnRows(pairs.flat())
  assert.equal(rows[7].text, 'for both.')
  assert.equal(rows.at(-1).text, 'by one.')
  const { column } = selection(rows, 'right', 0.327, 0.347)
  assert.equal(regionQuote([{ rows }], column), 'Right result 6 showed a decline. by one.')
})

test('same-height column clips are distinct but stable for reversed drags and zoom changes', () => {
  const rows = columnRows(columns().flat())
  const left = selection(rows, 'left', 0.227, 0.267)
  const right = selection(rows, 'right', 0.227, 0.267)
  assert.deepEqual(right.full, left.full)
  assert.equal(new Set([left.column, right.column, left.full].map((to) => slotKey(card(to)))).size, 3)
  assert.deepEqual(selection(rows, 'left', 0.267, 0.227), left)
  const ink = new Uint8Array(1000).fill(1, 217, 236)
  assert.equal(selection(rows, 'left', 0.227, 0.267, ink).column.key, left.column.key)
  assert.equal(left.column.regions[0].rect.w, right.column.regions[0].rect.x)
  assert.equal(right.column.regions[0].rect.x + right.column.regions[0].rect.w, 1)
  assert.equal(right.full.regions[0].rect.w, 1)
  assert.equal(notePages(right.column)[0].boxes[0].x, right.column.x)
})

test('staggered lines copy only selected words and carry only their own references as evidence', () => {
  const pairs = columns({ stagger: 0.007 })
  const rows = columnRows(pairs.flat())
  const links = pairs[2].map((r, i) => ({ rect: { ...r, w: 0.06 }, to: named('cite.' + i, 0, 0.9) }))
  const book = { id: 'doc', sheets: [{ rows, links, width: 600, height: 800 }] }
  for (const [i, side] of ['left', 'right'].entries()) {
    const { column } = selection(rows, side, 0.227 + i * 0.007, 0.267 + i * 0.007)
    const expected = pairs
      .slice(1, 4)
      .map((p) => p[i].text)
      .join(' ')
    assert.equal(regionQuote(book.sheets, column), expected)
    const [evidence] = cardEvidence(book, card(column), '', 1)
    assert.equal(evidence.text, expected)
    assert.deepEqual(evidence.refs, [links[i].to])
  }
})

test('a spanning caption splits independent columns, preserving the original full-width escape', () => {
  const caption = line('Figure 1. Both comparisons use the same test.', 0.08, 0.33, 0.84)
  const rows = columnRows([
    ...columns({ count: 5 }).flat(),
    caption,
    ...columns({ top: 0.39, count: 5 }).flat(),
  ])
  assert.equal(columnBands(rows).length, 2)
  assert.equal(selection(rows, 'left', 0.227).column.regions.length, 1)
  assert.equal(selection(rows, 'right', 0.417).column.regions.length, 1)
  for (const [a, b] of [
    [0.227, 0.417],
    [0.337, 0.337],
    [0.227, 0.365],
  ]) {
    const { full, column } = selection(rows, 'left', a, b)
    assert.equal(full.regions[0].rect.w, 1)
    assert.equal(column, undefined)
  }
  const lines = lineBands(rows)
  const across = marginRegions(edgeAt(0, 0.227, lines), edgeAt(1, 0.417, lines), rows, 'left')
  assert.equal(across.column, undefined)
  assert.deepEqual(
    across.full.regions.map((r) => r.rect.w),
    [1, 1],
  )
})

test('sparse runs, table cells, single paragraphs, blank sides and scans default to full width', () => {
  const few = columns({ count: 2 }).flat()
  const table = columns()
    .flat()
    .map((r, i) => ({ ...r, text: 'Mean ± SD ' + i + ' (95% CI)' }))
  const one = columns().map(([r]) => ({ ...r, w: 0.84 }))
  const blank = columns()
    .flat()
    .filter((r) => r.x < 0.5 || r.y < 0.29)
  const ink = new Uint8Array(1000).fill(1, 220, 234)
  for (const [rows, y] of [
    [few, 0.227],
    [table, 0.227],
    [one, 0.227],
    [blank, 0.327],
    [[], 0.227],
  ]) {
    const { column, full } = selection(rows, 'right', y, y, ink)
    assert.equal(column, undefined)
    assert.equal(full.regions[0].rect.w, 1)
  }
})

test('off-centre gutters still use the nearer column for staggered baselines', () => {
  const pairs = columns({ gap: 0.038, stagger: 0.007 })
  for (const [l, r] of pairs) {
    l.w -= 0.037
    r.x -= 0.037
  }
  const rows = columnRows(pairs.flat())
  const { column } = selection(rows, 'left', 0.227, 0.267)
  assert.ok(column.regions[0].rect.w < 0.49)
  assert.equal(
    regionQuote([{ rows }], column),
    pairs
      .slice(1, 4)
      .map(([row]) => row.text)
      .join(' '),
  )
  assert.ok(column.regions[0].rect.h < 0.061)
})

test('a passage above a wide figure keeps its own context and a deliberate crossing keeps both ends', async (t) => {
  const pairs = columns({ count: 18 })
  const caption = line('Figure 1. Both comparisons use the same test.', 0.58, 0.08, 0.84)
  const rows = columnRows([...pairs.flat(), caption])
  const book = {
    id: 'doc',
    title: 'Test report',
    name: 'test.pdf',
    sheets: [{ rows, links: [], indexed: true, width: 600, height: 800, label: '1' }],
    places: [],
    outline: [],
    ready: true,
  }
  const previous = globalThis.window
  let request
  // Capture only the local evidence assembly. No model or network client.
  globalThis.window = {
    paperPane: {
      mac: true,
      answerResearch: async (input) => {
        request = input
        return {
          findings: [{ heading: '', answer: 'Example', evidence: [input.evidence[0].id] }],
          summary: '',
          limitation: '',
        }
      },
    },
  }
  t.after(() => (previous ? (globalThis.window = previous) : delete globalThis.window))
  const { investigate } = await import('../src/research.ts')
  const { passageSlices } = await import('../src/sections.ts')
  async function explain(boxes) {
    const anchor = { kind: 'passage', page: 0, x: boxes[0].x, y: boxes[0].y, label: 'Selection', boxes }
    await investigate(
      book,
      {
        mainId: book.id,
        selected: boxes.map((r) => r.text).join(' '),
        question: 'Explain these results.',
        anchor,
        explain: true,
        follow: false,
      },
      {
        books: new Map([[book.id, book]]),
        indexed: async () => {},
        report: () => {},
        signal: new AbortController().signal,
      },
    )
    return { text: request.evidence[0].text, slices: passageSlices(book, anchor) }
  }
  const left = await explain([pairs[4][0], pairs[5][0]])
  assert.match(left.text, /Left finding 4/)
  assert.doesNotMatch(left.text, /Right result/)
  assert.equal(left.slices.length, 1)
  assert.ok(left.slices[0].rect.w < 0.5)
  const crossing = [pairs.at(-1)[0], pairs[0][1]]
  const both = await explain(crossing)
  assert.equal(both.text, crossing.map((r) => r.text).join(' '))
  assert.equal(both.slices.length, 2)
})

test('PDF.js gutter spaces disappear from the range without touching real word spaces or source objects', () => {
  const bands = columnBands(columns({ gap: 0.018 }).flat())
  const viewport = {
    rotation: 0,
    width: 600,
    height: 800,
    convertToViewportPoint: (x, y) => [x, 800 - y],
  }
  const glyph = (str, x, y, width) => ({
    str,
    transform: [10, 0, 0, 10, x, y],
    width,
    height: 10,
    hasEOL: false,
  })
  const words = [
    glyph('first', 60, 630, 44),
    glyph(' ', 104, 630, 3),
    glyph('line', 107, 630, 186),
    glyph(' ', 293, 630, 14),
    glyph('other column', 307, 630, 210),
    glyph('next line', 60, 614, 150),
    glyph('final line', 307, 614, 150),
  ]
  const ordered = columnText(words, viewport, bands)
  assert.deepEqual(
    ordered.map((item) => item.str),
    ['first', ' ', 'line', 'next line', 'other column', 'final line'],
  )
  assert.ok(ordered.slice(2, 5).every((item) => item.hasEOL))
  assert.ok(words.every((item) => !item.hasEOL))
  assert.equal(columnText(words, viewport, []), words)
  assert.equal(columnText(words, { ...viewport, rotation: 90 }, bands), words)
})
