import test from 'node:test'
import assert from 'node:assert/strict'
import { printedHeadings } from '../src/headings.ts'
import { readingParts, sectionAt, sectionSlices } from '../src/sections.ts'

const line = (text, y, x = 0.1, w = 0.35, h = 0.013) => ({ text, x, y, w, h })
const sheet = (rows) => ({ rows, width: 612, height: 792, links: [], indexed: true, label: '1' })
const parse = (...pages) => printedHeadings(readingParts(pages.map(sheet)))
const prose = 'In the experiment we compare the following conditions.'
const heading = (text, y, x = 0.1) => line(text, y, x, 0.3, 0.017)

test('untagged two-column PDFs recover the method on the right before the next page', () => {
  const left = [heading('2 Background and Notation', 0.26), line(prose, 0.3), line(prose, 0.318)]
  const right = [
    heading('3 Transforming vectors', 0.12, 0.53),
    heading('across models', 0.14, 0.56),
    line(prose, 0.18, 0.53),
    line(prose, 0.198, 0.53),
  ]
  const sheets = [
    sheet([...right, ...left]),
    sheet([line(prose, 0.1), heading('4 Experiments', 0.3), line('A different claim.', 0.35)]),
  ]
  const outline = printedHeadings(readingParts(sheets))
  assert.deepEqual(
    outline.map((t) => t.key),
    ['section.2', 'section.3', 'section.4'],
  )
  const section = outline[1]
  assert.equal(section.detail, 'Transforming vectors across models')
  assert.equal(section.x, 0.53)
  assert.equal(sectionAt({ sheets, outline }, { page: 0, x: 0.56, y: 0.19 }).key, section.key)
  const clips = sectionSlices({ sheets, outline }, section)
  assert.deepEqual(
    clips.map((c) => c.page),
    [0, 1],
  )
  assert.equal(clips[1].rows.at(-1).text, prose)
})

test('split heading runs, nested subsections and a small reference heading', () => {
  const found = parse([
    heading('1 Introduction', 0.1),
    line(prose, 0.14),
    heading('Contributions', 0.2),
    line(prose, 0.24),
    heading('2 Method', 0.3),
    line(prose, 0.34),
    line('2.3', 0.4, 0.1, 0.03, 0.015),
    line('Stability selection', 0.4, 0.16, 0.24, 0.015),
    line(prose, 0.44),
    line('Reference', 0.5, 0.1, 0.08, 0.011),
    line('Smith, 2017. Study of the method.', 0.54),
  ])
  assert.deepEqual(
    found.map((x) => [x.key, x.depth]),
    [
      ['section.1', 0],
      ['heading.contributions', 1],
      ['section.2', 0],
      ['subsection.2.3', 1],
      ['heading.reference', 0],
    ],
  )
  assert.equal(found[3].detail, 'Stability selection')
})

test('the bibliography may be followed by appendices, but list numbering does not restart the main paper', () => {
  const found = parse([
    heading('1 Introduction', 0.1),
    line(prose, 0.16),
    heading('References', 0.24),
    line('1. Colour and perception in plants.', 0.3),
    line('2. A survey of entropy.', 0.36),
    heading('Appendix A', 0.45),
    heading('A.1 Examples', 0.5),
    line(prose, 0.55),
    heading('B Additional results', 0.61),
    heading('1 Claims', 0.72),
    line(prose, 0.78),
  ])
  assert.deepEqual(
    found.map((x) => x.key),
    ['section.1', 'heading.references', 'appendix.A', 'subsection.A.1', 'appendix.B'],
  )
  assert.equal(found[2].kind, 'appendix')
  assert.equal(found[3].depth, 1)
})

test('contents, small-cap titles, chart labels, years and numbered instructions do not create false anchors', () => {
  const found = parse([
    heading('R EPRESENTATIONS ACROSS MODELS', 0.06),
    line('1 Introduction', 0.14, 0.1, 0.18),
    line('2', 0.14, 0.4, 0.04),
    line('References', 0.18, 0.1, 0.18),
    line('9', 0.18, 0.4, 0.04),
    line('1. Obtain the data.', 0.28),
    line('2. Obtain a second split.', 0.32),
    line('2026 Evaluation of performance', 0.4),
    line('2.40', 0.48, 0.1, 0.04, 0.01),
    line('2.50', 0.48, 0.22, 0.04, 0.01),
    line('1 = 1', 0.52),
    line(prose, 0.62),
    line(prose, 0.64),
    heading('1 Introduction', 0.7),
    line(prose, 0.75),
    heading('2 Methods', 0.83),
    line(prose, 0.88),
  ])
  assert.deepEqual(
    found.map((x) => x.key),
    ['section.1', 'section.2'],
  )
  assert.equal(found[0].y, 0.7)
})
test('small-cap appendix continuation keeps the shorter second line and stops at prose', () => {
  const found = parse([
    heading('References', 0.1),
    heading('A EXPERIMENTS', 0.25),
    line(prose, 0.3),
    line('A.1 DETAILS OF THE', 0.4),
    line('ESTIMATION PROCEDURE', 0.416, 0.142, 0.22, 0.01),
    line(prose, 0.46),
  ])
  assert.equal(found.at(-1).detail, 'DETAILS OF THE ESTIMATION PROCEDURE')
})

test('conventional unnumbered headings require typographic separation and ordinary text does not qualify', () => {
  const found = parse([
    heading('Introduction', 0.1),
    line(prose, 0.14),
    line('Summary', 0.16),
    heading('Methods', 0.25),
    line(prose, 0.29),
    heading('Results and discussion', 0.4),
    line(prose, 0.45),
    heading('References', 0.56),
    heading('Appendix 1', 0.7),
    line(prose, 0.78),
  ])
  assert.deepEqual(
    found.map((x) => x.label),
    ['Introduction', 'Methods', 'Results and discussion', 'References', 'Appendix 1'],
  )
})
