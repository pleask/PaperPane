import test from 'node:test'
import assert from 'node:assert/strict'
import { named, pagePlace } from '../src/core.ts'
import { recoverAnchors } from '../src/anchors.ts'
import { rankReferences, referenceKey, selectReferences } from '../src/suggestions.ts'

const page = (links = [], rows = []) => ({ width: 612, height: 792, indexed: true, rows, links })
const view = (n, y = 0, h = 1, x = 0, w = 1) => ({ page: n, x, y, h, w })
const link = (to, y, x = 0.1, guessed = false) => ({
  to,
  rect: { x, y, w: 0.08, h: 0.015 },
  guessed,
  excerpt: '',
})
const targets = (book, ...views) => rankReferences(book, views).map((s) => s.to.key)

test('ranking selects what the visible paragraph refers to and ignores unrelated links and footnotes', () => {
  const fig = named('figure.1', 1, 0.2)
  const links = [
    link(named('section.1', 1, 0.5), 0.45),
    link(named('table.1', 1, 0.1), 0.05),
    link(named('equation.3', 1, 0.6), 0.45, 0.6, true),
    link(named('cite.4', 1, 0.2), 0.45),
    link(named('footnote.1', 1, 0.95), 0.46),
    link(pagePlace(1), 0.47),
    { ...link(undefined, 0.48), url: 'https://example.org' },
    link(named('figure.99', 8, 0.3), 0.5),
    link(fig, 0.8),
    link(fig, 0.45),
  ]
  const book = { sheets: [page(links), page()] }
  assert.deepEqual(targets(book, view(0)), ['figure.1', 'equation.3', 'table.1', 'section.1'])
  assert.deepEqual(targets(book, view(0, 0.35, 0.25, 0.52, 0.48)), ['equation.3'])
  assert.deepEqual(targets(book, view(0, 0.86, 0.14)), [])
  assert.equal(links.length, 10)
})

test('cross-page view skips a target in sight but includes a cropped-out column and same-page equation', () => {
  const left = { ...named('table.2', 1, 0.15), x: 0.1 }
  const right = { ...named('figure.3', 1, 0.15), x: 0.6 }
  const eq = named('equation.5', 1, 0.91)
  const book = {
    sheets: [page([link(left, 0.95), link(right, 0.95)]), page([link(eq, 0.02), link(left, 0.9)])],
  }
  assert.deepEqual(targets(book, view(0, 0.8, 0.45), view(1, -0.22, 0.44)), ['equation.5'])
  assert.deepEqual(targets(book, view(0, 0.8, 0.45), view(1, -0.22, 0.44, 0, 0.5)), [
    'figure.3',
    'equation.5',
  ])
  assert.deepEqual(targets(book, view(1, 0.84, 0.16)), ['table.2'])
})

test('keeps only the best visible mention across pages without changing the printed target', () => {
  const t = named('figure.2', 2, 0.2)
  const book = { sheets: [page([link(t, 0.51)]), page([link(t, 0.07)]), page()] }
  const matches = rankReferences(book, [view(0, 0.5, 1.2), view(1, -0.5, 1.2)])
  assert.equal(matches.length, 1)
  assert.equal(matches[0].to, t)
  assert.equal(matches[0].from, 1)
})

test('an unlinked equation is eligible only when its printed number is unambiguous', () => {
  const line = (text, y) => ({ text, x: 0.1, w: 0.6, y, h: 0.015 })
  const book = {
    sheets: [
      page([], [line('We compare Eqs. (4) and (5).', 0.4)]),
      page([], [line('x = 2t    (4)', 0.5), line('y = x  (5)', 0.7), line('a = b  (5)', 0.9)]),
    ],
    places: [],
  }
  recoverAnchors(book.places, book.sheets)
  assert.deepEqual(targets(book, view(0)), ['equation.4'])
})

test('selection stays in reading order, deduplicates printed figures and fills vacated slots', () => {
  const fig = named('figure.2', 1, 0.1)
  const alias = { ...named('figure.caption.7', 1, 0.2), label: 'Figure 2' }
  const table = named('table.3', 1, 0.35)
  const eq = named('equation.4', 1, 0.6)
  const section = named('section.5', 1, 0.8)
  const book = {
    sheets: [
      page([link(section, 0.26), link(fig, 0.31), link(alias, 0.32), link(table, 0.44), link(eq, 0.6)]),
      page(),
    ],
  }
  const shown = (y, kept = [], dismissed = []) =>
    selectReferences(
      rankReferences(book, [view(0, y, 0.65)]),
      new Set(kept.map(referenceKey)),
      new Set(dismissed.map(referenceKey)),
    ).map(({ to }) => to.label)
  assert.deepEqual(shown(0), ['Figure 2', 'Table 3', 'Equation 4'])
  assert.deepEqual(shown(0.25), shown(0))
  assert.deepEqual(shown(0, [alias]), ['Table 3', 'Equation 4', 'Section 5'])
  assert.deepEqual(shown(0, [table], [fig]), ['Equation 4', 'Section 5'])
  assert.deepEqual(shown(0, [table, fig, section], [eq]), [])
})
