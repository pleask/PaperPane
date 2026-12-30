import assert from 'node:assert/strict'
import { launch } from './browser.mjs'
const { page, browser, go, snap, errors, externalRequests } = await launch(1410, 905)
const main = page.locator('.mainview')
const popup = page.locator('.selection')
const entry = page.getByRole('textbox', { name: 'Note text' })
const book = page.locator('.notebook')
const notes = page.locator('.note-result')
const editor = page.locator('.note-editor')
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const done = () => button('Done').click()
const list = () => page.keyboard.press('Control+Shift+n')
const saved = () =>
  editor
    .getByText(process.platform === 'darwin' ? 'Saved on this Mac' : 'Saved on this computer')
    .waitFor()
const count = async (n) =>
  await page.waitForFunction((n) => document.querySelectorAll('.note-result').length === n, n)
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
const text =
  '## Why the error rate halves\nBoth methods answer 200 questions. Mistakes fall from 40 to 20. #metrics\n\n- [ ] Check the denominators'
try {
  await page.addInitScript(() => {
    window.paperPane = {
      initial: async () => 'guide',
      recent: async () => [],
      watch: async () => {},
      command: () => {},
      changed: () => {},
      onOpen: () => {},
      account: { state: async () => ({ status: 'signedOut' }), onChange: () => {} },
      exportNotes: async (title, data) => {
        window.exported = [title, data]
        return true
      },
    }
  })
  await go()
  await main.locator('.page[data-index="2"]').first().waitFor()
  await main.locator('[data-target="figure.1"]').first().click()
  await page.locator('.clip-image canvas').first().waitFor()
  const scroll = () => main.evaluate((el) => el.scrollTop)
  const before = await scroll()
  await mark('80%')
  await popup.getByRole('button', { name: 'Note', exact: true }).click()
  await entry.fill(text)
  await button('Lilac').click()
  await saved()
  assert.equal(await editor.locator('.note-quote').innerText(), '80%')
  assert.equal(await page.locator('.mainview .note-ink').count(), 1)
  assert.ok(await page.locator('.clip-image').first().isVisible())
  assert.equal(await scroll(), before)
  await snap('notes-writing')
  await button('Preview').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await main.locator('[data-page="1"] canvas[data-dark="true"]').waitFor()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(125)
  await snap('reading-at-night')
  await page.emulateMedia({ colorScheme: 'light' })
  await main.locator('[data-page="1"] canvas:not([data-dark])').waitFor()
  await editor.getByRole('checkbox').check()
  await button('Edit').click()
  assert.equal(await entry.inputValue(), text.replace('[ ]', '[x]'))
  await entry.press('End')
  await button('Pin note').click()
  await saved()
  await done()
  await main.locator('.note-pin').first().click()
  assert.ok((await entry.inputValue()).includes('#metrics'))
  await done()
  await page.getByRole('button', { name: 'Add note to Figure 1', exact: true }).click()
  await entry.fill('Use this plot in the seminar. #figures\n- [ ] Ask about the error bars')
  await button('Sage').click()
  await saved()
  await done()
  await mark('90%')
  await button('Highlight in Notes').click()
  await page.waitForFunction(() => document.querySelectorAll('.mainview .note-ink').length === 2)
  await mark('90%')
  await page.keyboard.press('Control+Shift+h')
  await page.getByText('This passage is already highlighted.').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.mainview .note-ink').length === 2)
  await list()
  await count(3)
  await snap('notes-list')
  await book.getByRole('button', { name: 'To do', exact: true }).click()
  await count(1)
  assert.match(await notes.innerText(), /seminar/)
  await notes.getByRole('checkbox').click()
  await count(0)
  await button('All').click()
  await button('#metrics').click()
  await count(1)
  await button('Export visible notes as Markdown').click()
  let exported = await page.evaluate(() => window.exported[1])
  assert.match(exported, /> 80%/)
  assert.match(exported, /\[x\] Check the denominators/)
  assert.doesNotMatch(exported, /seminar/)
  await button('Move to trash').click()
  await count(0)
  await button('Trash').click()
  await count(1)
  await button('Restore note').click()
  await count(0)
  await button('All').click()
  await count(1)
  await button('Clear notes search').click()
  await count(3)
  await button('Close notes').click()
  await page.reload()
  await main.locator('.note-pin').first().waitFor()
  await list()
  await count(3)
  await book.locator('input[type=text],input[aria-label="Search notes"]').first().fill('denominators')
  await count(1)
  await notes.locator('.note-open').click()
  await entry.waitFor()
  assert.match(await entry.inputValue(), /halves/)
  await done()
  await count(1)
  assert.equal(await book.getByLabel('Search notes').inputValue(), 'denominators')
  await button('Close notes').click()
  await page.setViewportSize({ width: 850, height: 598 })
  await page.keyboard.press('Control+n')
  await entry.fill('Read section 2. #reading')
  await saved()
  await snap('notes-narrow')
  assert.ok((await entry.boundingBox()).height > 50)
  assert.equal(await editor.evaluate((el) => el.scrollWidth > el.clientWidth + 1), false)
  await entry.press('Control+Enter')
  await list()
  await count(4)
  assert.equal(await book.evaluate((el) => el.scrollWidth > el.clientWidth + 1), false)
  await snap('notes-narrow-list')
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Local notes, highlights, tasks, tags, quotes, figure notes, export, trash, persistence and compact layout passed',
  )
} catch (e) {
  console.log(e)
  await snap('notes-fail')
  process.exitCode = 1
} finally {
  await browser.close()
}
