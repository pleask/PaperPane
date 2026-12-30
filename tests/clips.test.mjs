import test from 'node:test'
import assert from 'node:assert/strict'
import { clipBounds, clipContinuations, clipLabel } from '../src/clips.ts'
import { clipGeometry } from '../src/clipGeometry.ts'
import { named } from '../src/core.ts'

const line = (text, y, x = 0.1, w = 0.8, h = 0.014) => ({ text, y, x, w, h })
const book = (...pages) => ({ sheets: pages.map((rows) => ({ rows })) })
const ends = (r) => r.y + r.h
const right = (r) => r.x + r.w

// Synthetic ink distinguishes solid artwork and thin rules from text. No PDF
// or local paper is needed for these fixtures.
function mask(rows, ...objects) {
  const width = 700,
    height = 1000
  const ink = new Uint8Array(width * height)
  for (const r of rows.concat(objects)) {
    for (let y = Math.round(r.y * height); y < Math.round(ends(r) * height); y++) {
      for (let x = Math.round(r.x * width); x < Math.round(right(r) * width); x++)
        if (!r.text || x % 5) ink[y * width + x] = 1
    }
  }
  return { width, height, ink }
}

test('both an artwork anchor and a caption anchor keep the whole figure and both caption lines', () => {
  const rows = [
    line('Previous paragraph immediately before the diagram.', 0.156),
    line('Figure 2. A diagram with two panels.', 0.484, 0.1, 0.44, 0.018),
    line('The second panel reports the change from baseline.', 0.513, 0.1, 0.73, 0.016),
    line('3. Results', 0.59),
  ]
  const art = line('', 0.21, 0.1, 0.8, 0.255)
  for (const y of [0.204, 0.478]) {
    const to = named('figure.2', 0, y)
    const box = clipGeometry(rows, to, mask(rows, art))
    assert.ok(box.y > 0.17 && box.y < art.y && ends(box) > 0.529 && ends(box) < 0.59)
    assert.ok(box.x < art.x && right(box) > right(art))
    assert.deepEqual(clipLabel(book(rows), to), {
      label: 'Figure 2',
      detail: 'A diagram with two panels. The second panel reports the change from baseline.',
    })
  }
})

test('a large printed heading just above a chart stays out of the preview', () => {
  const rows = [
    line('A closer look at accuracy', 0.133, 0.098, 0.5, 0.036),
    line('Figure 1. Accuracy on the same questions.', 0.484, 0.098, 0.5, 0.018),
  ]
  const box = clipGeometry(
    rows,
    named('figure.1', 0, 0.2),
    mask(rows, line('', 0.209, 0.098, 0.8, 0.257)),
  )
  assert.ok(box.y > 0.169 && box.y < 0.209)
  assert.ok(ends(box) > 0.5)
})

test('a diagram separated by white space keeps its title and caption instead of the next paragraph', () => {
  const rows = [
    line('First comparison', 0.09, 0.23, 0.18, 0.011),
    line('Second comparison', 0.09, 0.59, 0.18, 0.011),
    line('Figure 2: Two different methods for comparing the results', 0.346, 0.176, 0.65, 0.013),
    line('of this experiment.', 0.36, 0.176, 0.23, 0.013),
    line('This is the next paragraph that continues after the figure.', 0.401, 0.176, 0.65, 0.013),
    line('It belongs with the rest of the text.', 0.415, 0.176, 0.3, 0.013),
  ]
  const ink = mask(rows, line('', 0.105, 0.286, 0.48, 0.183), line('', 0.291, 0.59, 0.12, 0.01))
  const box = clipGeometry(rows, named('figure.2', 0, 0.346), ink)
  assert.ok(box.y < 0.09 && box.y > 0.06)
  assert.ok(ends(box) > 0.373 && ends(box) < 0.401)
  assert.ok(box.x < 0.176 && right(box) > 0.826)
})

