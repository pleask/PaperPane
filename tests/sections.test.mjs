import assert from 'node:assert/strict'
import test from 'node:test'
import { named, sourceExcerpt } from '../src/core.ts'
import {
  sectionHeadings,
  passageSlices,
  sectionAt,
  sectionSlices,
  sectionDestination,
  readingParts,
} from '../src/sections.ts'

const line = (text, y, x = 0.1, w = 0.75, h = 0.013) => ({ text, x, y, w, h })
const page = (...rows) => ({ rows, links: [], width: 612, height: 792, label: '', indexed: true })
const anchor = (key, y, n = 0, x = 0.1) => ({ ...named(key, n, y), x })
const lines = (book, to) => sectionSlices(book, to).flatMap((s) => s.rows.map((r) => r.text))

test('a parent includes its subsections but ends above the next section on the same page', () => {
  const a = anchor('section.1', 0.19),
    b = anchor('subsection.1.1', 0.31),
    c = anchor('subsection.1.2', 0.45),
    d = anchor('section.2', 0.7)
  const rows = [
    line('Abstract text', 0.08),
    line('1 Introduction', 0.2),
    line('Opening words', 0.24),
    line('1.1 First', 0.32),
    line('This subsection alone', 0.36),
    line('1.2 Second', 0.46),
    line('The last two lines', 0.52),
    line('of the introduction.', 0.54),
    line('2 Methods', 0.71),
    line('Descriptions of methods.', 0.77),
  ]
  const book = { sheets: [page(...rows)], places: [c, d, b, a] }
  assert.deepEqual(
    lines(book, a),
    rows.slice(1, -2).map((r) => r.text),
  )
  assert.deepEqual(lines(book, b), ['1.1 First', 'This subsection alone'])
  const [part] = sectionSlices(book, c)
  assert.ok(part.rect.y > 0.36 && part.rect.y <= 0.46)
  assert.ok(part.rect.y + part.rect.h < 0.71)
  assert.equal(sectionAt(book, { page: 0, y: 0.55 }).key, c.key)
  assert.equal(sectionAt(book, { page: 0, y: 0.09 }), undefined)
})

test('a bookmark below a wrapped heading is an alias, never the following boundary', () => {
  const a = { ...anchor('section.3', 0.12), detail: '018' }
  const alias = {
    ...anchor('heading.3.1', 0.15),
    kind: 'section',
    depth: 0,
    label: 'Choosing the model to transfer',
  }
  const b = anchor('subsection.3.1', 0.27)
  const book = {
    sheets: [
      page(
        line('3. Choosing the model', 0.12),
        line('to transfer', 0.14),
        line('Description', 0.18),
        line('3.1. Details', 0.28),
        line('Subsection body', 0.32),
      ),
    ],
    places: [a, b],
    outline: [alias],
  }
  assert.equal(sectionHeadings(book).length, 2)
  assert.equal(sectionDestination(book, a).detail, alias.label)
  assert.equal(sectionDestination(book, alias).y, 0.12)
  assert.ok(lines(book, a).includes('Subsection body'))
  assert.deepEqual(lines(book, a), lines(book, alias))
  assert.equal(a.detail, '018')
})

test('an appendix stops at the next appendix and a final subsection excludes the bibliography', () => {
  const a = anchor('appendix.A', 0.1),
    aa = anchor('subsection.A.1', 0.25),
    b = anchor('appendix.B', 0.38),
    bb = anchor('subsection.B.1', 0.55)
  const book = {
    sheets: [
      page(
        line('A', 0.11, 0.1, 0.02, 0.026),
        line('Collected results', 0.11, 0.19, 0.6, 0.026),
        line('A.1 Breakdown', 0.26),
        line('Anything in A.', 0.3),
        line('B Plots', 0.39),
        line('An overview.', 0.43),
        line('B.1 The figures', 0.56),
        line('Anything in B.', 0.59),
        line('Reference', 0.7, 0.1, 0.11, 0.011),
        line('Entry in the bibliography.', 0.76),
      ),
    ],
    places: [a, aa, b, bb],
  }
  assert.equal(sectionDestination(book, a).detail, 'Collected results')
  assert.deepEqual(lines(book, a), ['A', 'Collected results', 'A.1 Breakdown', 'Anything in A.'])
  assert.deepEqual(lines(book, b), ['B Plots', 'An overview.', 'B.1 The figures', 'Anything in B.'])
  assert.deepEqual(lines(book, bb), ['B.1 The figures', 'Anything in B.'])
})

