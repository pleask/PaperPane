import test from 'node:test'
import assert from 'node:assert/strict'
import { named, pagePlace } from '../src/core.ts'
import { locateFootnotes } from '../src/footnotes.ts'
import { isClip, slotKey, stamp } from '../src/stack.ts'
import { cardEvidence } from '../src/cardEvidence.ts'

const row = (x, y, w, h, text) => ({ x: x / 600, y: y / 800, w: w / 600, h: h / 800, text })
const sheet = (rows, links = []) => ({ width: 600, height: 800, rows, links, indexed: true })
const anchor = (to) => ({ rect: row(80, 123, 10, 12, ''), to, excerpt: 'Body text' })
function note(key, y, x) {
  return { ...named(key, 0, y / 800), x: x / 600 }
}
test('a PDF counter can differ from the printed mark, and back links stay ordinary links', () => {
  for (const id of ['Hfootnote.4', 'footnote.4', 'fn4', 'fn-4', '_ftn4'])
    assert.equal(named(id, 0, 0).kind, 'footnote')
  for (const id of ['fnref4', '_ftnref4', 'page.4', 'footnotes'])
    assert.equal(named(id, 0, 0).kind, 'page')
  const to = note('Hfootnote.1', 709, 124)
  const s = sheet(
    [
      row(81, 124, 4, 7, '4'),
      row(108, 688, 392, 11, 'Not part of the note'),
      row(121, 710, 3, 6, '4'),
      row(124, 712, 376, 9, 'This is one long footnote'),
      row(108, 722, 214, 9, 'on a second line.'),
      row(296, 757, 6, 10, '1'),
    ],
    [anchor(to)],
  )
  locateFootnotes([s])
  assert.equal(to.label, 'Footnote 4')
  assert.equal(to.detail, 'This is one long footnote on a second line.')
  assert.ok(isClip(to))
  const { rect: r } = to.regions[0]
  assert.ok(r.y * 800 > 700 && r.y * 800 <= 710 && (r.y + r.h) * 800 < 737)
  assert.ok(r.x * 600 < 108 && (r.x + r.w) * 600 >= 500)
  const book = { id: 'one', sheets: [s], outline: [], places: [to] }
  const card = stamp(book, to, 'Body text')
  assert.equal(slotKey(card), slotKey(stamp(book, to, 'Second reference')))
  assert.equal(
    cardEvidence(book, card, 'line', 1)[0].text,
    '4 This is one long footnote on a second line.',
  )
})
test('adjacent footnotes keep their own column and exclude ink above and below', () => {
  const to = note('Hfootnote.2', 721, 323)
  const s = sheet(
    [
      row(81, 124, 4, 7, '2'),
      row(72, 724, 218, 11, 'Left column'),
      row(320, 711, 3, 6, '1'),
      row(323, 713, 168, 9, 'Previous note'),
      row(320, 722.5, 3, 6, '2'),
      row(323, 724, 191, 9, 'Only this line'),
      row(320, 733.5, 3, 6, '3'),
      row(323, 735, 202, 9, 'Following note'),
    ],
    [anchor(to)],
  )
  locateFootnotes([s])
  const r = to.regions[0].rect
  assert.equal(to.detail, 'Only this line')
  assert.ok(r.y * 800 >= 722 && (r.y + r.h) * 800 < 733.5 && r.x > 0.5 && r.w < 0.36)
})
test('supports merged printed markers and links with no coordinates', () => {
  const to = note('Hfootnote.1', 0, 0)
  const s = sheet(
    [
      row(81, 124, 4, 7, '3'),
      row(64, 692, 222, 8, '3Merged note'),
      row(310, 692, 214, 10, 'Unrelated body'),
    ],
    [anchor(to)],
  )
  locateFootnotes([sheet([]), s])
  assert.equal(to.page, 1)
  assert.equal(to.label, 'Footnote 3')
  assert.ok(to.regions[0].rect.w < 0.4)
})
test('unnamed destinations require matching raised markers, ordinary page jumps survive', () => {
  const to = pagePlace(0, 700 / 800)
  const other = pagePlace(0, 700 / 800)
  const s = sheet(
    [row(81, 124, 4, 7, '6'), row(121, 701, 3, 6, '6'), row(124, 702, 213, 9, 'Sixth note')],
    [anchor(to), { ...anchor(other), rect: row(320, 110, 12, 12, '') }],
  )
  locateFootnotes([s])
  assert.equal(to.kind, 'footnote')
  assert.equal(other.kind, 'page')
})
test('a footnote may resume at the foot of the next page', () => {
  const to = note('Hfootnote.3', 750, 323)
  const first = sheet(
    [row(81, 124, 4, 7, '3'), row(320, 751, 3, 6, '3'), row(323, 752, 202, 9, 'A long explana-')],
    [anchor(to)],
  )
  const last = sheet([
    row(72, 708, 210, 11, 'Body above'),
    row(72, 730, 205, 9, 'tion continues here.'),
    row(320, 732, 178, 10, 'Other column'),
  ])
  locateFootnotes([first, last])
  assert.equal(to.regions.length, 2)
  assert.equal(to.detail, 'A long explanation continues here.')
})
