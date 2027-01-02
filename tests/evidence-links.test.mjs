import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { validatedTarget, takeLocation } from '../desktop/note-location.cjs'
import { indexPassageRows, passageBoxes, passageText } from '../src/passageMatch.ts'
import { resolveNoteJump } from '../src/noteJump.ts'
import { WebDocument } from '../src/webDocument.ts'

const sha256 = 'a'.repeat(64)
const quote = 'The final efficiency was 83%.'
const passage = { quote, question: 'What did the protocol find?', title: 'Calibration' }
const target = { sha256, page: 1, passage }
const packet = { ...target, format: 'paperledge/passage-1', sent: 100000 }
const row = (text, y = 0.3) => ({ text, x: 0.1, y, w: 0.8, h: 0.02 })
const book = (...rows) => ({ contentId: sha256, sheets: [{ rows: [row(quote)] }, { rows }] })

test('a passage spans partial rows with ligatures and split words on just the referenced page', () => {
  const rows = [row('Before. The ﬁnal efﬁ-'), row('ciency was 83%. End.', 0.35)]
  const { text, lines } = indexPassageRows(rows)
  assert.equal(text, 'Before. ' + quote + ' End.')
  for (const [i, line] of lines.entries()) {
    assert.equal(line.row, rows[i])
    assert.equal(text.slice(line.start, line.end), i ? 'ciency was 83%. End.' : 'Before. The final effi')
  }
  assert.equal(passageText('The\tﬁnal efﬁ-\nciency  was  83%.'), quote)
  assert.equal(indexPassageRows([row('efﬁ\u00ad'), row('ciency')]).text, 'efficiency')
  assert.equal(passageText('10² ≤ 10³'), '10² ≤ 10³')
  const { to, notice } = resolveNoteJump(book(...rows), target)
  assert.equal(notice, undefined)
  assert.equal(to.page, 1)
  assert.equal(to.kind, 'passage')
  assert.equal(to.evidenceQuote, quote)
  assert.equal(to.y, rows[0].y)
  assert.equal(to.boxes.length, 2)
  assert.ok(to.boxes[0].x > rows[0].x)
  assert.equal(to.boxes[1].x, rows[1].x)
  assert.ok(to.boxes[1].w < rows[1].w)
  assert.deepEqual(passageBoxes(lines, 7, 7), [])
  assert.deepEqual(
    passageBoxes(lines, 0, text.length),
    rows.map(({ text, ...box }) => box),
  )
})

test('a missing or repeated quote gets a page only, a stale document gets no jump', () => {
  for (const source of [
    book(),
    book(row(quote + ' ' + quote)),
    book(row(quote), row(quote, 0.4)),
    book(row(quote.replace('83%', '83²%'))),
    book(row(quote.replace('83%', '38%'))),
  ]) {
    const { to, notice } = resolveNoteJump(source, target)
    assert.equal(to.page, target.page)
    assert.equal(to.kind, 'page')
    assert.equal(to.boxes, undefined)
    assert.match(notice, /unique/)
  }
  const same = book(row(quote))
  for (const patch of [{ sha256: 'b'.repeat(64) }, { page: 2 }, { page: -1 }, { page: 0.4 }])
    assert.equal(resolveNoteJump(same, { ...target, ...patch }).to, undefined)
})

test('a saved article follows its inline text across nodes and declines duplicate passages', () => {
  const p = (...children) => ({ tag: 'p', children })
  const article = (...nodes) => {
    const web = new WebDocument(Buffer.from(JSON.stringify({ nodes })))
    return { contentId: sha256, snapshot: true, sheets: [web.sheet], web }
  }
  const expected = { ...target, page: 0 }
  const source = article(
    p('Introduction.'),
    p('The ', { tag: 'em', children: ['final'] }, ' efficiency was 83%.'),
  )
  const { to } = resolveNoteJump(source, expected)
  assert.equal(to.layout, 'html')
  assert.equal(to.y, source.web.sheet.rows[1].y)
  const duplicate = resolveNoteJump(article(p(quote), p(quote)), expected)
  assert.equal(duplicate.to, undefined)
  assert.match(duplicate.notice, /unique.*webpage/)
})

test('a question and its comparison are optional, bounded and never carry a second path', () => {
  const valid = (patch) => validatedTarget({ ...packet, ...patch }, packet.sent)
  const other = { title: 'Replication', quote: 'We found a lower efficiency.', page: 0 }
  const more = { ...passage, other: { ...other, file: '/foreign/file.pdf' } }
  assert.deepEqual(valid({ passage: more, compare: { id: 'outside' } }), {
    ...target,
    passage: { ...passage, other },
  })
  assert.deepEqual(valid({ passage: { quote, other } }), { ...target, passage: { quote } })
  for (const invalid of [
    undefined,
    null,
    {},
    { quote: ' ' },
    { quote: 'x'.repeat(1601) },
    { quote: 'line\nnext' },
    { ...passage, question: ['array'] },
    { ...passage, title: undefined },
    { ...passage, other: { ...other, page: -1 } },
    { ...passage, other: { ...other, quote: 22 } },
  ])
    assert.equal(valid({ passage: invalid }), undefined)
  assert.equal(valid({ annotation: { kind: 'zotero', key: 'ABCDEFGH' } }), undefined)
  assert.equal(valid({ sent: packet.sent - 15001 }), undefined)
})

test('large evidence packets are private and consumed once, older notes keep their small limit', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'paperpane-evidence-'))
  t.after(() => rm(home, { force: true, recursive: true }))
  const dir = join(home, 'NoteLocations')
  await mkdir(dir, { mode: 0o700 })
  const file = join(home, 'Study.pdf')
  const hint = join(dir, createHash('sha256').update(file).digest('hex') + '.json')
  const long = { ...passage, quote: '文'.repeat(1600), question: 'Q'.repeat(2000) }
  const write = (value) =>
    writeFile(hint, JSON.stringify({ ...packet, sent: Date.now(), ...value }), { mode: 0o600 })
  await write({ format: 'paperledge/location-1', passage: long })
  assert.equal(takeLocation(home, file), undefined)
  await write({ ignored: 'x'.repeat(24576) })
  assert.equal(takeLocation(home, file), undefined)
  await write({ passage: long })
  assert.deepEqual(takeLocation(home, file), { ...target, passage: long })
  assert.equal(takeLocation(home, file), undefined)
})
