import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { named, pagePlace } from '../src/core.ts'
import { cardEvidence, regionQuote } from '../src/cardEvidence.ts'
import { visualEvidence, regionClipboardImage } from '../src/visualEvidence.ts'
import { regionBetween } from '../src/lineRange.ts'

const line = (text, y, x = 0.1, w = 0.7) => ({ text, x, y, w, h: 0.012 })
const page = (rows = [], links = []) => ({
  rows,
  links,
  indexed: true,
  width: 600,
  height: 800,
  label: '1',
})
const paper = (sheets, places = []) => ({ id: 'paper', sheets, places, ready: true })
const pinned = (to, overrides = {}) => ({
  id: 'paper',
  uid: 'card',
  to,
  at: { page: to.page, y: to.y },
  excerpt: '',
  zoom: 1,
  ...overrides,
})
const cite = (to, y, x = 0.2) => ({
  to,
  rect: { x, y, w: 0.09, h: 0.011 },
  excerpt: 'Outside paragraph',
})
const between = (from, start, to, end) =>
  regionBetween(
    { page: from, centre: start, top: start, bottom: start },
    { page: to, centre: end, top: end, bottom: end },
  )

test('a pinned object returns its printed label, original anchor and only its own references', () => {
  const table = named('table.caption.93', 0, 0.1)
  const fig = named('figure.caption.94', 0, 0.4)
  const eq = named('equation.3.7', 0, 0.63)
  const source = named('cite.first', 2, 0.2),
    outside = named('cite.elsewhere', 2, 0.5)
  const book = paper(
    [
      page(
        [
          line('Table 2. Methods considered.', 0.1),
          line('M1 Mean', 0.125, 0.11, 0.23),
          line('Lee (2020)', 0.125, 0.48, 0.24),
          line('M2 Median', 0.14, 0.11, 0.24),
          line('Lee (2020)', 0.14, 0.48, 0.24),
          line('Outside the table and unrelated to it.', 0.25),
          line('Figure 5. Curve of the observed measurements.', 0.4),
          line('Cost is defined by the next equation.', 0.55),
          line('C = Q + S', 0.63, 0.35, 0.19),
          line('(4)', 0.63, 0.82, 0.04),
          line('The paragraph after this formula.', 0.7),
        ],
        [cite(source, 0.125, 0.51), cite(source, 0.14, 0.51), cite(outside, 0.25)],
      ),
    ],
    [table, fig, eq],
  )
  for (const [obj, label, re] of [
    [table, 'Table 2', /M2 Median \| Lee/],
    [fig, 'Figure 5', /Curve of the observed/],
    [eq, 'Equation 4', /C = Q \+ S/],
  ]) {
    const [e] = cardEvidence(
      book,
      pinned(obj, { excerpt: 'Text around the link' }),
      'unrelated question',
      1,
    )
    assert.equal(e.to.label, label)
    assert.equal(e.to.key, obj.key)
    assert.match(e.text, re)
    assert.doesNotMatch(e.text, /Outside|paragraph after|Text around the link/)
    assert.deepEqual(e.refs, obj === table ? [source] : [])
  }
})

test('a saved selection uses only selected words and boxes, and a search hit uses the saved snippet', () => {
  const inside = named('cite.match', 5, 0.25),
    outside = named('cite.nonmatch', 5, 0.6)
  const book = paper([
    page(
      [line('A long paragraph with more text than the reader highlighted.', 0.25)],
      [cite(inside, 0.25), cite(outside, 0.25, 0.6)],
    ),
  ])
  const to = {
    kind: 'passage',
    label: 'Selection',
    page: 0,
    y: 0.25,
    boxes: [{ x: 0.2, y: 0.25, w: 0.19, h: 0.012 }],
  }
  const [e] = cardEvidence(book, pinned(to, { excerpt: 'a short phrase' }), 'more text', 3)
  assert.equal(e.text, 'a short phrase')
  assert.equal(e.to, to)
  assert.deepEqual(e.refs, [inside])
  const hit = { ...to, snippet: 'An exact search result from the PDF.' }
  const [s] = cardEvidence(book, pinned(hit, { excerpt: 'search query' }), '', 1)
  assert.equal(s.text, hit.snippet)
})

