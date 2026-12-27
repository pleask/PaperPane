import test from 'node:test'
import assert from 'node:assert/strict'
import { named } from '../src/core.ts'
import { evidenceFor } from '../src/evidence.ts'

const line = (text, y, x = 0.12, w = 0.7, h = 0.012) => ({ text, x, y, w, h })
const sheet = (rows, links = []) => ({ rows, links, indexed: true, label: '1', width: 600, height: 800 })
const document = (sheets, places = []) => ({
  sheets,
  places,
  outline: places.filter((x) => x.kind === 'section'),
  ready: true,
})
const citation = (key) => ({ ...named('cite.' + key, 3, 0.5), label: 'Lee et al. (2025)' })
const link = (to, y, x = 0.29) => ({ to, rect: { x, y, w: 0.05, h: 0.011 }, excerpt: to.label })

test('the exact quoted text, rectangles, section and citation on those lines stay together', () => {
  const cited = citation('lee2025a'),
    elsewhere = citation('lee2025b')
  const rows = [
    line('2.1 Measuring calibrations', 0.1, 0.12, 0.4, 0.019),
    line('To measure the effect of the inter-', 0.15, 0.12, 0.33),
    line('vention, we resampled all tasks (Lee et al., 2025).', 0.165, 0.12, 0.33),
    line('This separate paragraph cites a different paper (Lee et al., 2025).', 0.26),
    line('We left the unrelated results in the second column.', 0.15, 0.55, 0.32),
  ]
  const s = sheet(rows, [
    link(cited, 0.165),
    link(cited, 0.165, 0.35),
    link(elsewhere, 0.26),
    link(elsewhere, 0.15, 0.7),
  ])
  const section = { ...named('subsection.2.1', 0, 0.1), detail: 'Measuring calibrations' }
  const book = document([s], [section])
  const [e] = evidenceFor(book, 'intervention resampled', 1)
  assert.equal(
    e.text,
    'To measure the effect of the intervention, we resampled all tasks (Lee et al., 2025).',
  )
  assert.deepEqual(
    e.to.boxes,
    rows.slice(1, 3).map(({ text, ...rect }) => rect),
  )
  assert.deepEqual(e.refs, [cited])
  assert.equal(e.section.key, section.key)
  assert.equal(e.to.page, 0)
  assert.equal(e.to.kind, 'passage')
})

test('a broad question about method origins retrieves a whole table and all linked sources, in PDF order', () => {
  const refs = Array.from({ length: 6 }, (_, i) => citation('method' + i))
  const target = named('table.caption.24', 0, 0.1)
  const rows = [
    line('Table 2: Methods used to compare forecasts.', 0.104),
    line('Code', 0.13, 0.12, 0.12),
    line('Description', 0.13, 0.39, 0.19),
  ]
  const links = []
  for (const [i, ref] of refs.entries()) {
    const y = 0.15 + 0.03 * i
    rows.push(
      line('M' + (i + 1) + ' Method', y, 0.12, 0.12),
      line('Forecast with a separate', y, 0.39, 0.24),
      line('basis (Lee et al., 2025).', y + 0.014, 0.39, 0.25),
    )
    links.push(link(ref, y + 0.014, 0.5), link(ref, y + 0.014, 0.58))
  }
  rows.push(line('A different paragraph describes a protocol.', 0.42))
  links.push(link(citation('unrelated'), 0.42))
  const book = document([sheet(rows, links)], [target])
  const [e] = evidenceFor(book, 'How was each method compared here introduced in the original paper?', 1)
  assert.equal(e.to.key, target.key)
  assert.equal(e.to.label, 'Table 2')
  assert.match(e.text, /M1 Method \| Forecast with a separate basis/)
  assert.match(e.text, /M6 Method \| Forecast with a separate basis/)
  assert.doesNotMatch(e.text, /different paragraph/)
  assert.deepEqual(e.refs, refs)
  assert.equal(evidenceFor(book, 'Explain Table 2', 1)[0].to.key, target.key)
})

