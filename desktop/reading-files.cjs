'use strict'
// The two desktop apps use the same local-only protocol. Keep this file
// identical in both checkouts. Never take a path from a request, a library
// attachment or a web page. The OS opens the document in the usual way.
const fs = require('node:fs')
const f = fs.promises
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const digest = (value) => createHash('sha256').update(value).digest('hex')
const fileId = (file) => digest(path.resolve(file)).slice(0, 32)
const isHash = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const isId = (s) => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s)
const short = (s, n = 500) =>
  typeof s === 'string'
    ? s
        .replace(/[\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, n)
    : ''
const isPage = (n) => Number.isSafeInteger(n) && n >= 0 && n < 1000000
const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
const privateDir = (s) => s?.isDirectory() && s.uid === process.getuid?.() && !(s.mode & 0o077)
const ownFile = (s, limit) =>
  s.isFile() && s.nlink === 1 && s.uid === process.getuid?.() && !(s.mode & 0o077) && s.size <= limit
const key = (verb, file) => verb + '-' + digest(path.resolve(file).normalize('NFC'))

function readingFiles(home) {
  const dir = home && path.join(home, 'Reading')
  function fileFor(name) {
    if (!dir || !/^[a-z]+-[0-9a-f]{64}$/.test(name)) throw Error('Invalid reading record.')
    return path.join(dir, name + '.json')
  }
  async function ensure() {
    if (!dir) throw Error('PaperLedge is not connected.')
    await f.mkdir(dir, { recursive: true, mode: 0o700 })
    if (!privateDir(await f.lstat(dir))) throw Error('Reading history requires a private folder.')
  }
  // Files are atomically replaced. Unchanged library and history views only
  // need a metadata check, even for thousands of papers and saved questions.
  async function revision(name, limit = 16 * 1024 * 1024) {
    if (!dir) return
    try {
      if (!privateDir(await f.lstat(dir))) return
      const st = await f.lstat(fileFor(name))
      if (ownFile(st, limit)) return [st.dev, st.ino, st.size, st.ctimeMs, st.mtimeMs].join('-')
    } catch {
      return undefined
    }
  }
  async function read(name, limit = 16 * 1024 * 1024) {
    if (!dir) return
    try {
      if (!privateDir(await f.lstat(dir))) return
      const h = await f.open(fileFor(name), flags)
      try {
        if (!ownFile(await h.stat(), limit)) return
        return JSON.parse(await h.readFile('utf8'))
      } finally {
        await h.close()
      }
    } catch {
      return undefined
    }
  }
  async function write(name, data) {
    await ensure()
    const file = fileFor(name)
    const temp = path.join(dir, randomUUID() + '.tmp')
    try {
      await f.writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
      await f.rename(temp, file)
    } finally {
      await f.rm(temp, { force: true })
    }
  }
  async function remove(name) {
    if (dir && privateDir(await f.lstat(dir).catch(() => undefined)))
      await f.rm(fileFor(name), { force: true })
  }
  // A force quit may interrupt send() before its finally block. Discard only
  // expired requests and abandoned atomic writes, never saved reading data.
  async function prune() {
    if (!dir || !privateDir(await f.lstat(dir).catch(() => undefined))) return
    const cutoff = Date.now() - 60000
    for (const name of await f.readdir(dir)) {
      if (
        !/^(?:(?:pane|ledge)-[a-f0-9]{64}\.json|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp)$/.test(
          name,
        )
      )
        continue
      const file = path.join(dir, name)
      const st = await f.lstat(file).catch(() => undefined)
      if (st && ownFile(st, Infinity) && st.mtimeMs < cutoff) await f.unlink(file).catch(() => {})
    }
  }
  // The key is based on the OS-supplied path. A one-use hint expires even
  // if the sender unexpectedly quits before the receiver acknowledges it.
  function take(verb, file) {
    let fd
    try {
      if (!dir || !privateDir(fs.lstatSync(dir, { throwIfNoEntry: false }))) return
      const request = fileFor(key(verb, file))
      fd = fs.openSync(request, flags)
      const st = fs.fstatSync(fd)
      if (!ownFile(st, 16384)) return
      const msg = JSON.parse(fs.readFileSync(fd, 'utf8'))
      if (fs.lstatSync(request).ino !== st.ino) return
      fs.unlinkSync(request)
      const age = Date.now() - msg.sent
      if (
        msg.format !== 'elvet/reading-1' ||
        !Number.isSafeInteger(msg.sent) ||
        age < -1000 ||
        age > 30000
      )
        return
      if (isHash(msg.sha256)) return msg
    } catch {
      // A regular document open works without either app's reading data.
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
    }
  }
  const inFlight = new Set()
  async function send(verb, file, message, launch, timeout = 15000) {
    const name = key(verb, file)
    if (inFlight.has(name)) throw Error('This document is already opening.')
    const request = fileFor(name)
    inFlight.add(name)
    let stamp
    try {
      const msg = { ...message, format: 'elvet/reading-1', sent: Date.now() }
      if (!isHash(msg.sha256) || Buffer.byteLength(JSON.stringify(msg)) > 16384)
        throw Error('Invalid document link.')
      await write(name, msg)
      stamp = (await f.lstat(request)).ino
      await launch(file)
      const end = Date.now() + timeout
      while (Date.now() < end) {
        const current = await f.lstat(request).catch((e) => {
          if (e.code !== 'ENOENT') throw e
        })
        if (!current || current.ino !== stamp) return
        await wait(65)
      }
      throw Error('The other app did not accept the link. Update both apps and try again.')
    } finally {
      inFlight.delete(name)
      if (stamp && (await f.lstat(request).catch(() => null))?.ino === stamp) await remove(name)
    }
  }
  return { dir, fileFor, revision, read, write, remove, prune, take, send }
}
module.exports = { readingFiles, digest, fileId, isHash, isId, isPage, short }
