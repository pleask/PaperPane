'use strict'
// PaperLedge opens a real file via Launch Services. Only that file can supply
// a location. There is no URL handler, and the hint cannot name a file to read.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

function validText(value, limit) {
  return (
    typeof value === 'string' &&
    value.length <= limit &&
    value.trim().length > 0 &&
    !/[\u0000-\u001f]/.test(value)
  )
}

function readPassage(value) {
  if (!validText(value?.quote, 1600)) return
  const { quote, question, title, other } = value
  if (question === undefined) return { quote }
  if (!validText(question, 2000) || !validText(title, 280)) return
  const passage = { quote, question, title }
  if (other !== undefined) {
    if (!validText(other?.quote, 1600) || !validText(other.title, 280)) return
    const { page } = other
    if (page !== undefined && (!Number.isSafeInteger(page) || page < 0 || page > 100000)) return
    passage.other = {
      title: other.title,
      quote: other.quote,
      ...(page !== undefined && { page }),
    }
  }
  return passage
}

function validatedTarget(value, now) {
  const evidence = value?.format === 'paperledge/passage-1'
  if (
    (!evidence && value?.format !== 'paperledge/location-1') ||
    !Number.isSafeInteger(value.sent) ||
    now < value.sent - 1000 ||
    now - value.sent > 15000 ||
    typeof value.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.sha256) ||
    !Number.isSafeInteger(value.page) ||
    value.page < 0 ||
    value.page > 1000000
  )
    return
  const target = { sha256: value.sha256, page: value.page }
  const a = value.annotation
  if (evidence) {
    if (a !== undefined) return
    const passage = readPassage(value.passage)
    if (passage) return { ...target, passage }
    return
  }
  if (a !== undefined) {
    if (typeof a?.key !== 'string') return
    if (a.kind === 'zotero' && /^[A-Z0-9]{8}$/.test(a.key))
      target.annotation = { kind: 'zotero', key: a.key }
    else if (
      a.kind === 'folder' &&
      typeof a.owner === 'string' &&
      /^[a-f0-9]{24}$/.test(a.owner) &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(a.key)
    )
      target.annotation = { kind: 'folder', owner: a.owner, key: a.key }
    else return
  }
  return target
}

// Look up and consume the small, short-lived hint in one turn. No sync IO on
// the document itself. The renderer verifies the hash against the bytes it read.
function takeLocation(home, file) {
  if (!home) return
  const name = createHash('sha256').update(path.resolve(file).normalize('NFC')).digest('hex')
  const dir = path.join(home, 'NoteLocations')
  const location = path.join(dir, name + '.json')
  let fd
  try {
    const parent = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (!parent?.isDirectory() || parent.uid !== process.getuid?.() || parent.mode & 0o077) return
    fd = fs.openSync(location, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    const stat = fs.fstatSync(fd)
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > 24576 ||
      stat.uid !== parent.uid ||
      stat.mode & 0o077
    )
      return
    const buf = Buffer.alloc(stat.size)
    if (fs.readSync(fd, buf, 0, buf.length, 0) !== buf.length) return
    const parsed = JSON.parse(buf.toString('utf8'))
    if (stat.size > 1024 && parsed?.format !== 'paperledge/passage-1') return
    const target = validatedTarget(parsed, Date.now())
    if (!target) return
    if (fs.lstatSync(location).ino !== stat.ino) return
    fs.unlinkSync(location)
    return target
  } catch {
    // Opening a PDF normally never requires PaperLedge.
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}
module.exports = { takeLocation, validatedTarget }
