import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { launch } from './browser.mjs'

// Fictional byline and profile. The only outbound lookup should contain
// the selected name and a short field, never the paper or its private text.
const doc = await PDFDocument.create()
doc.setTitle('Timing radio pulses')
const sheet = doc.addPage([612, 792])
sheet.drawText('Timing radio pulses', { x: 62, y: 725, size: 23 })
sheet.drawText('Mira Selby, Leon Silva, Alex Chen and Rosa Bell', { x: 62, y: 690, size: 14 })
sheet.drawText('Institute for Radio Astronomy', { x: 62, y: 668, size: 12 })
sheet.drawText('Our private observing campaign used the code name VIOLET.', { x: 62, y: 625, size: 12 })

const name = 'Mira Selby'
const field = 'radio astronomy'
const profile = {
  title: 'Mira Selby | Institute for Radio Astronomy',
  url: 'https://institute.example.edu/people/mira-selby',
  host: 'institute.example.edu',
  text: 'Mira Selby studies pulsar timing at the Institute for Radio Astronomy.',
}
const answer = 'Mira Selby studies the timing of radio pulses from pulsars.'
const { page, browser, errors, externalRequests, go, snap } = await launch()
const popup = page.locator('.selection')
const card = page.locator('.answer-view').first()
const trace = () => page.evaluate(() => window.trace)
const complete = () => page.locator('.selection[data-status="complete"]').waitFor()
async function select(term) {
  const row = page.locator('.mainview .textLayer span').filter({ hasText: term }).first()
  await row.evaluate((span, term) => {
    const start = span.textContent.indexOf(term)
    const range = document.createRange()
    range.setStart(span.firstChild, start)
    range.setEnd(span.firstChild, start + term.length)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, term)
  await popup.waitFor()
}
async function close() {
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
}
async function toggle(label) {
  await page.locator('.titlebutton').click()
  await page.getByRole('menuitemcheckbox', { name: label }).click()
}
try {
  await page.addInitScript(
    ({ bytes, name, field, profile, answer }) => {
      const log = (window.trace = { lookups: [], cancelled: [], calls: [], concepts: [], external: [] })
      const result = (text, evidence) => ({
        summary: '',
        findings: [{ heading: '', answer: text, evidence }],
        limitation: '',
      })
      window.paperPane = {
        initial: async () => 'test',
        recent: async () => [],
        read: async (id) => ({ id, name: 'study.pdf', data: new Uint8Array(bytes) }),
        watch: async () => {},
        command: () => {},
        changed: () => {},
        onOpen: () => {},
        external: async (url) => log.external.push(url),
        cancelResearch: async () => {},
        cancelLookup: async (token) => log.cancelled.push(token),
        planResearch: async () => ({ query: '', targets: [], webConcept: '' }),
        searchConcept: async (term) => {
          log.concepts.push(term)
          return []
        },
        searchAuthor: async (author, token) => {
          log.lookups.push({ author, token })
          if (author.name === 'Leon Silva')
            return new Promise((resolve) => {
              window.deliverLate = () =>
                resolve([{ ...profile, text: 'A stale profile for Leon Silva.' }])
            })
          if (author.name === 'Alex Chen') return []
          if (author.name === 'Rosa Bell') throw Error('Profile service offline')
          return [profile]
        },
        answerResearch: async ({ selected, allowAuthor, author, documents, evidence }) => {
          const local = evidence.find((e) => e.source === 'main' && e.text.includes(selected))
          const web = documents?.find((d) => d.web)
          const hit =
            web && evidence.find((e) => e.source === web.id && e.page === 0 && e.text === profile.text)
          log.calls.push({ selected, allowAuthor: !!allowAuthor, author, local: !!local, hit: !!hit })
          if (author && author.name === name && local && hit) return result(answer, [hit.id, local.id])
          if (!allowAuthor) return result(selected + ' appears in the byline.', [local.id])
          return { summary: '', findings: [], limitation: '', author: { name: selected, field } }
        },
      }
    },
    { bytes: Array.from(await doc.save()), name, field, profile, answer },
  )
  await go()
  const approve = async (value) => {
    const draft = popup.getByRole('textbox', { name: 'Public search' })
    await draft.waitFor()
    assert.equal(await draft.inputValue(), value)
    await popup.getByRole('button', { name: 'Search publicly' }).click()
  }
  await select('Leon Silva')
  await approve('Leon Silva')
  await page.waitForFunction(() => !!window.deliverLate)
  const slow = (await trace()).lookups[0]
  assert.deepEqual(slow.author, { name: 'Leon Silva', field: '' })
  assert.ok(slow.token)
  // Replace the selection directly, then let the cancelled response arrive.
  await select(name)
  await approve(name)
  await complete()
  await page.evaluate(async () => {
    window.deliverLate()
    await new Promise(requestAnimationFrame)
  })
  const first = await trace()
  assert.deepEqual(first.cancelled, [slow.token])
  assert.equal(first.lookups.length, 2)
  assert.notEqual(first.lookups[1].token, slow.token)
  assert.deepEqual(first.lookups[1].author, { name, field: '' })
  assert.deepEqual(
    first.calls.map((c) => c.selected),
    ['Leon Silva', name, name],
  )
  assert.ok(first.calls[1].allowAuthor && first.calls[1].local)
  assert.deepEqual(first.calls[2].author, { name, field: '' })
  assert.ok(first.calls[2].hit)
  await popup.getByText(answer, { exact: true }).waitFor()
  assert.match(await popup.locator('.web-link').innerText(), /institute\.example\.edu/)
  assert.match(await popup.locator('.selection-source:not(.web-link)').innerText(), /p\. 1/)
  await popup.getByRole('button', { name: 'Pin explanation' }).click()
  await popup.waitFor({ state: 'hidden' })
  await card.getByText(answer, { exact: true }).waitFor()
  await card.locator('.web-link').click()
  await page.getByText('Open external link?').waitFor()
  assert.equal(await page.locator('.url').textContent(), profile.url)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.deepEqual((await trace()).external, [])

  for (const [person, reason] of [
    ['Alex Chen', /couldn’t verify.*author/i],
    ['Rosa Bell', /author search failed/i],
  ]) {
    await select(person)
    await approve(person)
    await complete()
    assert.match(await popup.innerText(), reason)
    assert.equal(await popup.locator('.web-link').count(), 0)
    await close()
  }
  assert.equal((await trace()).lookups.length, 4)
  // The same selection must not reuse a web-enabled cache entry after either opt-out.
  const webOption = 'Search the web if needed'
  await toggle(webOption)
  for (const follow of [true, false]) {
    if (!follow) {
      await toggle(webOption)
      await toggle('Look up terms in other papers')
    }
    await select(name)
    await complete()
    assert.match(await popup.innerText(), /appears in the byline/)
    assert.equal((await trace()).calls.at(-1).allowAuthor, false)
    assert.equal(await popup.locator('.web-link').count(), 0)
    await close()
  }
  const final = await trace()
  assert.equal(final.lookups.length, 4)
  assert.deepEqual(final.concepts, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log('Author profiles, pinning, cancellation, ambiguous results and opt-outs passed')
} catch (e) {
  console.error(await trace())
  await snap('author-ui-failed')
  throw e
} finally {
  await browser.close()
}
