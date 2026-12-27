import test from 'node:test'
import assert from 'node:assert/strict'
import { chronological } from '../src/stack.ts'
import {
  activeCards,
  chooseEvidence,
  excerptKey,
  readCards,
  readingContext,
  topicQuery,
} from '../src/readingContext.ts'

const loc = { kind: 'passage', y: 0.2, page: 0, label: 'Selected text' }
const main = { id: 'home', title: 'Home', name: 'report.pdf', sheets: [] }
const other = { id: 'ref', title: 'Study of errors', name: 'receipt.pdf', sheets: [] }
const books = new Map([main, other].map((d) => [d.id, d]))
const question = (n, extra = {}) => ({
  id: main.id,
  uid: 'q' + n,
  to: loc,
  study: {
    question: 'Question ' + n,
    mainId: main.id,
    findings: [{ heading: 'Topic ' + n, answer: 'Answer ' + n }],
    status: 'complete',
    evidence: [],
    ...extra,
  },
})
const pin = (n) => ({ uid: 'p' + n, id: main.id, to: loc, excerpt: 'Saved ' + n })
const entry = (n, source = 'main', size = 10) => {
  const text = 'x'.repeat(size)
  return { item: { id: 'e' + n, text }, data: { id: 'e' + n, source, text } }
}
test('legacy newest-first sessions retain the order of saved items and unfold into a conversation', () => {
  const kept = question(4, { explain: true })
  assert.deepEqual(
    chronological([pin(3), question(3), kept, question(2), pin(1), question(1)]).map((c) => c.uid),
    ['p3', 'q4', 'p1', 'q1', 'q2', 'q3'],
  )
})
test('a long sidebar keeps recent turns, pinned items and older matches, excluding unfinished items', () => {
  const waiting = question(99, { status: 'working' })
  const loading = { ...pin(98), lookup: {} }
  const older = { ...pin(81), excerpt: 'cerebellar learning' }
  const pins = Array.from({ length: 74 }, (_, i) => pin(i))
  const turns = Array.from({ length: 20 }, (_, i) => question(i))
  const chosen = activeCards(
    [waiting, loading, ...pins, older, ...turns],
    'What does cerebellar refer to?',
  )
  assert.equal(chosen.length, 48)
  for (const c of [pins[0], older, turns[0]]) assert.ok(chosen.includes(c))
  for (const c of [waiting, loading]) assert.ok(!chosen.includes(c))
  assert.match(topicQuery('Which one?', [question(7, { explain: true }), ...chosen]), /Question 0/)
})
test('pinned selections and cited evidence are search context without exposing a cached paper', () => {
  const e = {
    source: 'Researchers',
    title: other.title,
    to: loc,
    text: 'Error rate from source.',
    bookId: other.id,
  }
  const card = question(2, {
    anchor: loc,
    selected: 'Selected value',
    anchorBookId: other.id,
    evidence: [e],
  })
  const library = readCards(main, books, [card], 'What about that value?')
  assert.equal(library.searchable.size, 1)
  assert.deepEqual(library.search('What about that value?', 5), [])
  assert.equal(library.sources.get(other.id).searchable, false)
  assert.equal(library.source(other.id), 'd1')
  assert.equal(library.source(main.id), 'main')
  assert.equal(library.source('untouched'), undefined)
  const [{ items, detail }] = library.groups
  assert.deepEqual(
    items.map((e) => e.text),
    ['Selected value', e.text],
  )
  assert.ok(items.every((e) => e.bookId === other.id))
  assert.match(detail.answer, /Answer 2/)
  const kept = entry(8, 'd1'),
    dropped = entry(9, 'd1')
  const context = readingContext([kept], library.sources, library.groups, [[kept, kept, dropped]])
  assert.deepEqual(context.sidebar[0].evidence, ['e8'])
  assert.equal(context.documents.length, 1)
  const removed = readCards(main, books, [], 'What about it?')
  assert.equal(removed.sources.size, 0)
  assert.equal(removed.groups.length, 0)
  const focus = readCards(main, books, [], 'What about it?', other)
  assert.ok(focus.searchable.has(other))
  assert.equal(focus.sources.get(other.id).searchable, true)
})
test('a long conversation keeps wording for every included turn with room for the newest answer', () => {
  const turns = Array.from({ length: 48 }, (_, i) =>
    question(i, { summary: 'S'.repeat(6100), question: 'Q'.repeat(1400) }),
  )
  const { groups } = readCards(main, books, turns, 'Does that account for the difference?')
  assert.equal(groups[0].detail.answer.length, 6000)
  assert.ok(groups.every((g) => g.detail.answer.length > 250))
  assert.ok(
    groups.reduce((n, { detail }) => n + detail.question.length + detail.answer.length, 0) <= 42500,
  )
})
test('evidence is shared across turns, separately identified across PDFs and bounded fairly', () => {
  assert.notEqual(excerptKey('a', loc, 'text'), excerptKey('b', loc, 'text'))
  assert.notEqual(excerptKey('a', loc, 'A'), excerptKey('a', loc, 'B'))
  const a = entry(1),
    b = entry(2),
    c = entry(3)
  assert.deepEqual(
    chooseEvidence([[a, b], [c], [a]]).map((e) => e.data.id),
    ['e1', 'e3', 'e2'],
  )
  assert.deepEqual(
    chooseEvidence([[a, b], [c], [a]], 300, 2).map((e) => e.data.id),
    ['e1', 'e3'],
  )
  const tall = Array.from({ length: 48 }, (_, i) => [entry(i, 'main', 3500)])
  const plan = chooseEvidence(tall, 52000, 60)
  assert.equal(plan.length, 48)
  assert.ok(plan.every((e) => e.data.text.length > 1000 && e.item.text.length === 3500))
  assert.ok(plan.reduce((n, e) => n + e.data.text.length, 0) <= 52000)
  assert.equal(tall[0][0].data.text.length, 3500)
})
