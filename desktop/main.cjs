'use strict'
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, shell, session } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const { planResearch, answerResearch } = require('./research.cjs')
const researchers = new Map()
const { createReader } = require('./terra-session.cjs')
const reader = createReader()
const { findPaper } = require('./find-paper.cjs')
const { searchConcept } = require('./web-source.cjs')
const searches = new Map()
const { resolvePaper, resolveTitle } = require('./arxiv.cjs')
const root = path.resolve(__dirname, '../dist')
const selfTest = process.argv.includes('--self-test')
const smoke = selfTest || (!app.isPackaged && process.argv.includes('--hidden-test'))
if (smoke) {
  app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'paperpane-test-')))
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
}
// Give the packaged helper a separate home, including on machines where
// Codex is already installed. The only test profile lives in a temp folder.
const managed = app.isPackaged || (smoke && process.argv.includes('--test-account'))
let account
let testedHandoff = false
if (managed) {
  const home = path.join(app.getPath('userData'), 'ChatGPT')
  const exe = app.isPackaged
    ? path.resolve(process.resourcesPath, '../Helpers/codex')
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
let window,
  started = false,
  watch,
  pending = process.argv.slice(app.isPackaged ? 1 : 2).find((x) => x.toLowerCase().endsWith('.pdf'))
const db = path.join(app.getPath('userData'), 'library.json')
let library = []
try {
  const parsed = JSON.parse(fs.readFileSync(db, 'utf8'))
  if (Array.isArray(parsed))
    library = parsed.filter((x) => typeof x.path === 'string' && x.path.toLowerCase().endsWith('.pdf'))
} catch {}
function remember(file) {
  const abs = path.resolve(file)
  if (!abs.toLowerCase().endsWith('.pdf')) throw Error('Please choose a PDF file.')
  const item = {
    id: createHash('sha256').update(abs).digest('hex').slice(0, 32),
    name: path.basename(abs),
    path: abs,
  }
  library = [item, ...library.filter((f) => f.id !== item.id)].slice(0, 100)
  save()
  return item
}
function save() {
  fs.mkdirSync(path.dirname(db), { recursive: true })
  fs.writeFileSync(db + '.tmp', JSON.stringify(library), { mode: 0o600 })
  fs.renameSync(db + '.tmp', db)
}
async function read(id) {
  const item = library.find((f) => f.id === id)
  if (!item) throw Error('Open this document again from Finder.')
  const stat = await fsp.stat(item.path)
  if (!stat.isFile() || stat.size > 350 * 1024 * 1024) throw Error('Choose a PDF smaller than 350 MB.')
  const data = await fsp.readFile(item.path)
  if (!data.subarray(0, 1024).includes('%PDF-')) throw Error('This file is not a PDF.')
  const localCopy = path.dirname(item.path) !== path.join(app.getPath('userData'), 'Sources')
  // Same bytes at another path may be a renamed or moved paper. This
  // local identifier never goes into an answer or a shared PDF.
  const contentId = createHash('sha256').update(data).digest('hex')
  return { id, name: item.name, data: new Uint8Array(data), stamp: stat.mtimeMs, localCopy, contentId }
}
function send(event, payload) {
  if (window && !window.isDestroyed()) window.webContents.send(event, payload)
}
function stopWatching() {
  if (watch) fs.unwatchFile(watch)
  watch = null
}
function openFile(f) {
  if (!started) {
    pending = f
    return
  }
  if (!window) create()
  if (!smoke) window.show()
  send('open-document', remember(f).id)
}
app.on('open-file', (e, file) => {
  e.preventDefault()
  if (/\.pdf$/i.test(file)) openFile(file)
})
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
handle('initial', () => {
  started = true
  if (!pending) return null
  const f = pending
  pending = null
  return remember(f).id
})
handle('open', async () => {
  const r = await dialog.showOpenDialog(window, {
    title: 'Choose a paper',
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
    properties: ['openFile'],
  })
  if (r.canceled || !r.filePaths.length) return null
  return read(remember(r.filePaths[0]).id)
})
handle('drop', (f) => read(remember(f).id))
handle('recent', () => library.slice(0, 15).map(({ id, name }) => ({ id, name })))
handle('read', (id) => read(id))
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
async function search(token, run) {
  const file = await withLookup(token, run)
  if (file?.publisherDOI || file?.limit) return file
  return read(remember(file).id)
}
handle('search-concept', (concept, token) => {
  requireAccount()
  return withLookup(token, (signal, status) =>
    searchConcept(concept, signal, status, (url, options) => net.fetch(url, options)),
  )
})
handle('find-paper', async (title, token, skipSite) => {
  requireAccount()
  return search(token, async (signal, status) => {
    const result = await findPaper({ title, skipSite }, signal, status)
    signal.throwIfAborted()
    return resolvePaper(
      result.url,
      undefined,
      path.join(app.getPath('userData'), 'Sources'),
      (url, opts) =>
        net.fetch(url, {
          ...opts,
          signal: AbortSignal.any([opts.signal, signal]),
        }),
      status,
    )
  })
})
handle('cancel-lookup', (token) => searches.get(token)?.abort())
handle('paper-title', (title, token, hint) =>
  search(token, (signal, status) =>
    resolveTitle(
      title,
      path.join(app.getPath('userData'), 'Sources'),
      (address, options) => {
        signal.throwIfAborted()
        return net.fetch(address, { ...options, signal: AbortSignal.any([signal, options.signal]) })
      },
      hint,
      status,
    ),
  ),
)
handle('publication', async (url, doi, token) => {
  const open = (signal, status) =>
    resolvePaper(
      url,
      doi,
      path.join(app.getPath('userData'), 'Sources'),
      (address, options) =>
        net.fetch(
          address,
          signal ? { ...options, signal: AbortSignal.any([signal, options.signal]) } : options,
        ),
      status,
    )
  if (token !== undefined) return search(token, open)
  return read(remember(await open()).id)
})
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
    if (watch) {
      const [a, b] = await Promise.all(
        [watch, result.filePath].map((p) => fsp.stat(p).catch(() => null)),
      )
      if (a && b && a.dev === b.dev && a.ino === b.ino)
        throw Error('Choose a new file to preserve the original PDF.')
    }
    const paths = new Set([watch, ...library.map((f) => f.path)].filter(Boolean))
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
handle('clear', () => {
  library = library.filter((f) => f.path === watch)
  save()
})
handle('watch', (id, stamp) => {
  stopWatching()
  const item = library.find((f) => f.id === id)
  if (!item) return
  remember(item.path)
  watch = item.path
  let last = stamp
  fs.watchFile(watch, { interval: 1600, persistent: false }, (s) => {
    if (!s.size || !s.mtimeMs || last === s.mtimeMs) return
    last = s.mtimeMs
    send('changed', id)
  })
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
  ['plan-research', planResearch],
  ['answer-research', answerResearch],
]) {
  handle(channel, async (data, token) => {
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
      return await handler(data, controller.signal, reader.request, preview)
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
    show: false,
    backgroundColor: require('electron').nativeTheme.shouldUseDarkColors ? '#29232f' : '#f2f0e9',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 19, y: 22 },
    webPreferences: {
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
    // Exercise the packaged renderer with the Mac's actual appearance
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
        action('Open PDF…', 'CmdOrCtrl+O', 'open'),
        action('Open alongside…', 'CmdOrCtrl+Shift+O', 'beside'),
        { type: 'separator' },
        { role: 'close' },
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
app.on('before-quit', () => {
  account?.close()
  stopResearch()
  stopWatching()
})
