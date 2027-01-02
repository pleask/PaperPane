import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { launch } from './browser.mjs'

const { page, browser, snap, go, open, errors, externalRequests } = await launch(1270, 860)
const dialog = page.getByRole('dialog', { name: 'Chart and table' })
const btn = (name) => dialog.getByRole('button', { name, exact: true })
const cell = (key) => dialog.locator('[data-cell="' + key + '"]')
const csv = async (expected) => {
  await btn('Copy CSV').click()
  await page.waitForFunction((value) => window.copied === value, expected)
  assert.equal(await page.evaluate(() => window.copied), expected)
}
const chart = dialog.locator('.plot-svg')
const x = dialog.getByLabel('Label or X column')
const y = dialog.getByLabel('Value or Y column')
const text = async () =>
  dialog.locator('input[data-cell]').evaluateAll((nodes) => nodes.map((n) => n.value))
async function guide(kind) {
  await page
    .locator('.mainview [data-target="' + kind + '.1"]')
    .first()
    .click()
  const item = page.locator('.railcontent > [data-kind="' + kind + '"]').first()
  await item.locator('.clip-image canvas').waitFor()
  const button = item.getByRole('button', { name: kind === 'table' ? 'View as chart' : 'View as table' })
  await button.click()
  await dialog.locator('.chart-crop canvas').waitFor()
  await cell('B2').waitFor()
  return button
}
async function paste(key, data) {
  await cell(key).evaluate((target, content) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', content)
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, data)
}
async function sampleTable() {
  const doc = await PDFDocument.create()
  const sheet = doc.addPage([600, 800])
  doc.setTitle('Measured responses')
  const rows = [
    ['Day', 'Response (%)', 'Trial'],
    ['1', '45', 'First'],
    ['2', '', 'Second'],
    ['3', '54', 'Third'],
    ['4.00', '66', 'Fourth'],
  ]
  for (const [i, row] of rows.entries())
    for (const [j, value] of row.entries()) {
      if (value) sheet.drawText(value, { x: 60 + j * 155, y: 700 - i * 33, size: 13 })
    }
  await open({ name: 'metrics.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) })
  const main = page.locator('.mainview')
  async function middle(word) {
    const span = main.locator('.textLayer span').filter({ hasText: word }).first()
    await span.waitFor()
    const b = await span.boundingBox()
    return b.y + b.height / 2
  }
  const start = await middle('Response (%)')
  const end = await middle('Fourth')
  const edge = await main
    .locator('.margin-handle[data-page-index="0"][data-edge="left"]')
    .first()
    .boundingBox()
  const left = edge.x + edge.width / 2
  await page.mouse.move(left, start)
  await page.mouse.down()
  await page.mouse.move(left, end, { steps: 8 })
  await page.mouse.up()
  await page.locator('.selection-popover').getByRole('button', { name: 'Add to sidebar' }).click()
  await page
    .locator('.railcontent [data-kind="region"]')
    .getByRole('button', { name: 'Explore data' })
    .click()
  await cell('A1').waitFor()
  assert.deepEqual(await text(), rows.flat())
}

async function savedArticle() {
  await page.addInitScript(() => {
    if (location.search !== '?web') return
    const node = (tag, ...children) => ({ tag, attrs: {}, children })
    const row = (...values) => node('tr', ...values.map((v) => node('td', v)))
    const nodes = [
      node('h1', 'Study results'),
      node(
        'table',
        node('caption', 'Durations'),
        node('thead', node('tr', node('th', 'Day'), node('th', 'Time (ms)'))),
        node('tbody', row('1', '0.110'), row('2', '0.230')),
      ),
      node('table', node('tbody', row('Group', 'Value'), row('A', node('b', '10', node('sup', '3'))))),
      node(
        'table',
        node(
          'tbody',
          row('Group', 'Value'),
          node('tr', { tag: 'td', attrs: { colspan: '2' }, children: ['Merged'] }),
        ),
      ),
    ]
    window.paperPane = {
      initial: async () => 'saved',
      recent: async () => [],
      read: async () => ({
        id: 'saved',
        name: 'sample.html',
        snapshot: true,
        data: new TextEncoder().encode(JSON.stringify({ nodes })),
      }),
      watch: async () => {},
      changed: () => {},
      onOpen: () => {},
      command: () => {},
    }
  })
  await page.goto('http://localhost/index.html?web')
  const buttons = page.locator('.web-view').getByRole('button', { name: 'View as chart' })
  await buttons.first().waitFor()
  assert.equal(await buttons.count(), 3)
  assert.equal(await page.locator('.web-content table button').count(), 0)
  await buttons.first().click()
  await cell('B2').waitFor()
  await csv('Day,Time (ms)\r\n1,0.110\r\n2,0.230')
  await cell('B2').fill('0.199')
  await snap('chart-web')
  assert.equal(await dialog.locator('.chart-snapshot .selected').innerText(), '0.110')
  await btn('Close').click()
  assert.match(await page.locator('.web-content table').first().innerText(), /0\.110/)
  await buttons.nth(1).click()
  await cell('B2').waitFor()
  assert.equal(await cell('B2').inputValue(), '10^(3)')
  assert.equal(await btn('Copy chart').isDisabled(), true)
  await btn('Close').click()
  await buttons.last().click()
  await dialog.getByText(/merged or complex/).waitFor()
  assert.equal(await btn('Copy CSV').isDisabled(), true)
  await dialog.locator('.chart-snapshot').getByText('Merged').waitFor()
  await paste('A1', 'Day\tValue\n2')
  await dialog.getByText(/rectangular rows/).waitFor()
  await paste('A1', 'Day\tValue\r\n1\t10\r\n2\t20\r\n3\t25\r\n')
  await csv('Day,Value\r\n1,10\r\n2,20\r\n3,25')
  await btn('Close').click()
}
try {
  page.setDefaultTimeout(45000)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          if (window.deny) throw Error('Clipboard blocked')
          window.copied = text
        },
        write: async (items) => {
          const blob = await items[0].getType('image/png')
          const image = await createImageBitmap(blob)
          const surface = new OffscreenCanvas(image.width, image.height)
          const context = surface.getContext('2d')
          context.drawImage(image, 0, 0)
          const data = context.getImageData(0, 0, image.width, image.height).data
          let ink = 0
          for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - data[0]) > 50) ink++
          window.picture = { width: image.width, height: image.height, ink, background: data[0] }
          image.close()
        },
      },
    })
  })
  await go()
  const trigger = await guide('table')
  const source = [
    'Method',
    'Correct',
    'Errors',
    'Total',
    'Accuracy',
    'Old method',
    '160',
    '40',
    '200',
    '80%',
    'New method',
    '180',
    '20',
    '200',
    '90%',
  ]
  assert.deepEqual(await text(), source)
  assert.equal(await y.inputValue(), '4')
  assert.match(await chart.getAttribute('aria-label'), /Accuracy \(%\) by Method/)
  await snap('chart-table')
  await csv(
    'Method,Correct,Errors,Total,Accuracy\r\nOld method,160,40,200,80%\r\nNew method,180,20,200,90%',
  )
  await btn('Copy chart').click()
  await dialog.getByText('Copied chart as PNG.').waitFor()
  const picture = await page.evaluate(() => window.picture)
  assert.equal(picture.width, 960)
  assert.ok(picture.height > 300 && picture.ink > 4000 && picture.background > 230)
  await btn('Line').click()
  assert.equal(await x.inputValue(), '1')
  assert.equal(await chart.locator('circle').count(), 2)
  await btn('Scatter').click()
  await x.selectOption('2')
  await btn('Line').click()
  await dialog.getByText(/increasing X/).waitFor()
  await btn('Bar').click()
  assert.equal(await x.inputValue(), '0')
  await cell('E3').press('Shift+Enter')
  assert.equal(await cell('E2').evaluate((el) => document.activeElement === el), true)
  await cell('E2').fill('80±5%')
  await dialog.getByText(/Check E2/).waitFor()
  assert.equal(await btn('Copy chart').isDisabled(), true)
  assert.match(await dialog.locator('.chart-hint').first().innerText(), /80%/)
  await dialog.locator('.chart-mark').waitFor()
  await btn('Reset').click()
  assert.deepEqual(await text(), source)
  await dialog.getByLabel('First row as headers').uncheck()
  assert.equal(await btn('Copy chart').isDisabled(), true)
  await btn('Reset').click()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.classList.contains('chart-action'))
  assert.ok(await trigger.evaluate((el) => el === document.activeElement))

  await guide('figure')
  assert.deepEqual(await text(), ['Category', 'Value', 'Old method', '80%', 'New method', '90%'])
  await cell('B3').focus()
  await dialog.locator('.chart-mark').waitFor()
  await snap('chart-figure')
  await csv('Category,Value\r\nOld method,80%\r\nNew method,90%')
  await btn('Row').click()
  await cell('A4').fill('=1+2')
  await cell('B4').fill('94%')
  await btn('Column').click()
  await btn('Remove column C').click()
  await csv("Category,Value\r\nOld method,80%\r\nNew method,90%\r\n'=1+2,94%")
  await btn('Remove row 4').click()
  await page.evaluate(() => (window.deny = true))
  await btn('Copy CSV').click()
  assert.match(await dialog.getByLabel('CSV for manual copy').inputValue(), /Old method,80%/)
  await page.evaluate(() => (window.deny = false))
  await btn('Close').click()

  await sampleTable()
  await btn('Line').click()
  assert.equal(await chart.locator('circle').count(), 3)
  assert.equal(await chart.locator('.plot-segment').count(), 1)
  await dialog.getByText(/1 missing value/).waitFor()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 900, height: 660 })
  await cell('B4').focus()
  await dialog.locator('.chart-mark').waitFor()
  await dialog.locator('.chart-crop canvas[data-dark]').waitFor()
  await snap('chart-dark')
  await csv('Day,Response (%),Trial\r\n1,45,First\r\n2,,Second\r\n3,54,Third\r\n4.00,66,Fourth')
  assert.ok(await dialog.evaluate((el) => el.scrollWidth === el.clientWidth))
  await btn('Copy chart').click()
  await dialog.getByText('Copied chart as PNG.').waitFor()
  const dark = await page.evaluate(() => window.picture)
  assert.ok(dark.ink > 500 && dark.background < 65)
  await btn('Close').click()
  await savedArticle()
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Verified local table plots, labelled PDF figures, margin selections, clipboard, saved articles and appearance.',
  )
} catch (error) {
  console.log(
    await page
      .locator('body')
      .innerText({ timeout: 1500 })
      .catch(() => 'No page'),
  )
  await snap('chart-ui-failure')
  throw error
} finally {
  await browser.close()
}
