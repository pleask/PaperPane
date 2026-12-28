'use strict'
// File attachments are untrusted. Only a user-opened document can grant
// access to its own recognised companions. Never follow a path in a sidecar.
const fs = require('node:fs')
const f = fs.promises
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const hash = (v) => createHash('sha256').update(v).digest('hex')
const limit = 4 * 1024 * 1024
const clean = (s, n = 240) => (typeof s === 'string' ? s.replace(/\0/g, '').slice(0, n).trim() : '')
const digest = /^[0-9a-f]{64}$/
const ownerKey = /^[0-9a-f]{24}$/
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const colourNames = ['Honey', 'Lilac', 'Sage', 'Sky', 'Rose']
const filename = (file, owner) => file + '.paperpane-' + owner + '.json'
const positive = (n) => Number.isSafeInteger(n) && n >= 0
async function text(file, max = limit) {
  const h = await f.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const st = await h.stat()
    if (!st.isFile() || st.size > max || st.nlink !== 1)
      throw Error('Cannot safely read this companion.')
    return await h.readFile('utf8')
  } finally {
    await h.close()
  }
}
async function optional(file, max) {
  try {
    return await text(file, max)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
function when(s) {
  const n = Date.parse((s || '').replace(' ', 'T').replace(/(T\d\d:\d\d:\d\d)$/, '$1Z'))
  return positive(n) ? n : 0
}
function extractZotero(data, name, sha256) {
  if (!Array.isArray(data?.records) || !Array.isArray(data.attachments)) return
  const attachment = data.attachments.find((a) => a?.file === name && a.sha256 === sha256)
  if (!attachment) return
  const parent = data.records.find((r) => r?.type === 'attachment' && r.key === attachment.key)
  if (!positive(parent?.itemID)) return
  const entry = data.records.find((r) => r?.key === data.entry)
  const general = data.records.filter(
    (r) => r?.type === 'note' && r.parent && (r.parent === parent.parent || r.parent === parent.itemID),
  )
  const marks = []
  for (const r of data.records) {
    const a = r?.annotation
    if (
      r?.type !== 'annotation' ||
      !a ||
      a.parentItemID !== parent.itemID ||
      ![1, 2].includes(a.type) ||
      !/^[A-Z0-9]{8}$/.test(r.key)
    )
      continue
    let pos
    try {
      pos = typeof a.position === 'string' ? JSON.parse(a.position) : a.position
    } catch {
      continue
    }
    const mark = {
      key: r.key,
      highlight: a.type === 1,
      author: clean(a.authorName) || clean(r.createdBy),
      text: clean(a.comment, 160000),
      quote: clean(a.text, 64000),
      colour: /^#[a-f0-9]{6}$/i.test(a.color) ? a.color : '#ffd400',
      created: when(r.dateAdded),
      updated: when(r.dateModified),
      tags: Array.isArray(r.tags)
        ? r.tags
            .map((t) => clean(t?.name, 80))
            .filter(Boolean)
            .slice(0, 50)
        : [],
    }
    if (positive(pos?.pageIndex) && Array.isArray(pos.rects)) {
      const rects = pos.rects
        .slice(0, 2048)
        .filter(
          (row) =>
            Array.isArray(row) &&
            row.length === 4 &&
            row.every((n) => Number.isFinite(n) && Math.abs(n) < 1e7),
        )
      if (rects.length) marks.push({ ...mark, page: pos.pageIndex, rects })
    } else if (
      pos?.type === 'CssSelector' &&
      typeof pos.value === 'string' &&
      pos.value.length <= 2048
    ) {
      marks.push({ ...mark, selector: pos.value })
    }
  }
  return {
    marks,
    general: general.length
      ? {
          author: general.length === 1 ? clean(general[0].createdBy) : '',
          created: when(general[0].dateAdded),
        }
      : undefined,
    restricted: /^Account settings snapshot/i.test(attachment.textStatus || ''),
    empty: /^The saved webpage contained no/i.test(attachment.textStatus || ''),
    title: clean(entry?.fields?.title, 500),
    url: clean(parent.fields?.url || entry?.fields?.url, 4096),
  }
}
async function zotero(file, sha256) {
  const dir = path.dirname(file)
  const raw = await optional(path.join(dir, '.zotero.json'))
  if (!raw) return
  const info = extractZotero(JSON.parse(raw), path.basename(file), sha256)
  // Unanchored item notes already have a lossless Markdown companion.
  if (info?.general) {
    const md = await optional(path.join(dir, 'Zotero notes.md'), 1024 * 1024)
    info.general.text = md?.trim()
  }
  return info
}
function rect(r) {
  if (
    !r ||
    ![r.x, r.y, r.w, r.h].every(Number.isFinite) ||
    r.x < -0.1 ||
    r.y < -0.1 ||
    r.w <= 0 ||
    r.h <= 0 ||
    r.x + r.w > 1.1 ||
    r.y + r.h > 1.1
  )
    throw Error('Invalid mark.')
  const { x, y, w, h } = r
  return { x, y, w, h }
}
const stringLimit = (s, n) => {
  if (typeof s !== 'string' || s.length > n) throw Error('Invalid field.')
  return s
}
function compact(n) {
  const t = n?.to
  if (
    !uuid.test(n?.id) ||
    !positive(n.created) ||
    !positive(n.updated) ||
    !colourNames.includes(n.colour) ||
    !positive(t?.page) ||
    t.page > 100000 ||
    !Number.isFinite(t.y) ||
    t.y < -0.1 ||
    t.y > 1.1 ||
    ![
      'page',
      'section',
      'passage',
      'figure',
      'table',
      'equation',
      'region',
      'appendix',
      'footnote',
      'citation',
    ].includes(t.kind)
  )
    throw Error('Invalid note.')
  const to = { page: t.page, y: t.y, kind: t.kind, label: stringLimit(t.label, 2000) }
  if (t.layout === 'html' && t.page === 0) to.layout = 'html'
  if (Number.isFinite(t.x)) to.x = t.x
  if (t.detail) to.detail = stringLimit(t.detail, 1500)
  if (t.boxes) {
    if (!Array.isArray(t.boxes) || t.boxes.length > 4096) throw Error('Invalid highlight.')
    to.boxes = t.boxes.map(rect)
  }
  if (t.regions) {
    if (!Array.isArray(t.regions) || t.regions.length > 4096) throw Error('Invalid region.')
    to.regions = t.regions.map((r) => {
      if (!positive(r.page)) throw Error('Invalid page.')
      return { page: r.page, rect: rect(r.rect) }
    })
  }
  // Keep only the fields that belong to this paper. In particular, never
  // save a local path, another paper's identity, chat history, or Trash.
  return {
    id: n.id,
    created: n.created,
    updated: n.updated,
    pinned: !!n.pinned,
    colour: n.colour,
    quote: stringLimit(n.quote, 300000),
    text: stringLimit(n.text, 500000),
    to,
  }
}
function parse(raw, owner, contentId) {
  const data = JSON.parse(raw)
  if (
    data?.format !== 'paperpane/1' ||
    data.owner !== owner ||
    !ownerKey.test(owner) ||
    data.sha256 !== contentId ||
    !digest.test(contentId) ||
    !Array.isArray(data.notes) ||
    data.notes.length > 5000
  )
    throw Error('This note file has a different format or document revision.')
  const notes = data.notes.map(compact)
  if (new Set(notes.map((n) => n.id)).size !== notes.length) throw Error('Duplicate note.')
  return { notes, author: clean(data.author, 80) }
}
async function readFolder(file, contentId, owner) {
  const prefix = path.basename(file) + '.paperpane-'
  const dir = path.dirname(file)
  const names = (await f.readdir(dir)).filter(
    (n) => n.startsWith(prefix) && n.endsWith('.json') && ownerKey.test(n.slice(prefix.length, -5)),
  )
  const notes = []
  let skipped = names.length > 100
  let size = 0
  for (const name of names.slice(0, 100)) {
    try {
      const peer = name.slice(prefix.length, -5)
      const raw = await text(path.join(dir, name))
      size += Buffer.byteLength(raw)
      if (size > 16 * 1024 * 1024) {
        skipped = true
        break
      }
      const doc = parse(raw, peer, contentId)
      for (const note of doc.notes)
        notes.push({ ...note, owner: peer, author: doc.author, mine: peer === owner })
    } catch {
      skipped = true
    }
  }
  return { notes, skipped }
}
async function profile(file, owner, settings) {
  const dir = path.dirname(file)
  let label = '',
    scope = hash(dir),
    author = 'PaperPane'
  try {
    // A library is a locally connected folder, not a claim in a downloaded document.
    if (settings && (await f.lstat(path.join(dir, 'info.yaml'))).isFile()) {
      const prefs = JSON.parse(await text(settings, 500000))
      const library = prefs.locations
        .filter((s) => typeof s === 'string' && s !== '/' && (dir === s || dir.startsWith(s + path.sep)))
        .sort((a, b) => b.length - a.length)[0]
      if (library) {
        label = path.basename(library)
        scope = hash(library)
        author = clean(prefs.profile?.name, 80) || author
      }
    }
  } catch {}
  return { owner, author, label, scope: label ? scope : hash(file) }
}
async function writeOne(file, contentId, profile, change) {
  const { owner, author } = profile
  if (!ownerKey.test(owner) || !digest.test(contentId) || !uuid.test(change?.id))
    throw Error('Invalid update.')
  const target = filename(file, owner)
  const dir = path.dirname(file)
  const lock = target + '.lock'
  const temp = path.join(dir, '.paperpane-' + randomUUID())
  await f.mkdir(lock, { mode: 0o700 })
  try {
    const old = await optional(target)
    const prior = old === undefined ? [] : parse(old, owner, contentId).notes
    const current = prior.find((n) => n.id === change.id)
    const next = change.remove ? null : compact(change)
    // Editing on another computer must not silently discard a newer version.
    if (current && current.updated !== change.base && JSON.stringify(current) !== JSON.stringify(next))
      throw Error('This note was changed elsewhere.')
    if (!current && change.base && next) throw Error('This note was removed elsewhere.')
    const notes = prior.filter((n) => n.id !== change.id)
    if (next) notes.push(next)
    const body =
      JSON.stringify({ format: 'paperpane/1', sha256: contentId, owner, author, notes }, null, 2) + '\n'
    if (Buffer.byteLength(body) > limit || notes.length > 5000) throw Error('This note file is full.')
    const h = await f.open(temp, 'wx', 0o600)
    try {
      await h.writeFile(body)
      await h.sync()
    } finally {
      await h.close()
    }
    if ((await optional(target)) !== old) throw Error('Folder notes changed.')
    if (old === undefined) {
      try {
        await f.link(temp, target)
      } catch (err) {
        // Some synced file providers do not implement hard links.
        if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS'].includes(err.code)) throw err
        await f.copyFile(temp, target, fs.constants.COPYFILE_EXCL)
      }
    } else await f.rename(temp, target)
  } finally {
    await f.unlink(temp).catch(() => {})
    await f.rmdir(lock)
  }
}
module.exports = { zotero, extractZotero, profile, readFolder, writeOne, compact }
