'use strict'
const fs = require('node:fs')
const f = fs.promises
const path = require('node:path')
const { homedir } = require('node:os')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { doiId, publication, titleKey } = require('./publications.mjs')
const { readingFiles, digest, fileId, short, isHash, isId, isPage } = require('./reading-files.cjs')
const catalogueLimit = 80 * 1024 * 1024

function installed() {
  const linux = process.platform === 'linux'
  const candidates = linux
    ? [
        '/usr/bin/paperledge',
        '/opt/PaperLedge/paperledge',
        '/usr/local/bin/paperledge',
        path.join(homedir(), '.local/bin/paperledge'),
      ]
    : ['/Applications/PaperLedge.app', path.join(homedir(), 'Applications/PaperLedge.app')]
  return candidates.find((file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK)
      return linux
        ? fs.statSync(file).isFile() && fs.realpathSync(file) !== fs.realpathSync(process.execPath)
        : fs.statSync(file).isDirectory()
    } catch {
      return false
    }
  })
}
async function launch(file) {
  const app = installed()
  if (!app) throw Error('Install PaperLedge to save and review references.')
  const mac = process.platform === 'darwin'
  const child = spawn(mac ? '/usr/bin/open' : app, mac ? ['-a', app, file] : [file], {
    detached: true,
    stdio: 'ignore',
  })
  await once(child, 'spawn')
  child.unref()
}

function identity(raw) {
  const doi = (doiId(raw.doi) || doiId(raw.url) || '').toLowerCase()
  const ref =
    publication(raw.url) ||
    (doi && publication('https://doi.org/' + doi)) ||
    publication('https://arxiv.org/abs/' + short(raw.arxiv || raw.eprint, 80))
  return {
    doi,
    source: ref ? ref.site + ':' + ref.id : '',
    title: titleKey(short(raw.title)),
    author: titleKey(short(raw.author, 150)),
    year: short(String(raw.year || ''), 8),
  }
}

function keywords(raw) {
  return [
    ...new Set(
      titleKey(raw)
        .split(' ')
        .filter(
          (x) =>
            x.length > 3 &&
            !/^(?:with|from|into|about|their|that|than|this|through|using|approach|study|between|analysis|learning|based|models|model|review)$/.test(
              x,
            ),
        ),
    ),
  ]
}

function prepare(root, rows) {
  const scope = digest(root)
  const docs = new Map(),
    primary = [],
    identifiers = new Map()
  function index(key, doc) {
    if (!key) return
    const entries = identifiers.get(key) || []
    entries.push(doc)
    identifiers.set(key, entries)
  }
  for (const row of rows) {
    if (
      !row ||
      typeof row.relative !== 'string' ||
      path.isAbsolute(row.relative) ||
      row.relative.split('/').includes('..') ||
      !isHash(row.revision) ||
      !Array.isArray(row.pdfs) ||
      !Array.isArray(row.snapshots)
    )
      continue
    const dir = path.resolve(root, row.relative)
    if (dir !== root && !dir.startsWith(root + path.sep)) continue
    const ref = identity(row)
    for (const name of [...row.pdfs, ...row.snapshots]) {
      if (
        typeof name !== 'string' ||
        !/\.(?:pdf|html?)$/i.test(name) ||
        name.includes('\0') ||
        path.isAbsolute(name) ||
        name.split('/').includes('..')
      )
        continue
      const file = path.resolve(dir, name)
      if (!file.startsWith(dir + path.sep)) continue
      const id = fileId(file)
      const doc = { scope, root, dir, file, id, row, ref }
      docs.set(id, doc)
      if (name !== row.pdfs[0] || !/\.pdf$/i.test(name)) continue
      primary.push(doc)
      index(ref.doi && 'doi:' + ref.doi, doc)
      index(ref.source, doc)
      index(ref.title && 'title:' + ref.title, doc)
    }
  }
  return { scope, root, docs, primary, identifiers }
}

