import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'

const choices = [
  ['gpt-6.3-astra', 'Astra 6.3'],
  ['gpt-6.2-sol', 'Sol 6.2'],
  ['gpt-6.1-terra', 'Terra 6.1'],
  ['gpt-6-luna', 'Luna 6'],
]
const [[astra], [sol], [terra], [luna]] = choices

// Keep the real app, preload and preference store. The first preference
// read arrives late, after a reader has already picked a different model.
function startFixture(load) {
  if (!process.argv.includes('--hidden-test')) throw Error('Expected a hidden window')
  const { app, ipcMain } = load('electron')
  app.setPath('temp', __dirname)
  const requests = (globalThis.requests = [])
  const external = (globalThis.external = [])
  app.whenReady().then(() => {
    load('electron').session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (req, done) => {
        external.push(req.url)
        done({ cancel: true })
      },
    )
  })
  const handle = ipcMain.handle.bind(ipcMain)
  const gate = Promise.withResolvers()
  globalThis.resume = gate.resolve
  const plan = Promise.withResolvers()
  globalThis.finishPlan = plan.resolve
  ipcMain.handle = (channel, fn) => {
    if (channel !== 'providers') return handle(channel, fn)
    handle(channel, async (...args) => {
      const initial = await fn(...args)
      await gate.promise
      return initial
    })
  }
  load('./rank.cjs').codexJson = async () => {
    throw Error('Unexpected online search')
  }
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    async prepare() {},
    async request({ model, prompt, schema }) {
      const input = JSON.parse(prompt.split('\n').at(-1))
      requests.push({ model, question: input.question })
      if (schema.properties.targets) {
        await plan.promise
        return { query: 'Table 1', targets: [] }
      }
      const answer = 'The old method scored 80 percent.'
      return {
        summary: '',
        findings: [{ heading: '', answer, evidence: [input.evidence[0].id] }],
        limitation: '',
      }
    },
  })
  load('./main.cjs')
}

