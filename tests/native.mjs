import { _electron as electron } from 'playwright'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, copyFile, readFile, rename, writeFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import assert from 'node:assert/strict'
const defaultFile = fileURLToPath(new URL('../public/guide.pdf', import.meta.url))
const target = resolve(process.argv[2] || defaultFile)
const testFile = resolve('work/native-copy.pdf')
await mkdir('work', { recursive: true })
await copyFile(target, testFile)
const instance = await electron.launch({ args: ['.', '--hidden-test', testFile], timeout: 16000 })
try {
  const page = await instance.firstWindow()
  const errors = []
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => {
    errors.push(e)
    console.log(e.message)
  })
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 320))
  })
  const shown = () =>
    instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible()))
  assert.equal(await shown(), false)
  await page.locator('.mainview [data-ready=true]').first().waitFor({ state: 'attached' })
  console.log('Loaded document', await page.title())
  await page.waitForTimeout(850)
  await page.screenshot({ path: 'work/native.png' })
  assert.equal(await page.evaluate(() => window.paperPane.mac), true)
  const question = page.locator('.rail textarea[aria-label="Question"]')
  await question.waitFor()
  assert.equal(await page.locator('.toolbar .ask-button,dialog[open]').count(), 0)
  await page.getByRole('button', { name: 'Hide side pane' }).click()
  await question.waitFor({ state: 'hidden' })
  await instance.evaluate(({ Menu }) => {
    const ask = Menu.getApplicationMenu()
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.accelerator === 'CmdOrCtrl+K')
    if (!ask) throw Error('Missing menu shortcut')
    ask.click()
  })
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
  await question.press('Escape')
  console.log('The native Ask shortcut opened the sidebar and focused the question field.')
  assert.equal(await page.evaluate(() => window.paperPane.recent().then((rows) => rows.length)), 1)
  assert.ok(
    await page.evaluate(() =>
      window.paperPane.read('bogus-id').then(
        () => false,
        () => true,
      ),
    ),
  )
  assert.ok(
    await page.evaluate(() =>
      window.paperPane.publication('https://example.org/file.pdf').then(
        () => false,
        () => true,
      ),
    ),
  )
  const live = process.env.TEST_ARXIV === '1'
  const link = (key) => page.locator('.mainview [data-target="' + key + '"]').first()
  const first = page.locator('.stack-item').first()
  const scroll = () => page.locator('.mainview').evaluate((el) => el.scrollTop)
  const start = live
    ? link(target === defaultFile ? 'cite.vaswani2017attention' : 'cite.hua2025steering')
    : link('figure.1')
  await start.scrollIntoViewIfNeeded()
  await page.waitForTimeout(150)
  await start.hover()
  await page.locator('.peek').waitFor()
  assert.equal(await page.locator('.railcontent').innerText(), '')
  const before = await scroll()
  await start.click()
  if (live) {
    const expected = target === defaultFile ? 'arXiv-1706.03762.pdf' : 'arXiv-2510.20487.pdf'
    await page
      .locator('.sideview [data-page="1"][data-ready=true]')
      .waitFor({ state: 'attached', timeout: 50000 })
    assert.equal(await page.locator('dialog,.matchpanel,.citation-status').count(), 0)
    assert.ok(
      await page.evaluate(
        async (name) => (await window.paperPane.recent()).some((x) => x.name === name),
        expected,
      ),
    )
    console.log('One click loaded the cited paper at page one.')
    await page.screenshot({ path: 'work/opened.png' })
  } else {
    await first.locator('.clip-image canvas').waitFor()
    await link('equation.1').click()
    await page.locator('[data-kind="equation"] .clip-image canvas').waitFor()
    assert.equal(await page.locator('.stack-item').count(), 2)
    assert.equal(await page.locator('.sideview').count(), 0)
  }
  assert.equal(before, await scroll())
  await first.locator('.stack-toggle').click()
  await page.waitForTimeout(370)
  await page.reload()
  await page
    .locator(live ? '.stack-item.folded' : '[data-kind="figure"] .clip-image canvas')
    .first()
    .waitFor({ state: 'attached' })
  assert.equal(await page.locator('.stack-item').count(), live ? 1 : 2)
  assert.equal(await first.locator('.stack-toggle').getAttribute('aria-expanded'), 'false')
  if (live) {
    await first.locator('.stack-toggle').click()
    await page.locator('.sideview [data-ready=true]').first().waitFor({ state: 'attached' })
  }
  console.log('Sidebar contents and fold state restored after reload.')

  if (target !== defaultFile) {
    await copyFile(defaultFile, testFile)
    await page.waitForFunction(() => document.title.startsWith('Reading a paper out of order'))
    console.log('Detected replacement PDF.')
  } else if (!live) {
    const rebuilt = await PDFDocument.load(await readFile(defaultFile))
    const main = page.locator('.mainview')
    await main.evaluate((el) => {
      el.scrollTop = el.querySelector('.paperwrap').getBoundingClientRect().height * 1.37 + 44
    })
    await page.waitForTimeout(550)
    const position = await scroll()
    assert.ok(position > 500)
    const checkReadingState = async (title, expected) => {
      await page.waitForFunction((name) => document.title.startsWith(name), title)
      await page.locator('.mainview [data-ready=true]').first().waitFor({ state: 'attached' })
      await page.waitForTimeout(350)
      assert.equal(await first.locator('.stack-toggle').getAttribute('aria-expanded'), 'false')
      assert.equal(await page.locator('.stack-item').count(), 2)
      const after = await scroll()
      assert.ok(
        Math.abs(after - expected) < 5,
        'Reading position moved from ' + expected + ' to ' + after,
      )
    }
    rebuilt.setTitle('In-place save')
    await writeFile(testFile, await rebuilt.save())
    await checkReadingState('In-place save', position)
    console.log('In-place save restored the reading position and sidebar.')
    const stride = await main.evaluate(
      (el) =>
        el.querySelector('[data-page="2"]').getBoundingClientRect().top -
        el.querySelector('[data-page="1"]').getBoundingClientRect().top,
    )
    const bookmark = await page.evaluate(
      () => JSON.parse(localStorage['paperpane.v2:' + JSON.parse(localStorage.last)]).bookmark,
    )
    assert.ok(bookmark?.line, 'Guide bookmark text missing')
    rebuilt.setTitle('Atomic replacement')
    rebuilt.insertPage(0, [612, 792])
    await writeFile(testFile + '.tmp', await rebuilt.save())
    await rename(testFile + '.tmp', testFile)
    await checkReadingState('Atomic replacement', position + stride)
    console.log('Atomic replacement followed the same text after a page was inserted.')
  }
  assert.equal(await shown(), false)
  assert.equal(errors.length, 0)
  console.log('Native shell passed.')
} catch (e) {
  console.error(e.message)
  const p = instance.windows()[0]
  if (p) {
    console.log((await p.locator('body').innerText()).slice(0, 350))
    await p.screenshot({ path: 'work/failnative.png' })
  }
  process.exitCode = 1
} finally {
  await instance.close()
}
