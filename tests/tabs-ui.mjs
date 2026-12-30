import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { _electron as electron } from 'playwright'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const folder = await mkdtemp(join(tmpdir(), 'paperpane-tab-test-'))
const pdf = join(folder, 'first.pdf')
const paper2 = join(folder, 'second.pdf')
const web = join(folder, 'page.html')
const body = (title) =>
  `<!doctype html><title>${title}</title><main><h1>${title}</h1><p>Introduction</p><a href="#reading">A later section</a>${Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i + 1}. Papers and websites can now be read together in their original order. Subscripts such as H<sub>2</sub>O and equations can be read in the text.</p>`).join('')}<h2 id="reading">Reading with the sidebar</h2><p>The last paragraph here.</p></main>`
const sample = await readFile('public/guide.pdf')
const savePDF = async (file, title) => {
  const doc = await PDFDocument.load(sample)
  doc.setTitle(title)
  await writeFile(file, await doc.save())
}
await savePDF(pdf, 'First paper')
await savePDF(paper2, 'Second paper')
await writeFile(web, body('A web article'))
const bad = join(folder, 'malformed.pdf')
await writeFile(bad, 'unreadable document')

const instance = await electron.launch({ args: ['.', '--hidden-test', pdf, web], timeout: 20000 })
try {
  const page = await instance.firstWindow()
  page.setDefaultTimeout(8500)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e)
    console.log(e)
  })
  const tabs = page.getByRole('tab')
  const active = page.locator('[role="tab"][aria-selected=true]')
  const view = page.locator('.mainview')
  const editor = page.locator('.note-entry')
  const ask = page.locator('.rail textarea[aria-label=Question]')
  const shown = async (title) => {
    await page.waitForFunction((t) => document.title === t + ' — PaperPane', title)
    await view.waitFor()
    assert.equal(await view.count(), 1)
    assert.equal(await active.innerText(), title)
    assert.equal(await page.locator('[role="tabpanel"]').count(), 1)
  }
  const command = (name) =>
    instance.evaluate(({ Menu }, name) => {
      const action = Menu.getApplicationMenu()
        .items.flatMap((i) => i.submenu?.items ?? [])
        .find((i) => i.label === name)
      if (!action) throw Error(name)
      action.click()
    }, name)
  const open = (file) =>
    instance.evaluate(({ app }, f) => {
      if (process.platform === 'linux') app.emit('second-instance', {}, [], '', { files: [f] })
      else app.emit('open-file', { preventDefault() {} }, f)
    }, file)
  const picker = (paths) =>
    instance.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async (_window, opts) => {
        if (!opts.properties.includes('multiSelections')) throw Error('Expected a multi-file chooser')
        return { canceled: !paths.length, filePaths: paths }
      }
    }, paths)
  const pos = () => view.evaluate((s) => s.scrollTop)
  const size = (n) =>
    page.waitForFunction((n) => document.querySelectorAll('[role=tab]').length === n, n)
  const ready = () => page.locator('.mainview .page[data-ready=true]').first().waitFor()
  await shown('First paper')
  await size(2)
  await ready()
  const firstId = await page.locator('main').getAttribute('data-book')
  assert.ok(firstId)
  await page.locator('.mainview [data-target="figure.1"]').first().click()
  await page.locator('.stack-item[data-kind="figure"]').waitFor()
  await page.getByRole('button', { name: 'Zoom in', exact: true }).first().click()
  await page.locator('#page-input').fill('2')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.mainview')?.scrollTop > 500)
  await ask.fill('This question belongs to the PDF')
  await page.waitForTimeout(180)
  const firstY = await pos()
  await tabs.nth(1).click()
  await shown('A web article')
  await view.locator('article.web-content').waitFor()
  assert.equal(await view.locator('canvas,.page').count(), 0)
  assert.equal(await ask.inputValue(), '')
  assert.equal(await page.locator('.stack-item').count(), 0)
  await view.evaluate((s) => (s.scrollTop = 1200))
  await ask.fill('This question belongs to the webpage')
  await page.waitForTimeout(120)
  const webY = await pos()
  assert.ok(webY > 850)
  await page.screenshot({ path: 'work/tabs-web.png' })
  await page.keyboard.press('Control+Shift+Tab')
  await shown('First paper')
  assert.equal(await ask.inputValue(), 'This question belongs to the PDF')
  assert.equal(await page.locator('.toolbar .pct').innerText(), '112%')
  assert.equal(await page.locator('.stack-item[data-kind="figure"]').count(), 1)
  assert.ok(Math.abs((await pos()) - firstY) < 3, 'Restored PDF scroll')
  await command('New note')
  await editor.fill('The note stays with this paper.')
  await editor.evaluate((el) => el.setSelectionRange(4, 8))
  await command('Next tab')
  await shown('A web article')
  assert.equal(await editor.count(), 0)
  assert.equal(await ask.inputValue(), 'This question belongs to the webpage')
  assert.ok(Math.abs((await pos()) - webY) < 3, 'Restored HTML scroll')
  await page.keyboard.press(mod + '+1')
  await shown('First paper')
  assert.equal(await editor.inputValue(), 'The note stays with this paper.')
  assert.deepEqual(await editor.evaluate((el) => [el.selectionStart, el.selectionEnd]), [4, 8])
  await page.screenshot({ path: 'work/tabs-pdf.png' })
  const left = await tabs.first().boundingBox()
  const right = await tabs.last().boundingBox()
  assert.ok(left && right)
  await page.mouse.move(right.x + right.width / 2, right.y + right.height / 2)
  await page.mouse.down()
  await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelector('[role=tab]')?.innerText === 'A web article')
  await shown('First paper')
  assert.equal(await editor.inputValue(), 'The note stays with this paper.')
  assert.ok(Math.abs((await pos()) - firstY) < 3)
  await active.press('Alt+Shift+ArrowLeft')
  await page.waitForFunction(() => document.querySelector('[role=tab]')?.innerText === 'First paper')
  await shown('First paper')
  console.log('Reordered with drag and with keyboard without moving the active paper.')
  console.log(
    'Two launch documents, separate positions, zoom, sidebar, question drafts and live editor passed.',
  )

  await picker([paper2, web])
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await shown('Second paper')
  await size(3)
  await open(pdf)
  await shown('First paper')
  assert.equal(await tabs.count(), 3)
  assert.equal(await editor.inputValue(), 'The note stays with this paper.')
  await picker([])
  await command('Open in new tab…')
  await size(3)
  await open(bad)
  await page
    .locator('.toast')
    .filter({ hasText: /not a PDF/ })
    .waitFor()
  await size(3)
  await shown('First paper')
  await tabs.last().click()
  await shown('Second paper')
  await tabs.nth(1).click({ button: 'middle' })
  await size(2)
  await shown('Second paper')
  await command('Reopen closed tab')
  await size(3)
  await shown('A web article')
  await page.waitForFunction(
    (y) => Math.abs(document.querySelector('.mainview')?.scrollTop - y) < 5,
    webY,
  )
  await command('Close tab')
  await shown('Second paper')
  await size(2)
  await page.keyboard.press(mod + '+Shift+t')
  await shown('A web article')
  await size(3)
  await active.press('Home')
  await shown('First paper')
  await page.waitForFunction(() => document.activeElement?.id === 'reading-tab')
  await active.press('End')
  await shown('A web article')
  await page.getByRole('button', { name: 'Close Second paper', exact: true }).click()
  await size(2)
  await shown('A web article')
  console.log(
    'File picker, file manager reuse, cancel, failed opens, keyboard navigation, close and reopen passed.',
  )

  await savePDF(pdf, 'First paper updated')
  await page.waitForTimeout(2500)
  await shown('A web article')
  await tabs.first().click()
  await shown('First paper updated')
  assert.equal(await editor.inputValue(), 'The note stays with this paper.')
  await page.locator('.note-done').click()
  await ready()
  await active.press('Alt+Shift+ArrowRight')
  await page.waitForFunction(() => document.querySelector('[role=tab]')?.innerText === 'A web article')
  await page.reload()
  await shown('First paper updated')
  await ready()
  await size(2)
  assert.equal(await page.locator('.stack-item[data-kind=figure]').count(), 1)
  assert.equal(await tabs.first().innerText(), 'A web article')
  await tabs.first().click()
  await shown('A web article')
  await page.waitForFunction(
    (y) => Math.abs(document.querySelector('.mainview')?.scrollTop - y) < 8,
    webY,
  )
  await writeFile(web, body('New saved title'))
  await shown('New saved title')
  await page.keyboard.press(mod + '+w')
  await shown('First paper updated')
  await size(1)
  await command('Reopen closed tab')
  await shown('New saved title')
  assert.equal(await tabs.count(), 2)

  // Reading a source in the sidebar and then expanding it should focus
  // its existing tab. That navigation is a one-time request.
  await instance.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ filePaths: [file], canceled: false })
  }, pdf)
  await command('Open alongside…')
  await page.locator('.sideview .page[data-ready=true]').first().waitFor()
  await page.locator('.stack-item[data-kind=paper] .stack-open').click()
  await shown('First paper updated')
  const atPage = (n) =>
    page.waitForFunction((n) => document.querySelector('#page-input')?.value === String(n), n)
  await atPage(1)
  assert.equal(await tabs.count(), 2)
  await page.locator('#page-input').fill('2')
  await page.keyboard.press('Enter')
  await atPage(2)
  await savePDF(pdf, 'Updated while reading')
  await shown('Updated while reading')
  await atPage(2)

  // Simulate a validated link handed over by PaperLedge immediately before
  // the reader switches documents. It must wait for this tab to become active.
  await page.locator('#page-input').focus()
  const sha256 = createHash('sha256')
    .update(await readFile(pdf))
    .digest('hex')
  await instance.evaluate(
    ({ BrowserWindow }, target) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().startsWith('paperpane:'),
      )
      win.webContents.send('open-document', target)
      win.webContents.send('command', 'next-tab')
    },
    { id: firstId, target: { sha256, page: 2 } },
  )
  await shown('New saved title')
  await page.waitForTimeout(250)
  await shown('New saved title')
  await command('Previous tab')
  await shown('Updated while reading')
  await atPage(3)
  await page.locator('#page-input').fill('4')
  await page.keyboard.press('Enter')
  await atPage(4)
  await command('Next tab')
  await shown('New saved title')
  await command('Previous tab')
  await shown('Updated while reading')
  await atPage(4)
  console.log('Sidebar promotion, reload progress and one-time navigation to background links passed.')
  assert.equal(
    await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.isVisible()),
    ),
    false,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Background file changes, tab restore after reload, active HTML refresh and hidden-window checks passed.',
  )
} finally {
  await instance.close()
  await rm(folder, { recursive: true, force: true })
}