test('a section crosses the gutter without exposing its neighbours in the other column', () => {
  const a = anchor('section.3', 0.69),
    b = anchor('section.4', 0.32, 0, 0.52)
  const left = (text, y) => line(text, y, 0.1, 0.38)
  const right = (text, y) => line(text, y, 0.52, 0.38)
  const book = {
    sheets: [
      page(
        left('Belongs to the preceding section.', 0.2),
        left('3. Main results of the study', 0.7),
        left('Here is a particularly long sentence.', 0.75),
        right('The section continues on the right.', 0.12),
        right('A follow-up analysis confirms the result.', 0.16),
        right('4. Analysis of errors', 0.33),
        right('This part is outside the selected section.', 0.39),
      ),
    ],
    places: [b, a],
  }
  const slices = sectionSlices(book, a)
  assert.equal(slices.length, 2)
  assert.ok(slices[0].rect.x + slices[0].rect.w < 0.52)
  assert.ok(slices[1].rect.x > 0.48)
  assert.deepEqual(lines(book, a), [
    '3. Main results of the study',
    'Here is a particularly long sentence.',
    'The section continues on the right.',
    'A follow-up analysis confirms the result.',
  ])
  assert.equal(sectionAt(book, { page: 0, x: 0.52, y: 0.2 }).key, a.key)
  assert.equal(sectionAt(book, { page: 0, x: 0.52, y: 0.4 }).key, b.key)
})

test('continued text includes a wide float once and excludes marginal furniture', () => {
  const a = anchor('section.3', 0.68),
    b = anchor('section.4', 0.49, 1, 0.52)
  const header = line('Paper running title', 0.05)
  const sheet = page(
    header,
    line('Table 1. Numbers for every model in the study.', 0.1, 0.1, 0.8, 0.011),
    line('The following summary spans both columns.', 0.15, 0.1, 0.8, 0.011),
    line('003', 0.22, 0.023, 0.03),
    line('Analysis of the results in the first column.', 0.22, 0.1, 0.38),
    line('Here is another line in the left column.', 0.24, 0.1, 0.38),
    line('The results continue in the second column.', 0.22, 0.52, 0.38),
    line('4. Discussion of the analysis', 0.5, 0.52, 0.38),
    line('An entirely different section starts here.', 0.55, 0.52, 0.38),
    line('2', 0.93, 0.49, 0.02),
  )
  const book = { sheets: [page(header, line('3. Findings', 0.69)), sheet], places: [a, b] }
  const slices = sectionSlices(book, a)
  assert.deepEqual(
    slices.map((s) => s.page),
    [0, 1, 1, 1],
  )
  assert.ok(slices[1].rect.w > 0.8)
  assert.ok(slices[1].rect.y > 0.06)
  assert.equal(lines(book, a).filter((t) => t.startsWith('Table')).length, 1)
  assert.ok(!lines(book, a).some((t) => /running|Discussion|^003$|^2$/.test(t)))
})

test('linked run-in headings end at the next paragraph even when the anchor is on a previous page', () => {
  const a = anchor('section*.25', 0.3),
    b = anchor('section*.27', 0.88),
    c = anchor('section*.29', 0.4, 1)
  const first = page(
    line('M2. Centred regression. This maps features.', 0.32),
    line('Last line of the paragraph.', 0.87),
  )
  first.links = [a, b, c].map((to) => ({ to }))
  const book = {
    sheets: [
      first,
      page(
        line('M3. Linear mapping. We apply this function.', 0.12),
        line('Details of the mapping.', 0.17),
        line('M4. New mapping. A different method.', 0.42),
      ),
    ],
  }
  assert.equal(sectionDestination(book, b).page, 1)
  assert.equal(sectionDestination(book, b).label, 'M3')
  assert.equal(sectionDestination(book, b).detail, 'Linear mapping')
  assert.deepEqual(lines(book, b), [
    'M3. Linear mapping. We apply this function.',
    'Details of the mapping.',
  ])
  assert.equal(sectionAt(book, { page: 1, y: 0.2 }).key, b.key)
  assert.equal(lines(book, a).at(-1), 'Last line of the paragraph.')
})

