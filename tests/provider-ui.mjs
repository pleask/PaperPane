import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'

// Real preload, settings file, PDF indexer, model transport and answer checks.
// No ChatGPT session, external service, system credential store or live model.
function start(load) {
  const { app } = load('electron')
  app.setPath('temp', __dirname)
  const unexpected = (globalThis.unexpected = [])
  const denied = () => {
    unexpected.push('Unexpected request to Codex')
    throw Error('Unexpected request to Codex')
  }
  load('./rank.cjs').useBundledRuntime = () => {}
  load('./rank.cjs').codexJson = denied
  load('./account.cjs').createAccount = () => ({
    state: { status: 'signedOut' },
    async check() {
      return this.state
    },
    close() {},
    login: denied,
  })
  load('./terra-session.cjs').createReader = () => ({
    close() {},
    request: denied,
    prepare: denied,
  })
  app.whenReady().then(() => {
    load('electron').session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (req, done) => {
        unexpected.push(req.url)
        done({ cancel: true })
      },
    )
  })
  load('./main.cjs')
}

const root = await mkdtemp(join(await realpath(tmpdir()), 'paperpane-provider-'))
const key = 'example-private-test-key'
const calls = []
const errors = []
const closed = Promise.withResolvers()
const pending = Promise.withResolvers()
const planning = Promise.withResolvers()
const releasePlan = Promise.withResolvers()
const secretQuestion = 'What is the initial score in Table 1?'
const cancelQuestion = 'Cancel the next request'
const server = createServer(async (req, res) => {
  try {
    let raw = ''
    for await (const part of req) raw += part
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.method, 'POST')
    const body = JSON.parse(raw)
    const first = body.model === 'reader-A'
    assert.ok(first || body.model === 'reader-B')
    assert.equal(req.headers.authorization, first ? 'Bearer ' + key : undefined)
    assert.ok(!raw.includes(key))
    const user = body.messages.at(-1).content
    const prompt = typeof user === 'string' ? user : user[0].text
    const shape = body.response_format.json_schema.schema.properties
    const type = shape.ready ? 'test' : shape.targets ? 'plan' : shape.needsSource ? 'explain' : 'answer'
    const input = type === 'test' ? {} : JSON.parse(prompt.split('\n').at(-1))
    calls.push({
      type,
      model: body.model,
      input,
      prompt,
      images: typeof user === 'string' ? 0 : user.length - 1,
    })
    if (input.question === cancelQuestion) {
      res.on('close', () => closed.resolve())
      pending.resolve()
      return
    }
    let reply
    if (type === 'test') {
      assert.match(prompt, /connection test/)
      assert.doesNotMatch(prompt, /Table 1|paperpane|guide\.pdf/i)
      reply = { ready: true }
    } else if (type === 'plan') {
      planning.resolve()
      await releasePlan.promise
      reply = { query: 'Table 1', targets: [] }
    } else {
      const evidence = [input.evidence[0].id]
      const answer = first
        ? 'The original method scored 80 percent.'
        : 'The updated method scored 90 percent.'
      reply =
        type === 'explain'
          ? {
              evidence,
              answer: 'Eighty percent is the original accuracy.',
              limitation: '',
              needsSource: false,
              ...(shape.lookup && { lookup: { id: '', query: '', arxiv: '' } }),
            }
          : { summary: '', findings: [{ heading: '', answer, evidence }], limitation: '' }
    }
    const result = JSON.stringify(reply)
    if (body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const content of [result.slice(0, 40), result.slice(40)]) {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: result } }] }))
    }
  } catch (e) {
    errors.push(e.message)
    res.writeHead(400)
    res.end()
  }
})
const timeout = (p) =>
  Promise.race([
    p,
    new Promise((_, reject) => {
      setTimeout(() => reject(Error('Timed out waiting for the local provider.')), 25000).unref()
    }),
  ])