test('stacked panels include a multi-series legend near the page edge and exclude surrounding prose', () => {
  const rows = [
    line('First series k=1, second series k=2, third series k=3', 0.063, 0.25, 0.5, 0.01),
    line('Another series k=4, new series k=5, last series k=6', 0.077, 0.25, 0.5, 0.01),
    line('(a) First result', 0.269, 0.16, 0.18, 0.01),
    line('Figure 1. Two rows of results.', 0.289, 0.08, 0.7, 0.011),
    line('This paragraph is separate from the figure that follows.', 0.343, 0.08, 0.83, 0.013),
    line('Another line overlaps in the rendered image.', 0.355, 0.08, 0.83, 0.013),
    line('Figure 2. A separate chart.', 0.524, 0.08, 0.7, 0.011),
  ]
  const ink = mask(
    rows,
    line('', 0.092, 0.095, 0.79, 0.089),
    line('', 0.19, 0.095, 0.79, 0.071),
    line('', 0.38, 0.095, 0.79, 0.112),
  )
  for (const y of [0.289, 0.083]) {
    const upper = clipGeometry(rows, named('figure.1', 0, y), ink)
    assert.ok(upper.y < 0.063 && ends(upper) < 0.343)
  }
  const lower = clipGeometry(rows, named('figure.2', 0, 0.524), ink)
  assert.ok(lower.y >= 0.368 && lower.y < 0.38)
})

test('a printed table number overrides an unrelated TeX caption counter', () => {
  const rows = [
    line('Table 6: Performance by model.', 0.23),
    line('Model', 0.251, 0.1, 0.05),
    line('Success rate', 0.251, 0.5, 0.13),
    line('A', 0.274, 0.1, 0.05),
    line('85', 0.274, 0.5, 0.02),
    line('Table 7: A different set of outcomes.', 0.327),
  ]
  const to = named('table.caption.12', 0, 0.224)
  assert.deepEqual(clipLabel(book(rows), to), { label: 'Table 6', detail: 'Performance by model.' })
  const box = clipGeometry(
    rows,
    to,
    mask(rows, line('', 0.246, 0.09, 0.82, 0.002), line('', 0.299, 0.09, 0.82, 0.002)),
  )
  assert.ok(box.y < 0.23 && ends(box) > 0.301 && ends(box) < 0.327)
  assert.ok(box.x < 0.09 && right(box) > 0.91)
})

test('a table with a caption below a closing rule keeps all rows', () => {
  const rows = [
    line('Before the table.', 0.23),
    line('Classes', 0.29, 0.23, 0.1),
    line('45', 0.313, 0.23, 0.1),
    line('Table 2: Class counts.', 0.35),
    line('After the table.', 0.4),
  ]
  const box = clipGeometry(
    rows,
    named('table.2', 0, 0.35),
    mask(rows, line('', 0.332, 0.23, 0.54, 0.002)),
  )
  assert.ok(box.y > 0.244 && box.y < 0.29 && ends(box) > 0.364 && ends(box) < 0.4)
})

test('multiline equations include their right-aligned number and exclude nearby prose, line numbers and the other column', () => {
  const rows = []
  for (let i = 0; i < 12; i++) {
    const y = 0.28 + i * 0.018
    rows.push(
      line(String(120 + i), y, 0.035, 0.028),
      line('The entire second column remains visible here.', y, 0.51, 0.38),
    )
  }
  rows.push(
    line('We compute the average,', 0.326, 0.1, 0.3),
    line('a + b + c', 0.35, 0.17, 0.19),
    line('= d + e', 0.371, 0.19, 0.17),
    line('(3)', 0.371, 0.45, 0.025),
    line('where the sum is taken over all observations.', 0.393, 0.1, 0.38),
  )
  const to = { ...named('equation.3', 0, 0.366), x: 0.45 }
  const box = clipGeometry(rows, to, mask(rows))
  assert.ok(box.x > 0.07 && box.x < 0.17 && right(box) > 0.475 && right(box) < 0.51)
  assert.ok(box.y > 0.34 && box.y < 0.35 && ends(box) > 0.385 && ends(box) < 0.393)
})

test('the bottom of a short paragraph can share a scan line with a tall equation', () => {
  const rows = [
    line('giving', 0.319, 0.11, 0.08),
    line('a = b', 0.339, 0.43, 0.18),
    line('(16)', 0.339, 0.85, 0.03),
  ]
  const box = clipGeometry(
    rows,
    { ...named('equation.16', 0, 0.334), x: 0.43 },
    mask(rows, line('', 0.33, 0.45, 0.005, 0.036)),
  )
  assert.ok(box.x > 0.19 && box.x < 0.43 && right(box) > 0.88)
  assert.ok(box.y < 0.33 && ends(box) > 0.365)
})

