import assert from 'node:assert/strict'
import { PDFDocument, PDFName } from 'pdf-lib'
import { contrastRatio, launch } from './browser.mjs'

// No network or ChatGPT account required. Include a document-specific term,
// a public method, a verified local definition and a cancelled slow request.
const doc = await PDFDocument.create()
doc.setTitle('Learning rates')
const sheet = doc.addPage([612, 792])
sheet.drawText('A short study of optimisation', { x: 64, y: 709, size: 21 })
sheet.drawText('In our private run we used linear learning rate warmup.', { x: 64, y: 663, size: 13 })
sheet.drawText('We also studied momentum and missing data.', { x: 64, y: 638, size: 13 })
sheet.drawText('A batch is a collection of examples.', { x: 64, y: 611, size: 13 })
sheet.drawText('The local code name was REDMARK.', { x: 64, y: 583, size: 13 })
sheet.drawText('We report the global norm and gradient clipping.', { x: 64, y: 557, size: 13 })
sheet.drawText('We used quadratic embeddings.', { x: 64, y: 527, size: 13 })
const next = doc.addPage([612, 792])
next.drawText('Detailed calculation', { x: 60, y: 720, size: 19 })
next.drawText('z = x * x + y * y', { x: 215, y: 560, size: 15 })
next.drawText('(9)', { x: 529, y: 560, size: 13 })
const destinations = doc.context.obj({})
destinations.set(
  PDFName.of('equation.9'),
  doc.context.obj([next.ref, PDFName.of('XYZ'), 529, 572, null]),
)
doc.catalog.set(PDFName.of('Dests'), destinations)
const { page, browser, errors, externalRequests, go, snap } = await launch()
const popup = page.locator('.selection')
const card = page.locator('.answer-view').first()
const text = 'Linear warmup raises the learning rate by the same amount at each step.'
const concept = 'linear learning rate warmup'
const link = 'https://d2l.ai/chapter_optimization/lr-scheduler.html'
const logs = () => page.evaluate(() => window.traces)
const complete = async () => page.locator('.selection[data-status="complete"]').waitFor()
const close = async () => {
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
}
async function select(term) {
  const el = page.locator('.mainview .textLayer span').filter({ hasText: term }).first()
  await el.evaluate((span, term) => {
    const a = span.textContent.indexOf(term)
    const sel = window.getSelection()
    const range = document.createRange()
    range.setStart(span.firstChild, a)
    range.setEnd(span.firstChild, a + term.length)
    sel.removeAllRanges()
    sel.addRange(range)
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, term)
  await popup.waitFor()
}
async function preference(title) {
  await page.locator('.titlebutton').click()
  return page.getByRole('menuitemcheckbox', { name: title })
}
try {
  await page.addInitScript(
    ({ bytes, text, link, concept }) => {
      const log = (window.traces = {
        reads: [],
        search: [],
        cancel: [],
        tasks: [],
        external: [],
        listeners: 0,
      })
      const listeners = new Set()
      const pending = new Map()
      const gap = { summary: '', findings: [], limitation: 'The text only mentions the term.' }
      window.paperPane = {
        initial: async () => 'paper',
        recent: async () => [],
        read: async (id) => {
          log.reads.push(id)
          if (id !== 'paper') throw Error('Unexpected PDF read')
          return { id, name: 'test.pdf', data: new Uint8Array(bytes) }
        },
        watch: async () => {},
        command: () => {},
        changed: () => {},
        onOpen: () => {},
        planResearch: async ({ definition, selected, allowWeb }) => {
          log.tasks.push(['plan', selected, !!allowWeb])
          const webConcept = selected === 'REDMARK' ? '' : selected === concept ? concept : selected
          return { query: 'PRIVATE local words', targets: [], webConcept: definition ? webConcept : '' }
        },
        onLookupProgress: (fn) => {
          listeners.add(fn)
          log.listeners = listeners.size
          return () => {
            listeners.delete(fn)
            log.listeners = listeners.size
          }
        },
        searchConcept: async (term, token) => {
          log.search.push(term)
          for (const notify of listeners) {
            notify({ token, message: 'Reading a public source…' })
            notify({ token: 'another', message: 'Stale unrelated request' })
          }
          if (term === 'momentum') return new Promise((resolve) => pending.set(token, resolve))
          if (term === 'missing data') return []
          if (term === 'global norm') throw Error('Connection failed')
          return [{ host: 'd2l.ai', title: 'Learning rate schedules', url: link, text }]
        },
        cancelLookup: async (token) => {
          log.cancel.push(token)
          pending.get(token)?.([])
          pending.delete(token)
        },
        cancelResearch: async () => {},
        external: async (u) => log.external.push(u),
        answerResearch: async ({ selected, explain, documents, evidence, sidebar, visuals }) => {
          const web = documents?.find((d) => d.web)
          const hit = web && evidence.find((e) => e.source === web.id && e.page === 0 && e.text === text)
          log.tasks.push(['answer', selected, !!hit, sidebar?.length ?? 0])
          const answer = (s, ids) => ({
            summary: '',
            findings: [{ heading: '', answer: s, evidence: ids }],
            limitation: '',
          })
          if (!explain && hit) return answer('The same increase applies at each step.', [hit.id])
          if (selected === 'quadratic') {
            const eq = evidence.find((e) => e.label === 'Equation 9' && e.page === 2)
            if (eq && visuals.some((v) => v.id === eq.id && v.data))
              return answer('The embedding uses the squared distance.', [eq.id, evidence[0].id])
            return { ...gap, limitation: 'Equation (9) is needed to check the formula.' }
          }
          if (selected === 'batch') return answer('A collection of examples.', [evidence[0].id])
          // A caveat about an absent detail must not discard the explanation.
          if (hit)
            return answer(text + ' The paper does not specify its duration.', [hit.id, evidence[0].id])
          return gap
        },
      }
    },
    { bytes: Array.from(await doc.save()), text, link, concept },
  )
  await go()
  await select('quadratic')
  await complete()
  assert.match(await popup.innerText(), /squared distance/)
  assert.match(await popup.locator('.selection-source').first().innerText(), /Equation 9/)
  assert.match(await popup.locator('.selection-source').last().innerText(), /p\. 1/)
  assert.deepEqual((await logs()).search, [])
  await close()
  await select('batch')
  await complete()
  assert.match(await popup.innerText(), /collection of examples/)
  assert.deepEqual((await logs()).search, [])
  await close()
  await select('REDMARK')
  await complete()
  assert.deepEqual((await logs()).search, [])
  await close()
  const draft = popup.getByRole('textbox', { name: 'Public search' })
  const approve = async (value) => {
    await draft.waitFor()
    assert.equal(await draft.inputValue(), value)
    await popup.getByRole('button', { name: 'Search publicly' }).click()
  }
  await select('momentum')
  await popup.getByRole('button', { name: 'Keep private' }).click()
  await complete()
  assert.deepEqual((await logs()).search, [])
  await close()
  await select('momentum')
  await approve('momentum')
  await popup.getByText('Reading a public source…').waitFor()
  assert.doesNotMatch(await popup.innerText(), /Stale/)
  await close()
  await page.waitForFunction(() => window.traces.cancel.length === 1 && window.traces.listeners === 0)
  await select('missing data')
  await approve('missing data')
  await complete()
  assert.match(await popup.innerText(), /couldn’t verify.*web/)
  assert.equal(await popup.locator('.web-link').count(), 0)
  await close()
  await select('global norm')
  await approve('global norm')
  await complete()
  assert.match(await popup.innerText(), /web search failed/)
  await close()
  await select(concept)
  await draft.waitFor()
  assert.equal(await draft.inputValue(), concept)
  const submit = popup.getByRole('button', { name: 'Search publicly' })
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.mouse.move(0, 0)
    for (const hover of [false, true]) {
      if (hover) await submit.hover()
      const [text, fill] = await submit.evaluate((button) => {
        const style = getComputedStyle(button)
        return [style.color, style.backgroundColor].map((rgb) => rgb.match(/\d+/g).map(Number))
      })
      assert.ok(contrastRatio(text, fill) >= 4.5, 'Public search button in ' + colorScheme)
      if (!hover) await snap(colorScheme === 'light' ? 'public-review' : 'public-review-dark')
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await draft.fill('approved term')
  await approve('approved term')
  await complete()
  await popup.getByText(text + ' The paper does not specify its duration.', { exact: true }).waitFor()
  assert.deepEqual((await logs()).search, ['momentum', 'missing data', 'global norm', 'approved term'])
  assert.equal((await logs()).listeners, 0)
  assert.match(await popup.locator('.web-link').innerText(), /d2l\.ai/)
  assert.match(await popup.locator('.selection-source:not(.web-link)').innerText(), /p\. 1/)
  await snap('definition-web')
  await popup.locator('.web-link').click()
  await page.getByText('Open external link?').waitFor()
  assert.equal(await page.locator('.url').textContent(), link)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.deepEqual((await logs()).external, [])
  if (!(await popup.isVisible())) await select(concept)
  await complete()
  await popup.getByRole('button', { name: 'Pin explanation' }).click()
  await card.locator('.web-link').waitFor()
  assert.doesNotMatch(await card.locator('.web-link').innerText(), /p\. 1|Reopen/)
  assert.equal((await logs()).search.length, 4)
  await select(concept)
  await complete()
  assert.equal((await logs()).search.length, 4)
  await close()
  const option = await preference('Search the web if needed')
  assert.equal(await option.getAttribute('aria-checked'), 'true')
  await option.click()
  await select(concept)
  await complete()
  assert.equal(await popup.locator('.web-link').count(), 0)
  assert.equal((await logs()).search.length, 4)
  await close()
  await page.reload()
  await card.locator('.web-link').waitFor()
  assert.deepEqual((await logs()).reads, ['paper'])
  await card.locator('.web-link').click()
  assert.equal(await page.locator('.url').textContent(), link)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  const field = page.getByRole('textbox', { name: 'Question' })
  await field.fill('Is the increase the same at every step?')
  await field.press('Enter')
  await page.getByText('The same increase applies at each step.', { exact: true }).waitFor()
  assert.equal(await page.locator('.answer-view .web-link').count(), 2)
  assert.deepEqual((await logs()).search, [])
  const saved = await preference('Search the web if needed')
  assert.equal(await saved.getAttribute('aria-checked'), 'false')
  await saved.click()
  await (await preference('Look up terms in other papers')).click()
  const disabled = await preference('Search the web if needed')
  assert.equal(await disabled.isDisabled(), true)
  await page.keyboard.press('Escape')
  await select('gradient clipping')
  await complete()
  assert.deepEqual((await logs()).search, [])
  assert.deepEqual((await logs()).external, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log('Web fallback, cancellation, opt-out, pin, confirmation, reload and follow-up passed')
} catch (e) {
  console.error(JSON.stringify(await logs()).slice(-600))
  await snap('definition-web-failed')
  throw e
} finally {
  await browser.close()
}