// Unlike a fuzzy catalogue search, an automatic open needs one strong match.
// Do not substitute a different arXiv revision or override a conflicting DOI.
function match(libraries, hint, from, annotated = new Set()) {
  const query = identity(hint)
  const keys = [query.doi && 'doi:' + query.doi, query.source]
  if (query.title.length >= 14 && query.title.split(' ').length >= 3) keys.push('title:' + query.title)
  for (const key of keys.filter(Boolean)) {
    const found = new Map()
    const byTitle = key.startsWith('title:')
    for (const lib of libraries) {
      for (const doc of lib.identifiers.get(key) || []) {
        const { ref } = doc
        if (doc.id === from || (ref.doi && query.doi && ref.doi !== query.doi)) continue
        if (
          ref.source &&
          query.source &&
          ref.source !== query.source &&
          ref.source.startsWith('arXiv:') &&
          query.source.startsWith('arXiv:')
        )
          continue
        if (byTitle) {
          if (query.year && ref.year && Math.abs(+ref.year - +query.year) > 1) continue
          if (query.author && ref.author && !(' ' + ref.author + ' ').includes(' ' + query.author + ' '))
            continue
        }
        found.set(doc.id, { doc, byTitle })
      }
    }
    if (found.size === 1) return found.values().next().value
    if (found.size) {
      const current = libraries.find((l) => l.docs.has(from))
      const hits = [...found.values()]
      const here = hits.filter((hit) => current?.scope === hit.doc.scope)
      if (here.length === 1) return here[0]
      if (!byTitle) {
        const choices = here.length ? here : hits
        // Break an exact identifier tie only when one copy has notes.
        // Never use a note to guess between homonymous titles.
        const mine = choices.filter(({ doc }) => annotated.has(doc.id))
        if (mine.length === 1) return mine[0]
        const shared = choices.filter(({ doc }) => doc.row.annotated === true)
        if (!mine.length && shared.length === 1) return shared[0]
      }
      return
    }
  }
}

// Recheck the catalogue revision and filesystem boundary before opening.
// Do not accept a path or a root from the renderer.
async function trusted(doc) {
  if (!doc) return false
  try {
    const meta = path.join(doc.dir, 'info.yaml')
    if ((await f.realpath(meta)) !== meta || (await f.realpath(doc.file)) !== doc.file) return false
    const h = await f.open(
      meta,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    )
    try {
      const st = await h.stat()
      const pdf = await f.lstat(doc.file)
      return (
        st.isFile() &&
        st.size <= 1024 * 1024 &&
        pdf.isFile() &&
        pdf.size <= 350 * 1024 * 1024 &&
        digest(await h.readFile()) === doc.row.revision
      )
    } finally {
      await h.close()
    }
  } catch {
    return false
  }
}

