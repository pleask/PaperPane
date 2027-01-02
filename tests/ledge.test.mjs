import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, symlink, chmod, rm, utimes } from 'node:fs/promises'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { match, prepare, trusted, libraryBridge } from '../desktop/ledge.cjs'
import { readingFiles, fileId, digest } from '../desktop/reading-files.cjs'

const title = 'The sensitivity of sample estimates'
const doi = '10.1234/abc.27'
const row = {
  relative: 'Records',
  title,
  author: 'Reed, A.',
  doi,
  year: '2025',
  revision: digest('meta'),
  pdfs: ['paper.pdf'],
  snapshots: [],
  tags: ['Surveys'],
}
const primary = join('/library', 'Records', 'paper.pdf')
const other = { ...row, relative: 'Papers', doi: '10.1234/other' }
test('automatic matches prefer exact IDs, reject conflicting author/year or DOI and never guess a title tie', () => {
  const lib = prepare('/library', [row, other])
  assert.equal(match([lib], { doi: doi.toUpperCase() }).doc.file, primary)
  assert.equal(match([lib], { url: 'https://doi.org/' + doi }).doc.file, primary)
  assert.equal(match([lib], { doi: '10.1234/wrong', title }), undefined)
  assert.equal(match([lib], { title }), undefined)
  assert.equal(match([lib], { doi }, fileId(primary)), undefined)
  const one = prepare('/library', [row])
  assert.equal(match([one], { title: title.toUpperCase(), year: 2024, author: 'Reed' }).byTitle, true)
  assert.equal(match([one], { title, year: 2021 }), undefined)
  assert.equal(match([one], { title, author: 'Wang' }), undefined)
  assert.equal(match([prepare('/a', [{ ...row, title: 'A Note' }])], { title: 'A Note' }), undefined)
})
test('ambiguity, personal annotations, shared notes and the current library are distinguished', () => {
  const first = prepare('/library', [{ ...row, annotated: true }])
  const second = prepare('/other', [row, { ...other, relative: 'origin' }])
  const both = [first, second]
  assert.equal(match(both, { title }), undefined)
  assert.equal(match(both, { doi }).doc.file, primary)
  assert.equal(match(both, { doi }, undefined, new Set([second.primary[0].id])).doc.root, '/other')
  assert.equal(match(both, { doi }, second.primary[1].id).doc.root, '/other')
  assert.equal(match([first, prepare('/third', [{ ...row, annotated: true }])], { doi }), undefined)
})
test('supports arXiv and OpenReview identifiers and does not substitute a different arXiv revision', () => {
  const lib = prepare('/library', [
    { ...row, doi: '', url: 'https://arxiv.org/abs/1706.03762v1' },
    { ...other, doi: '', url: 'https://openreview.net/forum?id=abc1234' },
  ])
  assert.equal(match([lib], { arxiv: '1706.03762v1' }).doc.file, primary)
  assert.equal(match([lib], { title, arxiv: '1706.03762v2', year: 1990 }), undefined)
  assert.equal(match([lib], { url: 'https://openreview.net/pdf?id=abc1234' }).doc.row.relative, 'Papers')
  assert.equal(
    match([prepare('/library', [{ ...row, url: 'https://arxiv.org/abs/1706.03762v1' }])], {
      arxiv: '1706.03762v2',
      title,
    }),
    undefined,
  )
})
test('invalid roots, parent traversal and absolute catalogue attachments are rejected', () => {
  const bad = ['..', '../../test', '/home/user'].map((relative) => ({ ...row, relative }))
  assert.equal(
    prepare('/library', [...bad, { ...row, pdfs: ['/tmp/escape.pdf', '../escape.pdf', 'note.txt'] }])
      .docs.size,
    0,
  )
})
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'library-bridge-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'reading')
  const files = readingFiles(home)
  const entries = [
    { ...row, fingerprint: digest('bytes') },
    { ...other, title: 'Another analysis of survey estimates', pdfs: ['appendix.pdf'] },
  ]
  for (const entry of entries) {
    const dir = join(root, entry.relative)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'info.yaml'), 'meta')
    await writeFile(join(dir, entry.pdfs[0]), entry === entries[0] ? 'bytes' : 'second')
  }
  await writeFile(join(home, 'settings.json'), JSON.stringify({ locations: [root], readerLinks: true }))
  await files.write('catalogue-' + digest(root), entries)
  const known = new Map()
  const remember = (file) => {
    const doc = { id: fileId(file), path: file, name: file.split('/').pop() }
    known.set(doc.id, doc)
    return doc
  }
  let inbound
  const get = (id) => known.get(id)
  const bridge = libraryBridge({
    home,
    remember,
    get,
    testing: true,
    read: async (id) => {
      const contentId = digest(await readFile(get(id).path))
      bridge.opened(id, contentId)
      return { id, contentId, name: get(id).name }
    },
    open: (file) => {
      inbound = files.take('ledge', file)
    },
  })
  const file = join(root, 'Records', 'paper.pdf')
  const peer = join(root, 'Papers', 'appendix.pdf')
  return { bridge, known, files, root, home, file, peer, received: () => inbound, remember }
}
test('checks metadata and PDF hashes, symlink boundaries and disconnects before resolving a local paper', async (t) => {
  const { bridge, root, file, home } = await fixture(t)
  assert.equal(await bridge.resolve({ doi }, 'unregistered'), undefined)
  const match = await bridge.resolve({ doi }, 'guide')
  assert.equal(match.source.id, fileId(file))
  const meta = join(root, 'Records', 'info.yaml')
  await writeFile(meta, 'edited')
  assert.equal(await bridge.resolve({ doi }, 'guide'), undefined)
  await writeFile(meta, 'meta')
  await writeFile(file, 'replaced')
  assert.equal(await bridge.resolve({ doi }, 'guide'), undefined)
  await rm(file)
  await symlink(meta, file)
  assert.equal(await trusted(prepare(root, [row]).primary[0]), false)
  assert.equal(await bridge.resolve({ doi }, 'guide'), undefined)
  await writeFile(join(home, 'settings.json'), JSON.stringify({ locations: [root], readerLinks: false }))
  assert.equal((await bridge.status(match.source.id)).connected, false)
  await assert.rejects(bridge.openRelated(match.source.id), /changed/)
})
test('matching, related papers, bounded sessions and compare/resume requests use registered documents only', async (t) => {
  const { bridge, root, file, peer, files, known, received } = await fixture(t)
  const { source } = await bridge.resolve({ doi }, 'guide')
  const { id, contentId: sha256 } = source
  const target = fileId(peer)
  assert.equal((await bridge.status(id)).library, 'reading')
  const related = await bridge.related(id, title, [{ doi: other.doi }])
  assert.equal(related.length, 1)
  assert.equal(related[0].reason, 'Cited here')
  assert.equal((await bridge.openRelated(target)).id, target)
  assert.equal(known.get(target).path, peer)
  const uid = crypto.randomUUID()
  const outside = fileId('/outside.pdf')
  const progress = {
    sha256,
    page: 9,
    y: 0.6,
    count: 12,
    progress: 83.3,
    tabs: [id, target, outside],
    questions: [
      { uid, text: '  How many? ', draft: true },
      { uid: 'bad', text: 'not stored' },
    ],
  }
  const key = 'sessions-' + digest(root)
  await bridge.progress(id, { ...progress, sha256: digest('forged') })
  assert.equal(await files.read(key), undefined)
  await bridge.progress(id, progress)
  const [record] = await files.read(key)
  assert.deepEqual(record.tabs, [target])
  assert.equal(record.progress, 83)
  assert.deepEqual(record.questions, [{ uid, text: 'How many?', draft: true }])
  assert.equal(JSON.stringify(record).includes(root), false)
  const hint = {
    mode: 'resume',
    page: 9,
    sha256,
    y: 0.6,
    tabs: [target, outside],
    uid,
    library: digest(root),
  }
  const request = await bridge.request(file, hint)
  assert.deepEqual(request.companions, [{ id: target, name: 'appendix.pdf' }])
  assert.deepEqual(request.target.resume, { y: 0.6, uid })
  const compare = { ...hint, mode: 'compare', other: { id: target, sha256: digest('second') } }
  assert.deepEqual((await bridge.request(file, compare)).target.compare, compare.other)
  await assert.rejects(bridge.request(file, { ...compare, other: { id: outside, sha256 } }), /changed/)
  await assert.rejects(bridge.send(outside, { sha256 }), /Reopen/)
  assert.equal(await bridge.send(id, { mode: 'reading', sha256 }), 'reading')
  assert.equal(received().library, digest(root))
  await bridge.clear(new Set())
  assert.deepEqual(await files.read(key), [])
})
test('disconnecting during a pending save cannot recreate private reading history', async (t) => {
  const { bridge, files, home, root } = await fixture(t)
  const { source } = await bridge.resolve({ doi }, 'guide')
  const key = 'sessions-' + digest(root)
  const save = () =>
    bridge.progress(source.id, {
      sha256: source.contentId,
      count: 2,
      page: 0,
      progress: 50,
      questions: [{ uid: crypto.randomUUID(), text: 'Private draft', draft: true }],
    })
  await save()
  assert.equal((await files.read(key))[0].questions[0].text, 'Private draft')
  const rename = fs.rename
  let interrupted = false
  // PaperLedge clears its settings, catalogue and history while PaperPane
  // is finishing an atomic save of the previous session.
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === files.fileFor(key)) {
      interrupted = true
      await writeFile(join(home, 'settings.json'), JSON.stringify({ locations: [], readerLinks: false }))
      await files.remove('catalogue-' + digest(root))
      await files.remove(key)
    }
    return rename(from, to)
  })
  await save()
  assert.equal(interrupted, true)
  assert.equal(await files.read(key), undefined)
})
test('startup removes interrupted transfers without disturbing fresh requests, reasons or saved sessions', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'paperpane-prune-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const files = readingFiles(home)
  const old = new Date(Date.now() - 120000)
  const preserved = ['origin', 'sessions', 'catalogue'].map((name) => name + '-' + digest('library'))
  const abandoned = ['pane', 'ledge'].map((name) => name + '-' + digest('interrupted'))
  for (const key of [...abandoned, ...preserved]) {
    await files.write(key, { value: key })
    await utimes(files.fileFor(key), old, old)
  }
  const temporary = join(files.dir, crypto.randomUUID() + '.tmp')
  await writeFile(temporary, 'private', { mode: 0o600 })
  await utimes(temporary, old, old)
  const fresh = 'pane-' + digest('open')
  await files.write(fresh, { value: fresh })
  await files.prune()
  await assert.rejects(readFile(temporary), { code: 'ENOENT' })
  for (const key of abandoned) assert.equal(await files.read(key), undefined)
  for (const key of [...preserved, fresh]) assert.equal((await files.read(key)).value, key)
})
test('an acknowledged one-use handoff cannot be replayed and an abandoned request is removed', async (t) => {
  const { files, file } = await fixture(t)
  const message = { mode: 'save', sha256: digest('bytes') }
  await files.send('ledge', file, message, (path) => {
    assert.equal(files.take('pane', path), undefined)
    assert.equal(files.take('ledge', path).sha256, message.sha256)
    assert.equal(files.take('ledge', path), undefined)
  })
  await assert.rejects(
    files.send('pane', file, message, () => {}, 5),
    /accept/,
  )
  assert.equal(files.take('pane', file), undefined)
  await assert.rejects(
    files.send('pane', file, message, () => {
      throw Error('launch failure')
    }),
    /launch failure/,
  )
  assert.equal(files.take('pane', file), undefined)
  const key = 'pane-' + digest(file.normalize('NFC'))
  await files.write(key, { ...message, format: 'elvet/reading-1', sent: Date.now() - 40000 })
  assert.equal(files.take('pane', file), undefined)
  await files.write(key, message)
  await chmod(files.fileFor(key), 0o644)
  assert.equal(await files.read(key), undefined)
})
