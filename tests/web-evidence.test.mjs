import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WebDocument } from '../src/webDocument.ts'
import { webRange, sectionAt, sectionSlices } from '../src/sections.ts'
import { restoreWebCard, stamp, slotKey } from '../src/stack.ts'
import { evidenceFor, webSelectionEvidence } from '../src/evidence.ts'
import { cardEvidence } from '../src/cardEvidence.ts'
import { visualEvidence } from '../src/visualEvidence.ts'
import { documentAnnotations } from '../src/annotate.ts'

const el = (tag, ...children) => ({ tag, children })
function article(...nodes) {
  const web = new WebDocument(new TextEncoder().encode(JSON.stringify({ nodes })))
  return {
    id: 'offline',
    title: 'Document',
    ready: true,
    web,
    sheets: [web.sheet],
    outline: web.outline,
    places: [...web.outline, ...web.citations],
    get pdf() {
      throw Error('Webpage entered the PDF renderer')
    },
  }
}

test('HTML excerpt boundaries and Ask cover the same nested headings on long webpages', () => {
  const book = article(
    el('h1', 'Document'),
    el('h2', 'Western region'),
    el('p', 'Apples'),
    el('h3', 'Harvest'),
    el('p', 'Pears'),
    el('h2', 'Eastern region'),
    ...Array.from({ length: 1600 }, () => el('p', 'Plums')),
  )
  const western = book.outline[1]
  const harvest = book.outline[2]
  assert.equal(sectionAt(book, { page: 0, y: book.web.sheet.rows[2].y }), western)
  assert.deepEqual(webRange(book, western), { start: 1, end: 5 })
  assert.deepEqual(webRange(book, harvest), { start: 3, end: 5 })
  assert.deepEqual(
    sectionSlices(book, western)[0].rows.map((r) => r.text),
    ['Western region', 'Apples', 'Harvest', 'Pears'],
  )
  const cards = cardEvidence(book, stamp(book, western, '', western.y), 'plums and pears', 3)
  assert.equal(cards.length, 1)
  assert.equal(cards[0].text, 'Western region Apples Harvest Pears')
  assert.equal(cards[0].to.layout, 'html')
  // In an article with thousands of rows, different occurrences of the
  // same word can have equal coordinates when rounded to three decimals.
  const selection = (index) => {
    const box = book.web.sheet.rows[index]
    return stamp(book, { kind: 'passage', page: 0, y: box.y, label: 'Selection', boxes: [box] }, 'Plums')
  }
  assert.equal(selection(9).to.y.toFixed(3), selection(10).to.y.toFixed(3))
  assert.notEqual(slotKey(selection(9)), slotKey(selection(10)))
})

test('HTML search includes opening and closing text and respects real section boundaries', () => {
  const book = article(
    el('h1', 'Document'),
    el('p', 'Northernmost coast.'),
    el('h2', 'Central'),
    ...Array.from({ length: 80 }, () => el('p', 'Some weather observations.')),
    el('h2', 'South'),
    el('p', 'Southernmost coast.'),
  )
  for (const [phrase, label] of [
    ['Northernmost', 'Document'],
    ['Southernmost', 'South'],
  ]) {
    const hit = evidenceFor(book, phrase, 1)[0]
    assert.equal(hit.text, phrase + ' coast.')
    assert.equal(hit.section.label, label)
    assert.equal(hit.to.layout, 'html')
  }
})

test('a sidebar quotation keeps inline markup and an unambiguous old clip recovers its HTML location', () => {
  const book = article(
    el('h1', 'Document'),
    el('p', 'First.'),
    el('p', 'See the ', el('em', 'diagram'), ' here.'),
    el('p', 'More.'),
  )
  const old = {
    uid: 'old',
    id: book.id,
    at: { page: 4, y: 0.1 },
    to: { kind: 'passage', page: 4, y: 0.1, boxes: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }] },
    excerpt: 'the diagram',
    zoom: 1,
  }
  const card = restoreWebCard(old, book)
  assert.equal(card.at.page, 0)
  assert.equal(card.to.layout, 'html')
  const range = webRange(book, card.to)
  assert.deepEqual(range, { start: 2, end: 3 })
  assert.equal(book.web.excerpt(range.start, range.end)[0].children[1].tag, 'em')
  assert.equal(restoreWebCard(card, book), card)
  const current = stamp(
    book,
    { kind: 'passage', label: 'Selected', page: 0, y: 0.5, boxes: card.to.boxes },
    card.excerpt,
    0.5,
  )
  assert.equal(restoreWebCard(current, book), current)
  assert.equal(cardEvidence(book, card, 'diagram', 1)[0].text, 'the diagram')
  assert.equal(old.at.page, 4)
})

