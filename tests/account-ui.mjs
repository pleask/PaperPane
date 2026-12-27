import assert from 'node:assert/strict'
import { launch } from './browser.mjs'
const { page, go, browser, snap, errors, externalRequests } = await launch(1260, 820)
const login = page.locator('.connect-chat')
const dialog = page.locator('dialog[open]')
const status = (value) => page.evaluate((value) => window.fixture.status(value), value)
const calls = () => page.evaluate(() => window.fixture.calls)
const signIn = () => dialog.getByRole('button', { name: 'Sign in with ChatGPT' }).click()
const select = async () => {
  const span = page
    .locator('.mainview [data-page="1"] .textLayer span')
    .filter({ hasText: '80%' })
    .first()
  await span.evaluate((el) => {
    const i = el.textContent.indexOf('80%')
    const range = new Range()
    range.setStart(el.firstChild, i)
    range.setEnd(el.firstChild, i + 3)
    const s = window.getSelection()
    s.removeAllRanges()
    s.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.selection').waitFor()
}
try {
  await page.addInitScript(() => {
    const calls = []
    let state = { status: 'signedOut' }
    const listeners = new Set()
    const status = (next) => {
      state = { status: next }
      listeners.forEach((fn) => fn(state))
      return state
    }
    window.fixture = { calls, status }
    window.paperPane = {
      initial: async () => 'guide',
      recent: async () => [],
      watch: async () => {},
      command: () => {},
      changed: () => {},
      onOpen: () => {},
      account: {
        state: async () => state,
        onChange: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        login: async () => {
          calls.push('login')
          return status('pending')
        },
        logout: async () => {
          calls.push('logout')
          status('signingOut')
          await new Promise((r) => setTimeout(r, 70))
          return status('signedOut')
        },
        cancel: async () => {
          calls.push('cancel')
          return status('signedOut')
        },
      },
      prepareReader: async () => {
        calls.push('prepare')
      },
      answerResearch: async (input) => {
        calls.push('answer: ' + input.selected)
        return {
          summary: '',
          findings: [
            {
              heading: '',
              answer: 'The old method was correct eight times out of ten.',
              evidence: [input.evidence[0].id],
            },
          ],
          limitation: '',
        }
      },
      cancelResearch: async () => {},
    }
  })
  await go()
  await login.waitFor()
  await page.locator('.mainview [data-target="figure.1"]').first().waitFor()
  await snap('share-opening')
  await page.locator('.mainview [data-target="figure.1"]').first().click()
  await page.locator('.stack-item[data-kind="figure"] canvas').first().waitFor()
  await select()
  await page.waitForTimeout(400)
  assert.deepEqual(await calls(), [])
  assert.equal(await page.locator('.selection-explanation').count(), 0)
  await page.locator('.selection').getByRole('button', { name: 'Explain', exact: true }).click()
  await dialog.waitFor()
  await snap('share-signin')
  assert.deepEqual(await calls(), [])
  await dialog.getByRole('checkbox').uncheck()
  await signIn()
  await dialog.getByText('Cancel sign-in').waitFor()
  await snap('share-pending')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await calls(), ['login', 'cancel'])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('checkbox').isChecked(), false)
  await signIn()
  await dialog.getByText('Cancel sign-in').waitFor()
  await status('signedIn')
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('.ask-input textarea').waitFor()
  await select()
  await page.waitForTimeout(400)
  assert.deepEqual(await calls(), ['login', 'cancel', 'login'])
  await page.locator('.selection').getByRole('button', { name: 'Explain', exact: true }).click()
  await page.locator('.selection[data-status="complete"]').waitFor()
  assert.equal((await calls()).at(-1), 'answer: 80%')
  await page.keyboard.press('Escape')
  await page.locator('.titlebutton').click()
  await page.locator('.filemenu').getByText('ChatGPT account…').click()
  await dialog.getByRole('button', { name: 'Sign out' }).click()
  await login.waitFor()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await calls()).at(-1), 'logout')
  assert.equal(await page.locator('.stack-item[data-kind="figure"]').count(), 1)
  await page.setViewportSize({ width: 855, height: 578 })
  await login.click()
  await dialog.waitFor()
  await snap('share-compact')
  await dialog.getByRole('button', { name: 'Keep reading' }).click()
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log(
    'Signed-out reading, sign-in consent, cancellation, manual explanation preference, sign-out and compact window passed.',
  )
} catch (e) {
  await snap('share-failed')
  throw e
} finally {
  await browser.close()
}
