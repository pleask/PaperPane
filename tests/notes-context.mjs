import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { launch } from './browser.mjs'

const { page, browser, go, snap, open, errors, externalRequests } = await launch(1320, 890)
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const book = page.locator('.notebook')
const nav = () => page.keyboard.press('Control+Shift+n')
const area = page.locator('.note-entry')
const current = page.locator('.note-editor')
const count = (n) =>
  page.waitForFunction((n) => document.querySelectorAll('.note-result').length === n, n)
const main = page.locator('.mainview')
const text = 'Compare the new method with the original. #baseline'
const saved = () =>
  current
    .getByText(process.platform === 'darwin' ? 'Saved on this Mac' : 'Saved on this computer')
    .waitFor()
const sample = await readFile('public/guide.pdf')
async function other(title) {
  const doc = await PDFDocument.load(sample)
  doc.setTitle(title)
  return { name: title + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }
}
try {
  await page.emulateMedia({ colorScheme: 'dark' })
  await go()
  const cited = await other('Comparison study')
  await page.keyboard.press('Control+Shift+o')
  await open(cited)
  const side = page.locator('.sideview').first()
  // The first dark render may replace the text layer when the figure
  // boundaries are ready. Select the passage on the indexed page.
  const el = side
    .locator('[data-page="1"][data-index="2"] .textLayer span')
    .filter({ hasText: '90%' })
    .first()
  const position = await main.evaluate((el) => el.scrollTop)
  await el.evaluate((el) => {
    el.scrollIntoView({ block: 'nearest' })
    const i = el.textContent.indexOf('90%')
    const r = document.createRange()
    r.setStart(el.firstChild, i)
    r.setEnd(el.firstChild, i + 3)
    const s = window.getSelection()
    s.removeAllRanges()
    s.addRange(r)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await btn('Note').click()
  await area.fill(text)
  await saved()
  await area.selectText()
  await area.press('Control+b')
  assert.equal(await area.inputValue(), '**' + text + '**')
  await area.press('Control+b')
  assert.equal(await area.inputValue(), text)
  await area.press('Control+End')
  await area.press('Shift+Enter')
  await btn('Checklist').click()
  await area.pressSequentially('Verify sample')
  await area.press('Enter')
  assert.ok((await area.inputValue()).endsWith('Verify sample\n- [ ] '))
  await area.press('Enter')
  const tail = '  ' + '.'.repeat(2000) + ' <img src="https://example.invalid/never.png">'
  await area.press('Control+End')
  await page.keyboard.insertText(tail)
  await saved()
  const complete = await area.inputValue()
  assert.equal(await current.locator('.note-source').innerText(), 'Comparison study · p. 1')
  await current.locator('.note-source').click()
  await page
    .locator('.stack-item[data-kind="passage"] .passage-frame canvas[data-dark=true]')
    .first()
    .waitFor()
  assert.ok(await area.isVisible())
  assert.equal(await main.evaluate((el) => el.scrollTop), position)
  await snap('linked-note')
  await btn('Done').click()
  await nav()
  await count(1)
  await book.getByRole('checkbox').click()
  await book.locator('.note-open').click()
  assert.equal(await area.inputValue(), complete.replace('[ ]', '[x]'))
  await btn('Preview').click()
  assert.equal(await current.locator('img').count(), 0)
  await btn('Done').click()
  await btn('Close notes').click()
  await page.keyboard.press('Control+o')
  await open(cited)
  await page.waitForFunction(() => document.title.startsWith('Comparison study'))
  await main.locator('.note-pin').first().waitFor()
  await nav()
  await count(1)
  await btn('Close notes').click()
  await open(await other('Independent paper'))
  await page.waitForFunction(() => document.title.startsWith('Independent paper'))
  await nav()
  await book.getByText('Notes for this paper').waitFor()
  await book.locator('select[aria-label="Which papers"]').selectOption('all')
  await count(1)
  await btn('Move to trash').click()
  await btn('Trash').click()
  await count(1)
  await btn('Delete permanently').click()
  await btn('Cancel').click()
  await count(1)
  await btn('Delete permanently').click()
  await btn('Delete').click()
  await count(0)
  await btn('Close notes').click()
  await page.keyboard.press('Control+n')
  await area.waitFor()
  // Simulate a temporary storage failure. The reader must keep the complete
  // text and show a retry affordance, never mark the note as saved.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name !== 'notes') return put.apply(this, args)
      IDBObjectStore.prototype.put = put
      throw new DOMException('Simulated full disk', 'QuotaExceededError')
    }
  })
  await area.fill('Do not lose these edits.')
  await current.getByText('Save failed').waitFor()
  assert.equal(await area.inputValue(), 'Do not lose these edits.')
  await btn('Retry').click()
  await saved()
  await btn('Done').click()
  await nav()
  await count(1)
  assert.match(await book.innerText(), /Do not lose these edits/)
  await page.reload()
  await page.locator('.mainview .page[data-ready=true]').first().waitFor()
  await nav()
  await book.locator('select[aria-label="Which papers"]').selectOption('all')
  await count(1)
  assert.match(await book.innerText(), /Do not lose these edits/)
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Linked notes on a second PDF, printed sources, keyboard editing, long checklists, library scope, confirmed deletion and a failed-save recovery passed.',
  )
} catch (e) {
  await snap('fail-linked-note')
  throw e
} finally {
  await browser.close()
}
