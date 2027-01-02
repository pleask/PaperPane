import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
export async function launch(width = 1390, height = 940) {
  await mkdir('work', { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log('console', m.text().slice(0, 220))
  })
  page.on('pageerror', (e) => {
    console.error('pageerror', e.message, e.stack?.slice(0, 480))
    errors.push(e)
  })
  const externalRequests = []
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost') {
      externalRequests.push(url.origin)
      return route.abort()
    }
    const path = resolve('dist', '.' + url.pathname)
    if (!path.startsWith(resolve('dist') + '/')) return route.abort()
    const headers = path.endsWith('.mjs') ? { 'Content-Type': 'application/javascript' } : {}
    return route.fulfill({ path, headers })
  })
  const go = async () => {
    await page.goto('http://localhost/index.html')
    await ready()
  }
  const ready = async (sel = '.mainview') =>
    page
      .locator(sel + ' .page[data-ready="true"]')
      .first()
      .waitFor({ state: 'attached' })
  const snap = async (name) => {
    await page.screenshot({ path: 'work/' + name + '.png', animations: 'disabled' })
  }
  const open = async (path) => page.locator('input[type=file]:not(.citationFile)').setInputFiles(path)
  const btn = (label) => page.getByRole('button', { name: label, exact: true }).first()
  return { browser, page, errors, externalRequests, go, ready, snap, open, btn }
}

const lum = (rgb) =>
  rgb
    .slice(0, 3)
    .map((c) => c / 255)
    .reduce(
      (sum, v, i) =>
        sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
      0,
    )
export function contrastRatio(foreground, background) {
  const l1 = lum(foreground),
    l2 = lum(background)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}
