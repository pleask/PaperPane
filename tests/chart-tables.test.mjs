import assert from 'node:assert/strict'
import test from 'node:test'
import { asCSV, blank, makePlot, quantity, spreadsheetCell, startAxes } from '../src/chartData.ts'
import { extractGrid, readPdfData } from '../src/chartExtract.ts'

const cell = (text, x, y, w = 20, h = 10) => ({ text, x, y, w, h })
const area = { x: 10, y: 30, w: 450, h: 400 }
const values = (grid) => grid.rows.map((row) => row.map((c) => c.text))
const table = (rows) => ({ source: 'table', header: true, rows: rows.map((r) => r.map(blank)) })
const chart = (grid, kind = 'Bar') => makePlot(grid, { kind, x: 0, y: 1 })
const figure = (items) => extractGrid(items, area, 'figure')

test('Keep the original table positions across missing cells, right alignment and shuffled runs', () => {
  const grid = extractGrid(
    [
      cell('Table 3. Tests', 20, 35, 85),
      cell('Group', 25, 55),
      cell('Loss', 170, 55, 40),
      cell('Speed', 270, 55, 40),
      cell('First', 25, 85),
      cell('1.0', 190, 85),
      cell('2', 300, 85, 10),
      cell('Second', 25, 105, 30),
      cell('3', 300, 105, 10),
      cell('Last', 25, 125),
    ].reverse(),
    area,
    'table',
  )
  assert.equal(grid.source, 'table')
  assert.equal(grid.header, true)
  assert.deepEqual(values(grid), [
    ['Group', 'Loss', 'Speed'],
    ['First', '1.0', '2'],
    ['Second', '', '3'],
    ['Last', '', ''],
  ])
  assert.equal(grid.rows[2][1].original, undefined)
  assert.deepEqual(grid.rows[2][2].original.box, { x: 290 / 450, y: 75 / 400, w: 10 / 450, h: 10 / 400 })
  assert.deepEqual(startAxes(grid), { x: 0, y: 2 })
  assert.equal(asCSV(grid.rows), 'Group,Loss,Speed\r\nFirst,1.0,2\r\nSecond,,3\r\nLast,,')
  assert.equal(chart(grid).points[2].y, undefined)
})

test('Ambiguous alignment, clipped text, scans and oversized input permit manual entry only', () => {
  const headings = [cell('Name', 20, 50), cell('A', 100, 50), cell('B', 160, 50)]
  for (const rows of [
    [],
    [...headings, cell('a', 20, 75), cell('15', 130, 75)],
    [...headings, cell('a', 20, 75), cell('10', 100, 75), cell('12', 128, 75)],
    [...headings, cell('a', 20, 75), cell('15', 100, 75), cell('123', 450, 75, 18)],
    [...headings, cell('x'.repeat(501), 20, 75), cell('1', 100, 75)],
    [...headings, ...Array.from({ length: 3001 }, () => cell('3', 100, 80))],
  ])
    assert.equal(extractGrid(rows, area, 'table').source, 'manual')
})

test('PDF text comes from the original runs before superscript normalisation and PDF column joins', async () => {
  let raw
  const page = {
    getViewport: () => ({
      width: 400,
      height: 600,
      scale: 1,
      convertToViewportPoint: (x, y) => [x, 600 - y],
    }),
    async getTextContent(opts) {
      raw = opts.disableNormalization
      return {
        items: [
          ['Group', 30, 500],
          ['Scale', 130, 500],
          ['Period', 230, 500],
          ['A', 30, 480],
          ['10³', 130, 480],
          ['1', 230, 480],
          ['2', 240, 480],
          ['B', 30, 460],
          ['20¹', 130, 460],
          ['12', 230, 460],
          ['Other page text', 30, 350],
        ].map(([str, x, y]) => ({ str, transform: [10, 0, 0, 10, x, y], width: 10 })),
      }
    },
  }
  const grid = await readPdfData(page, { x: 0, y: 0, w: 1, h: 0.28 }, 'table')
  assert.equal(raw, true)
  assert.deepEqual(values(grid), [
    ['Group', 'Scale', 'Period'],
    ['A', '10³', '1 2'],
    ['B', '20¹', '12'],
  ])
  assert.match(chart(grid), /B2/)
  assert.match(makePlot(grid, { kind: 'Bar', x: 0, y: 2 }), /C2/)
})

