import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveNoteJump } from '../src/noteJump.ts'
import { importedNote } from '../src/folderNotes.ts'

const sha256 = 'a'.repeat(64)
const paper = {
  id: 'manuscript',
  contentId: sha256,
  sheets: [{}, {}, {}, {}],
  imported: [],
}
const zotero = { kind: 'zotero', key: 'NOTE0002' }
const folder = { kind: 'folder', owner: 'b'.repeat(24), key: '12345678-1234-1234-1234-123456789012' }
const rect = { x: 0.25, y: 0.45, w: 0.3, h: 0.02 }
const target = { sha256, page: 2, annotation: zotero }

test('a page link is physical, bounded and specific to this revision', () => {
  const at = resolveNoteJump(paper, { sha256, page: 2 })
  assert.equal(at.to.page, 2)
  assert.equal(at.to.y, 0)
  assert.equal(at.to.noteId, undefined)
  assert.equal(at.notice, undefined)
  for (const page of [-1, 0.7, 4, '1']) {
    const broken = resolveNoteJump(paper, { sha256, page })
    assert.equal(broken.to, undefined)
    assert.match(broken.notice, /outside/)
  }
  for (const contentId of [undefined, 'c'.repeat(64)]) {
    const stale = resolveNoteJump({ ...paper, contentId }, target)
    assert.equal(stale.to, undefined)
    assert.match(stale.notice, /changed/)
  }
})

test('selects the exact Zotero highlight or pin when several share one page', () => {
  for (const highlight of [true, false]) {
    const sibling = importedNote(paper, { ...zotero, key: 'NOTE0001', highlight }, 2, [
      { ...rect, y: 0.17 },
    ])
    const note = importedNote(paper, { ...zotero, highlight }, 2, [rect])
    const { to, notice } = resolveNoteJump({ ...paper, imported: [sibling, note] }, target)
    assert.equal(to.noteId, note.id)
    assert.equal(to.y, rect.y)
    assert.equal(to.x, rect.x)
    assert.equal(to.kind, highlight ? 'passage' : 'page')
    assert.equal(notice, undefined)
  }
})

test('missing, ambiguous or moved notes open only the verified page with a warning', () => {
  const note = importedNote(paper, zotero, 2, [rect])
  for (const imported of [
    [],
    [note, note],
    [{ ...note, deleted: 1 }],
    [{ ...note, origin: { unplaced: true } }],
    [importedNote(paper, zotero, 1, [rect])],
  ]) {
    const { to, notice } = resolveNoteJump({ ...paper, imported }, target)
    assert.equal(to.page, 2)
    assert.equal(to.y, 0)
    assert.equal(to.noteId, undefined)
    assert.match(notice, /exact annotation/)
  }
})

test('a saved webpage follows its annotation key and never guesses a page for an unresolved selector', () => {
  const snapshot = { ...paper, snapshot: true }
  const mark = importedNote(snapshot, { ...zotero, selector: '#part' }, 3, [rect])
  const request = { ...target, page: 0 }
  const linked = resolveNoteJump({ ...snapshot, imported: [mark] }, request)
  assert.equal(linked.to.page, 3)
  assert.equal(linked.to.y, rect.y)
  assert.equal(linked.to.noteId, mark.id)
  const missing = resolveNoteJump(snapshot, request)
  assert.equal(missing.to, undefined)
  assert.match(missing.notice, /saved webpage/)
})

test('folder UUIDs are scoped by owner and multi-page margin notes retain their printed rectangles', () => {
  const shared = {
    id: folder.key,
    owner: folder.owner,
    to: {
      kind: 'region',
      label: 'Detail',
      page: 2,
      y: 0.77,
      regions: [
        { page: 2, rect },
        { page: 3, rect: { ...rect, y: 0.12 } },
      ],
    },
  }
  const other = { ...shared, owner: 'c'.repeat(24), to: { page: 2, kind: 'page', y: 0.9 } }
  const source = { ...paper, folder: { notes: [other, shared] } }
  const request = { ...target, annotation: folder }
  const { to } = resolveNoteJump(source, request)
  assert.equal(to.noteId, ['folder', paper.id, folder.owner, folder.key].join('/'))
  assert.deepEqual(to.boxes, [rect])
  assert.equal(to.y, rect.y)
  const next = resolveNoteJump(source, { ...request, page: 3 })
  assert.equal(next.to.y, 0.12)
  assert.equal(next.to.page, 3)
  const wrong = resolveNoteJump({ ...paper, folder: { notes: [other] } }, request)
  assert.equal(wrong.to.noteId, undefined)
  assert.match(wrong.notice, /exact annotation/)
})
