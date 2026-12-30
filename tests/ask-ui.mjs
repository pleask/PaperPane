import assert from 'node:assert/strict'
import { PDFDocument, PDFName } from 'pdf-lib'
import { launch } from './browser.mjs'

// Only the paper title matches the guide's citation. This source, its
// measurements and all model responses are synthetic and stay local.
const title = 'Attention Is All You Need'
const quote = 'Our synthetic scoring protocol records one error per rejected prediction.'
const question = 'How does the scoring protocol in the cited paper compare with Table 1?'
const doc = await PDFDocument.create()
doc.setTitle(title)
const cover = doc.addPage([612, 792])
cover.drawText(title, { x: 60, y: 703, size: 24 })
cover.drawText('Synthetic document for testing source retrieval.', { x: 60, y: 640, size: 12 })
const methods = doc.addPage([612, 792])
const dests = doc.context.obj({})
for (const [n, y, name, text] of [
  [1, 676, 'Scoring protocol', quote],
  [2, 400, 'Separate results', 'A neighbouring section should not appear in the scoring excerpt.'],
]) {
  methods.drawText(n + '   ' + name, { x: 60, y, size: 19 })
  methods.drawText(text, { x: 60, y: y - 40, size: 12 })
  dests.set(
    PDFName.of('section.' + n),
    doc.context.obj([methods.ref, PDFName.of('XYZ'), 60, y + 16, null]),
  )
}
doc.catalog.set(PDFName.of('Dests'), dests)
const bytes = Array.from(await doc.save())

const { page, browser, errors, externalRequests, snap, go, btn } = await launch()
const main = page.locator('.mainview')
const cards = page.locator('.rail .stack-item')
const answer = cards.filter({ has: page.locator('.stack-toggle', { hasText: question }) })
const composer = page.locator('.rail').getByRole('form', { name: 'Ask about this paper' })
const follow = composer.getByRole('checkbox', { name: 'Follow citations' })
const field = composer.getByRole('textbox', { name: 'Question' })
const submit = composer.getByRole('button', { name: 'Ask', exact: true })
const calls = () => page.evaluate(() => window.fixture.calls)
const current = () => main.evaluate((el) => el.scrollTop)
async function pending(stage) {
  await page.waitForFunction(() => window.fixture.queue.length > 0)
  const task = await page.evaluate(() => window.fixture.queue[0])
  assert.equal(task.stage, stage)
  assert.match(task.token, /^[a-f0-9-]{36}$/)
  return task
}
async function finish(reply) {
  await page.evaluate(async (reply) => {
    window.fixture.queue.shift().resolve(reply)
    await new Promise(requestAnimationFrame)
  }, reply)
}
const status = async (card, value) => card.and(page.locator('[data-status="' + value + '"]')).waitFor()
const response = (summary, evidence) => ({
  summary,
  findings: [{ heading: 'Comparison', answer: 'Test synthesis', evidence }],
  limitation: '',
})