test('two-page margin clips retain both exact crops, without leaking neighbouring lines or citations', () => {
  const ref = named('cite.real', 0, 0.2),
    outer = named('cite.other', 0, 0.1)
  const book = paper([
    page([line('Before', 0.2), line('First fragment', 0.85)], [cite(ref, 0.85), cite(outer, 0.2)]),
    page([line('Second fragment', 0.12), line('After', 0.4)], [cite(ref, 0.12), cite(outer, 0.4)]),
  ])
  const to = between(0, 0.8, 1, 0.2)
  const [e] = cardEvidence(book, pinned(to), '', 1)
  assert.equal(e.to, to)
  assert.equal(e.text, 'First fragment\nSecond fragment')
  assert.equal(regionQuote(book.sheets, to), e.text)
  assert.equal(regionQuote(book.sheets, { ...to, regions: [] }), '')
  assert.deepEqual(e.refs, [ref])
  assert.deepEqual(cardEvidence(book, pinned({ ...to, regions: [] }), '', 1), [])
  assert.deepEqual(
    cardEvidence(
      book,
      pinned({ ...to, regions: [{ page: 0, rect: { x: 0, y: 0, w: 2, h: 1 } }] }),
      '',
      1,
    ),
    [],
  )
})

test('section excerpts follow reading order across the gutter without crossing either heading', () => {
  const a = { ...named('section.3', 0, 0.69), x: 0.1 }
  const b = { ...named('section.4', 0, 0.32), x: 0.52 }
  const left = (s, y) => line(s, y, 0.1, 0.38)
  const right = (s, y) => line(s, y, 0.52, 0.38)
  const book = paper(
    [
      page([
        left('Excluded discussion of generalisation.', 0.18),
        left('3. Results and discussion', 0.7),
        left('The authors considered several strategies.', 0.75),
        right('We evaluate the rare optimisation procedure.', 0.14),
        right('The resulting estimate has lower variance.', 0.19),
        right('4. Retrospective analysis', 0.33),
        right('Excluded evidence on the rare optimisation procedure.', 0.38),
      ]),
    ],
    [a, b],
  )
  const all = cardEvidence(book, pinned(a), 'rare optimisation', 9)
  assert.equal(all.length, 2)
  assert.equal(all[0].to.kind, 'passage')
  assert.equal(all[0].section.key, a.key)
  assert.match(all[0].text, /rare optimisation/)
  assert.ok(all[0].to.boxes.every((r) => r.x > 0.5 && r.y < 0.33))
  assert.doesNotMatch(all.map((e) => e.text).join(' '), /Excluded|Retrospective/)
})

test('an appendix query can reach its last page and ignores stronger matches in the next appendix', () => {
  const first = named('appendix.A', 0, 0.11)
  const last = named('appendix.B', 2, 0.48)
  const book = paper(
    [
      page([
        line('Before this appendix.', 0.07),
        line('A Calculations', 0.11),
        line('Description of the validation process.', 0.2),
      ]),
      page(
        Array.from({ length: 35 }, (_, i) =>
          line('A fairly long explanation of the different choices in the experiment.', 0.1 + i * 0.02),
        ),
      ),
      page([
        line('Shortest path variance across runs.', 0.25),
        line('B Alternative calculations', 0.48),
        line('Forbidden shortest path variance.', 0.62),
      ]),
    ],
    [first, last],
  )
  const [e] = cardEvidence(book, pinned(first), 'shortest path variance', 1)
  assert.equal(e.to.page, 2)
  assert.equal(e.to.y, 0.25)
  assert.equal(e.section.key, first.key)
  assert.equal(e.text, 'Shortest path variance across runs.')
})

test('current viewport of an open paper follows the latest scroll position across the next page', () => {
  const book = paper([
    page([line('Title on first page', 0.11)]),
    page([line('Above', 0.3), line('In view', 0.86)]),
    page([line('Continued', 0.15), line('Below', 0.63)]),
  ])
  const c = pinned(pagePlace(0), {
    at: { page: 1, y: 0.8, span: 0.43 },
    excerpt: 'An unrelated citation paragraph',
    citation: { from: 'other' },
  })
  const e = cardEvidence(book, c, 'Below', 5)
  assert.deepEqual(
    e.map((x) => x.to.page),
    [1, 2],
  )
  assert.deepEqual(
    e.map((x) => x.text),
    ['In view', 'Continued'],
  )
})

