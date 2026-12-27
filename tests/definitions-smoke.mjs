import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
// Optional, live timing test using only the bundled synthetic PDF and a temporary user profile.
const instance = await electron.launch({ args: ['.', '--hidden-test', '--test-warmup'], timeout: 17000 })
const page = await instance.firstWindow()
page.setDefaultTimeout(26000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
try {
  await page.waitForSelector('.mainview .page[data-index="2"]')
  assert.equal(
    await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.isVisible()),
    ),
    false,
  )
  assert.match(await page.title(), /Reading a paper out of order/)
  const times = []
  await page.waitForTimeout(1700)
  for (const [i, word] of ['80%', 'new method', 'error rate', '90%', '80%'].entries()) {
    const span = page
      .locator('.mainview [data-page="1"] .textLayer span')
      .filter({ hasText: word })
      .first()
    await span.evaluate((el, text) => {
      const loc = el.textContent.indexOf(text)
      const range = document.createRange()
      range.setStart(el.firstChild, loc)
      range.setEnd(el.firstChild, loc + text.length)
      const selection = window.getSelection()
      selection.removeAllRanges()
      const timing = (window.timing = { n: 0 })
      const t = performance.now()
      const observer = new MutationObserver(() => {
        const p = document.querySelector('.selection .explanation-preview p')
        if (p && !timing.done) {
          timing.first ??= Math.round(performance.now() - t)
          timing.n++
        }
        if (document.querySelector('.selection[data-status=complete], .selection[data-status=failed]')) {
          timing.done = Math.round(performance.now() - t)
          observer.disconnect()
        }
      })
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-status'],
      })
      selection.addRange(range)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    }, word)
    await page.waitForFunction(() => window.timing.done)
    const timing = await page.evaluate(() => window.timing)
    const text = await page.locator('.selection').innerText()
    console.log(word, timing, text.slice(-390).replaceAll('\n', ' '))
    assert.equal(await page.locator('.selection').getAttribute('data-status'), 'complete')
    const content = await page.locator('.selection-content').innerText()
    assert.ok(content.length > 21)
    if (word === '80%') assert.match(content, /160|old method/)
    if (word === '90%') assert.match(content, /180|new method/)
    if (word === 'error rate') assert.match(content, /incorrect|mistake|wrong|error|missed/i)
    await page.waitForTimeout(140)
    if (i === 0 || i === 2) await page.screenshot({ path: 'work/live-def-' + i + '.png' })
    times.push(timing)
    await page.keyboard.press('Escape')
    await page.locator('.selection').waitFor({ state: 'hidden' })
  }
  assert.ok(times.at(-1).done < 220)
  if (!times.slice(0, -1).some((t) => t.first > 0))
    console.log('No partial replies received. The CLI may be using the one-off fallback.')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify(times))
} catch (e) {
  console.error(e.message, errors)
  await page.screenshot({ path: 'work/def-fail.png' })
  process.exitCode = 1
} finally {
  await instance.close()
}
