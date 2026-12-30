import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { recoverAnchors } from '../src/anchors.ts'
import { named, pagePlace } from '../src/core.ts'
import { identifyCitations } from '../src/references.ts'

const line = (text, y, x = 0.1, w = 0.7) => ({ text, x, y, w, h: 0.014 })
const sheet = (rows, links = []) => ({ width: 600, height: 800, indexed: true, rows, links })
const targets = (s) => s.links.map((l) => l.to?.label)
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

test('finds merged equations, isolated tags in either column and explicit equation lists', () => {
  const body = sheet([
    line('Use Equation (1), then Eq. (2).', 0.1),
    line('Eqs. (1), (2) and (A.3) give the result.', 0.2),
    line('Equations 1–2 agree.', 0.3),
    line('For Equation 1, 2 participants left.', 0.4),
    line('We also compare (1), (2), 3 and 2024.', 0.5),
  ])
  const math = sheet([
    line('a + b = c      (1)', 0.2),
    line('s = vt', 0.3, 0.2, 0.1),
    line('(2)', 0.3, 0.45, 0.03),
    line('f(x) = y', 0.3, 0.55, 0.12),
    line('(A.3)', 0.3, 0.83, 0.04),
  ])
  const places = []
  recoverAnchors(places, [body, math])
  assert.deepEqual(targets(body), [
    'Equation 1',
    'Equation 2',
    'Equation 1',
    'Equation 2',
    'Equation A.3',
    'Equation 1',
    'Equation 2',
    'Equation 1',
  ])
  assert.equal(places.length, 3)
  assert.ok(
    body.links.every(
      (l, i) =>
        l.guessed &&
        l.to.page === 1 &&
        l.excerpt &&
        l.rect.w > 0 &&
        body.links.slice(i + 1).every((other) => !overlap(l.rect, other.rect)),
    ),
  )
  assert.deepEqual(math.links, [])
})

test('rejects ambiguous, missing and prose destinations', () => {
  const s = sheet([
    line('Eq. (1) and Equation (2) and Eq. (3) are related.', 0.15),
    line('f(x) = 1  (1)', 0.2),
    line('y = 0  (1)', 0.25),
    line('The first option (2)', 0.3),
    line('(3)', 0.4, 0.1, 0.025),
    line('An author (2024)', 0.5),
  ])
  const places = []
  recoverAnchors(places, [s])
  assert.deepEqual(places, [])
  assert.deepEqual(s.links, [])
})

test('keeps native and external annotations, even when only a number has a PDF link', () => {
  const first = named('equation.1', 1, 0.1),
    second = named('equation.2', 1, 0.3)
  const original = { to: first, rect: line('', 0.1, 0.78, 0.02), excerpt: 'native' }
  const external = { url: 'https://example.org', rect: line('', 0.2), excerpt: 'external' }
  const s = sheet(
    [line('Eq. (1)', 0.1), line('Equation (2)', 0.2), line('Use Equation 2.', 0.3)],
    [original, external],
  )
  const places = [first, second]
  recoverAnchors(places, [s, sheet([line('x=y (1)', 0.1)])])
  recoverAnchors(places, [s, sheet([line('x=y (1)', 0.1)])])
  assert.deepEqual(places, [first, second])
  assert.equal(s.links.length, 3)
  assert.equal(s.links[0], original)
  assert.equal(s.links[1], external)
  assert.equal(s.links[2].to, second)
})

test('numbered citation groups use individual, metadata-bearing bibliography entries', () => {
  const s = sheet([
    line('See [1], [2] and [3].', 0.1),
    line('Previous work [1, 2] and [1–3].', 0.2),
    line('Avoid x[1], (2), [9], [2025], [1.0] and plain 1.', 0.3),
    line('8. REFERENCES', 0.4),
    line('[1] Brown, B. The first study. 2022.', 0.45),
    line('https://arxiv.org/abs/2209.00001', 0.47),
    line('[2]', 0.55, 0.1, 0.03),
    line('Green, G. Another study. 2023.', 0.55, 0.17, 0.53),
    line('[3] Gray, H. The final study. 2024.', 0.65),
    line('Appendix A', 0.8),
    line('Compare [2].', 0.85),
  ])
  const second = { ...named('cite.green', 0, 0.545), x: 0.07 }
  const places = [second]
  recoverAnchors(places, [s])
  identifyCitations(places, [s])
  assert.equal(places.filter((p) => p.kind === 'citation').length, 3)
  assert.equal(places.find((p) => p.kind === 'appendix')?.label, 'Appendix A')
  const first = s.links[0].to,
    third = s.links[2].to
  assert.equal(first.arxiv, '2209.00001')
  assert.match(second.detail, /Green/)
  assert.doesNotMatch(second.detail, /Gray/)
  assert.match(third.detail, /Gray/)
  assert.deepEqual(
    s.links.map((l) => l.to),
    [first, second, third, first, second, first, third, second],
  )
  assert.ok(s.links.every((l) => l.guessed))
})

test('requires bibliography evidence and avoids guesses for lone numbers or stray lists', () => {
  for (const entries of [
    ['[1] Jones, T. Alpha. 2020.', '[2] Lee, T. Beta. 2021.'],
    ['References', '[1] One item.'],
    ['References', '[4] Unknown. 2020.'],
    ['References', '1. Start here.', '2. End here.'],
    ['Bibliography', '[1] 5.0', '[2] 2.0'],
  ]) {
    const body = sheet([line('See [1], [2] or [4].', 0.1)])
    const places = []
    recoverAnchors(places, [body, sheet(entries.map((text, i) => line(text, 0.1 + 0.05 * i)))])
    assert.deepEqual(body.links, [])
    assert.deepEqual(places, [])
  }
})

