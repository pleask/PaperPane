import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm, symlink, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { extractZotero, profile, writeOne, readFolder } from '../desktop/companion.cjs'
import { folderItems, importedNote, generalNote } from '../src/folderNotes.ts'
import { pageAnnotations } from '../src/annotate.ts'
import { appendAnnotations } from '../src/pdfNotes.ts'
import { findNotes, markdown } from '../src/notes.ts'

const sha = createHash('sha256').update('first document').digest('hex')
const owner = 'f'.repeat(24)
const other = 'd'.repeat(24)
const book = {
  id: 'paper-file-id',
  name: 'paper.pdf',
  stamp: 2,
  contentId: sha,
  title: 'Title',
  sheets: [{}],
}
const note = () => ({
  created: 10,
  updated: 10,
  text: 'some text',
  quote: 'example',
  colour: 'Sage',
  pinned: true,
  to: {
    page: 0,
    y: 0.37,
    label: 'On a passage',
    kind: 'passage',
    boxes: [{ x: 0.2, y: 0.37, w: 0.3, h: 0.02 }],
  },
  id: randomUUID(),
})
const where = async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), 'notebook-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, file: join(root, 'paper.pdf') }
}
test('bind to exact imported file, attachment ID and validated geometry; keep byline, tags and blank pins', () => {
  const pos = { pageIndex: 0, rects: [[10, 20, 30, 40]] }
  const mark = {
    type: 'annotation',
    key: 'MARK0001',
    createdBy: 'Alice',
    dateAdded: '2025-01-02 12:00:00',
    tags: [{ name: 'regression' }],
    annotation: {
      type: 2,
      comment: null,
      color: '#ff6666',
      parentItemID: 481,
      position: JSON.stringify(pos),
    },
  }
  const doc = {
    entry: 'PAPER001',
    attachments: [{ file: book.name, key: 'ATTACH01', sha256: sha }],
    records: [
      { type: 'attachment', key: 'ATTACH01', itemID: 481, parent: 9 },
      mark,
      { ...mark, key: 'MARK0002', annotation: { ...mark.annotation, parentItemID: 123 } },
      { ...mark, key: 'MARK0003', annotation: { ...mark.annotation, position: '{' } },
    ],
  }
  assert.equal(extractZotero(doc, book.name, 'a'.repeat(64)), undefined)
  assert.equal(extractZotero(doc, 'another.pdf', sha), undefined)
  const { marks } = extractZotero(doc, book.name, sha)
  assert.equal(marks.length, 1)
  assert.equal(marks[0].created, Date.parse('2025-01-02T12:00:00Z'))
  assert.deepEqual(marks[0].rects, pos.rects)
  const n = importedNote(book, marks[0], 0, [{ x: 0.25, y: 0.3, w: 0.02, h: 0.02 }])
  assert.equal(n.origin.tint, '#ff6666')
  assert.equal(n.origin.readOnly, true)
  assert.equal(n.to.x, 0.25)
  assert.equal(n.to.boxes, undefined)
  assert.equal(findNotes([n], book.id, 'paper', 'Alice regression', 'All', 'page').length, 1)
  assert.match(markdown([n]), /Alice · Zotero/)
  const docNote = generalNote(book, { created: 1, text: 'This was an item note.' })
  assert.equal(docNote.origin.unplaced, true)
  assert.doesNotMatch(markdown([docNote]), /p\. 1/)
})
test('only linked library folders use the shared profile and ask for a per-library choice', async (t) => {
  const { root, file } = await where(t)
  const prefs = join(root, 'settings.json')
  await writeFile(prefs, JSON.stringify({ locations: [root], profile: { name: 'Mira' } }))
  assert.equal((await profile(file, owner, prefs)).label, '')
  await writeFile(join(root, 'info.yaml'), 'title: Example')
  const identity = await profile(file, owner, prefs)
  assert.ok(identity.label)
  assert.equal(identity.author, 'Mira')
  assert.ok(!identity.scope.includes(root))
  assert.equal((await profile(join(root, 'other.pdf'), owner, prefs)).scope, identity.scope)
})
test('a separate atomic file per writer excludes local fields and prevents stale saves, edits to a different document and symlinks', async (t) => {
  const { root, file } = await where(t)
  const a = { owner, author: 'Alice' },
    b = { owner: other, author: 'Bob' }
  const mine = note(),
    theirs = note()
  await writeOne(file, sha, a, {
    ...mine,
    context: 'hidden-identity',
    line: { text: 'do not send' },
    to: { ...mine.to, landing: 'not in the file' },
  })
  await writeOne(file, sha, b, theirs)
  const saved = file + '.paperpane-' + owner + '.json'
  const json = await readFile(saved, 'utf8')
  assert.doesNotMatch(json, /hidden-identity|do not send|not in the file/)
  const folder = await readFolder(file, sha, owner)
  assert.equal(folder.notes.length, 2)
  const items = folderItems({ ...book, folder: { ...folder, writable: true } })
  assert.equal(items.find((n) => n.origin.author === 'Alice').origin.readOnly, false)
  assert.equal(items.find((n) => n.origin.author === 'Bob').origin.readOnly, true)
  await writeOne(file, sha, a, { ...mine, base: 10, updated: 20, text: 'edited' })
  await assert.rejects(
    writeOne(file, sha, a, { ...mine, base: 10, updated: 30, text: 'conflict' }),
    /elsewhere/,
  )
  assert.equal((await readFolder(file, 'e'.repeat(64), owner)).notes.length, 0)
  await assert.rejects(writeOne(file, 'e'.repeat(64), a, { ...mine, base: 20 }), /revision/)
  await writeOne(file, sha, a, { id: mine.id, base: 20, remove: true })
  assert.equal((await readFolder(file, sha, owner)).notes.length, 1)
  assert.doesNotMatch(await readFile(saved, 'utf8'), /edited/)
  await unlink(saved)
  const target = join(root, 'untouched')
  await writeFile(target, 'private text')
  await symlink(target, saved)
  await assert.rejects(writeOne(file, sha, a, mine))
  assert.equal(await readFile(target, 'utf8'), 'private text')
  assert.equal((await readFolder(file, sha, owner)).skipped, true)
})
test('export preserves colour and author but drops unplaced notes and private HTML markers', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([640, 800])
  const ctx = doc.context
  const marker = ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [0, 0, 10, 2],
    A: { S: 'URI', URI: PDFString.of('https://paperpane.invalid/mark/fake') },
  })
  page.node.addAnnot(ctx.register(marker))
  const input = await doc.save()
  const pin = importedNote(
    book,
    {
      key: 'TEST0123',
      text: 'Remember',
      quote: '',
      colour: '#ff6666',
      author: 'Alice',
      created: 0,
      updated: 0,
      tags: [],
      highlight: false,
    },
    0,
    [{ x: 0.6, y: 0.25, w: 0.02, h: 0.02 }],
  )
  const marks = pageAnnotations([pin, generalNote(book, { text: 'Not anchored', created: 0 })], {
    width: 640,
    height: 800,
    convertToPdfPoint: (x, y) => [x, 800 - y],
  })
  assert.equal(marks.length, 1)
  assert.deepEqual(marks[0].colour, [1, 0.4, 0.4])
  assert.equal(marks[0].rect[0], 384)
  const copy = await PDFDocument.load(await appendAnnotations(input, marks))
  const links = copy.getPage(0).node.Annots()
  assert.equal(links.size(), 1)
  const annotation = copy.context.lookup(links.get(0))
  assert.equal(annotation.get(PDFName.of('T')).decodeText(), 'Alice')
  assert.equal(annotation.get(PDFName.of('Contents')).decodeText(), 'Remember')
})