try {
  await page.addInitScript((bytes) => {
    localStorage.setItem('explainSelections', 'false')
    const source = () => ({ id: 'fixture-source', name: 'paper.pdf', data: new Uint8Array(bytes) })
    const calls = [],
      queue = []
    function defer(stage, input, token) {
      calls.push([stage, token])
      const { promise, resolve } = Promise.withResolvers()
      // Keep cancelled requests live to exercise stale replies.
      queue.push({ stage, input, token, resolve })
      return promise
    }
    window.fixture = { calls, queue }
    window.paperPane = {
      initial: async () => 'guide',
      recent: async () => [],
      watch: async () => {},
      command: () => {},
      changed: () => {},
      onOpen: () => {},
      read: async (id) => {
        calls.push(['read', id])
        if (id !== 'fixture-source') throw Error('Unknown source')
        return source()
      },
      planResearch: (input, token) => defer('plan', input, token),
      publication: async (url) => {
        calls.push(['publication', url])
        return source()
      },
      findPaper: async () => {
        calls.push(['web'])
        throw Error('Unexpected web lookup')
      },
      cancelResearch: async (token) => {
        calls.push(['cancel', token])
      },
      answerResearch: async (input, token) => {
        const visuals = await Promise.all(
          input.visuals.map(async ({ id, data }) => {
            const image = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
            const { width, height } = image
            image.close()
            return { id, width, height, length: data.length, magic: [...data.slice(0, 3)] }
          }),
        )
        return defer('answer', { ...input, visuals }, token)
      },
    }
  }, bytes)
  await go()
  await main.locator('[data-index="2"]').first().waitFor()
  await main.evaluate((el) => (el.scrollTop = 90))
  const origin = await current()
  assert.ok(origin > 0)
  assert.equal(await cards.count(), 0)
  assert.equal(await page.locator('.toolbar .ask-button,dialog[open]').count(), 0)
  assert.equal(await page.locator('.railcontent .ask-form').count(), 0)
  const dock = async () =>
    composer.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return {
        bottom: box.bottom,
        top: box.top,
        viewport: innerHeight,
        overflows: el.scrollWidth > el.clientWidth,
        overlaps: el.previousElementSibling.getBoundingClientRect().bottom > box.top + 1,
      }
    })
  const before = await dock()
  assert.equal(before.bottom, before.viewport)
  assert.equal(before.overflows || before.overlaps, false)
  assert.ok(await follow.isChecked())
  assert.ok(await submit.isDisabled())
  await field.fill('Test draft')
  await field.press('Shift+Enter')
  await field.press('Escape')
  assert.equal(await field.inputValue(), 'Test draft\n')
  assert.deepEqual(await calls(), [])
  await btn('Hide side pane').click()
  assert.equal(await field.isVisible(), false)
  await page.keyboard.press('Control+k')
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
  assert.equal(await field.inputValue(), 'Test draft\n')
  await field.fill(question)
  const suggestions = composer.getByRole('switch', { name: 'Suggest references as I read' })
  await suggestions.click()
  await page.locator('.suggestions [data-kind=table] canvas').waitFor()
  assert.deepEqual(await calls(), [])
  await field.press('Enter')
  const stopped = await pending('plan')
  // A new reply belongs above transient previews. Seeing a preview does
  // not grant it the same place in the request as a pinned card.
  await page.locator('.railcontent > [data-kind=answer] + .suggestions').waitFor()
  assert.deepEqual(stopped.input.sidebar, [])
  await suggestions.click()
  assert.equal(await cards.count(), 1)
  const reference = stopped.input.references.find((r) => r.title === title)
  assert.match(reference?.id || '', /^r\d+$/)
  const plan = {
    query: 'Table 1',
    targets: [
      {
        id: reference.id,
        topic: 'Scoring protocol',
        query: 'synthetic scoring protocol rejected prediction',
      },
    ],
  }
  await answer.locator('.answer-cancel').click()
  await status(answer, 'stopped')
  await finish(plan)
  assert.deepEqual(await calls(), [
    ['plan', stopped.token],
    ['cancel', stopped.token],
  ])
  await answer.locator('.answer-retry').click()
  const planning = await pending('plan')
  assert.notEqual(planning.token, stopped.token)
  assert.equal(planning.input.question, question)
  assert.ok(planning.input.evidence.some((e) => e.label === 'Table 1'))
  await finish(plan)
  const job = await pending('answer')
  assert.deepEqual((await calls()).slice(-2), [
    ['publication', 'https://arxiv.org/pdf/1706.03762'],
    ['answer', job.token],
  ])
  const { evidence, sources, visuals } = job.input
  assert.deepEqual(
    sources.map((s) => [s.id, s.title, s.available]),
    [[reference.id, title, true]],
  )
  const original = evidence.find((e) => e.source === reference.id && e.text.includes(quote))
  const table = evidence.find((e) => e.source === 'main' && e.label === 'Table 1')
  assert.equal(original?.page, 2)
  assert.match(original.section, /Scoring protocol/i)
  assert.equal(table?.page, 3)
  assert.match(table.text, /180/)
  const crop = visuals.find((v) => v.id === table.id)
  assert.ok(crop?.length > 1000 && crop.width > crop.height && crop.width <= 1500)
  assert.deepEqual(crop.magic, [255, 216, 255])
  await answer.getByText('Read the first source excerpt').click()
  await answer.locator('.evidence-toggle').first().click()
  await answer.locator('.evidence-actions').first().waitFor()
  await finish(
    response('The cited source and the table both count individual errors.', [table.id, original.id]),
  )
  await status(answer, 'complete')
  assert.equal(await cards.count(), 1)
  const originClip = answer.locator('[data-evidence="' + original.id + '"]')
  const tableClip = answer.locator('[data-evidence="' + table.id + '"]')
  const canvas = tableClip.locator('canvas')
  await canvas.waitFor()
  assert.ok(await canvas.evaluate((c) => c.width > c.height))
  await originClip.locator('.passage-frame .page[data-page="2"][data-ready=true] canvas').waitFor()
  await originClip.getByText(quote).first().waitFor({ state: 'attached' })
  assert.equal(await originClip.locator('.clip-passage').count(), 0)
  assert.doesNotMatch(await originClip.textContent(), /neighbouring section/)
  assert.ok((await originClip.locator('.mark').count()) > 0)
  assert.equal(
    await answer.locator('.answer-evidence').first().getAttribute('data-evidence'),
    original.id,
  )
  assert.equal(await current(), origin)
  await originClip.getByRole('button', { name: 'Show text' }).click()
  assert.equal(await originClip.locator('.clip-passage').innerText(), original.text)
  await originClip.getByRole('button', { name: 'Show PDF' }).click()
  await originClip.locator('.passage-frame canvas').waitFor()
  await originClip.getByRole('button', { name: 'Keep passage' }).click()
  const printed = page.locator('.stack-item[data-kind="passage"]')
  await printed.locator('.passage-frame canvas').waitFor()
  assert.doesNotMatch(await printed.textContent(), /neighbouring section/)
  await printed.locator('.stack-remove').click()
  await originClip.locator('.passage-frame .page[data-page="2"][data-ready=true] canvas').waitFor()
  await originClip.getByText(quote).first().waitFor({ state: 'attached' })
  assert.equal(await originClip.locator('.clip-passage').count(), 0)
  assert.doesNotMatch(await originClip.textContent(), /neighbouring section/)
  assert.ok((await originClip.locator('.mark').count()) > 0)
  await tableClip.getByRole('button', { name: 'Keep table' }).click()
  const kept = page.locator('.stack-item[data-kind="table"]')
  await kept.locator('.clip-image canvas').waitFor()
  assert.equal(await kept.locator('.sideview').count(), 0)
  await kept.locator('.stack-remove').click()
  await originClip.locator('.evidence-section').click()
  const section = page.locator('.stack-item[data-kind="section"]')
  await section.getByText(quote).first().waitFor({ state: 'attached' })
  assert.doesNotMatch(await section.textContent(), /neighbouring section/)
  await section.locator('.stack-remove').click()
  await originClip.locator('.evidence-pdf').click()
  const full = page.locator('.stack-item[data-kind="paper"]')
  await full.locator('.page[data-page="2"][data-ready=true] .mark').first().waitFor()
  assert.equal(await full.locator('.section-view').count(), 0)
  await full.locator('.stack-remove').click()
  assert.equal(await current(), origin)
  await page.mouse.move(1, 1)
  await snap('ask-sources')
  // Disabling reference search skips both the planning request and the download.
  assert.equal(await field.inputValue(), '')
  await page.setViewportSize({ width: 840, height: 570 })
  await field.fill('How does a longer question wrap across lines? '.repeat(25))
  const compact = await dock()
  assert.equal(compact.bottom, compact.viewport)
  assert.ok(compact.top > compact.viewport * 0.65)
  assert.equal(compact.overflows || compact.overlaps, false)
  const scrolled = await page.locator('.railcontent').evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  assert.ok(scrolled > 0)
  assert.deepEqual(await dock(), compact)
  await snap('ask-compact')
  await page.setViewportSize({ width: 1390, height: 940 })
  await follow.uncheck()
  await field.fill('What changed in Figure 1?')
  await submit.click()
  const local = await pending('answer')
  assert.deepEqual(local.input.sources, [])
  assert.ok(local.input.evidence.some((e) => e.source === 'main'))
  assert.ok(local.input.sidebar.some((t) => t.question === question))
  assert.ok(local.input.documents.some((d) => d.title === title && !d.searchable))
  assert.ok(local.input.evidence.some((e) => e.text === original.text && e.source !== 'main'))
  const figure = local.input.evidence.find((e) => e.label === 'Figure 1')
  assert.ok(local.input.visuals.some((v) => v.id === figure?.id && v.width > v.height))
  await cards.last().locator('.stack-remove').click()
  await finish(response('This late answer should never appear.', [figure.id]))
  assert.deepEqual((await calls()).slice(-2), [
    ['answer', local.token],
    ['cancel', local.token],
  ])
  assert.equal(await cards.count(), 1)
  assert.equal(await current(), origin)
  await answer.locator('.stack-toggle').click()
  await page.reload()
  await status(answer, 'complete')
  assert.equal(await answer.locator('.stack-toggle').getAttribute('aria-expanded'), 'false')
  await answer.locator('.stack-toggle').click()
  await canvas.waitFor()
  await originClip.locator('.passage-frame .page[data-page="2"][data-ready=true] canvas').waitFor()
  await originClip.getByText(quote).first().waitFor({ state: 'attached' })
  assert.equal(await originClip.locator('.clip-passage').count(), 0)
  assert.doesNotMatch(await originClip.textContent(), /neighbouring section/)
  assert.ok((await originClip.locator('.mark').count()) > 0)
  assert.deepEqual(await calls(), [['read', 'fixture-source']])

  // A question anchored in another PDF must keep both its selection and
  // the main paper. A full PDF can be searched outside the visible area.
  await originClip.locator('.evidence-pdf').click()
  const sourceText = full
    .locator('.page[data-page="2"][data-ready=true] .textLayer span')
    .filter({ hasText: quote })
    .first()
  await sourceText.waitFor()
  await follow.uncheck()
  await sourceText.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.selection').getByRole('button', { name: 'Ask', exact: true }).click()
  assert.equal(await composer.locator('blockquote').innerText(), quote)
  await field.fill('How does synthetic document source retrieval relate to this and Table 1?')
  await field.press('Enter')
  const selectedJob = await pending('answer')
  const selected = selectedJob.input
  assert.equal(selected.selected, quote)
  const openSource = selected.documents.find((d) => d.searchable && d.title === title)
  assert.ok(openSource)
  assert.equal(selected.selectedFrom, openSource.id)
  assert.notEqual(selected.title, title)
  assert.ok(selected.evidence.some((e) => e.source === 'main' && e.label === 'Table 1'))
  assert.ok(
    selected.evidence.some(
      (e) => e.source === openSource.id && e.page === 1 && e.text.includes('source retrieval'),
    ),
  )
  const excerpt = selected.evidence.find((e) => e.source === openSource.id && e.text.includes(quote))
  assert.ok(excerpt)
  await finish(response('Selected source with the main paper.', [excerpt.id]))
  await status(cards.last(), 'complete')
  await cards.last().locator('.stack-remove').click()
  await full.locator('.stack-remove').click()
  assert.equal(await cards.count(), 1)

  // A late response must not steal the reader's place. Sending a new
  // question should reveal it again and a tall answer should open at its start.
  await page.setViewportSize({ width: 845, height: 540 })
  const rail = page.locator('.railcontent')
  const atEnd = () =>
    page.waitForFunction(() => {
      const el = document.querySelector('.railcontent')
      return el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 2
    })
  await field.fill('How did they count mistakes?')
  await field.press('Enter')
  const waiting = await pending('answer')
  await atEnd()
  await rail.hover()
  await page.mouse.wheel(0, -2200)
  await page.waitForFunction(() => document.querySelector('.railcontent').scrollTop < 2)
  const older = waiting.input.evidence.find((e) => e.source === 'main')
  await finish(response('Delayed reply. '.repeat(45), [older.id]))
  await status(cards.last(), 'complete')
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.ok(await rail.evaluate((el) => el.scrollTop < 2))
  await field.fill('Why would the outcome change?')
  await field.press('Enter')
  const next = await pending('answer')
  await atEnd()
  const latest = next.input.evidence.find((e) => e.source === 'main')
  await finish(response('Long answer. '.repeat(100), [latest.id]))
  await status(cards.last(), 'complete')
  await page.waitForFunction(() => {
    const el = document.querySelector('.railcontent')
    const box = el.lastElementChild.getBoundingClientRect()
    return box.height > el.clientHeight && Math.abs(box.top - el.getBoundingClientRect().top) < 2
  })
  assert.ok((await calls()).every(([kind]) => kind === 'read' || kind === 'answer'))
  await snap('ask-conversation')
  // If a slower earlier answer finishes later, it still belongs above the
  // newest question, which should stay visible as the old answer grows.
  await field.fill('Compare both figures.')
  await field.press('Enter')
  await pending('answer')
  await field.fill('Where is the table?')
  await field.press('Enter')
  await page.waitForFunction(() => window.fixture.queue.length === 2)
  await page.evaluate(() => {
    const later = window.fixture.queue.pop()
    const item = later.input.evidence.find((e) => e.source === 'main' && e.label === 'Table 1')
    later.resolve({
      summary: '',
      findings: [{ heading: '', answer: 'It is on page three.', evidence: [item.id] }],
      limitation: '',
    })
  })
  await status(cards.last(), 'complete')
  await atEnd()
  const slower = await pending('answer')
  await finish(response('Slower reply. '.repeat(50), [slower.input.evidence[0].id]))
  await status(cards.nth(-2), 'complete')
  await atEnd()
  assert.equal(await cards.last().locator('.stack-toggle').innerText(), 'Where is the table?')
  assert.equal(await cards.nth(-2).locator('.stack-toggle').innerText(), 'Compare both figures.')
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log(
    'Ask, automatic source retrieval, evidence and crop links, cancellation and local restoration passed',
  )
} catch (error) {
  await snap('ask-failed')
  console.error(
    await page.evaluate(() => ({
      calls: window.fixture?.calls,
      sidebar: document.querySelector('.rail')?.innerText.slice(0, 500),
    })),
  )
  throw error
} finally {
  await browser.close()
}
