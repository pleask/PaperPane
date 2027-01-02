import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron } from 'playwright'

// Use the packaged apps with a shared, disposable home. Real Linux launches
// forward the document path to an already-running reader through Electron.
if (process.platform !== 'linux') throw Error('Run this test on a Linux build machine.')
async function binary(root) {
  const { productName, name, version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  return resolve(root, 'release', version, productName + '-linux-' + process.arch, name)
}
const pane = await binary('.')
const ledge = await binary(process.env.PAPERLEDGE || '../PaperLedge')
const home = await mkdtemp(join(tmpdir(), 'paperpane-pair-'))
const library = join(home, 'Test library')
const article = join(library, 'sample')
const pdf = join(article, 'Café notes.pdf')
const web = join(article, 'snapshot.html')
const original = await readFile('public/guide.pdf')
const snapshot =
  '<title>Saved article</title><article><h1>Saved article</h1><p>Sample text</p></article>'
const env = { HOME: home, TMPDIR: home, LANG: 'C.UTF-8', PATH: '/usr/bin:/bin', TEST_READER: pane }
for (const key of ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'])
  if (process.env[key]) env[key] = process.env[key]
const args = ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']
let reader, manager
try {
  await mkdir(article, { recursive: true })
  await writeFile(
    join(article, 'info.yaml'),
    'title: Pair test\nauthor: A. Reader\nfiles: ["Café notes.pdf", snapshot.html]\n',
  )
  await writeFile(pdf, original)
  await writeFile(web, snapshot)
  reader = await _electron.launch({ executablePath: pane, env, args })
  // Uninstalled binaries lack the system-owned sandbox helper. Give the
  // second process the same sandbox mode as the first Playwright process.
  const sandbox = reader.process().spawnargs.includes('--no-sandbox') ? '--no-sandbox' : ''
  const bin = join(home, '.local/bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'paperpane'), '#!/bin/sh\nexec "$TEST_READER" ' + sandbox + ' -- "$@"\n', {
    mode: 0o700,
  })
  const page = await reader.firstWindow()
  await page.locator('.mainview .page[data-ready=true]').first().waitFor()
  const toggle = page
    .locator('.ask-connect')
    .getByRole('switch', { name: 'Suggest references as I read' })
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  await page.locator('.suggestions [data-kind=figure] canvas').waitFor()
  await page.locator('.suggestions [data-kind=table] canvas').waitFor()
  await page.getByRole('button', { name: 'Pin Figure 1 to sidebar' }).click()
  await page.locator('.railcontent > [data-kind=figure] canvas').waitFor()
  await page.locator('.railcontent > .suggestions [data-kind=table] canvas').waitFor()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: 'work/linux-suggestions.png', scale: 'css' })
  manager = await _electron.launch({ executablePath: ledge, env, args })
  const shelf = await manager.firstWindow()
  const open = async (label, file) => {
    await shelf.getByRole('button', { name: label }).click()
    const id = createHash('sha256').update(file).digest('hex').slice(0, 32)
    await page.locator('main[data-book="' + id + '"]').waitFor()
  }
  await manager.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
  }, library)
  await shelf.getByRole('button', { name: /Open or create a library/ }).click()
  await shelf.locator('.row').first().click()
  await open('Open in PaperPane', pdf)
  await page.locator('.mainview .page[data-ready=true]').first().waitFor()
  await page.locator('.suggestions [data-kind=figure] canvas').waitFor()
  assert.equal(await page.locator('.railcontent > .stack-item').count(), 0)
  // Save a position, switch tabs and resume from the library using real desktop dispatch.
  await page.locator('#page-input').fill('3')
  await page.locator('#page-input').press('Enter')
  await shelf.getByRole('button', { name: 'Reading', exact: true }).click()
  await shelf.locator('.reading-progress h3').filter({ hasText: 'p. 3 of' }).waitFor()
  await page.getByRole('tab').first().click()
  await shelf.locator('.reading-progress').getByRole('button', { name: 'Continue reading' }).click()
  await page.waitForFunction(() => document.querySelector('#page-input')?.value === '3')
  await shelf.getByRole('button', { name: 'Details', exact: true }).click()
  console.log('Packaged reader and library exchanged a reading position and resumed the right tab.')

  await shelf.getByRole('button', { name: 'Search full text' }).click()
  const search = shelf.getByRole('dialog').getByLabel('Words or phrase')
  await search.fill('"beside the chart"')
  await search.press('Enter')
  const match = shelf.locator('.ft-match').filter({ hasText: 'p. 2' })
  await match.getByRole('button', { name: 'Open in PaperPane' }).click()
  await page.locator('.mainview [data-page="2"] .mark').first().waitFor()
  await page.waitForFunction(() => document.querySelector('#page-input')?.value === '2')
  await match.locator('.ft-title').click()
  console.log('The installed full-text worker found a phrase and the reader highlighted it on page 2.')
  await open('Open snapshot', web)
  await page.locator('.mainview article.web-content').waitFor()
  assert.equal(await toggle.count(), 0)
  assert.equal(await page.title(), 'Saved article — PaperPane')
  const tabs = page.getByRole('tab')
  const count = await tabs.count()
  await open('Open in PaperPane', pdf)
  await open('Open snapshot', web)
  assert.equal(await tabs.count(), count)
  await reader.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()
      .items.flatMap((item) => item.submenu?.items || [])
      .find((item) => item.label === 'New note')
      .click()
  })
  await page.getByText('Save beside each document', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Note text' }).fill('Shared from the Linux reader')
  await page.getByText('Saved beside file', { exact: true }).waitFor()
  await shelf.getByRole('button', { name: 'Notes', exact: true }).click()
  await shelf.getByText('Shared from the Linux reader').first().waitFor()
  assert.ok(
    (await readdir(article)).some((name) => /^snapshot\.html\.paperpane-[a-f0-9]+\.json$/.test(name)),
  )
  assert.deepEqual(await readFile(pdf), original)
  assert.equal(await readFile(web, 'utf8'), snapshot)
  console.log(
    'Signed-out suggestions and Pin passed. PaperLedge opened the PDF and webpage in PaperPane, reused tabs and received a shared note.',
  )
} finally {
  await Promise.allSettled([reader?.close(), manager?.close()])
  await rm(home, { recursive: true, force: true, maxRetries: 3 })
}