test('Read printed horizontal and vertical bar labels, never their axis ticks', () => {
  const horizontal = [
    cell('Old', 25, 90),
    cell('80%', 210, 90),
    cell('New', 25, 120),
    cell('90%', 240, 120),
    cell('0%', 100, 155),
    cell('50%', 175, 155),
    cell('100%', 250, 155),
  ]
  const grid = figure(horizontal)
  assert.equal(grid.source, 'labels')
  assert.deepEqual(values(grid), [
    ['Category', 'Value'],
    ['Old', '80%'],
    ['New', '90%'],
  ])
  assert.equal(grid.rows[1][1].original.text, '80%')
  const vertical = [
    cell('100', 25, 55),
    cell('50', 25, 110),
    cell('0', 25, 165),
    cell('55', 118, 107),
    cell('88', 205, 72),
    cell('Old', 120, 180),
    cell('New', 204, 180),
  ]
  assert.deepEqual(values(figure(vertical)), [
    ['Category', 'Value'],
    ['Old', '55'],
    ['New', '88'],
  ])
  for (const extra of [
    [cell('Middle', 25, 105)],
    [cell('Third', 25, 135), cell('40', 170, 135), cell('60', 230, 135)],
    [cell('99', 335, 120)],
  ])
    assert.equal(figure([...horizontal, ...extra]).source, 'manual')
  assert.equal(extractGrid(vertical.slice(3), area, 'region').source, 'labels')
  assert.equal(
    extractGrid(
      [
        cell('50', 30, 50),
        cell('25', 30, 75),
        cell('0', 30, 100),
        cell('1', 120, 100),
        cell('2', 210, 100),
      ],
      area,
      'region',
    ).source,
    'manual',
  )
  assert.equal(figure([...vertical, cell('80', 208, 110)]).source, 'manual')
  assert.equal(figure(vertical.filter((w) => !['55', '88'].includes(w.text))).source, 'manual')
  assert.equal(
    figure([cell('50', 120, 80), cell('100', 200, 80), cell('A', 120, 115), cell('B', 200, 115)]).source,
    'manual',
  )
})

test('Preserve decimal, scientific and percent notation and reject unsupported precision, units or annotations', () => {
  assert.deepEqual(quantity('−1.2e−3 ms'), { value: -0.0012, unit: 'ms' })
  assert.deepEqual(quantity('85.0%'), { value: 85, unit: '%' })
  assert.deepEqual(quantity('.15 mg/dL'), { value: 0.15, unit: 'mg/dL' })
  for (const text of [
    '<.01',
    '12±3',
    '1.000,23',
    '1,000',
    '10³',
    '1e',
    '−',
    '84**',
    '2a',
    '14°N',
    '1/2',
    '1 2',
    '3–6',
    '2e900',
    '1e-500',
    '9007199254740993',
  ])
    assert.equal(quantity(text), undefined, text)
  const grid = table([
    ['Trial', 'Time (ms)'],
    ['A', '20'],
    ['B', '30 ms'],
  ])
  assert.equal(chart(grid).yLabel, 'Time (ms)')
  grid.rows[1][1].text = '1s'
  assert.match(chart(grid), /units/)
  grid.rows[1][1].text = '20±1'
  assert.match(chart(grid), /B2/)
  grid.rows[1][1].text = '1s'
  grid.rows[2][1].text = '2s'
  grid.rows[0][1].text = 'Results'
  assert.equal(chart(grid).yLabel, 'Results (s)')
  const percents = table([
    ['Group', 'Accuracy (%)'],
    ['A', '0.9'],
    ['B', '85.0%'],
  ])
  assert.equal(chart(percents).percentage, true)
  assert.deepEqual(
    chart(percents).points.map((p) => p.y),
    [0.9, 85],
  )
  percents.rows[0][1].text = 'Results'
  assert.match(chart(percents), /units/)
})

test('Lines preserve gaps and require increasing X, scatter accepts arbitrary order', () => {
  const grid = table([
    ['Time', 'Score'],
    ['1', '−2'],
    ['2', 'N/A'],
    ['3', '3.0'],
  ])
  assert.deepEqual(
    chart(grid, 'Line').points.map((p) => p.y),
    [-2, undefined, 3],
  )
  grid.rows[3][0].text = '0'
  assert.match(chart(grid, 'Line'), /increasing/)
  assert.deepEqual(
    chart(grid, 'Scatter').points.map((p) => p.x),
    [1, 2, 0],
  )
  grid.rows[3][0].text = ''
  assert.match(chart(grid, 'Bar'), /A4/)
  assert.match(chart(grid, 'Scatter'), /A4/)
  assert.match(makePlot(grid, { kind: 'Line', x: 1, y: 1 }), /different columns/)
  assert.deepEqual(
    startAxes(
      table([
        ['Score', 'Model'],
        ['2.0', 'Blue'],
        ['3.5', 'Red'],
      ]),
    ),
    { x: 1, y: 0 },
  )
})

test('CSV preserves printed strings and quotes or neutralises spreadsheet control syntax', () => {
  const grid = table([
    ['Name', 'Value'],
    ['A, "quoted"', '-2.0e-3'],
    ['=2+2', '+3'],
    ['x\ny', ''],
  ])
  assert.equal(asCSV(grid.rows), 'Name,Value\r\n"A, ""quoted""",-2.0e-3\r\n\'=2+2,+3\r\n"x\ny",')
  for (const s of ['+SUM(A1)', '-1+2', '@foo', '\u200B=1', '  =foo', '＝foo', '－1+2'])
    assert.equal(spreadsheetCell(s), "'" + s)
  assert.equal(spreadsheetCell('\t=2+2'), '"\'\t=2+2"')
  assert.equal(spreadsheetCell('0;=2+2'), '"0;=2+2"')
})
