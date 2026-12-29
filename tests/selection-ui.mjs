import assert from 'node:assert/strict'
import { launch } from './browser.mjs'

const { page, browser, go, snap, errors, externalRequests } = await launch()
const main = page.locator('.mainview')
const popup = page.locator('.selection')
const cards = page.locator('.rail .stack-item')
const answer = cards.and(page.locator('[data-kind="answer"]'))
const raw = cards.and(page.locator('[data-kind="passage"]'))
const action = (name) => popup.getByRole('button', { name, exact: true })
const calls = () => page.evaluate(() => window.fixture.calls)
const scroll = () => main.evaluate((el) => el.scrollTop)
const preference = page.getByRole('menuitemcheckbox', { name: 'Explain selections automatically' })

const listeners = () => page.evaluate(() => window.fixture.listeners.size)
const preview = popup.locator('.explanation-preview')
async function emit(token, text) {
  await page.evaluate(
    async (event) => {
      for (const onText of window.fixture.listeners) onText(event)
      await new Promise(requestAnimationFrame)
    },
    { token, text },
  )
}
async function mark(text, number = 1) {
  const row = main
    .locator('[data-page="' + number + '"] .textLayer span')
    .filter({ hasText: text })
    .first()
  await row.evaluate(async (el, text) => {
    // Use the actual PDF text layer so the explanation includes its anchor.
    await new Promise(requestAnimationFrame)
    const start = el.textContent.indexOf(text)
    const range = document.createRange()
    range.setStart(el.firstChild, start)
    range.setEnd(el.firstChild, start + text.length)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, text)
  await popup.waitFor()
}
async function markLines() {
  const centre = async (text) => {
    const row = main.locator('[data-page="1"] .textLayer span').filter({ hasText: text }).first()
    const b = await row.boundingBox()
    assert.ok(b)
    return b.y + b.height / 2
  }
  const margin = await main
    .locator('.margin-handle[data-page-index="0"][data-edge="left"]')
    .boundingBox()
  assert.ok(margin)
  const x = margin.x + margin.width / 2
  await page.mouse.move(x, await centre('to compare the figure'))
  await page.mouse.down()
  await page.mouse.move(x, await centre('Alongside starts empty'), { steps: 5 })
  await page.mouse.up()
  await popup.waitFor()
}
async function pending(text, number = 1) {
  await page.waitForFunction(() => window.fixture.queue.length > 0)
  const task = await page.evaluate(() => window.fixture.queue[0])
  assert.equal(task.selected, text)
  assert.equal(task.explain, true)
  assert.match(task.token, /^[a-f0-9-]{36}$/)
  assert.deepEqual(task.sources, [])
  assert.equal(task.first.source, 'main')
  assert.equal(task.first.page, number)
  assert.equal(await listeners(), 1)
  assert.ok(task.first.text.includes(text))
  return task
}
async function finish(text, fail = false) {
  await page.evaluate(
    async ([text, fail]) => {
      const task = window.fixture.queue.shift()
      if (fail) task.reject(Error(text))
      else
        task.resolve({
          summary: '',
          findings: [{ heading: '', answer: text, evidence: [task.first.id] }],
          limitation: '',
        })
      await new Promise(requestAnimationFrame)
    },
    [text, fail],
  )
}

try {
  await page.addInitScript(() => {
    const calls = [],
      queue = []
    const unexpected = async () => {
      calls.push(['unexpected lookup'])
      throw Error('Unexpected lookup')
    }
    const listeners = new Set()
    window.fixture = { calls, queue, listeners }
    window.paperPane = {
      model: { get: async () => 'gpt-6.1-terra', set: async (id) => id },
      initial: async () => 'guide',
      recent: async () => [],
      watch: async () => {},
      command: () => {},
      changed: () => {},
      onOpen: () => {},
      planResearch: unexpected,
      publication: unexpected,
      findPaper: unexpected,
      onExplanationText: (fn) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      answerResearch: ({ selected, explain, evidence, sources, visuals }, token, model) => {
        calls.push(['answer', selected, token])
        const { promise, resolve, reject } = Promise.withResolvers()
        const images = visuals.map((v) => evidence.find((e) => e.id === v.id)?.label)
        queue.push({
          token,
          model,
          selected,
          explain,
          first: evidence[0],
          sources,
          images,
          resolve,
          reject,
        })
        return promise
      },
      // Simulate a transport that can still supply a late reply after abort.
      cancelResearch: async (token) => {
        calls.push(['cancel', token])
      },
    }
  })
  await go()
  await main.locator('[data-index="2"]').first().waitFor()
  await main.evaluate((el) => (el.scrollTop = 74))
  const origin = await scroll()
  assert.ok(origin > 0)
  assert.equal(await cards.count(), 0)

  await mark('80%')
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  await mark('90%')
  const cancelled = await pending('90%')
  await emit(cancelled.token, 'An unfinished answer')
  await preview.filter({ hasText: 'An unfinished answer' }).waitFor()
  assert.equal(await action('Pin explanation').count(), 0)
  await action('Cancel explanation').click()
  await popup.waitFor({ state: 'hidden' })
  // The old request is still pending in the transport at this point.
  assert.equal(await listeners(), 0)
  await mark('80%')
  await finish('Stale explanation')
  const accepted = await pending('80%')
  assert.equal(accepted.images.length, 1)
  await emit(cancelled.token, 'Stale answer')
  await emit(accepted.token, 123)
  await emit(accepted.token, '   ')
  assert.equal(await preview.count(), 0)
  await emit(accepted.token, 'The old method')
  await preview.filter({ hasText: 'The old method' }).waitFor()
  await emit(accepted.token, 'The old method got 160')
  assert.equal(await preview.innerText(), 'The old method got 160')
  assert.deepEqual(await calls(), [
    ['answer', '90%', cancelled.token],
    ['cancel', cancelled.token],
    ['answer', '80%', accepted.token],
  ])
  const explanation = 'The old method got 160 of the 200 questions right.'
  await finish(explanation)
  await popup.getByText(explanation, { exact: true }).waitFor()
  assert.equal(await listeners(), 0)
  assert.equal(await preview.count(), 0)
  assert.equal(await cards.count(), 0)
  assert.doesNotMatch(await popup.innerText(), /Stale explanation/)
  await action('Pin explanation').click()
  await popup.waitFor({ state: 'hidden' })
  await answer.getByText(explanation, { exact: true }).waitFor()
  const pdf = answer.locator('.passage-frame')
  await pdf.locator('.page[data-page="1"][data-ready=true] canvas').waitFor()
  assert.ok((await pdf.locator('.mark').count()) > 0)
  await answer.getByRole('button', { name: 'Show text' }).click()
  assert.equal(await answer.locator('.clip-passage').last().innerText(), accepted.first.text)
  await answer.getByRole('button', { name: 'Show PDF' }).click()
  await pdf.locator('canvas').waitFor()
  await snap('passage-explanation')
  assert.equal(await scroll(), origin)

  // Re-selecting the same span reuses the answer, including its evidence.
  await mark('80%')
  await popup.getByText(explanation, { exact: true }).waitFor()
  await action('Pin explanation').click()
  assert.equal(await answer.count(), 1)
  assert.equal((await calls()).length, 3)

  // A margin selection should start the same transient explanation as a
  // text selection. Its excerpt covers the selected lines, not the whole page.
  await markLines()
  await page.waitForFunction(() => window.fixture.queue.length > 0)
  const lines = await page.evaluate(() => window.fixture.queue[0])
  assert.match(lines.selected, /to compare the figure[\s\S]*Alongside starts empty/)
  assert.doesNotMatch(lines.selected, /Half as many mistakes|The old method gets/)
  assert.equal(lines.explain, true)
  assert.equal(lines.first.source, 'main')
  assert.equal(lines.first.page, 1)
  assert.match(lines.first.text, /to compare the figure/)
  assert.equal(await cards.count(), 1)
  const lineExplanation = 'Accuracy rose by ten percentage points while the error rate halved.'
  await finish(lineExplanation)
  await popup.getByText(lineExplanation, { exact: true }).waitFor()
  await action('Pin explanation').click()
  await popup.waitFor({ state: 'hidden' })
  const pinned = answer.filter({ hasText: lineExplanation })
  await pinned.waitFor()
  assert.equal(await cards.count(), 2)
  assert.equal(await pinned.locator('.answer-context blockquote').first().textContent(), lines.selected)
  await pinned.locator('.stack-remove').click()
  assert.equal(await cards.count(), 1)
  assert.equal(await scroll(), origin)

  await page.locator('.titlebutton').click()
  assert.equal(await preference.getAttribute('aria-checked'), 'true')
  await preference.click()
  await page.reload()
  await main.locator('[data-index="2"]').first().waitFor()
  await answer.getByText(explanation, { exact: true }).waitFor()
  await page.locator('.titlebutton').click()
  assert.equal(await preference.getAttribute('aria-checked'), 'false')
  await page.keyboard.press('Escape')
  await mark('90%')
  // Let the automatic explanation's debounce window elapse in manual mode.
  await page.waitForTimeout(750)
  assert.equal(await popup.getAttribute('data-status'), 'idle')
  assert.deepEqual(await calls(), [])
  await action('Add to sidebar').click()
  await raw.locator('.clip-passage').waitFor()
  assert.equal(await raw.locator('.clip-passage').innerText(), '90%')
  assert.equal(await cards.count(), 2)
  assert.deepEqual(await calls(), [])

  await mark('90%')
  await action('Explain').click()
  const failed = await pending('90%')
  await emit(failed.token, 'An interrupted reply')
  await preview.waitFor()
  await finish('Synthetic failure', true)
  await popup.getByText('Synthetic failure').waitFor()
  assert.equal(await listeners(), 0)
  assert.equal(await preview.count(), 0)
  await action('Try again').click()
  const retry = await pending('90%')
  assert.notEqual(retry.token, failed.token)
  await finish('The new method got 180 right.')
  await popup.getByText('The new method got 180 right.').waitFor()
  await action('Close explanation').click()
  await popup.waitFor({ state: 'hidden' })
  assert.equal(await cards.count(), 2)
  assert.deepEqual(await calls(), [
    ['answer', '90%', failed.token],
    ['answer', '90%', retry.token],
  ])
  const composer = page.locator('.rail .ask-form')
  const question = composer.getByRole('textbox', { name: 'Question' })
  await question.fill('How is this calculated?')
  await mark('90%')
  await action('Ask').click()
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
  assert.equal(await question.inputValue(), 'How is this calculated?')
  assert.equal(await composer.locator('blockquote').innerText(), '90%')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await snap('ask-selection')
  await composer.getByLabel('Remove selected text').click()
  assert.equal(await composer.locator('blockquote').count(), 0)
  await mark('80%')
  await page.keyboard.press('Control+k')
  await composer.locator('blockquote').waitFor()
  assert.equal(await composer.locator('blockquote').innerText(), '80%')
  await composer.getByRole('checkbox').uncheck()
  await question.press('Enter')
  await page.waitForFunction(() => window.fixture.queue.length > 0)
  const requested = await page.evaluate(() => window.fixture.queue[0])
  assert.equal(requested.selected, '80%')
  assert.ok(!requested.explain)
  assert.equal(await listeners(), 0)
  assert.ok(requested.first.text.includes('80%'))
  assert.equal(await question.inputValue(), '')
  assert.equal(await composer.locator('blockquote').count(), 0)
  await finish('Answer about the selected figure')
  await cards.last().getByText('Answer about the selected figure').waitFor()
  assert.equal(await scroll(), origin)
  // In manual mode, Ask keeps an existing draft and attaches the same
  // passage that the automatic explanation received before the reload.
  const draft = 'How did the error rate change?'
  await question.fill(draft)
  await markLines()
  assert.equal(await popup.getAttribute('data-status'), 'idle')
  await action('Ask').click()
  await popup.waitFor({ state: 'hidden' })
  await composer.locator('blockquote').waitFor()
  assert.equal(await composer.locator('blockquote').textContent(), lines.selected)
  assert.equal(await question.inputValue(), draft)
  await question.press('Enter')
  await page.waitForFunction(() => window.fixture.queue.length > 0)
  const lineQuestion = await page.evaluate(() => window.fixture.queue[0])
  assert.ok(!lineQuestion.explain)
  assert.equal(lineQuestion.selected, lines.selected)
  assert.equal(await composer.locator('blockquote').count(), 0)
  await finish('The error rate fell from 20% to 10%.')
  await cards.last().getByText('The error rate fell from 20% to 10%.').waitFor()
  assert.equal(await scroll(), origin)

  // A plain term in the appendix occurs in visual captions elsewhere.
  // A direct request for Table 1 on the same page should still show it.
  await main.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await main
    .locator('[data-page="4"][data-ready="true"] .textLayer span')
    .first()
    .waitFor({ state: 'attached' })
  await mark('accuracy', 4)
  await action('Explain').click()
  const term = await pending('accuracy', 4)
  assert.deepEqual(term.images, [])
  await finish('The fraction answered correctly.')
  await action('Close explanation').click()
  // The same selection should be explained afresh on another model. Switching
  // back should restore the first model’s own explanation without a new call.
  const models = composer.getByRole('combobox', { name: 'AI model' })
  assert.equal(term.model, 'gpt-6.1-terra')
  await models.selectOption('gpt-6.3-astra')
  await mark('accuracy', 4)
  await action('Explain').click()
  assert.equal((await pending('accuracy', 4)).model, 'gpt-6.3-astra')
  await finish('The proportion of correct answers.')
  await action('Close explanation').click()
  await models.selectOption('gpt-6.1-terra')
  const before = await calls()
  await mark('accuracy', 4)
  await action('Explain').click()
  await popup.getByText('The fraction answered correctly.', { exact: true }).waitFor()
  assert.deepEqual(await calls(), before)
  await action('Close explanation').click()
  await mark('Table 1', 4)
  await action('Explain').click()
  const named = await pending('Table 1', 4)
  assert.deepEqual(named.images, ['Table 1'])
  await finish('The table on the previous page.')
  await action('Close explanation').click()
  assert.equal(await listeners(), 0)
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log(
    'Text and margin explanations, Ask, cancellation, cached pinning, preferences, raw clips and manual retry passed',
  )
} catch (error) {
  await snap('selection-failed')
  console.error(await calls())
  throw error
} finally {
  await browser.close()
}