test('two adjacent equation numbers select different columns even on a sparse page', () => {
  const rows = [
    line('a + b = c', 0.35, 0.14, 0.19),
    line('(1)', 0.35, 0.45, 0.03),
    line('f(x) = y', 0.35, 0.54, 0.13),
    line('(A.3)', 0.35, 0.86, 0.04),
  ]
  const a = clipGeometry(rows, named('equation.1', 0, 0.35), mask(rows))
  const b = clipGeometry(rows, named('equation.A.3', 0, 0.35), mask(rows))
  assert.ok(right(a) < 0.51 && b.x > 0.5)
})

test('repeated headings continue a table without swallowing a new captioned table of identical shape', async () => {
  const headers = (y) => [line('Condition', y, 0.1, 0.12), line('Improvement', y, 0.54, 0.24)]
  const to = named('table.2', 0, 0.6),
    first = { x: 0.08, y: 0.59, w: 0.84, h: 0.34 }
  const source = [line('Table 2: Results.', 0.6), ...headers(0.652)]
  const continuation = [
    ...headers(0.11),
    line('High', 0.132, 0.1, 0.16),
    line('12.3', 0.132, 0.54, 0.08),
    line('A different section', 0.25),
  ]
  const [part] = await clipContinuations(book(source, continuation), to, first)
  assert.equal(part.page, 1)
  assert.ok(part.rect.y < 0.11 && ends(part.rect) > 0.146 && ends(part.rect) < 0.25)
  assert.deepEqual(
    await clipContinuations(
      book(source, [line('Table 3: Further results.', 0.08), ...continuation]),
      to,
      first,
    ),
    [],
  )
  assert.deepEqual(await clipContinuations(book(source, continuation), to, { ...first, h: 0.13 }), [])
})

test('text fallback stays in page bounds if a raster cannot be obtained', async () => {
  const rows = [line('a + b = c (7)', 0.984, 0.15, 0.78)]
  const t = named('equation.7', 0, 0.98)
  const box = await clipBounds(book(rows), t)
  assert.ok(box.y < 0.984 && ends(box) > 0.998 && ends(box) <= 1)
  assert.equal(clipLabel(book(rows), t).label, 'Equation 7')
  assert.equal(clipLabel(book([]), t), undefined)
})

test('small inline math runs do not truncate a caption or absorb the column headings', () => {
  const to = named('table.caption.7', 0, 0.3)
  const rows = [
    line('Table 3: Coefficients for each', 0.305),
    line('layer', 0.322, 0.1, 0.13),
    line('k', 0.319, 0.235, 0.008, 0.009),
    line('after rescaling.', 0.322, 0.25, 0.2),
    line('Model', 0.346, 0.1, 0.05),
    line('Coefficient', 0.346, 0.65, 0.11),
  ]
  assert.deepEqual(clipLabel(book(rows), to), {
    label: 'Table 3',
    detail: 'Coefficients for each layer k after rescaling.',
  })
})

test('a table above its caption stays separate from the chart or second table below it', () => {
  const rows = [
    line('Dataset', 0.11, 0.17, 0.13),
    line('Accuracy', 0.11, 0.54, 0.13),
    line('Birds', 0.13, 0.17, 0.07),
    line('84.2', 0.13, 0.54, 0.06),
    line('Flowers', 0.15, 0.17, 0.07),
    line('92.4', 0.15, 0.54, 0.06),
    line('Table 2: Accuracy by dataset, with one evaluation per model.', 0.18),
    line('The largest models were trained on a larger dataset.', 0.196),
    line('See Appendix A.', 0.212, 0.1, 0.19),
  ]
  const table = named('table.2', 0, 0.179)
  const rule = line('', 0.166, 0.12, 0.75, 0.002)
  for (const ink of [
    undefined,
    mask(rows, rule, line('', 0.246, 0.12, 0.75, 0.12)),
    mask(rows, rule, line('', 0.246, 0.12, 0.75, 0.002)),
  ]) {
    const box = clipGeometry(rows, table, ink)
    assert.ok(box.y < 0.11 && ends(box) > 0.226 && ends(box) < 0.246)
  }
  const plot = line('', 0.246, 0.12, 0.75, 0.12)
  rows.push(line('Figure 2: Evaluation by model size.', 0.386))
  const box = clipGeometry(rows, named('figure.2', 0, 0.386), mask(rows, rule, plot))
  assert.ok(box.y > 0.226 && box.y < plot.y && ends(box) > 0.4)
})

