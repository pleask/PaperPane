import { launch } from './browser.mjs'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

// Only the synthetic PDF served by tests/browser. All native features are
// mocked, Codex is never invoked, and non-local requests fail the audit.
const { page, browser, go, errors, externalRequests, snap } = await launch(1390, 940)
const night = process.argv.includes('--dark')
const suffix = night ? 'night' : 'guide'
await page.emulateMedia({ colorScheme: night ? 'dark' : 'light' })
const main = page.locator('.mainview')
const prefix = 'theme-' + suffix + '-'
const checks = []
const lum = (rgb) =>
  rgb
    .slice(0, 3)
    .map((c) => c / 255)
    .reduce(
      (sum, v, i) =>
        sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
      0,
    )
function check(view, kind, el, foreground, background, limit) {
  const l1 = lum(foreground),
    l2 = lum(background)
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  const hex = (rgb) =>
    '#' +
    rgb
      .slice(0, 3)
      .map((c) => Math.round(c).toString(16).padStart(2, '0'))
      .join('')
  checks.push({
    view,
    kind,
    el,
    fg: hex(foreground),
    bg: hex(background),
    ratio: Math.round(ratio * 100) / 100,
    limit,
    pass: ratio >= limit,
  })
}
async function audit(view) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  await snap(prefix + view)
  const results = await page.evaluate(() => {
    const rows = []
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    function rgb(s) {
      probe.clearRect(0, 0, 1, 1)
      probe.fillStyle = s
      probe.fillRect(0, 0, 1, 1)
      return [...probe.getImageData(0, 0, 1, 1).data]
    }
    const over = (c, b, a = 1) =>
      c.slice(0, 3).map((x, i) => x * ((a * c[3]) / 255) + b[i] * (1 - (a * c[3]) / 255))
    const bg = (el) =>
      el ? over(rgb(getComputedStyle(el).backgroundColor), bg(el.parentElement)) : [255, 255, 255]
    const desc = (el) =>
      el.tagName.toLowerCase() +
      [...el.classList].map((c) => '.' + c).join('') +
      ' ' +
      (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 34)
    for (const el of document.querySelectorAll('body *')) {
      if (
        el.closest('.textLayer,.logo,:disabled,[hidden],[aria-hidden=true]') ||
        !(el instanceof HTMLElement)
      )
        continue
      const c = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      if (
        r.width < 1 ||
        r.height < 1 ||
        r.left >= window.innerWidth ||
        r.right <= 0 ||
        r.top >= window.innerHeight ||
        r.bottom <= 0 ||
        c.visibility !== 'visible' ||
        c.opacity === '0'
      )
        continue
      const background = bg(el)
      const record = (k, color, threshold, back = background, opacity = 1) => {
        const parsed = rgb(color)
        if (!parsed[3]) return
        rows.push([k, desc(el), over(parsed, back, opacity * Number(c.opacity)), back, threshold])
      }
      const visibleText =
        [...el.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim()) ||
        (el.matches('textarea,input:not([type="checkbox"])') && !!el.value)
      if (visibleText)
        record(
          'text',
          c.color,
          parseFloat(c.fontSize) >= 24 ||
            (parseFloat(c.fontSize) >= 18.67 && Number(c.fontWeight) >= 700)
            ? 3
            : 4.5,
        )
      if (el.matches('textarea:placeholder-shown,input:placeholder-shown')) {
        const pseudo = getComputedStyle(el, '::placeholder')
        record('placeholder', pseudo.color, 4.5, background, Number(pseudo.opacity))
      }
      if (el.matches('button') && el.querySelector(':scope>svg:not(.logo)')) {
        const icon = getComputedStyle(el.querySelector(':scope>svg:not(.logo)'))
        record('icon', icon.color, 3)
      }
      if (el.matches(':focus-visible') && parseFloat(c.outlineWidth) > 0 && c.outlineStyle !== 'none')
        record('focus', c.outlineColor, 3, bg(el.parentElement))
      if (el.matches('.ask-compose:focus-within,.searchbox:focus-within'))
        record('focus', c.borderTopColor, 3, bg(el.parentElement))
    }
    return rows
  })
  for (const row of results) check(view, ...row)
}
async function pdfPalette() {
  // Guide coordinates are in PDF points with origin bottom-left.
  const sample = async (p, inputs) => {
    const canvas = main.locator('.page[data-page="' + p + '"][data-ready=true] canvas').first()
    await canvas.waitFor()
    return canvas.evaluate(
      (el, { inputs, night }) => {
        const ctx = el.getContext('2d', { willReadFrequently: true })
        return inputs.map(([x, y, w = 2, h = 2]) => {
          const colors = new Map()
          const rgba = ctx.getImageData(
            Math.floor((x * el.width) / 612),
            Math.floor(((792 - y - h) * el.height) / 792),
            Math.round((w * el.width) / 612),
            Math.round((h * el.height) / 792),
          ).data
          for (let i = 0; i < rgba.length; i += 4) {
            const s = [rgba[i], rgba[i + 1], rgba[i + 2]].join()
            colors.set(s, (colors.get(s) || 0) + 1)
          }
          return [...colors]
            .filter((e) => e[1] > 1)
            .map(([k]) => k.split(',').map(Number))
            .sort((a, b) => (night ? -1 : 1) * (a[0] + a[1] + a[2] - b[0] - b[1] - b[2]))[0]
        })
      },
      { inputs, night },
    )
  }
  const [paper, paperInk, muted, banner, link] = await sample(1, [
    [34, 540],
    [60, 454, 190, 18],
    [60, 628, 225, 18],
    [61, 565],
    [75, 568, 35, 16],
  ])
  check('pdf', 'text', 'body', paperInk, paper, 4.5)
  check('pdf', 'text', 'subtitle', muted, paper, 4.5)
  check('pdf', 'text', 'callout headline', link, banner, 4.5)
  await main.evaluate(
    (el) => (el.scrollTop = el.querySelector('.page').getBoundingClientRect().height + 22),
  )
  const [oldBar, newBar] = await sample(2, [
    [218, 544],
    [218, 488],
  ])
  check('pdf', 'text', 'old method %', [255, 255, 255], oldBar, 4.5)
  check('pdf', 'text', 'new method %', [255, 255, 255], newBar, 4.5)
  await main.evaluate((el) => (el.scrollTop = 0))
  await main.locator('.page[data-page="1"][data-ready=true]').waitFor()
}
const field = page.locator('.ask-form textarea')
try {
  const explanation = 'The old method got 160 of the 200 questions right.'
  await page.addInitScript((explanation) => {
    window.paperPane = {
      initial: async () => 'guide',
      recent: async () => [],
      watch: async () => {},
      command() {},
      changed() {},
      onOpen() {},
      cancelResearch: async () => {},
      answerResearch: async (input) => {
        const table = input.evidence.find((e) => e.label === 'Table 1')
        const id = (input.explain ? input.evidence[0] : table || input.evidence[0]).id
        return {
          summary: '',
          findings: [
            {
              heading: '',
              answer: input.explain ? explanation : 'It made 20 mistakes out of 200.',
              evidence: [id],
            },
          ],
          limitation: '',
        }
      },
    }
  }, explanation)
  await go()
  await main.locator('[data-index="2"]').first().waitFor()
  await audit('guide')
  await pdfPalette()
  await page.keyboard.press('Tab')
  await page.waitForFunction(() => !!document.querySelector('.toolbar :focus-visible'))
  await audit('keyboard')
  await page.locator('.titlebutton').click()
  await page.locator('.filemenu').waitFor()
  await audit('menu')
  await page.keyboard.press('Escape')
  const suggestions = page.getByRole('switch', { name: 'Suggest references as I read' })
  await suggestions.click()
  await page.locator('.suggestions [data-kind=table] canvas').waitFor()
  await page.mouse.move(0, 0)
  await audit('suggestions')
  await suggestions.click()
  const link = (key) => main.locator('[data-target="' + key + '"]').first()
  await link('figure.1').hover()
  await page.locator('.peek').waitFor()
  await audit('peek')
  await link('figure.1').click()
  await page.locator('[data-kind=figure] canvas').waitFor()
  await link('table.1').click()
  await page.locator('[data-kind=table] canvas').waitFor()
  await page.mouse.move(0, 0)
  await audit('cards')
  await page.keyboard.press('F8')
  await page.locator('[data-kind=table] .clip-image').first().focus()
  await audit('clip-focus')
  const row = main.locator('[data-page="1"] .textLayer span').filter({ hasText: '80%' }).first()
  await row.evaluate((el) => {
    const range = document.createRange(),
      start = el.textContent.indexOf('80%')
    range.setStart(el.firstChild, start)
    range.setEnd(el.firstChild, start + 3)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.selection').getByText(explanation, { exact: true }).waitFor()
  await audit('selection')
  await page.keyboard.press('F8')
  await page.locator('.selection-toolbar button').first().focus()
  await audit('selection-focus')
  assert.equal(
    await page
      .locator('.selection-toolbar button')
      .evaluateAll((rows) => new Set(rows.map((el) => Math.round(el.getBoundingClientRect().y))).size),
    1,
    'All selection actions fit on one row',
  )
  await page.locator('.selection-toolbar').getByText('Note', { exact: true }).click()
  const editor = page.locator('.note-entry')
  await editor.fill('Compare the baselines. #accuracy\n- [ ] Check sample size')
  await page
    .getByText(process.platform === 'darwin' ? 'Saved on this Mac' : 'Saved on this computer')
    .waitFor()
  await audit('editor')
  await page.locator('.note-back').click()
  await audit('notebook')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+f')
  await page.getByLabel('Find in paper', { exact: true }).fill('method')
  await page.locator('.drawer .navrow').first().waitFor()
  await audit('search')
  await page.locator('.drawer .navrow button').first().hover()
  await audit('search-hover')
  await page.keyboard.press('Escape')
  await page.locator('.ask-actions input').uncheck()
  await field.fill('How many mistakes did the new method make?')
  await audit('compose')
  await page.locator('.ask-send').hover()
  await audit('send-hover')
  await field.press('Enter')
  await page.locator('[data-turn=question][data-status=complete]').first().waitFor()
  await page.locator('[data-turn=question] canvas').first().waitFor()
  await audit('conversation')
  await page.setViewportSize({ width: 880, height: 600 })
  await audit('compact')
  await main.focus()
  const citation = link('cite.vaswani2017attention')
  await citation.scrollIntoViewIfNeeded()
  await citation.hover()
  const preview = page.locator('.citation-peek')
  await preview.locator('cite').waitFor()
  await audit('citation')
  assert.equal(await preview.locator('cite').innerText(), 'Attention Is All You Need')
  assert.match(await preview.locator('small').innerText(), /arXiv:1706\.03762/)
  assert.ok(await preview.locator('small').evaluate((el) => el.scrollHeight <= el.clientHeight))
  const box = await preview.boundingBox()
  const anchor = await citation.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width)
  assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height)
  assert.ok(box.y + box.height <= anchor.y || box.y >= anchor.y + anchor.height)
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  assert.ok(checks.some((c) => c.kind === 'focus'))
  assert.ok(checks.some((c) => c.view === 'selection'))
  const unique = [...new Map(checks.map((c) => [c.kind + c.fg + c.bg + c.el, c])).values()]
  const failures = unique.filter((c) => !c.pass)
  await writeFile('work/' + prefix + 'contrast.json', JSON.stringify(checks, null, 2))
  console.log(
    'Guide-only checks',
    checks.length,
    'unique',
    unique.length,
    'below target',
    failures.length,
  )
  console.table(unique.filter((c) => c.view === 'pdf' || c.kind === 'focus' || !c.pass))
  assert.equal(failures.length, 0, 'Check the guide and control colours')
} catch (e) {
  await snap(prefix + 'error')
  throw e
} finally {
  await browser.close()
}