test('a table separated by wide padding includes aligned rows and ends before the next heading', () => {
  const rows = [line('Table 4. Comparing the data across 120 examples.', 0.12, 0.12, 0.66, 0.017)]
  for (const [i, values] of [
    ['Model', 'Score', 'Pass'],
    ['A', '18%', '30%'],
    ['B', '90%', '55%'],
  ].entries()) {
    values.forEach((v, k) => rows.push(line(v, 0.18 + 0.046 * i, 0.12 + 0.26 * k, 0.11, 0.015)))
  }
  rows.push(line('Discussion of a different topic follows.', 0.37))
  const [e] = evidenceFor(document([sheet(rows)], [named('table.4', 0, 0.12)]), 'Table 4', 1)
  assert.match(e.text, /A \| 18% \| 30%\nB \| 90% \| 55%/)
  assert.doesNotMatch(e.text, /different topic/)
})

test('an explicit figure or equation wins even with a different internal numbering scheme', () => {
  const fig = named('figure.caption.99', 0, 0.15)
  const formula = named('equation.3.4', 0, 0.35)
  const book = document(
    [
      sheet([
        line('Figure 1. Relative change in errors.', 0.15),
        line('The estimate from Figure 1 is defined in Equation (2).', 0.25),
        line('z = (a - b) / a', 0.36, 0.35, 0.24),
        line('(2)', 0.36, 0.82, 0.03),
      ]),
    ],
    [fig, formula],
  )
  const [f] = evidenceFor(book, 'Fig. 1', 1)
  assert.equal(f.to.label, 'Figure 1')
  assert.equal(f.to.key, fig.key)
  const [e] = evidenceFor(book, 'How do I read Eq. (2)?', 1)
  assert.equal(e.to.label, 'Equation 2')
  assert.match(e.text, /z = \(a - b\)/)
  assert.equal(e.to.key, formula.key)
})

test('a nearby body link identifies the section that discusses a float printed above its heading', () => {
  const fig = named('figure.1', 0, 0.13),
    methods = { ...named('section.2', 0, 0.28), label: 'Safety analysis' }
  const s = sheet(
    [
      line('Figure 1. Diagram of the spread.', 0.13),
      line('2 Safety analysis', 0.28, 0.12, 0.38, 0.022),
      line('Our safety analysis in Figure 1 shows a large effect.', 0.33),
    ],
    [link(fig, 0.33)],
  )
  const [e] = evidenceFor(document([s], [fig, methods]), 'What is shown in Figure 1?', 1)
  assert.equal(e.section.key, 'section.2')
})

test('bare method search prioritises definition over speculative future uses and ignores references', () => {
  const book = document(
    [
      sheet([
        line('2 Methods', 0.08, 0.12, 0.3, 0.018),
        line('Formally, we define shape matching as a weighted fit between two representations.', 0.14),
      ]),
      sheet([
        line('3 Conclusion', 0.08, 0.12, 0.3, 0.018),
        line(
          'Shape matching and other forms of shape matching may one day be useful in practice.',
          0.14,
        ),
      ]),
      sheet([
        line('References', 0.08, 0.12, 0.3, 0.018),
        line('Lee et al. Shape matching, shape matching and more shape matching. 2015.', 0.14),
      ]),
    ],
    ['Methods', 'Conclusion', 'References'].map((label, i) => ({
      ...named('section.' + (i + 2), i, 0.08),
      label,
    })),
  )
  const hits = evidenceFor(book, 'shape matching', 9)
  assert.equal(hits[0].to.page, 0)
  assert.ok(!hits.some((e) => e.to.page === 2))
  assert.equal(evidenceFor(book, 'shape matching', 1).length, 1)
  assert.deepEqual(evidenceFor(book, '   ', 4), [])
  assert.deepEqual(evidenceFor(book, 'shape matching', 0), [])
  assert.deepEqual(evidenceFor(book, 'vaporisation', 4), [])
})

test('ranks an equation by the lines that introduce it without including them in the formula', () => {
  const book = document(
    [
      sheet([
        line('The metric below is used for the average return on investment.', 0.3),
        line('R = E(Y) / E(Z)', 0.35, 0.35, 0.24),
        line('(1)', 0.35, 0.82, 0.03),
        line('To obtain the calibration gradient we instead compute', 0.44),
        line('R = E(X) + E(Z)', 0.49, 0.35, 0.24),
        line('(2)', 0.49, 0.82, 0.03),
      ]),
    ],
    [named('equation.1', 0, 0.35), named('equation.2', 0, 0.49)],
  )
  const [e] = evidenceFor(book, 'Which equation defines the calibration gradient?', 1)
  assert.equal(e.to.label, 'Equation 2')
  assert.match(e.text, /E\(X\)/)
  assert.doesNotMatch(e.text, /gradient/)
})

