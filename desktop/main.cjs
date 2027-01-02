'use strict'
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, shell, session } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHash, randomBytes } = require('node:crypto')
const companion = require('./companion.cjs')
const { takeLocation } = require('./note-location.cjs')
const { documents, supported } = require('./launch.cjs')
const { prepareSnapshot } = require('./snapshot.cjs')
const { planResearch, answerResearch, identifyReference } = require('./research.cjs')
const researchers = new Map()
const { createReader } = require('./terra-session.cjs')
const { modelPreference, modelInfo } = require('./models.cjs')
const { codexJson } = require('./rank.cjs')
const reader = createReader()
const { findPaper } = require('./find-paper.cjs')
const { searchConcept } = require('./web-source.cjs')
const { searchAuthor } = require('./author-source.cjs')
const searches = new Map()
const { lookupRequest } = require('./public-source.cjs')
const { tryCopies, resolvePaper, resolveTitle } = require('./arxiv.cjs')
const root = path.resolve(__dirname, '../dist')
const linux = process.platform === 'linux'
const selfTest = process.argv.includes('--self-test')
const smoke = selfTest || (!app.isPackaged && process.argv.includes('--hidden-test'))
const pending = documents(process.argv.slice(app.isPackaged ? 1 : 2))
// Linux launches a second process for each Open With action. Forward only
// resolved paths so a second invocation can't race the first profile's writes.
if (linux && !smoke && !app.requestSingleInstanceLock({ files: [...pending] })) {
  app.quit()
  return
}
if (smoke) {
  app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'paperpane-test-')))
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
}
const models = modelPreference(app.getPath('userData'))
// One research question may make several calls while the reader changes
// models for the next question. Each call includes the original choice.
function forModel(run, id = models.get()) {
  const { id: model } = modelInfo(id)
  return (options) => run({ ...options, model })
}
// Give the packaged helper a separate home, including on machines where
// Codex is already installed. The only test profile lives in a temp folder.
const managed = app.isPackaged || (smoke && process.argv.includes('--test-account'))
let account
let testedHandoff = false
if (managed) {
  const home = path.join(app.getPath('userData'), 'ChatGPT')
  const exe = app.isPackaged
    ? path.resolve(process.resourcesPath, linux ? 'Helpers/codex' : '../Helpers/codex')
    : path.resolve(__dirname, '../work/codex-runtime/codex')
  require('./rank.cjs').useBundledRuntime(exe, home)
  account = require('./account.cjs').createAccount({
    hasProfile: () => fs.existsSync(home),
    prepareProfile: () => fs.mkdirSync(home, { recursive: true, mode: 0o700 }),
    open: smoke
      ? async () => {
          testedHandoff = true
        }
      : (url) => shell.openExternal(url),
    publish: (value) => send('account-state', value),
    stop: stopResearch,
  })
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'paperpane',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
])
const opened = new Map()
const saving = new Map()
const edits = new Map()
const profileKey = path.join(app.getPath('userData'), 'notebook-id')
let owner
function identity() {
  if (owner) return owner
  try {
    owner = fs.readFileSync(profileKey, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    owner = randomBytes(12).toString('hex')
    fs.writeFileSync(profileKey, owner, { flag: 'wx', mode: 0o600 })
  }
  if (!/^[a-f0-9]{24}$/.test(owner)) throw Error('Invalid notebook identifier.')
  return owner
}
let window,
  started = false
const watched = new Map()
const db = path.join(app.getPath('userData'), 'library.json')
let library = []
const ledgeHome = smoke
  ? !app.isPackaged && process.env.PAPERLEDGE_TEST_HOME
  : path.join(app.getPath('appData'), 'PaperLedge')
const ledge = require('./ledge.cjs').libraryBridge({
  home: ledgeHome,
  get: (id) => library.find((item) => item.id === id),
  remember,
  read,
  testing: smoke,
  ...(smoke && { open: (file) => send('reading-test-open', file) }),
})
try {
  const parsed = JSON.parse(fs.readFileSync(db, 'utf8'))
  if (Array.isArray(parsed))
    library = parsed.filter((x) => typeof x.path === 'string' && supported(x.path))
} catch {}
function fileRecord(file, publicCopy) {
  const abs = path.resolve(file)
  if (!supported(abs)) throw Error('Please choose a PDF or a saved webpage.')
  const item = {
    id: createHash('sha256').update(abs).digest('hex').slice(0, 32),
    name: path.basename(abs),
    path: abs,
  }
  const previous = library.find((f) => f.id === item.id)
  if (publicCopy || previous?.publicCopy) item.publicCopy = publicCopy || previous.publicCopy
  return item
}
function remember(file, publicCopy) {
  const item = fileRecord(file, publicCopy)
  library = [item, ...library.filter((f) => f.id !== item.id)].slice(0, 100)
  save()
  return item
}
function save() {
  fs.mkdirSync(path.dirname(db), { recursive: true })
  fs.writeFileSync(db + '.tmp', JSON.stringify(library), { mode: 0o600 })
  fs.renameSync(db + '.tmp', db)
}
async function read(id, preview) {
  const item = preview || library.find((f) => f.id === id)
  if (!item) throw Error('Open this document again from your computer.')
  const html = /\.html?$/i.test(item.name)
  const stat = await fsp.stat(item.path)
  if (!stat.isFile() || stat.size > (html ? 48 : 350) * 1024 * 1024)
    throw Error(html ? 'Choose a webpage smaller than 48 MB.' : 'Choose a PDF smaller than 350 MB.')
  const data = await fsp.readFile(item.path)
  if (!html && !data.subarray(0, 1024).includes('%PDF-')) throw Error('This file is not a PDF.')
  const localCopy = path.dirname(item.path) !== path.join(app.getPath('userData'), 'Sources')
  // The reader layout may change. Folder notes always identify the original file.
  const contentId = createHash('sha256').update(data).digest('hex')
  // An old URL or DOI must never be attached to a replacement at this path.
  if (!preview && item.publicCopy && item.publicCopy.contentId !== contentId) {
    delete item.publicCopy
    save()
  }
  let imported, folder, notice
  if (localCopy) {
    try {
      imported = await companion.zotero(item.path, contentId)
    } catch {
      notice = 'Couldn’t read the Zotero annotation file.'
    }
    try {
      const settings =
        ledgeHome && fs.existsSync(path.join(ledgeHome, 'settings.json'))
          ? path.join(ledgeHome, 'settings.json')
          : path.join(app.getPath('userData'), 'test-settings.json')
      const profile = await companion.profile(item.path, identity(), settings)
      const group = await companion.readFolder(item.path, contentId, profile.owner)
      const root = await fsp.realpath(path.dirname(item.path))
      const direct = !(await fsp.lstat(item.path)).isSymbolicLink()
      folder = { ...profile, ...group, writable: direct }
      opened.set(id, {
        profile,
        contentId,
        root,
        stat,
        direct,
        versions: new Map(group.notes.filter((n) => n.mine).map((n) => [n.id, n.updated])),
      })
    } catch {
      notice = 'Folder notes are unavailable. You can still save notes locally.'
    }
  }
  if (html && imported?.restricted)
    throw Error(
      'This private settings snapshot is kept offline. Open its folder in PaperLedge to inspect the original.',
    )
  if (html && imported?.empty)
    throw Error('This snapshot only recorded a PDF viewer. Open the attached PDF in PaperLedge.')
  const display = html ? await prepareSnapshot(data, imported) : { bytes: data }
  if (!preview) ledge.opened(id, contentId)
  return {
    id,
    name: item.name,
    ...(item.publicCopy && { publicCopy: item.publicCopy }),
    data: new Uint8Array(display.bytes),
    stamp: stat.mtimeMs,
    localCopy,
    contentId,
    ...(html ? { snapshot: true, title: display.title } : {}),
    folder,
    notice,
    imported: imported ? { marks: imported.marks, general: imported.general } : undefined,
  }
}
function send(event, payload) {
  if (window && !window.isDestroyed()) window.webContents.send(event, payload)
}
function stopWatching(id) {
  if (id === undefined) {
    for (const key of watched.keys()) stopWatching(key)
    return
  }
  const path = watched.get(id)
  if (path) fs.unwatchFile(path)
  watched.delete(id)
}
async function documentRequest(file) {
  const id = remember(file).id
  const target = takeLocation(ledgeHome, file)
  if (!target) {
    const msg = ledge.take(file)
    if (msg?.mode === 'resume') {
      try {
        const request = await ledge.request(file, msg)
        if (request) return request
      } catch {
        // The first document should still open if its companion disappeared.
      }
      return { id, target: { page: 0, sha256: msg.sha256, missingCompanion: true } }
    }
  }
  return target ? { id, target } : id
}
function openFile(f) {
  if (!started) {
    pending.add(f)
    return
  }
  if (!window) create()
  if (!smoke) window.show()
  void documentRequest(f).then((request) => send('open-document', request))
}
app.on('open-file', (e, file) => {
  e.preventDefault()
  if (supported(file)) openFile(file)
})
if (linux) {
  app.on('second-instance', (_event, _argv, _cwd, data) => {
    if (window?.isMinimized()) window.restore()
    if (!smoke) window?.focus()
    if (Array.isArray(data?.files)) for (const file of documents(data.files)) openFile(file)
  })
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      !event.senderFrame.url.startsWith('paperpane://reader/')
    )
      throw Error('Unknown caller.')
    return fn(...args)
  })
}
function requireAccount() {
  if (account && account.state.status !== 'signedIn')
    throw Error('Sign in with ChatGPT to use the assistant. You can also open a PDF yourself.')
}
if (account) {
  handle('account-state', () => account.state)
  handle('account-login', () => account.login())
  handle('account-cancel', () => account.cancel())
  handle('account-logout', () => account.logout())
}
handle('model-get', () => models.get())
handle('model-set', (id) => models.set(id))
handle('initial', async () => {
  started = true
  stopWatching()
  const requests = Array.from(pending, documentRequest)
  pending.clear()
  return requests.length > 1 ? Promise.all(requests) : (requests[0] ?? null)
})
async function chooseDocuments(multiple) {
  const r = await dialog.showOpenDialog(window, {
    title: multiple ? 'Open in tabs' : 'Choose a document',
    filters: [{ name: 'PDFs and saved webpages', extensions: ['pdf', 'html', 'htm'] }],
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
  })
  return r.canceled
    ? []
    : r.filePaths.map((p) => {
        const { id, name } = remember(p)
        return { id, name }
      })
}
handle('open', async () => {
  const [file] = await chooseDocuments(false)
  return file ? read(file.id) : null
})
handle('open-tabs', () => chooseDocuments(true))
handle('close-window', () => window?.close())
handle('drop', (f) => read(remember(f).id))
handle('register-file', (f) => {
  const { id, name } = remember(f)
  return { id, name }
})
handle('recent', () => library.slice(0, 15).map(({ id, name }) => ({ id, name })))
handle('read', (id) => read(id))
handle('ledge-status', ledge.status)
handle('ledge-progress', ledge.progress)
function known(id, contentId) {
  const item = library.find((i) => i.id === id)
  const info = opened.get(id)
  if (!item || !info || info.contentId !== contentId)
    throw Error('Reopen the document to update folder notes.')
  return { file: item.path, info }
}
handle('folder-notes', async (id, contentId) => {
  const { file, info } = known(id, contentId)
  if ((await fsp.realpath(path.dirname(file))) !== info.root) throw Error('Folder changed.')
  return companion.readFolder(file, contentId, info.profile.owner)
})
handle('save-folder-note', async (id, contentId, change) => {
  const { file, info } = known(id, contentId)
  const key = id + '/' + change.id
  edits.set(key, change)
  const prior = saving.get(id)
  // Coalesce rapid typing here, in the process which stays alive while
  // pending saves finish, even if the reader window has already closed.
  const pause = new Promise((r) => setTimeout(r, 180))
  const next = (prior || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      await pause
      if (edits.get(key) !== change) return
      edits.delete(key)
      const st = await fsp.lstat(file)
      if (
        !info.direct ||
        !st.isFile() ||
        st.dev !== info.stat.dev ||
        st.ino !== info.stat.ino ||
        st.mtimeMs !== info.stat.mtimeMs ||
        st.size !== info.stat.size ||
        (await fsp.realpath(path.dirname(file))) !== info.root
      )
        throw Error('Document changed. Reopen it to update folder notes.')
      await companion.writeOne(file, contentId, info.profile, {
        ...change,
        base: info.versions.get(change.id),
      })
      if (change.remove) info.versions.delete(change.id)
      else info.versions.set(change.id, change.updated)
    })
  saving.set(id, next)
  try {
    await next
  } finally {
    if (saving.get(id) === next) saving.delete(id)
  }
})
async function withLookup(token, run) {
  if (typeof token !== 'string' || !/^[\da-f-]{36}$/.test(token) || searches.has(token))
    throw Error('Invalid search request.')
  if (searches.size >= 3) throw Error('Three searches are running. Try again when one finishes.')
  const controller = new AbortController()
  searches.set(token, controller)
  try {
    function status(message, received, total) {
      if (!controller.signal.aborted && searches.get(token) === controller)
        send('lookup-progress', { token, message, received, total })
    }
    const result = await run(controller.signal, status)
    controller.signal.throwIfAborted()
    return result
  } finally {
    searches.delete(token)
  }
}
// Only a verified discovery operation can issue continuations. If the
// renderer rejects a PDF's heading it can try the next observed lead
// without asking for a second search or passing a URL over IPC.
// Leave a candidate out of Recents until
// the renderer has verified the first page. A ticket only names a specific
// cached file from this lookup. The renderer cannot supply its own path.
const proposedCopies = new Map()
handle('paper-accept', async (ticket, id, contentId) => {
  const candidate = proposedCopies.get(ticket)
  proposedCopies.delete(ticket)
  if (
    !candidate ||
    candidate.id !== id ||
    candidate.contentId !== contentId ||
    Date.now() > candidate.until
  )
    throw Error('This PDF preview expired. Try the search again.')
  const actual = await fsp.lstat(candidate.file)
  if (!actual.isFile() || actual.mtimeMs !== candidate.stamp || actual.size !== candidate.size)
    throw Error('The saved PDF changed. Try again.')
  const handle = await fsp.open(candidate.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const current = await handle.stat()
    if (
      !current.isFile() ||
      current.size !== candidate.size ||
      current.ino !== actual.ino ||
      current.dev !== actual.dev
    )
      throw Error('The saved PDF changed. Try again.')
    const digest = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) digest.update(chunk)
    if (digest.digest('hex') !== contentId) throw Error('The saved PDF changed. Try again.')
  } finally {
    await handle.close()
  }
  remember(candidate.file, candidate.copy && { ...candidate.copy, contentId })
  ledge.opened(id, contentId)
})
const remainingCopies = new Map()
const sourceCache = () => path.join(app.getPath('userData'), 'Sources')
async function search(token, model, run) {
  const connected = !account || account.state.status === 'signedIn'
  return withLookup(token, async (signal, status) => {
    let copy,
      remaining = []
    const context = {
      signal,
      web: connected,
      rank: connected ? forModel(codexJson, model) : undefined,
      resolved: (candidate, rest) => {
        copy = candidate
        remaining = rest
      },
    }
    const file = await run(signal, status, context)
    signal.throwIfAborted()
    if (file?.publisherDOI || file?.limit) return file
    const item = fileRecord(file, copy)
    const source = await read(item.id, item)
    signal.throwIfAborted()
    const approval = randomBytes(24).toString('hex')
    proposedCopies.set(approval, {
      file,
      copy,
      id: item.id,
      contentId: source.contentId,
      stamp: source.stamp,
      size: source.data.byteLength,
      until: Date.now() + 10 * 60000,
    })
    if (proposedCopies.size > 60) proposedCopies.delete(proposedCopies.keys().next().value)
    source.approval = approval
    if (remaining.length) {
      const ticket = randomBytes(24).toString('hex')
      remainingCopies.set(ticket, { remaining, model, until: Date.now() + 5 * 60000 })
      if (remainingCopies.size > 24) remainingCopies.delete(remainingCopies.keys().next().value)
      source.nextLead = ticket
    }
    return source
  })
}
handle('search-author', (author, token, publicationsOnly, model) => {
  requireAccount()
  return withLookup(token, (signal, status) =>
    searchAuthor(
      { name: author?.name, field: author?.field, publicationsOnly: publicationsOnly === true },
      signal,
      status,
      undefined,
      forModel(codexJson, model),
    ),
  )
})
handle('search-concept', (concept, token, model) => {
  requireAccount()
  return withLookup(token, (signal, status) =>
    searchConcept(concept, signal, status, undefined, forModel(codexJson, model)),
  )
})
handle('find-paper', async (title, token, skipSite, model = models.get(), hint) => {
  requireAccount()
  return search(token, model, async (signal, status, context) => {
    const { alternatives = [], ...lead } = await findPaper(
      { title, skipSite, author: hint?.author, year: hint?.year },
      signal,
      status,
      model,
    )
    return tryCopies([lead, ...alternatives], sourceCache(), lookupRequest(signal), status, context)
  })
})
handle('paper-next', (ticket, token, model = models.get()) => {
  const pending = remainingCopies.get(ticket)
  remainingCopies.delete(ticket)
  if (!pending || pending.model !== model || Date.now() > pending.until)
    throw Error('This search has expired. Try again.')
  return search(token, model, (signal, status, context) =>
    tryCopies(pending.remaining, sourceCache(), lookupRequest(signal), status, context),
  )
})
handle('cancel-lookup', (token) => searches.get(token)?.abort())
handle('paper-title', (title, token, hint, model = models.get()) =>
  search(token, model, (signal, status, context) =>
    resolveTitle(title, sourceCache(), lookupRequest(signal), hint, status, context),
  ),
)
handle('publication', async (url, doi, token, model = models.get()) =>
  search(token ?? require('node:crypto').randomUUID(), model, (signal, status, context) =>
    resolvePaper(url, doi, sourceCache(), lookupRequest(signal), status, context),
  ),
)
// Exports always go through the native save panel. The renderer supplies
// bytes or Markdown, never a destination path.
handle('export-notes', async (title, contents) => {
  if (
    typeof title !== 'string' ||
    typeof contents !== 'string' ||
    !contents.trim() ||
    Buffer.byteLength(contents) > 32 * 1024 * 1024
  )
    throw Error('Invalid notes export.')
  return saveCopy(title, contents, false)
})
handle('export-annotations', async (title, bytes) => {
  if (
    typeof title !== 'string' ||
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength > 400 * 1024 * 1024 ||
    Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(5, bytes.byteLength)).toString() !== '%PDF-'
  )
    throw Error('Invalid PDF export.')
  return saveCopy(title, bytes, true)
})
async function saveCopy(title, contents, pdf) {
  const base =
    title
      .normalize('NFC')
      .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, ' ')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 90) || 'PaperPane'
  const result = await dialog.showSaveDialog(window, {
    title: pdf ? 'Save an annotated copy' : 'Export notes',
    defaultPath: base + (pdf ? ' – annotated.pdf' : ' – notes.md'),
    filters: pdf ? [{ name: 'PDF', extensions: ['pdf'] }] : [{ name: 'Markdown', extensions: ['md'] }],
    properties: ['showOverwriteConfirmation', 'createDirectory'],
  })
  if (result.canceled || !result.filePath) return false
  if (!(pdf ? /\.pdf$/i : /\.md$/i).test(result.filePath)) throw Error('Choose the matching file type.')
  if (pdf) {
    const target = await fsp.realpath(result.filePath).catch(() => path.resolve(result.filePath))
    // A symlink or a second hard link may name the same source.
    const b = await fsp.stat(result.filePath).catch(() => null)
    if (b)
      for (const file of watched.values()) {
        const a = await fsp.stat(file).catch(() => null)
        if (a && a.dev === b.dev && a.ino === b.ino)
          throw Error('Choose a new file to preserve the original PDF.')
      }
    const paths = new Set([...watched.values(), ...library.map((f) => f.path)])
    for (const source of paths) {
      if (path.resolve(source) === target || path.resolve(source) === path.resolve(result.filePath))
        throw Error('Choose a new file to preserve the original PDF.')
    }
  }
  const temp = path.join(
    path.dirname(result.filePath),
    '.paperpane-' + require('node:crypto').randomUUID() + '.tmp',
  )
  try {
    await fsp.writeFile(temp, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await fsp.rename(temp, result.filePath)
  } finally {
    await fsp.rm(temp, { force: true })
  }
  return true
}
handle('clear', async (ids = []) => {
  const keep = new Set(Array.isArray(ids) ? ids : [])
  library = library.filter((f) => watched.has(f.id) || keep.has(f.id))
  save()
  proposedCopies.clear()
  remainingCopies.clear()
  await ledge.clear(keep).catch(() => {})
})
handle('unwatch', (id) => {
  if (typeof id === 'string') stopWatching(id)
})
handle('watch', (id, stamp) => {
  const item = library.find((f) => f.id === id)
  if (!item) return
  stopWatching(id)
  remember(item.path)
  watched.set(id, item.path)
  let last = stamp
  const changed = (s) => {
    if (watched.get(id) !== item.path || !s.size || !s.mtimeMs || last === s.mtimeMs) return
    last = s.mtimeMs
    send('changed', id)
  }
  fs.watchFile(item.path, { interval: 1600, persistent: false }, changed)
  // An editor may have replaced the file while we were indexing it.
  void fsp
    .stat(item.path)
    .then(changed)
    .catch(() => {})
})
handle('external', async (value) => {
  const url = new URL(value)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 4000
  )
    return
  // The reader displays the full URL and asks for confirmation before invoking this.
  return shell.openExternal(url.href)
})
for (const [channel, handler] of [
  ['identify-reference', identifyReference],
  ['plan-research', planResearch],
  ['answer-research', answerResearch],
]) {
  handle(channel, async (data, token, model) => {
    requireAccount()
    if (typeof token !== 'string' || !/^[-a-f0-9]{36}$/.test(token) || researchers.has(token))
      throw Error('Invalid research request.')
    if (researchers.size >= 3) throw Error('Three questions are running. Try again when one finishes.')
    const controller = new AbortController()
    researchers.set(token, controller)
    try {
      const preview =
        channel === 'answer-research' && data?.explain === true
          ? (text) => {
              if (!controller.signal.aborted && researchers.get(token) === controller)
                send('explanation-text', { token, text })
            }
          : undefined
      return await handler(data, controller.signal, forModel(reader.request, model), preview)
    } catch (error) {
      if (
        account &&
        !controller.signal.aborted &&
        /sign.in|login|authentication|API key/i.test(error.message)
      )
        void account.check()
      throw error
    } finally {
      researchers.delete(token)
    }
  })
}
handle('prepare-reader', () => {
  if (account && account.state.status !== 'signedIn') return
  if (!smoke || (!app.isPackaged && process.argv.includes('--test-warmup')))
    void reader.prepare().catch(() => {})
})
handle('cancel-research', (token) => researchers.get(token)?.abort())
function stopResearch() {
  for (const job of researchers.values()) job.abort()
  for (const job of searches.values()) job.abort()
  reader.close()
}
function create() {
  window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 840,
    minHeight: 570,
    title: 'PaperPane',
    ...(linux && app.isPackaged ? { icon: path.join(process.resourcesPath, 'paperpane.png') } : {}),
    show: false,
    backgroundColor: require('electron').nativeTheme.shouldUseDarkColors ? '#29232f' : '#faf9fb',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 19, y: 22 } } : {}),
    webPreferences: {
      // Hidden integration windows need the same rendering cadence as a visible reader.
      backgroundThrottling: !smoke,
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: managed ? ['--paperpane-account'] : [],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (e) => e.preventDefault())
  window.on('closed', () => {
    stopWatching()
    stopResearch()
    window = null
    started = false
  })
  if (!smoke) window.once('ready-to-show', () => window?.show())
  if (selfTest) {
    // Exercise the packaged renderer with the system appearance
    // before changing the test process's theme. Use a blank part of the
    // guide to check that the PDF itself has followed the window.
    const { nativeTheme } = require('electron')
    const checkAppearance = async () => {
      const expected = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
      await window.webContents.executeJavaScript(`(async () => {
        const expected = '${expected}'
        for (let i = 0; i < 60; i++) {
          const page = document.querySelector('.mainview [data-page="1"] .render canvas')
          if (page && getComputedStyle(document.documentElement).colorScheme === expected) {
            const [r, g, b] = page.getContext('2d').getImageData(2, 2, 1, 1).data
            if (expected === 'dark' ? Math.max(r, g, b) < 80 : Math.min(r, g, b) > 200) return
          }
          await new Promise(r => setTimeout(r, 75))
        }
        throw Error('Reader or guide failed to switch to ' + expected)
      })()`)
      console.log('Verified reader and PDF appearance:', nativeTheme.themeSource, expected)
    }
    const finish = (ok) => {
      console.log(
        ok ? 'Packaged reader loaded the guide and its linked figure.' : 'Packaged reader check failed.',
      )
      app.exit(ok ? 0 : 1)
    }
    const timer = setTimeout(() => finish(false), 20000)
    window.webContents.once('did-finish-load', async () => {
      try {
        const ok = await window.webContents.executeJavaScript(`(async()=>{
          const waitFor=async selector=>{
            for(let i=0;i<60;i++){
              const el=document.querySelector(selector)
              if(el)return el
              await new Promise(r=>setTimeout(r,125))
            }
            throw Error('Missing '+selector)
          }
          await waitFor('.mainview [data-ready=true]')
          const link=await waitFor('.mainview [data-target="figure.1"]')
          link.click()
          await waitFor('.stack-item[data-kind="figure"] .clip-image canvas')
          const table=await waitFor('.mainview [data-target="table.1"]')
          table.click()
          await waitFor('.stack-item[data-kind="table"] .clip-image canvas')
          return Boolean(window.paperPane && document.querySelectorAll('.stack-item').length===2 && !document.querySelector('.sideview'))
        })()`)
        if (nativeTheme.themeSource !== 'system') throw Error('Expected the system appearance')
        await checkAppearance()
        nativeTheme.themeSource = nativeTheme.shouldUseDarkColors ? 'light' : 'dark'
        await checkAppearance()
        nativeTheme.themeSource = 'system'
        await checkAppearance()
        if (managed) {
          const status = await window.webContents.executeJavaScript('window.paperPane.account?.state()')
          if (!status || status.status !== 'signedOut' || status.error)
            throw Error('Expected a clean profile.')
          if (process.argv.includes('--test-account')) {
            const started = await account.login()
            if (!testedHandoff || started.status !== 'pending') throw Error('Sign-in unavailable.')
            const cancelled = await account.cancel()
            if (cancelled.status !== 'signedOut' || cancelled.error)
              throw Error('Sign-in cancellation failed.')
            console.log('Verified browser handoff and cancellation with a fresh profile.')
          }
        }
        clearTimeout(timer)
        finish(ok && !window.isVisible())
      } catch (error) {
        console.error(error.message)
        finish(false)
      }
    })
  }
  window.loadURL('paperpane://reader/index.html')
}
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _p, reply) => reply(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.on('will-download', (e) => e.preventDefault())
  protocol.handle('paperpane', (req) => {
    const url = new URL(req.url)
    const target = path.resolve(root, '.' + decodeURIComponent(url.pathname))
    if (url.host !== 'reader' || !target.startsWith(root + path.sep) || req.method !== 'GET')
      return new Response(null, { status: 403 })
    return net.fetch(pathToFileURL(target).href)
  })
  const action = (label, accelerator, id) => ({
    label,
    accelerator,
    click: () => {
      if (!window) {
        create()
        return
      }
      send('command', id)
    },
  })
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        action('New note', 'CmdOrCtrl+N', 'new-note'),
        action('Highlight in Notes', 'CmdOrCtrl+Shift+H', 'highlight'),
        action('Open in new tab…', 'CmdOrCtrl+T', 'open-tab'),
        action('Open documents…', 'CmdOrCtrl+O', 'open'),
        action('Open alongside…', 'CmdOrCtrl+Shift+O', 'beside'),
        { type: 'separator' },
        action('Reopen closed tab', 'CmdOrCtrl+Shift+T', 'reopen-tab'),
        action('Close tab', 'CmdOrCtrl+W', 'close-tab'),
        { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' },
        ...(linux ? [{ role: 'quit', accelerator: 'Ctrl+Q' }] : []),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        action('Ask about this paper…', 'CmdOrCtrl+K', 'ask'),
        action('Notes', 'CmdOrCtrl+Shift+N', 'notes'),
        action('Find in paper…', 'CmdOrCtrl+F', 'find'),
        action('Go to page…', 'CmdOrCtrl+G', 'goto'),
        action('Contents', 'CmdOrCtrl+Shift+L', 'outline'),
        action('Toggle side pane', 'CmdOrCtrl+\\', 'rail'),
        { type: 'separator' },
        action('Next tab', 'Control+Tab', 'next-tab'),
        action('Previous tab', 'Control+Shift+Tab', 'previous-tab'),
        { type: 'separator' },
        action('Larger', 'CmdOrCtrl+=', 'in'),
        action('Smaller', 'CmdOrCtrl+-', 'out'),
        action('Fit width', 'CmdOrCtrl+0', 'fit'),
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        action('Keyboard shortcuts', 'CmdOrCtrl+/', 'help'),
        action('Interactive guide', undefined, 'guide'),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  if (account) {
    const startup = account.check()
    if (selfTest) await startup
  }
  create()
})
app.on('activate', () => {
  if (!window && app.isReady()) create()
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', (e) => {
  if (saving.size) {
    e.preventDefault()
    void Promise.allSettled([...saving.values()]).then(() => app.quit())
    return
  }
  account?.close()
  stopResearch()
  stopWatching()
})
