import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  anchors,
  checkTask,
  findNotes,
  location,
  markdown,
  newNote,
  notePages,
  noteTags,
  pageNote,
  sourceLabel,
  tasks,
} from '../src/notes.ts'

const row = { x: 0.1, y: 0.25, w: 0.36, h: 0.013, text: 'The difference is ten percentage points.' }
const sheet = (...rows) => ({ rows })
const book = {
  id: 'main-id',
  name: 'results.pdf',
  title: 'Results',
  stamp: 16,
  sheets: [sheet(row)],
  ready: true,
  destinations: new Map(),
}
const quote = {
  page: 0,
  label: 'Observation',
  kind: 'passage',
  x: 0.1,
  y: 0.25,
  boxes: [{ x: 0.125, y: 0.25, w: 0.2, h: 0.01 }],
}
const note = (changes = {}) => ({
  ...newNote(book, book.id, quote, 'ten percentage points'),
  ...changes,
})
const search = (items, query = '', filter = 'All', scope = 'paper', order = 'page') =>
  findNotes(items, book.id, scope, query, filter, order)

test('a selected phrase follows the printed line and its column after a new page is inserted', () => {
  const n = note()
  const moved = { ...row, x: 0.53, y: 0.625 }
  const changed = { ...book, stamp: 20, sheets: [sheet(), sheet(moved)] }
  assert.equal(location(n, book), n.to)
  const at = location(n, changed)
  assert.equal(at.page, 1)
  assert.equal(at.y, 0.625)
  assert.ok(Math.abs(at.boxes[0].x - 0.555) < 0.0001)
  assert.equal(at.boxes[0].y, 0.625)
  assert.equal(sourceLabel(n, at), 'p. 2')
  assert.deepEqual(n.to.boxes, quote.boxes)
  assert.equal(location(n, { ...changed, ready: false }), n.to)
})
test('a named object follows its destination, an absent one cannot point past the last page', () => {
  const to = { kind: 'figure', page: 6, y: 0.2, key: 'figure.4', label: 'Figure 4' }
  const n = newNote(book, book.id, to)
  const moved = { ...to, page: 1, y: 0.8 }
  assert.equal(location(n, { ...book, stamp: 21, destinations: new Map([[to.key, moved]]) }), moved)
  assert.equal(location(n, { ...book, stamp: 22 }).page, 0)
  assert.deepEqual(pageNote({ page: 3, y: 2 }), { page: 3, y: 1, kind: 'page', label: 'Page 4' })
})
test('notes from the sidebar are in both relevant notebooks, with the cited source in the export', () => {
  const ref = { ...book, id: 'another-id', name: 'methods.pdf', title: 'The original study' }
  const n = newNote(
    ref,
    book.id,
    { ...quote, landing: 'https://example.org/secret', url: 'do-not-include' },
    'First line\nSecond line',
  )
  n.text = 'The earlier study also used 200 questions. #methods'
  const extra = note({ context: 'other', source: 'other', text: 'separate' })
  const deleted = note({ text: 'removed', deleted: 14 })
  assert.deepEqual(search([extra, n, deleted]), [n])
  assert.deepEqual(findNotes([extra, n, deleted], ref.id, 'paper', '', 'All', 'page'), [n])
  assert.equal(search([extra, n, deleted], '', 'All', 'all').length, 2)
  const md = markdown([n, deleted])
  assert.match(md, /# The original study\n\nmethods.pdf/)
  assert.match(md, /> First line\n> Second line/)
  assert.match(md, /earlier study/)
  assert.doesNotMatch(md, /removed|main-id|another-id|secret|do-not-include/)
  assert.doesNotMatch(JSON.stringify(n), /secret|do-not-include/)
})
test('combined search matches tags, source, quoted text and colour, independently of case', () => {
  const n = note({ text: '#Café #Café #mañana_1 #two-words\n**Verify** #Methods', colour: 'Rose' })
  assert.deepEqual(noteTags(n.text), ['café', 'mañana_1', 'two-words', 'methods'])
  assert.deepEqual(search([n], '#Caf #METh percent rose results.pdf'), [n])
  assert.deepEqual(search([n], '#Verify'), [])
  assert.deepEqual(search([n], '', 'Highlights'), [n])
  assert.deepEqual(search([n], '', 'Pinned'), [])
})
test('task edits preserve unrelated Markdown and the full tail of long notes', () => {
  const tail = 'x'.repeat(14000)
  const text = '# Heading\n  - [ ] Verify\n* [X] Done\n\n' + tail
  assert.equal(tasks(text), 1)
  assert.equal(checkTask(text, 1), text.replace('[ ]', '[x]'))
  assert.equal(tasks(checkTask(text, 1)), 0)
  assert.equal(tasks(checkTask(text, 2)), 2)
  assert.equal(checkTask(text, 4), text)
  const n = note({ text })
  assert.deepEqual(search([n], '', 'To do'), [n])
})
test('pinned results stay first and Trash is searchable separately', () => {
  const earlier = note({ updated: 3, to: pageNote({ page: 0, y: 0.3 }) }),
    later = note({ updated: 7, to: pageNote({ page: 2, y: 0.2 }) })
  const pinned = note({ pinned: true, updated: 1 }),
    removed = note({ deleted: 4 })
  const list = [later, earlier, removed, pinned]
  assert.deepEqual(search(list), [pinned, earlier, later])
  assert.deepEqual(search(list, '', 'All', 'paper', 'recent'), [pinned, later, earlier])
  assert.deepEqual(search(list, '', 'Trash'), [removed])
  assert.equal(markdown([removed]).trim(), '')
})

test('opening a renamed paper recovers both its own notes and context for citations without a title match', () => {
  const n = note({ contextContent: 'current', sourceContent: 'current' })
  const fromCitation = note({
    source: 'ref',
    contextContent: 'current',
    sourceContent: 'cited',
    file: 'ref.pdf',
  })
  const renamed = { ...book, id: 'other-path', name: 'new-name.pdf', contentId: 'current', stamp: 20 }
  const books = new Map([[renamed.id, renamed]])
  const display = anchors([n, fromCitation], books)
  assert.equal(display[0].source, renamed.id)
  assert.equal(display[0].file, renamed.name)
  assert.equal(display[1].source, 'ref')
  assert.equal(display[1].context, renamed.id)
  const separate = { ...renamed, contentId: 'different' }
  assert.equal(anchors([n], new Map([[separate.id, separate]]))[0], n)
  books.set(book.id, book)
  assert.equal(anchors([n], books)[0].source, book.id)
})

test('margin highlights keep one notebook entry and one pin per page, even on a scanned PDF', () => {
  const regions = [
    { page: 0, rect: { x: 0, y: 0.75, w: 1, h: 0.25 } },
    { page: 1, rect: { x: 0, y: 0, w: 1, h: 0.1 } },
    { page: 1, rect: { x: 0, y: 0.2, w: 1, h: 0.1 } },
  ]
  const to = { kind: 'region', page: 0, y: 0.75, label: 'Pages 1–2', regions }
  const scanned = newNote(book, book.id, to)
  const parts = notePages(scanned.to)
  assert.deepEqual(
    parts.map((p) => p.page),
    [0, 1],
  )
  assert.deepEqual(parts[0].boxes, [regions[0].rect])
  assert.deepEqual(parts[1].boxes, [regions[1].rect, regions[2].rect])
  assert.equal(scanned.to.boxes, undefined)
  assert.deepEqual(search([scanned], '', 'Highlights'), [scanned])
  assert.equal(sourceLabel(scanned), 'Pages 1–2')
  const footnote = { ...to, kind: 'footnote' }
  assert.deepEqual(notePages(footnote), [footnote])
})