test('ambiguous clips remain readable without fabricated locations and external sources stay untouched', () => {
  const book = article(el('h1', 'Title'), el('p', 'Twice'), el('p', 'Twice'), el('p', 'Once'))
  const to = {
    kind: 'passage',
    page: 2,
    y: 0.65,
    asPrinted: true,
    boxes: [{ x: 0.1, y: 0.65, w: 0.8, h: 0.02 }],
  }
  const old = { id: book.id, uid: 'card', to, at: to, excerpt: 'Twice', zoom: 1 }
  const recovered = restoreWebCard(old, book)
  assert.equal(recovered.to.layout, 'unplaced')
  assert.equal(recovered.to.boxes, undefined)
  assert.equal(recovered.excerpt, 'Twice')
  assert.equal(webRange(book, recovered.to), undefined)
  assert.equal(cardEvidence(book, recovered, 'Twice', 1)[0].section, undefined)
  const other = { bookId: 'other', to, text: 'Once' }
  const study = {
    mainId: book.id,
    anchor: to,
    selected: 'Once',
    evidence: [other, { bookId: book.id, text: 'Once', to }],
  }
  const result = restoreWebCard({ ...old, study }, book).study
  assert.equal(result.evidence[0], other)
  assert.equal(result.anchor.layout, 'html')
  assert.equal(result.evidence[1].section.label, 'Title')
  const mix = restoreWebCard({ ...old, id: 'pdf', study }, { id: 'pdf' }, new Map([[book.id, book]]))
  assert.deepEqual(mix.study, result)
})

test('HTML explanations focus on the selection even in very long paragraphs', () => {
  const book = article(
    el('h1', 'Document'),
    el('p', 'Beginning '.repeat(500)),
    el('p', 'More text '.repeat(800), 'The zenith', ' Afterwards.'.repeat(500)),
  )
  const boxes = book.web.locate('zenith')
  const to = { page: 0, y: boxes[0].y, boxes, kind: 'passage', label: 'Selection', layout: 'html' }
  const evidence = webSelectionEvidence(book, to)
  assert.ok(evidence.text.length <= 3000)
  assert.match(evidence.text, /The zenith/)
  assert.doesNotMatch(evidence.text, /Beginning/)
  assert.deepEqual(evidence.to, to)
})

test('a selection points to known publications on the same HTML paragraph only', () => {
  const link = (href, label) => ({ ...el('a', label), attrs: { href } })
  const book = article(
    el('h1', 'Document'),
    el(
      'p',
      'Today we discuss ',
      link('https://arxiv.org/abs/1706.03762', 'attention'),
      ' alongside ',
      link('https://example.com', 'examples'),
      '.',
    ),
    el('p', 'Earlier we discussed ', link('https://arxiv.org/abs/1810.04805', 'another source'), '.'),
  )
  const boxes = book.web.locate('attention')
  const to = { page: 0, y: boxes[0].y, boxes, kind: 'passage', label: 'Selection', layout: 'html' }
  const evidence = webSelectionEvidence(book, to)
  const expected = ['https://arxiv.org/abs/1706.03762']
  assert.deepEqual(
    evidence.refs.map((r) => r.landing),
    expected,
  )
  const saved = cardEvidence(book, stamp(book, to, 'attention'), 'attention', 1)
  assert.deepEqual(
    saved[0].refs.map((r) => r.landing),
    expected,
  )
})

test('HTML zoom never excludes visible words and PDF-only paths never load the article as a PDF', async () => {
  const book = article(
    el('p', 'First paragraph'),
    el('p', 'Second paragraph'),
    el('p', 'Third paragraph'),
  )
  const at = { page: 0, x: 0.26, y: 0.39, span: 0.07 }
  const card = { id: book.id, uid: 'open', to: { kind: 'page', page: 0, y: 0 }, at, zoom: 3 }
  assert.equal(cardEvidence(book, card, 'paragraph', 1)[0].text, 'Second paragraph')
  assert.deepEqual(await documentAnnotations(book, [{ source: book.id, to: card.to }]), [])
  const signal = new AbortController().signal
  assert.equal(await visualEvidence(book, { kind: 'figure', page: 0, y: 0.8 }, signal), undefined)
})
