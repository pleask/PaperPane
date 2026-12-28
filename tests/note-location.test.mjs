import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, mkdir, symlink, writeFile, readFile, rm, chmod } from 'node:fs/promises'
import { takeLocation, validatedTarget } from '../desktop/note-location.cjs'

const sha256 = 'a'.repeat(64)
const page = 16
const valid = { format: 'paperledge/location-1', sha256, page, sent: 100000 }
const annotation = { kind: 'folder', owner: 'b'.repeat(24), key: '12345678-2222-1111-3333-123456789abc' }

test('a one-use page hint identifies the same filename across macOS Unicode forms', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'reader-location-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, 'NoteLocations')
  await mkdir(dir, { mode: 0o700 })
  const file = join(home, 'Notes (révision 2).pdf').normalize('NFC')
  const hint = join(dir, createHash('sha256').update(file).digest('hex') + '.json')
  const raw = JSON.stringify({ ...valid, sent: Date.now(), annotation })
  await writeFile(hint, raw, { mode: 0o600 })
  assert.equal(takeLocation(home, file + '.pdf'), undefined)
  assert.deepEqual(takeLocation(home, file.normalize('NFD')), { sha256, page, annotation })
  assert.equal(takeLocation(home, file), undefined)
  await writeFile(file, raw, { mode: 0o600 })
  await symlink(file, hint)
  assert.equal(takeLocation(home, file), undefined)
  assert.equal(await readFile(file, 'utf8'), raw)
  await rm(hint)
  await writeFile(hint, raw, { mode: 0o600 })
  await chmod(hint, 0o644)
  assert.equal(takeLocation(home, file), undefined)
  await chmod(hint, 0o600)
  await chmod(dir, 0o755)
  assert.equal(takeLocation(home, file), undefined)
})

test('malformed, old and unsupported handoffs never change the reading position', () => {
  const target = validatedTarget({ ...valid, file: 'other.pdf', quote: 'ignored' }, 100000)
  assert.deepEqual(target, { sha256, page })
  const zotero = { kind: 'zotero', key: 'ANNOTATE' }
  assert.deepEqual(validatedTarget({ ...valid, annotation: zotero }, 100000), {
    sha256,
    page,
    annotation: zotero,
  })
  for (const patch of [
    { sent: 84000 },
    { sent: 200000 },
    { format: 'new' },
    { sha256: undefined },
    { page: -1 },
    { page: '2' },
    { page: Infinity },
    { page: 1.5 },
    { annotation: { kind: 'arbitrary', key: '../../' } },
    { annotation: { ...annotation, owner: 'invalid' } },
    { annotation: { kind: 'zotero', key: 'oops' } },
  ]) {
    assert.equal(validatedTarget({ ...valid, ...patch }, 100000), undefined)
  }
})