test('printed headings in a PDF with no native outline can be queried by position', () => {
  const book = {
    sheets: [
      page(
        line('1 Introduction', 0.1, 0.1, 0.23, 0.019),
        line('The opening part of the paper.', 0.14),
        line('2 Methods', 0.4, 0.1, 0.2, 0.019),
        line('These are the methods.', 0.44),
        line('References', 0.65, 0.1, 0.24, 0.019),
        line('An unrelated bibliography entry.', 0.72),
      ),
    ],
  }
  const methods = sectionAt(book, { page: 0, y: 0.44 })
  assert.equal(methods.key, 'section.2')
  assert.deepEqual(lines(book, methods), ['2 Methods', 'These are the methods.'])
  assert.equal(sectionAt(book, { page: 12, y: 0 }), undefined)
})

test('rows in a numerical table are not page numbers, and partial indexing is never cached', () => {
  const section = anchor('section.1', 0.1)
  const book = {
    ready: false,
    sheets: [
      page(
        line('1 Results', 0.11),
        line('View this table.', 0.18),
        line('Sample count', 0.87, 0.1, 0.2),
        line('110', 0.87, 0.49, 0.02),
        line('56', 0.87, 0.8, 0.02),
        line('1', 0.95, 0.49, 0.02),
      ),
    ],
    places: [section],
  }
  assert.ok(lines(book, section).includes('110'))
  assert.ok(!lines(book, section).includes('1'))
  book.sheets[0].rows.push(line('2 Discussion', 0.52))
  book.places.push(anchor('section.2', 0.51))
  book.ready = true
  assert.deepEqual(lines(book, section), ['1 Results', 'View this table.'])
  assert.equal(readingParts([]).length, 0)
  assert.deepEqual(sectionSlices({ sheets: [] }, section), [])
})

test('a flattened outline does not truncate nested subsections', () => {
  const a = { ...anchor('section.1', 0.1), depth: 0 }
  const b = { ...anchor('subsection.1.2', 0.24), depth: 0 }
  const c = { ...anchor('section.2', 0.46), depth: 0 }
  const book = {
    sheets: [
      page(
        line('1 Background', 0.11),
        line('1.2 A subsection', 0.25),
        line('More details.', 0.3),
        line('2 Main result', 0.47),
      ),
    ],
    outline: [a, b, c],
  }
  assert.deepEqual(lines(book, a), ['1 Background', '1.2 A subsection', 'More details.'])
})
test('a solitary destination without any outline does not expose all following pages', () => {
  const to = { ...anchor('section.unresolved', 0.1), label: 'A named destination' }
  assert.deepEqual(
    lines(
      { sheets: [page(line('The selected passage.', 0.11)), page(line('Unrelated material.', 0.22))] },
      to,
    ),
    ['The selected passage.'],
  )
})

test('a quoted passage shows the correct column, nearby lines and no adjacent section', () => {
  const left = Array.from({ length: 18 }, (_, i) =>
    line('Other column has a completely different sentence.', 0.16 + i * 0.02, 0.1, 0.38),
  )
  const right = Array.from({ length: 18 }, (_, i) =>
    line('A sentence in this column on row ' + i, 0.16 + i * 0.02, 0.52, 0.36),
  )
  right[5].text = '1   Methods'
  right[12].text = '2   Results'
  const book = {
    sheets: [page(...left, ...right)],
    places: [anchor('section.1', 0.26, 0, 0.52), anchor('section.2', 0.4, 0, 0.52)],
  }
  const target = {
    kind: 'passage',
    page: 0,
    label: 'Quote',
    boxes: [right[9], right[10]],
    y: right[9].y,
  }
  const [part, extra] = passageSlices(book, sourceExcerpt(target))
  assert.equal(extra, undefined)
  assert.ok(part.rect.x > 0.48 && part.rect.y < target.y)
  assert.deepEqual(part.rows, right.slice(5, 12))
  const both = passageSlices(book, { ...target, boxes: [left[17], right[0]] })
  assert.equal(both.length, 2)
  assert.ok(both[0].rect.x + both[0].rect.w <= both[1].rect.x)
  assert.ok(both[0].rows.includes(left[17]) && both[1].rows.includes(right[0]))
  assert.equal(target.asPrinted, undefined)
  assert.equal(sourceExcerpt({ ...target, boxes: [] }).asPrinted, undefined)
  assert.equal(
    sourceExcerpt({ ...target, boxes: [{ x: 0, y: Infinity, w: 1, h: 1 }] }).asPrinted,
    undefined,
  )
})