test('study cards, unresolved citations, closed and mismatched documents do not supply evidence', () => {
  const b = paper([page([line('Unrelated data', 0.2)])])
  const c = pinned(pagePlace(0))
  for (const args of [{ study: {} }, { lookup: {} }, { id: 'another paper' }])
    assert.deepEqual(cardEvidence(b, { ...c, ...args }, 'anything', 4), [])
  assert.deepEqual(cardEvidence(b, c, 'anything', 0), [])
  assert.deepEqual(cardEvidence({ ...b, stopped: true }, c, 'anything', 4), [])
})

test('an image-only selection renders just its two bands in order, separated by a blank strip', async (t) => {
  const prev = globalThis.document
  globalThis.document = {
    createElement: () => {
      const c = createCanvas(1, 1)
      c.toBlob = (done, mime, q) =>
        done(
          new Blob([mime === 'image/png' ? c.toBuffer(mime) : c.toBuffer(mime, 100 * q)], {
            type: mime,
          }),
        )
      return c
    },
  }
  t.after(() => {
    if (prev) globalThis.document = prev
    else delete globalThis.document
  })
  const book = paper([page(), page()])
  const calls = []
  book.pdf = {
    getPage: async (n) => ({
      getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
      render({ canvas, viewport, transform }) {
        calls.push(n)
        const ctx = canvas.getContext('2d')
        ctx.save()
        ctx.transform(...transform)
        ctx.scale(viewport.width / 600, viewport.height / 800)
        ctx.fillStyle = '#f00'
        ctx.fillRect(0, 0, 600, 800)
        ctx.fillStyle = n === 1 ? '#008000' : '#0000ff'
        ctx.fillRect(0, n === 1 ? 640 : 0, 600, 160)
        ctx.restore()
        return { promise: Promise.resolve(), cancel() {} }
      },
    }),
  }
  const [e] = cardEvidence(book, pinned(between(0, 0.8, 1, 0.2)), 'Read this chart', 1)
  assert.equal(e.to.kind, 'region')
  assert.equal(e.text, e.to.label)
  assert.equal(regionQuote(book.sheets, e.to), '')
  const bytes = await visualEvidence(book, e.to, new AbortController().signal)
  assert.ok(bytes instanceof Uint8Array)
  assert.deepEqual(calls, [1, 2])
  const image = await loadImage(Buffer.from(bytes))
  assert.equal(image.width, 1500)
  assert.equal(image.height, 820)
  const c = createCanvas(image.width, image.height)
  const ctx = c.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const pixel = (y) => Array.from(ctx.getImageData(500, y, 1, 1).data).slice(0, 3)
  assert.ok(pixel(200)[1] > 110)
  assert.ok(pixel(410).every((n) => n > 240))
  assert.ok(pixel(600)[2] > 240)
  for (let y = 1; y < 819; y += 10)
    assert.ok(pixel(y)[0] < 70 || pixel(y)[1] > 200, 'no red ink from outside the selected bands')
  const clipboard = await regionClipboardImage(book, e.to)
  assert.equal(clipboard.type, 'image/png')
  const data = Buffer.from(await clipboard.arrayBuffer())
  assert.equal(data.toString('ascii', 1, 4), 'PNG')
  const png = await loadImage(data)
  assert.equal(png.width, 3200)
  assert.equal(png.height, Math.ceil((3200 * 328) / 600))
  assert.deepEqual(calls, [1, 2, 1, 2])
  await assert.rejects(regionClipboardImage(book, { ...e.to, regions: [] }), /copying/)
  await assert.rejects(visualEvidence(book, e.to, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(
    await visualEvidence(book, { ...e.to, regions: [] }, new AbortController().signal),
    undefined,
  )
})

test('a long selection retains one contiguous excerpt around a late query match', () => {
  const text =
    'Repeated setup and observations. '.repeat(180) +
    'The Fano factor was 1.45. ' +
    'Supplementary details. '.repeat(85)
  const b = paper([page([line(text, 0.2)])])
  const passage = { kind: 'passage', label: 'Highlight', page: 0, y: 0.2, boxes: [] }
  for (const to of [passage, between(0, 0.19, 0, 0.25)]) {
    const [e] = cardEvidence(b, pinned(to, { excerpt: text }), 'What was the Fano factor?', 1)
    assert.match(e.text, /Fano factor was 1\.45/)
    assert.ok(e.text.length <= 3200)
    assert.ok(text.includes(e.text))
    assert.equal(e.to, to)
  }
})

test('a bounded section can link an original figure but cannot retrieve the following section’s chart', () => {
  const a = named('section.1', 0, 0.08),
    b = named('section.2', 0, 0.4)
  const f = named('figure.1', 0, 0.22),
    g = named('figure.2', 0, 0.62)
  const book = paper(
    [
      page([
        line('1 Model analysis', 0.08),
        line('The selected chapter discusses this figure.', 0.12),
        line('Figure 1. A response curve.', 0.22),
        line('2 Further experiments', 0.4),
        line('Figure 2. An unrelated curve.', 0.62),
      ]),
    ],
    [a, b, f, g],
  )
  const [hit, ...other] = cardEvidence(book, pinned(a), 'Explain Figure 1 and compare with Figure 2', 5)
  assert.equal(hit.to.key, f.key)
  assert.equal(hit.section.key, a.key)
  assert.ok(!other.some((e) => e.to.key === g.key || e.text.includes('unrelated')))
})

test('an unmeasured text viewport ends at the current page', () => {
  const b = paper([page([line('Last paragraph.', 0.9)]), page([line('Next page beginning.', 0.1)])])
  const c = pinned(pagePlace(0), { at: { page: 0, y: 0.86 }, text: true })
  assert.deepEqual(
    cardEvidence(b, c, 'Next page', 2).map((item) => item.text),
    ['Last paragraph.'],
  )
})

test('Explain and Ask attach the selected crop first, including image-only strips in a second PDF', async (t) => {
  const requests = []
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  globalThis.window = {
    paperPane: {
      mac: true,
      answerResearch: async (input) => {
        requests.push(input)
        return {
          findings: [{ heading: '', answer: 'Response', evidence: [input.evidence[0].id] }],
          summary: '',
          limitation: '',
        }
      },
    },
  }
  globalThis.document = {
    createElement: () => {
      const c = createCanvas(1, 1)
      c.toBlob = (done, mime) => done(new Blob([c.toBuffer(mime)], { type: mime }))
      return c
    },
  }
  t.after(() => {
    if (previousWindow) globalThis.window = previousWindow
    else delete globalThis.window
    if (previousDocument) globalThis.document = previousDocument
    else delete globalThis.document
  })
  const { investigate } = await import('../src/research.ts')
  const pdf = {
    getPage: async () => ({
      getViewport: ({ scale }) => ({ width: 200 * scale, height: 300 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
    }),
  }
  const main = {
    ...paper(
      [page([line('Figure 2. Unrelated plot', 0.2), line('See Figure 2 for context.', 0.53)])],
      [named('figure.2', 0, 0.2)],
    ),
    pdf,
    title: 'Study',
    name: 'study.pdf',
    outline: [],
  }
  const other = {
    ...paper([page([line('Text outside the selected area.', 0.16)])]),
    id: 'other',
    title: 'Original source',
    name: 'original.pdf',
    pdf,
    outline: [],
  }
  const run = async (focus, anchor, explain) => {
    const study = {
      mainId: main.id,
      anchorBookId: focus.id,
      selected: regionQuote(focus.sheets, anchor),
      question: explain ? 'What does this area show?' : 'How does this compare with Figure 2?',
      anchor,
      explain,
      follow: false,
    }
    await investigate(main, study, {
      books: new Map([
        [main.id, main],
        [other.id, other],
      ]),
      indexed: async () => {},
      report: () => {},
      signal: new AbortController().signal,
      sidebar: [pinned(between(0, 0.16, 0, 0.24))],
    })
    const input = requests.at(-1)
    assert.equal(input.visuals[0].id, input.evidence[0].id)
    assert.match(input.evidence[0].label, /Selected area/)
    return input
  }
  const selected = between(0, 0.5, 0, 0.6)
  const text = await run(main, selected, true)
  assert.equal(text.selected, 'See Figure 2 for context.')
  assert.equal(text.evidence[0].text, text.selected)
  assert.equal(text.visuals.length, 1)
  const image = await run(other, selected, false)
  assert.equal(image.evidence[0].source, image.documents.find((d) => d.title === other.title).id)
  assert.equal(image.selected, '')
  const graphic = await run(main, between(0, 0.7, 0, 0.82), true)
  assert.equal(graphic.evidence.length, 1)
  assert.equal(graphic.selected, '')
  main.pdf = undefined
  await assert.rejects(run(main, between(0, 0.7, 0, 0.82), true), /read the selected area/)
  assert.equal(requests.length, 3)
})
