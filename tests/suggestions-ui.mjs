import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { launch } from './browser.mjs'

const { browser, page, go, ready, errors, externalRequests, snap, btn, open } = await launch(1280, 890)
const main = page.locator('.mainview')
const saved = page.locator('.railcontent .stack-item')
const panel = page.getByRole('region', { name: 'Reading suggestions' })
const toggle = panel.getByRole('switch')
const suggested = (kind) => panel.locator('[data-kind="' + kind + '"]')
const cards = panel.locator('.stack-item')
const position = () => main.evaluate((el) => el.scrollTop)
const scrollToPage = async (n) => {
  const field = page.locator('#page-input')
  await field.click()
  await field.fill(String(n))
  await field.press('Enter')
  await main.locator('.page[data-page="' + n + '"][data-ready=true]').waitFor()
}
const storedItems = () =>
  page.evaluate(() => JSON.parse(localStorage.getItem('paperpane.v2:guide') || '{}').items ?? [])
const headlines = () => cards.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')))
const menu = page.getByRole('menuitemcheckbox', { name: 'Suggest references as I read' })
const first = ['Suggested Figure 1', 'Suggested Table 1', 'Suggested Appendix A']

async function unlinkedPaper() {
  const doc = await PDFDocument.create()
  doc.setTitle('Unlinked comparisons')
  const p = doc.addPage([600, 800])
  p.drawText('We compare Figs. 1a and 2, Table S1 and Eq. (3).', { x: 42, y: 680, size: 15 })
  const next = doc.addPage([600, 800])
  for (const [i, text] of [
    'Figure 1. Treatment',
    'Fig. 2: Control',
    'Table S1. Results',
    'x = 2t     (3)',
  ].entries()) {
    const y = 629 - i * 165
    next.drawText(text, { x: 45, y, size: 14 })
    if (i < 2) next.drawRectangle({ x: 55, y: y + 20, width: 110 + i * 65, height: 45 })
    if (i === 2) next.drawText('Treatment           Control', { x: 45, y: y - 30, size: 12 })
  }
  return { name: 'unlinked.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }
}

async function longTable() {
  const doc = await PDFDocument.create()
  doc.setTitle('Tables across pages')
  doc.addPage([600, 800]).drawText('Read Table 2 for the complete list.', { x: 60, y: 650, size: 16 })
  for (let n = 0; n < 3; n++) {
    const sheet = doc.addPage([600, 800])
    const y = n ? 710 : 300
    if (!n) sheet.drawText('Table 2: Sample data.', { x: 60, y: y + 22, size: 12 })
    sheet.drawLine({ start: { x: 50, y: y + 14 }, end: { x: 525, y: y + 14 }, thickness: 1 })
    sheet.drawText('Condition', { x: 60, y, size: 12 })
    sheet.drawText('Improvement', { x: 322, y, size: 12 })
    for (let j = y - 17; j >= 48; j -= 17) {
      sheet.drawText('Row ' + (n * 100 + j), { x: 60, y: j, size: 12 })
      sheet.drawText('10.123', { x: 322, y: j, size: 12 })
    }
  }
  return { name: 'long-table.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }
}

try {
  // Mock only native services. No user login, preferences, files or requests.
  await page.addInitScript(() => {
    window.calls = []
    const blocked = async () => {
      window.calls.push('unexpected lookup')
      throw Error('Must stay offline')
    }
    window.paperPane = {
      initial: async () => 'guide',
      recent: async () => [],
      dropped: async (file) => ({
        id: file.name,
        name: file.name,
        data: new Uint8Array(await file.arrayBuffer()),
      }),
      watch: async () => {},
      command: () => {},
      changed: () => {},
      onOpen: () => {},
      planResearch: blocked,
      answerResearch: blocked,
      findPaper: blocked,
      publication: blocked,
      searchConcept: blocked,
      lookupTitle: blocked,
      external: blocked,
    }
  })
  await go()
  await main.locator('.page[data-index="2"]').first().waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal(await cards.count(), 0)
  const origin = await position()
  await toggle.click()
  await suggested('figure').locator('canvas').waitFor()
  await suggested('table').locator('canvas').waitFor()
  assert.deepEqual(await headlines(), first)
  assert.equal(
    await suggested('appendix').locator('.stack-toggle').getAttribute('aria-expanded'),
    'false',
  )
  assert.equal(await position(), origin)
  assert.equal(await saved.count(), 0)
  assert.deepEqual(await storedItems(), [])
  await snap('suggestions-guide')
  await suggested('appendix').locator('.stack-toggle').click()
  await suggested('appendix').locator('.section-view .page[data-ready=true]').first().waitFor()
  assert.equal(await saved.count(), 0)
  await suggested('appendix').locator('.stack-toggle').click()
  // Reading the preview with a pointer, keyboard, or enlarged view should
  // defer updates, then catch up without another scroll.
  for (const mode of ['hover', 'keyboard', 'enlarge']) {
    if (mode === 'hover') await suggested('figure').hover()
    if (mode === 'keyboard') {
      await toggle.focus()
      await page.keyboard.press('Tab')
      await suggested('figure').locator(':focus-visible').first().waitFor()
    }
    if (mode === 'enlarge') {
      await panel.getByRole('button', { name: 'Enlarge Figure 1' }).click()
      await panel.locator('dialog[open]').waitFor()
    }
    await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await page.waitForTimeout(620)
    assert.deepEqual(await headlines(), first, mode)
    if (mode === 'enlarge') {
      assert.equal(await panel.locator('dialog[open]').count(), 1)
      await page.keyboard.press('Escape')
    }
    await main.hover()
    await toggle.focus()
    await suggested('equation').locator('canvas').waitFor()
    assert.equal(await suggested('appendix').count(), 0)
    await scrollToPage(1)
    await suggested('figure').locator('canvas').waitFor()
  }
  await btn('Dismiss Appendix A').click()
  await btn('Keep Figure 1 in sidebar').click()
  await saved.locator('canvas').waitFor()
  assert.equal(await position(), origin)
  assert.deepEqual(await headlines(), ['Suggested Table 1'])
  assert.equal(await saved.first().getAttribute('data-kind'), 'figure')
  assert.equal(await suggested('table').locator('.stack-toggle').getAttribute('aria-expanded'), 'false')
  await suggested('table').locator('.stack-toggle').click()
  await suggested('table').locator('canvas').waitFor()
  await snap('suggestions-kept')
  await scrollToPage(4)
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await suggested('equation').waitFor()
  await scrollToPage(1)
  await panel.getByText('Mentioned on p. 1').waitFor()
  assert.deepEqual(await headlines(), ['Suggested Table 1'])
  await main.locator('[data-target="table.1"]').first().click()
  await saved.nth(1).waitFor()
  assert.equal(await cards.count(), 0)
  await btn('Remove Table 1').click()
  assert.equal(await cards.count(), 0, 'Removing a saved card must not immediately suggest it again')
  await page.locator('.titlebutton').click()
  assert.equal(await menu.getAttribute('aria-checked'), 'true')
  await menu.click()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await btn('Hide side pane').click()
  assert.equal(await panel.count(), 0)
  await page.locator('.titlebutton').click()
  await menu.click()
  await suggested('table').waitFor()
  await page.keyboard.press('Control+Shift+n')
  await page.locator('.notebook').waitFor()
  assert.equal(await panel.count(), 0)
  await page.keyboard.press('Escape')
  await suggested('table').waitFor()
  await page.reload()
  await ready()
  await suggested('table').waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.deepEqual(
    (await storedItems()).map((c) => c.to.kind),
    ['figure'],
  )
  assert.deepEqual(await headlines(), ['Suggested Table 1', 'Suggested Appendix A'])
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 840, height: 610 })
  await scrollToPage(3)
  await suggested('section').waitFor()
  assert.equal(
    await suggested('section').locator('.stack-toggle').getAttribute('aria-expanded'),
    'false',
  )
  await scrollToPage(4)
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await suggested('equation').waitFor()
  await snap('suggestions-compact')
  assert.ok(
    await panel.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth && el.offsetHeight <= el.parentElement.clientHeight * 0.41,
    ),
  )
  await scrollToPage(1)
  await toggle.click()
  await page.waitForTimeout(600)
  assert.equal(await cards.count(), 0)
  assert.equal(await saved.count(), 1)
  await page.setViewportSize({ width: 1280, height: 890 })
  await open(await unlinkedPaper())
  const other = page.getByRole('tab', { name: 'Unlinked comparisons' })
  await other.waitFor()
  await ready()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  await suggested('figure').first().locator('canvas').waitFor()
  assert.deepEqual(await headlines(), ['Suggested Figure 1', 'Suggested Figure 2', 'Suggested Table S1'])
  assert.equal(await saved.count(), 0)
  assert.equal(await cards.nth(2).locator('.stack-toggle').getAttribute('aria-expanded'), 'false')
  await btn('Dismiss Figure 1').click()
  await suggested('equation').waitFor()
  assert.deepEqual(await headlines(), [
    'Suggested Figure 2',
    'Suggested Table S1',
    'Suggested Equation (3)',
  ])
  await btn('Keep Figure 2 in sidebar').click()
  await saved.locator('canvas').waitFor()
  await page.getByRole('tab', { name: 'Reading a paper out of order' }).click()
  await suggested('table').waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.match(await saved.innerText(), /Figure 1/)
  await other.click()
  await suggested('table').waitFor()
  assert.deepEqual(await headlines(), ['Suggested Table S1', 'Suggested Equation (3)'])
  assert.match(await saved.innerText(), /Figure 2/)
  await toggle.click()
  await page.getByRole('tab', { name: 'Reading a paper out of order' }).click()
  await panel.locator('[aria-checked=false]').waitFor()
  assert.equal(await cards.count(), 0)
  await open(await longTable())
  await page.getByRole('tab', { name: 'Tables across pages' }).waitFor()
  await ready()
  await toggle.click()
  await suggested('table').locator('canvas').waitFor()
  await page.waitForTimeout(350)
  assert.equal(await suggested('table').locator('canvas').count(), 1)
  await btn('Keep Table 2 in sidebar').click()
  await saved.locator('canvas').nth(2).waitFor()
  assert.equal(await saved.locator('canvas').count(), 3)
  const rail = page.locator('.railcontent')
  const offset = await rail.evaluate((el) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 3
    return el.scrollTop
  })
  assert.ok(offset > 0)
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await page.waitForTimeout(650)
  assert.equal(await rail.evaluate((el) => el.scrollTop), offset)
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Offline viewport suggestions, previews, Keep, Dismiss, scroll protection and preferences passed.',
  )
} catch (error) {
  await snap('suggestions-failed')
  throw error
} finally {
  await browser.close()
}