const root = await mkdtemp(join(await realpath(tmpdir()), 'paperpane-model-'))
let instance
try {
  const pdf = join(root, 'Guide.pdf')
  const web = join(root, 'Notes.html')
  await copyFile('public/guide.pdf', pdf)
  await writeFile(
    web,
    '<!doctype html><title>Study notes</title><main><h1>Study notes</h1><p>Compare the original method with the new approach and check each score.</p></main>',
  )
  const fixture = join(root, 'fixture.cjs')
  const main = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(fixture, `(${startFixture})(require('node:module').createRequire(${main}))`)
  instance = await electron.launch({
    args: [
      fixture,
      '--hidden-test',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      pdf,
      web,
    ],
    env: { ...process.env, TMPDIR: root, PAPERLEDGE_TEST_HOME: '' },
  })
  const page = await instance.firstWindow()
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const home = await instance.evaluate(({ app, nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'light'
    BrowserWindow.getAllWindows()[0].setSize(1280, 810)
    return app.getPath('userData')
  })
  assert.ok(home.startsWith(root + '/paperpane-test-'))
  await page.emulateMedia({ colorScheme: 'light' })
  const pref = join(home, 'assistant-model.json')
  const saved = async () => JSON.parse(await readFile(pref, 'utf8')).model
  const picker = (where) => page.locator(where).getByRole('combobox', { name: 'AI model', exact: true })
  const bar = picker('.ask-form')
  const menu = picker('.filemenu')
  const title = page.locator('.titlebutton')
  const field = page.getByLabel('Question', { exact: true })
  const follow = page.getByLabel('Follow citations')
  const snap = (name) =>
    page.screenshot({ path: 'work/model-ui' + name + '.png', scale: 'css', animations: 'disabled' })
  const selected = async (id) => {
    await page.waitForFunction(async (id) => (await window.paperPane.model.get()) === id, id)
    assert.equal(await saved(), id)
    assert.equal(await bar.inputValue(), id)
    const label = choices.find(([v]) => v === id)[1]
    assert.equal((await page.locator('.ask-model .model-name').innerText()).trim(), label.split(' ')[0])
    if (await menu.isVisible()) {
      assert.equal(await menu.inputValue(), id)
      assert.equal((await page.locator('.filemenu .model-name').innerText()).trim(), label)
    }
  }
  await page.locator('.mainview .page[data-ready=true]').first().waitFor()
  // The reader can change its model while the initial profile list loads,
  // but must not send a question to the default model in the interim.
  await title.click()
  assert.equal(await menu.inputValue(), terra)
  assert.ok(!(await bar.isVisible()))
  await menu.selectOption(astra)
  await instance.evaluate(() => globalThis.resume())
  await selected(astra)
  for (const control of [bar, menu]) {
    assert.deepEqual(
      await control.evaluate((el) => Array.from(el.options, (o) => [o.value, o.label])),
      choices,
    )
  }
  await page.getByRole('menuitemcheckbox', { name: 'Explain selections automatically' }).click()
  const span = page
    .locator('.mainview [data-page="1"] .textLayer span')
    .filter({ hasText: '80%' })
    .first()
  await span.evaluate((el) => {
    const start = el.textContent.indexOf('80%')
    const range = new Range()
    range.setStart(el.firstChild, start)
    range.setEnd(el.firstChild, start + 3)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.selection').getByRole('button', { name: 'Ask', exact: true }).click()
  const question = 'What was the original score?'
  await field.fill(question)
  await follow.uncheck()
  await title.click()
  await menu.click({ trial: true })
  await menu.selectOption(sol)
  await selected(sol)
  await snap('-menu')
  await title.click()
  await snap('')

  const tabs = page.getByRole('tab')
  await tabs.nth(1).click()
  await page.locator('.mainview article.web-content').waitFor()
  assert.equal(await field.inputValue(), '')
  await selected(sol)
  const webDraft = 'What should I compare?'
  await field.fill(webDraft)
  await bar.selectOption(luna)
  await selected(luna)
  await tabs.first().click()
  await page.locator('.mainview .page[data-ready=true]').first().waitFor()
  await selected(luna)
  assert.equal(await field.inputValue(), question)
  assert.equal(await follow.isChecked(), false)
  assert.equal(await page.locator('.ask-selection blockquote').innerText(), '80%')
  await instance.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(840, 610)
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(
    () => innerWidth <= 840 && matchMedia('(prefers-color-scheme: dark)').matches,
  )
  assert.ok(await page.locator('.ask-actions').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await bar.click({ trial: true })
  await snap('-narrow')

  // Block only the temporary save path. Both the displayed choice and
  // the next real IPC request must revert to the last saved selection.
  await mkdir(pref + '.tmp')
  await bar.selectOption(terra)
  await page
    .getByRole('status')
    .filter({ hasText: /model choice.*Luna/ })
    .waitFor()
  await rmdir(pref + '.tmp')
  await selected(luna)
  assert.deepEqual(await instance.evaluate(() => globalThis.requests), [])
  await field.press('Enter')
  await page
    .locator('.rail .stack-item[data-status=complete]')
    .filter({ hasText: '80 percent' })
    .waitFor()
  assert.deepEqual(await instance.evaluate(() => globalThis.requests), [{ model: luna, question }])

  // Changing the picker between local planning and answering affects only
  // later questions. The mock plan returns no external retrieval targets.
  const next = 'How does this compare with Table 1?'
  await follow.check()
  await field.fill(next)
  await field.press('Enter')
  await page.locator('.rail').getByText('Checking the paper and its references…').first().waitFor()
  await bar.selectOption(astra)
  await selected(astra)
  await instance.evaluate(() => globalThis.finishPlan())
  await page.locator('.rail .stack-item[data-status=complete]').nth(1).waitFor()
  assert.deepEqual(await instance.evaluate(() => globalThis.requests), [
    { model: luna, question },
    { model: luna, question: next },
    { model: luna, question: next },
  ])
  await tabs.nth(1).click()
  await page.locator('.mainview article.web-content').waitFor()
  assert.equal(await field.inputValue(), webDraft)
  await page.reload()
  await page.locator('.ask-model .model-name').filter({ hasText: 'Astra' }).waitFor()
  await selected(astra)
  assert.deepEqual(await instance.evaluate(() => globalThis.external), [])
  assert.ok(
    await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((w) => !w.isVisible()),
    ),
  )
  assert.deepEqual(errors, [])
  console.log(
    'Verified both model menus, delayed load, saved choice, failed save, tab drafts and in-flight questions with an offline reader.',
  )
} finally {
  await instance?.close()
  await rm(root, { recursive: true, force: true })
}