test('adjacent and grouped citations cover the individual numbers in different fonts', async () => {
  const pdf = await PDFDocument.create()
  const text = 'Prior work [1][2] compares these techniques [1, 2] with earlier studies.'
  for (const face of [StandardFonts.TimesRoman, StandardFonts.Helvetica, StandardFonts.Courier]) {
    const font = await pdf.embedFont(face)
    const width = (s) => font.widthOfTextAtSize(s, 10) / 600
    const row = { ...line(text, 0.2, 0.1, width(text)), h: 10 / 800 }
    const s = sheet([
      row,
      line('References', 0.5),
      line('[1] A. Smith. Title. 2019.', 0.55),
      line('[2] B. Lee. Title. 2022.', 0.6),
    ])
    recoverAnchors([], [s])
    assert.equal(s.links.length, 4)
    for (const [i, match] of [...text.matchAll(/[12]/g)].entries()) {
      const center = row.x + width(text.slice(0, match.index)) + width(match[0]) / 2
      const { rect, to } = s.links[i]
      assert.ok(center >= rect.x && center <= rect.x + rect.w, face + ' ' + i)
      assert.ok(to.label.includes(match[0]))
    }
  }
})

test('handles one supported entry and numbered bibliography columns at the same height', () => {
  const body = sheet([line('See [1] or [2].', 0.1)])
  const one = sheet([line('Bibliography', 0.1), line('[1] Jones. Paper title. 2023.', 0.2)])
  recoverAnchors([], [body, one])
  assert.equal(body.links.length, 1)
  const columns = sheet([
    line('Works cited', 0.1),
    line('1. Jones. First paper. 2022.', 0.2, 0.1, 0.35),
    line('2. Lee. Second paper. 2024.', 0.2, 0.55, 0.35),
  ])
  const other = sheet([line('See [1] or [2].', 0.1)])
  const places = []
  recoverAnchors(places, [other, columns])
  identifyCitations(places, [other, columns])
  assert.equal(other.links.length, 2)
  assert.match(other.links[0].to.detail, /Jones/)
  assert.doesNotMatch(other.links[0].to.detail, /Lee/)
  assert.match(other.links[1].to.detail, /Lee/)
})

test('recognises unlinked figure lists, subfigures, supplementary tables and section references', () => {
  const body = sheet([
    line('See Figs. 1a, 2 and 3.', 0.1),
    line('Compare Tables S1 and IV with Table S2.', 0.2),
    line('In Figure 1, 2 volunteers left.', 0.3),
    line('See Sec. 3.2 and Appendix A.', 0.4),
    line('See Fig. 3.1 and Figure 20.', 0.5),
  ])
  const captions = sheet([
    line('Fig. 1: Estimates', 0.1),
    line('Figure 2. Means', 0.2),
    line('Table S1: Controls', 0.3),
    line('TABLE IV', 0.4),
    line('Section 3.2 — Controls', 0.5),
    line('Appendix A', 0.6),
  ])
  const namedFigure = { ...named('figure.caption.8', 1, 0.7), label: 'Figure 3' }
  const places = [namedFigure]
  recoverAnchors(places, [body, captions])
  assert.deepEqual(targets(body), [
    'Figure 1',
    'Figure 2',
    'Figure 3',
    'Table S1',
    'Table IV',
    'Figure 1',
    'Section 3.2',
    'Appendix A',
  ])
  assert.equal(body.links[2].to, namedFigure)
  assert.ok(
    body.links.every(
      (l, i) =>
        l.guessed &&
        l.rect.w > 0 &&
        body.links.slice(i + 1).every((other) => !overlap(l.rect, other.rect)),
    ),
  )
  assert.deepEqual(captions.links, [])
})

test('ambiguous captions, neighbouring prose and external annotations do not create extra links', () => {
  const external = { url: 'https://example.org', rect: line('', 0.2), excerpt: 'external' }
  const body = sheet(
    [
      line('Table 1 and Figure 2 are ambiguous.', 0.1),
      line('Compare Figure 3.', 0.2),
      line('Figure 4.1 shows the results.', 0.3),
      line('Also see Figure 4.', 0.4),
      line('Fig. 2a also has two possible destinations.', 0.5),
    ],
    [external],
  )
  const captions = sheet([
    line('Table 1. Means', 0.12),
    line('Table 1. Other means', 0.24),
    line('Figure 2a. A result', 0.4),
    line('Figure 2a. Another result', 0.5),
    line('Figure 3. Charts', 0.6),
  ])
  const places = [
    named('figure.2', 1, 0.65),
    { ...named('figure.caption.7', 1, 0.81), label: 'Figure 2' },
  ]
  recoverAnchors(places, [body, captions])
  assert.deepEqual(body.links, [external])
  assert.equal(places.length, 3)
})

test('reconnects raw destinations only when a unique target matches', () => {
  const left = { ...named('cite.first', 1, 0.2), x: 0.14 }
  const right = { ...named('cite.second', 1, 0.2), x: 0.55 }
  const eq = named('equation.4', 1, 0.4)
  const fig = named('figure.1', 1, 0.8)
  const pointers = [
    { ...pagePlace(1, 0.2), x: 0.55 },
    pagePlace(1, 0.2),
    pagePlace(1, 0.4),
    pagePlace(1, 0.6),
    pagePlace(1, 0.8),
  ]
  const s = sheet(
    [],
    pointers.map((to, i) => ({ to, rect: line('', 0.1 + i * 0.05), excerpt: '' })),
  )
  recoverAnchors([left, right, eq, fig], [s])
  assert.deepEqual(
    s.links.map((l) => l.to),
    [right, pointers[1], eq, pointers[3], fig],
  )
  assert.ok(s.links.every((l) => !l.guessed))
})