test('a solid panel above a top caption is not a table rule', () => {
  const rows = [
    line('Table 7: Images per class.', 0.31),
    line('Class', 0.342, 0.14, 0.08),
    line('Images', 0.342, 0.5, 0.08),
    line('Birds', 0.36, 0.14, 0.08),
    line('192', 0.36, 0.5, 0.08),
  ]
  const ink = mask(rows, line('', 0.12, 0.1, 0.8, 0.18), line('', 0.337, 0.1, 0.8, 0.002))
  const box = clipGeometry(rows, named('table.7', 0, 0.31), ink)
  assert.ok(box.y > 0.3 && box.y < 0.31 && ends(box) > 0.374)
})

test('a wrapped figure includes its caption without the adjoining paragraph', () => {
  const rows = Array.from({ length: 10 }, (_, i) =>
    line('The paragraph continues alongside the figure.', 0.18 + 0.016 * i, 0.16, 0.45),
  )
  rows.push(line('Figure 6: Images', 0.292, 0.63, 0.19), line('used for testing.', 0.308, 0.63, 0.19))
  const ink = mask(rows, line('', 0.174, 0.63, 0.19, 0.105))
  const to = named('figure.6', 0, 0.292)
  assert.equal(clipLabel(book(rows), to).detail, 'Images used for testing.')
  const box = clipGeometry(rows, to, ink)
  assert.ok(box.x > 0.61 && box.x < 0.63 && box.y < 0.174 && ends(box) > 0.322)
})

test('vertical grid lines may connect a whole table above its caption into one band', () => {
  const rows = [
    line('Model', 0.13, 0.12, 0.14),
    line('Score', 0.13, 0.54, 0.09),
    line('A', 0.15, 0.12, 0.02),
    line('84.1', 0.15, 0.54, 0.07),
    line('Table 1. Validation results.', 0.19),
    line('The following paragraph describes the next experiment.', 0.232),
  ]
  const ink = mask(
    rows,
    line('', 0.12, 0.1, 0.8, 0.002),
    line('', 0.12, 0.5, 0.002, 0.058),
    line('', 0.176, 0.1, 0.8, 0.002),
  )
  const box = clipGeometry(rows, named('table.1', 0, 0.19), ink)
  assert.ok(box.y < 0.12 && ends(box) > 0.204 && ends(box) < 0.232)
})

test('inline maths cannot turn a full-width equation into a right-column excerpt', () => {
  const rows = [
    line('An earlier paragraph in one column continues across the whole page.', 0.27, 0.16, 0.66),
    line('The following equation defines a positional embedding for a pixel.', 0.31, 0.16, 0.66),
    line('v = 2 x', 0.35, 0.18, 0.21),
    line('r = norm', 0.35, 0.445, 0.076),
    line('x, y, w = 1 (9)', 0.35, 0.535, 0.29),
    line('Here the squared length is used to express the relative distance.', 0.4, 0.16, 0.66),
  ]
  for (let n = 0; n < 4; n++) {
    const y = 0.47 + 0.02 * n
    rows.push(
      line('We use the parameters', y, 0.16, 0.32),
      line('in the next calculation', y, 0.55, 0.27),
    )
  }
  const target = { ...named('equation.3.9', 0, 0.34), x: 0.805 }
  for (const m of [undefined, mask(rows)]) {
    const box = clipGeometry(rows, target, m)
    assert.ok(box.x < 0.18 && right(box) > 0.82)
    assert.ok(box.y > 0.324 && ends(box) < 0.399)
  }
})

test('a wide caption above two columns does not pull prose into a right-column equation', () => {
  const rows = [
    line('Figure 1: A combined diagram above two columns of explanatory text.', 0.268, 0.08, 0.81),
    line('The introduction ends with another wide caption line.', 0.285, 0.08, 0.75),
    ...Array.from({ length: 8 }, (_, i) =>
      line('The left column contains the method description.', 0.31 + 0.017 * i, 0.08, 0.39),
    ),
    line('We update the parameters', 0.315, 0.51, 0.37),
    line('x = x + 1', 0.344, 0.62, 0.16),
    line('(2)', 0.344, 0.865, 0.026),
    line('The update uses a fixed coefficient.', 0.369, 0.51, 0.37),
  ]
  const box = clipGeometry(rows, { ...named('equation.2', 0, 0.34), x: 0.86 }, mask(rows))
  assert.ok(box.x > 0.5 && right(box) > 0.88)
})
