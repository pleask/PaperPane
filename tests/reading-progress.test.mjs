import test from 'node:test'
import assert from 'node:assert/strict'
import { readingProgress } from '../src/reading.ts'

test('history carries drafts, stopped and flagged questions, without selections, explanations or answers', () => {
  const book = { contentId: 'abc', sheets: [{}, {}] }
  const card = (status, extra = {}) => ({
    uid: 'a',
    study: { question: 'Next?', status, evidence: ['private'] },
    ...extra,
  })
  const cards = [
    card('complete'),
    card('stopped'),
    card('failed', { followUp: false }),
    card('complete', { followUp: true }),
    { ...card('stopped'), study: { explain: true, question: 'skip' } },
  ]
  const draft = { uid: 'q', text: 'Why?', sha256: 'abc', context: { quote: 'private' } }
  const record = readingProgress(book, { page: 0, y: 0.3 }, cards, [], draft)
  assert.equal(record.progress, 50)
  assert.equal(record.questions.length, 3)
  assert.equal(record.questions[0].draft, true)
  assert.ok(!JSON.stringify(record).includes('private'))
  assert.equal(readingProgress({ ...book, web: true }, { page: 0, y: 0.34 }, [], []).progress, 34)
})