function libraryBridge({ home, remember, get, read, open = launch, testing = false }) {
  const files = readingFiles(home)
  void files.prune().catch(() => {})
  const cache = new Map()
  const known = new Map()
  let writes = Promise.resolve()
  const available = () => (testing ? !!home : !!installed())
  async function catalogue(root) {
    const key = 'catalogue-' + digest(root)
    const revision = await files.revision(key, catalogueLimit)
    if (!revision) {
      cache.delete(root)
      return
    }
    const previous = cache.get(root)
    if (previous?.revision === revision) return previous.data
    const rows = await files.read(key, catalogueLimit)
    if (!Array.isArray(rows)) return
    const data = prepare(root, rows)
    cache.set(root, { data, revision })
    return data
  }
  async function libraries() {
    if (!home) return []
    let prefs
    try {
      const h = await f.open(
        path.join(home, 'settings.json'),
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      )
      try {
        const s = await h.stat()
        if (!s.isFile() || s.uid !== process.getuid?.() || s.size > 500000) return []
        prefs = JSON.parse(await h.readFile('utf8'))
      } finally {
        await h.close()
      }
    } catch {
      return []
    }
    if (!Array.isArray(prefs.locations) || prefs.readerLinks === false) {
      cache.clear()
      return []
    }
    const roots = prefs.locations.filter(
      (root) =>
        typeof root === 'string' && path.isAbsolute(root) && path.resolve(root) === root && root !== '/',
    )
    for (const key of cache.keys()) if (!roots.includes(key)) cache.delete(key)
    const out = []
    for (const root of roots) {
      const lib = await catalogue(root)
      if (lib) out.push(lib)
    }
    return out
  }
  function opened(id, sha256) {
    known.set(id, sha256)
    if (known.size > 500) known.delete(known.keys().next().value)
  }
  const exact = (all, id) => all.find((l) => l.docs.has(id))?.docs.get(id)
  async function status(id) {
    if (!get(id)) return
    const all = await libraries()
    const doc = exact(all, id)
    return {
      available: available(),
      connected: all.length > 0,
      library: doc ? path.basename(doc.root) : undefined,
    }
  }
  async function resolve(hint, from, noteIds) {
    if (!hint || (!get(from) && from !== 'guide')) return
    const annotated = new Set(Array.isArray(noteIds) ? noteIds.filter(isId).slice(0, 10000) : [])
    const hit = match(await libraries(), hint, from, annotated)
    if (!hit || !(await trusted(hit.doc))) return
    const source = await read(remember(hit.doc.file).id)
    const fingerprint = hit.doc.row.fingerprint
    if (isHash(fingerprint) && fingerprint !== source.contentId) return
    return { source, byTitle: hit.byTitle }
  }
  async function send(id, input) {
    const item = get(id)
    if (!item || !/\.pdf$/i.test(item.path) || !known.has(id) || known.get(id) !== input?.sha256)
      throw Error('Reopen the original PDF before sending it to PaperLedge.')
    const all = await libraries()
    const doc = exact(all, id)
    const request = { mode: doc ? 'reading' : 'save', sha256: known.get(id), library: doc?.scope }
    if (doc && !(await trusted(doc))) throw Error('Refresh this library in PaperLedge and try again.')
    if (!doc && input.mode === 'reading') throw Error('This PDF is no longer connected to PaperLedge.')
    if (!doc) {
      request.title = short(input.title)
      request.doi = doiId(input.doi)
      request.url = publication(input.url)?.url
    }
    const source = input.source
    if (source && short(source.title)) {
      request.source = { title: short(source.title), quote: short(source.quote, 1200) }
      if (isPage(source.page)) request.source.page = source.page
      if (known.has(source.id) && source.sha256 === known.get(source.id)) {
        request.source.id = source.id
        request.source.sha256 = source.sha256
      }
    }
    await files.send('ledge', item.path, request, open)
    return request.mode
  }
  // PaperLedge removes the catalogue before deleting sessions. If it did
  // that during our atomic replacement, discard the late write as well.
  async function saveSessions(lib, rows) {
    const key = 'sessions-' + lib.scope
    await files.write(key, rows)
    if (!(await files.revision('catalogue-' + lib.scope, catalogueLimit))) {
      cache.delete(lib.root)
      await files.remove(key)
    }
  }
  function progress(id, data) {
    const item = get(id)
    if (
      !item ||
      !known.has(id) ||
      data?.sha256 !== known.get(id) ||
      !isPage(data.page) ||
      !Number.isSafeInteger(data.count) ||
      data.count <= data.page ||
      data.count > 1000000 ||
      !Number.isFinite(data.progress) ||
      data.progress < 0 ||
      data.progress > 100
    )
      return
    writes = writes
      .catch(() => {})
      .then(async () => {
        const all = await libraries()
        const doc = exact(all, id)
        if (!doc || doc.file !== item.path) return
        const lib = all.find((l) => l.scope === doc.scope)
        const tabs = Array.isArray(data.tabs)
          ? data.tabs.filter((t) => t !== id && lib.docs.has(t)).slice(0, 24)
          : []
        const questions = (Array.isArray(data.questions) ? data.questions : [])
          .filter((q) => typeof q?.uid === 'string' && /^[a-f0-9-]{36}$/.test(q.uid) && short(q.text))
          .slice(0, 20)
          .map((q) => ({ uid: q.uid, text: short(q.text, 1400), draft: q.draft === true }))
        const key = 'sessions-' + doc.scope
        const previous = await files.read(key, 32 * 1024 * 1024)
        const rows = Array.isArray(previous)
          ? previous.filter((s) => s?.id !== id && lib.docs.has(s?.id))
          : []
        const entry = {
          id,
          sha256: data.sha256,
          page: data.page,
          count: data.count,
          y: Number.isFinite(data.y) ? Math.min(1, Math.max(0, data.y)) : 0,
          progress: Math.round(data.progress),
          tabs,
          questions,
          time: Date.now(),
        }
        rows.unshift(entry)
        // Bound private storage even if every saved question reaches its limit.
        let size = 0
        const bounded = []
        for (const row of rows.slice(0, 2000)) {
          size += Buffer.byteLength(JSON.stringify(row)) + 1
          if (size >= 15 * 1024 * 1024) break
          bounded.push(row)
        }
        await saveSessions(lib, bounded)
      })
    return writes
  }
  function clear(keep) {
    writes = writes
      .catch(() => {})
      .then(async () => {
        for (const lib of await libraries()) {
          const rows = await files.read('sessions-' + lib.scope)
          if (Array.isArray(rows))
            await saveSessions(
              lib,
              rows.filter((row) => keep.has(row?.id)),
            )
        }
      })
    return writes
  }
  async function request(file, msg) {
    if (!msg || !isHash(msg.library) || !isHash(msg.sha256)) return
    const lib = (await libraries()).find((l) => l.scope === msg.library)
    const id = fileId(file)
    if (!lib || !(await trusted(lib.docs.get(id)))) return
    if (msg.mode === 'compare') {
      const other = lib.docs.get(msg.other?.id)
      if (
        !other ||
        id === other.id ||
        !/\.pdf$/i.test(file) ||
        !/\.pdf$/i.test(other.file) ||
        !isHash(msg.other?.sha256) ||
        !(await trusted(other))
      )
        throw Error('The comparison file has changed.')
      const target = remember(other.file)
      return {
        id,
        target: { page: 0, sha256: msg.sha256, compare: { id: target.id, sha256: msg.other.sha256 } },
      }
    }
    if (msg.mode !== 'resume' || !isPage(msg.page)) return
    const companions = []
    for (const key of Array.isArray(msg.tabs) ? msg.tabs.slice(0, 24) : []) {
      const doc = lib.docs.get(key)
      if (doc && key !== id && (await trusted(doc))) {
        const { id, name } = remember(doc.file)
        companions.push({ id, name })
      }
    }
    const uid = typeof msg.uid === 'string' && /^[a-f0-9-]{36}$/.test(msg.uid) ? msg.uid : undefined
    return {
      id,
      companions,
      target: {
        page: msg.page,
        sha256: msg.sha256,
        resume: { uid, y: Number.isFinite(msg.y) ? Math.min(1, Math.max(0, msg.y)) : 0 },
      },
    }
  }
  async function related(id, title, citations) {
    const all = await libraries()
    if (!get(id) || !all.length) return []
    const owner = exact(all, id)
    const tags = new Set(owner?.row.tags || [])
    const terms = new Set(keywords(owner?.row.title || short(title)))
    const cited = new Set()
    for (const hint of Array.isArray(citations) ? citations.slice(0, 250) : []) {
      const hit = hint && match(all, hint, id)
      if (hit) cited.add(hit.doc.id)
    }
    const suggestions = []
    for (const lib of all)
      for (const doc of lib.primary) {
        if (doc.id === id || doc.row === owner?.row || doc.ref.title === titleKey(title)) continue
        const common = (doc.row.tags || []).filter((t) => tags.has(t))
        const shared = keywords(doc.row.title).filter((k) => terms.has(k))
        const citation = cited.has(doc.id)
        if (!citation && !common.length && shared.length < 2) continue
        suggestions.push({
          id: doc.id,
          title: doc.row.title,
          library: path.basename(lib.root),
          reason: citation
            ? 'Cited here'
            : common.length
              ? 'Shared tag · ' + common[0]
              : shared.slice(0, 3).join(' · '),
          score: (citation ? 100 : 0) + common.length * 3 + shared.length,
        })
      }
    return suggestions.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, 6)
  }
  async function openRelated(id) {
    const doc = isId(id) && exact(await libraries(), id)
    if (!doc || !(await trusted(doc))) throw Error('This reference has changed. Refresh PaperLedge.')
    const { name } = remember(doc.file)
    return { id, name }
  }
  return {
    opened,
    status,
    resolve,
    send,
    progress,
    clear,
    related,
    openRelated,
    request,
    take: (file) => files.take('pane', file),
  }
}
module.exports = { prepare, identity, match, trusted, libraryBridge }