let app, page
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
  const pdf = join(root, 'Guide.pdf')
  const fixture = join(root, 'fixture.cjs')
  await copyFile('public/guide.pdf', pdf)
  const entry = JSON.stringify(resolve('desktop/main.cjs'))
  await writeFile(fixture, '(' + start + ")(require('node:module').createRequire(" + entry + '))')
  app = await electron.launch({
    args: [
      fixture,
      '--hidden-test',
      '--test-account',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      pdf,
    ],
    env: { ...process.env, TMPDIR: root, PAPERLEDGE_TEST_HOME: '' },
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(25000)
  page.on('pageerror', (e) => errors.push(e.message))
  const home = await app.evaluate(({ app, nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'light'
    BrowserWindow.getAllWindows()[0].setSize(1280, 840)
    return app.getPath('userData')
  })
  assert.ok(home.startsWith(root + '/paperpane-test-'))
  const snap = (name) =>
    page.screenshot({ path: 'work/provider-' + name + '.png', scale: 'css', animations: 'disabled' })
  const menu = page.locator('.titlebutton')
  const dialog = page.getByRole('dialog', { name: 'AI providers' })
  const open = async () => {
    await menu.click()
    await page.locator('.filemenu').getByRole('button', { name: 'AI providers…' }).click()
    await dialog.waitFor()
  }
  const close = () => dialog.getByRole('button', { name: 'Close', exact: true }).click()
  const profile = async (name, id, secret) => {
    await dialog.getByRole('combobox', { name: 'Provider' }).selectOption('compatible')
    await dialog.getByLabel('Model ID').fill(id)
    await dialog.getByLabel(/Server URL/).fill(endpoint)
    await dialog.getByRole('combobox', { name: 'Structured output' }).selectOption('schema')
    await dialog.getByLabel(/Display name/).fill(name)
    if (secret) await dialog.getByLabel(/API key/).fill(secret)
    assert.equal(await dialog.getByLabel(/Allow public/).isChecked(), false)
    if (!secret) await dialog.getByLabel(/Allow cropped/).check()
  }
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save and use' }).click()
    await dialog.getByRole('status').filter({ hasText: 'selected for new requests' }).waitFor()
    await close()
  }
  const bar = page.locator('.ask-form').getByRole('combobox', { name: 'AI model' })
  const question = page.getByLabel('Question', { exact: true })
  const ask = async (text) => {
    await question.fill(text)
    await question.press('Enter')
  }
  const statuses = page.locator('.rail .stack-item[data-status=complete]')
  await page.locator('.mainview .page[data-ready=true]').first().waitFor()
  await page.locator('.connect-chat').filter({ hasText: 'Sign in with ChatGPT' }).waitFor()
  await open()
  await profile('Reading desk', 'reader-A', key)
  assert.equal(calls.length, 0)
  await dialog.getByRole('button', { name: 'Test connection' }).click()
  await dialog.getByRole('status').filter({ hasText: 'Connected' }).waitFor()
  assert.equal(calls.length, 1)
  await save()
  await question.waitFor()
  const first = await bar.inputValue()
  assert.match(first, /^provider:/)
  const stored = await readFile(join(home, 'assistant-providers.json'), 'utf8')
  assert.ok(!stored.includes(key))
  assert.equal(JSON.parse(stored).active, first)
  const state = await page.evaluate(() => window.paperPane.providers({ op: 'list' }))
  assert.ok(!JSON.stringify(state).includes(key))
  assert.equal(state.profiles[0].remembered, false)
  await menu.click()
  assert.equal(
    await page
      .getByRole('menuitemcheckbox', { name: 'Explain selections automatically' })
      .getAttribute('aria-checked'),
    'false',
  )
  assert.ok(await page.getByRole('menuitemcheckbox', { name: 'Search the web if needed' }).isDisabled())
  await menu.click()
  await assert.rejects(
    page.evaluate(() => window.paperPane.publication('https://arxiv.org/abs/1706.03762')),
    /lookups are off/,
  )
  // A local selection stays private until Explain is used.
  const span = page
    .locator('.mainview [data-page="1"] .textLayer span')
    .filter({ hasText: '80%' })
    .first()
  await span.evaluate((el) => {
    const i = el.textContent.indexOf('80%')
    const range = new Range()
    range.setStart(el.firstChild, i)
    range.setEnd(el.firstChild, i + 3)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  const explain = page.locator('.selection').getByRole('button', { name: 'Explain', exact: true })
  await explain.waitFor()
  assert.equal(calls.length, 1)
  await explain.click()
  await page.locator('.selection-explanation').filter({ hasText: 'original accuracy' }).waitFor()
  await page.keyboard.press('Escape')
  // Add a second profile with images. Both use the same local server but
  // have independent headers, settings, conversations and stable ids.
  await open()
  await dialog.getByRole('button', { name: 'Add provider' }).click()
  await profile('Visual reader', 'reader-B', '')
  await save()
  const second = await bar.inputValue()
  assert.notEqual(first, second)
  await open()
  await snap('profiles')
  await close()
  await bar.selectOption(first)
  await ask(secretQuestion)
  await timeout(planning.promise)
  await bar.selectOption(second)
  releasePlan.resolve()
  await statuses.first().filter({ hasText: '80 percent' }).waitFor()
  assert.deepEqual(
    calls.map((c) => c.type),
    ['test', 'explain', 'plan', 'answer'],
  )
  assert.ok(calls.every((c) => c.model === 'reader-A' && !c.images))
  await page.getByLabel('Follow citations').uncheck()
  await ask('Compare the two methods from Table 1.')
  await statuses.filter({ hasText: '90 percent' }).waitFor()
  assert.equal(calls.at(-1).model, 'reader-B')
  assert.ok(!calls.at(-1).prompt.includes(secretQuestion))
  assert.equal(calls.at(-1).input.sidebar.length, 0)
  assert.ok(calls.at(-1).images > 0)
  await snap('answer')
  await bar.selectOption(first)
  await ask('How did the baseline do?')
  await statuses.nth(2).waitFor()
  assert.ok(calls.at(-1).prompt.includes(secretQuestion))
  assert.ok(!calls.at(-1).prompt.includes('The updated method scored 90 percent.'))
  await ask(cancelQuestion)
  await timeout(pending.promise)
  await page.locator('.answer-cancel').click()
  await timeout(closed.promise)
  await page.locator('.rail .stack-item[data-status=stopped]').waitFor()
  const beforeRetry = calls.length
  await bar.selectOption(second)
  await page.locator('.answer-retry').click()
  const confirm = page.getByRole('dialog', { name: 'Retry with Visual reader?' })
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  assert.equal(calls.length, beforeRetry)
  await question.fill('Unsent private draft')
  await bar.selectOption('gpt-6.1-terra')
  await page.locator('.connect-chat').filter({ hasText: 'Sign in with ChatGPT' }).waitFor()
  await menu.click()
  await page.locator('.filemenu').getByRole('combobox', { name: 'AI model' }).selectOption(first)
  await menu.click()
  assert.equal(await question.inputValue(), 'Unsent private draft')
  assert.ok(!(await page.getByLabel('Follow citations').isChecked()))
  assert.equal(calls.length, beforeRetry)
  await page.reload()
  await question.waitFor()
  assert.equal(await bar.inputValue(), first)
  await app.evaluate(({ nativeTheme, BrowserWindow }) => {
    nativeTheme.themeSource = 'dark'
    BrowserWindow.getAllWindows()[0].setSize(840, 610)
  })
  await open()
  await snap('dark')
  await dialog.getByRole('button', { name: 'Remove Reading desk reader-A' }).click()
  await dialog.getByRole('button', { name: 'Remove model' }).click()
  await dialog.getByRole('status').filter({ hasText: 'removed' }).waitFor()
  await close()
  await page.locator('.connect-chat').filter({ hasText: 'Sign in with ChatGPT' }).waitFor()
  await assert.rejects(
    page.evaluate((id) => window.paperPane.answerResearch({}, crypto.randomUUID(), id), first),
    /unavailable/,
  )
  assert.deepEqual(await app.evaluate(() => globalThis.unexpected), [])
  assert.deepEqual(errors, [])
  console.log(
    'Verified signed-out setup, opt-in explanations, offline lookup guard, vision, isolated history, cancellation, reload and removal.',
  )
} catch (error) {
  if (page) {
    await page.screenshot({ path: 'work/provider-failed.png' }).catch(() => {})
    console.error(
      await page
        .locator('body')
        .innerText()
        .then((s) => s.slice(-600))
        .catch(() => ''),
      errors,
      calls.map((c) => c.type),
    )
  }
  throw error
} finally {
  releasePlan.resolve()
  await app?.close()
  server.closeAllConnections()
  server.close()
  await rm(root, { recursive: true, force: true })
}