test('questions about counts favour the original definition over a later subgroup', () => {
  const book = document([
    sheet([line('For the first experiment we test all 135 treatments on the same examples.', 0.2)]),
    sheet([line('Across these three treatments, the smaller model is particularly sensitive.', 0.2)]),
  ])
  const [e] = evidenceFor(book, 'How many treatments did you test?', 1)
  assert.match(e.text, /135 treatments/)
})

test('the final line of a spanning table cell stays with its explanation', () => {
  const book = document(
    [
      sheet([
        line('Table 1: Variants of both interventions.', 0.1),
        line('M1 Offset', 0.14, 0.12, 0.12),
        line('Both methods use only', 0.14, 0.43, 0.25),
        line('the earlier measurements.', 0.154, 0.43, 0.25),
        line('M2 Gain', 0.156, 0.12, 0.12),
      ]),
    ],
    [named('table.1', 0, 0.1)],
  )
  const [e] = evidenceFor(book, 'Table 1', 1)
  assert.match(e.text, /M1 Offset \| Both methods use only the earlier measurements\.\nM2 Gain/)
})

test('a matching heading does not displace the procedure described under it', () => {
  const section = {
    ...named('subsection.2.1', 0, 0.08),
    detail: 'Learning multiple temporal representations',
  }
  const book = document(
    [
      sheet([
        line('2.1 Learning multiple temporal representations', 0.08, 0.12, 0.5, 0.019),
        line('We learn multiple temporal representations with the following procedure:', 0.13),
        line('• Input: All observations ordered chronologically.', 0.155, 0.18),
      ]),
    ],
    [section],
  )
  const hits = evidenceFor(book, 'Learning multiple temporal representations', 3)
  assert.equal(hits.length, 1)
  assert.match(hits[0].text, /following procedure: • Input: All observations/)
})

test('generic results questions retain useful evidence even after removing common search terms', () => {
  const result = { ...named('section.4', 1, 0.08), detail: 'Results' }
  const book = document(
    [
      sheet([line('In the introduction we describe the interventions under study.', 0.2)]),
      sheet([
        line('4 Results', 0.08),
        line('Across all tasks, performance rose by three points.', 0.13),
      ]),
    ],
    [result],
  )
  for (const q of ['What are the results?', 'How do different methods compare?']) {
    const [e] = evidenceFor(book, q, 1)
    assert.equal(e.section?.key, result.key)
    assert.match(e.text, /rose by three points/)
  }
})

test('looking up a setting matches split PDF subscripts and preserves the original line', () => {
  const text = 'The parameters β ₁ and β ₂ control how quickly the two averages decay.'
  const book = document([
    sheet([line(text, 0.12), line('A baseline run used a constant learning rate.', 0.45)]),
  ])
  for (const query of ['β1 β2', 'beta1 beta2', 'β_1 β_2', 'beta_{1} beta_{2}']) {
    const [result] = evidenceFor(book, query, 3, 'explanation')
    assert.equal(result.to.page, 0)
    assert.equal(result.text, text.normalize('NFKC'))
    assert.equal(book.sheets[0].rows[0].text, text)
  }
})

test('a query about update equations makes room for prose instead of many copies of one equation', () => {
  const definition = 'The decay parameters control how quickly moving averages respond to new inputs.'
  const eqs = Array.from({ length: 6 }, (_, i) => ({
    ...named('equation.' + (i + 1), 1, 0.2 + i * 0.018),
    x: 0.43,
  }))
  const math = eqs.flatMap((eq, i) => [
    line('a = b + c', eq.y, 0.43, 0.19),
    line('(' + (i + 1) + ')', eq.y, 0.85, 0.03),
  ])
  const book = document([sheet([line(definition, 0.2)]), sheet(math)], eqs)
  const results = evidenceFor(
    book,
    'decay parameters moving averages update equations',
    3,
    'explanation',
  )
  assert.equal(results[0].text, definition)
  assert.equal(new Set(results.map((item) => item.text)).size, results.length)
  assert.equal(evidenceFor(book, 'equations', 1)[0].to.kind, 'equation')
})
