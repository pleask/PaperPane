import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { createCanvas } from '@napi-rs/canvas'
import { launch } from './browser.mjs'

const { page, browser, go, open, errors, externalRequests, snap } = await launch(1350, 870)
const main = page.locator('.mainview')
const sheet = (p) => main.locator('[data-page="' + p + '"] .render canvas')
const nav = async (p) => {
  const field = page.locator('#page-input')
  await field.fill(String(p))
  await field.press('Enter')
  await sheet(p).waitFor()
}
const pixel = async (p, x, y) =>
  sheet(p).evaluate(
    (canvas, [x, y]) => [
      ...canvas
        .getContext('2d')
        .getImageData(
          Math.floor((x * canvas.width) / 612),
          Math.floor(((792 - y) * canvas.height) / 792),
          1,
          1,
        ).data,
    ],
    [x, y],
  )
const dark = async (p, value) =>
  main
    .locator(
      '[data-page="' + p + '"] .render canvas' + (value ? '[data-dark=true]' : ':not([data-dark])'),
    )
    .waitFor()
const paper = [36, 31, 41, 255],
  original = [255, 255, 255, 255]
const toggle = async (checked) => {
  await page.locator('.titlebutton').click()
  const item = page.getByRole('menuitemcheckbox', { name: 'Keep original PDF colours' })
  assert.equal(await item.getAttribute('aria-checked'), String(checked))
  await item.click()
}
const bars = async () => [await pixel(2, 218, 544), await pixel(2, 218, 488)]
const field = async () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
async function fixture() {
  const doc = await PDFDocument.create()
  const p = doc.addPage([612, 792])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  p.drawText('An embedded photograph and accompanying text', { font, x: 54, y: 755, size: 14 })
  const canvas = createCanvas(180, 120)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#1a83ff'
  ctx.fillRect(0, 0, 180, 120)
  ctx.fillStyle = '#f67244'
  ctx.fillRect(90, 0, 90, 120)
  const image = await doc.embedPng(canvas.toBuffer('image/png'))
  p.drawImage(image, { x: 92, y: 485, width: 360, height: 240 })
  p.drawText('The picture has no label.', { font, x: 92, y: 450, size: 12, color: rgb(0, 0, 0) })
  doc.setTitle('Photograph test')
  return { name: 'picture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }
}
try {
  await page.emulateMedia({ colorScheme: 'light' })
  await go()
  assert.equal(await field(), 'light')
  await main.locator('[data-target="figure.1"]').first().click()
  const figure = page.locator('.stack-item[data-kind=figure] .clip-bitmap canvas')
  await figure.waitFor()
  await nav(2)
  const pos = await main.evaluate((el) => el.scrollTop)
  const before = await bars()
  const canvasURL = () => figure.evaluate((el) => el.toDataURL())
  const saved = await canvasURL()
  assert.notDeepEqual(before[0], before[1])
  assert.deepEqual(await pixel(2, 32, 544), original)
  await page.emulateMedia({ colorScheme: 'dark' })
  await dark(2, true)
  assert.equal(await field(), 'dark')
  assert.deepEqual(await pixel(2, 32, 544), paper)
  assert.deepEqual(await bars(), before, 'Vector chart in the paper retained its printed colours')
  assert.deepEqual(await pixel(2, 91, 352), paper, 'Body below the figure is still dark')
  assert.equal(await canvasURL(), saved, 'The enlarged figure did not change')
  assert.equal(await main.evaluate((el) => el.scrollTop), pos)
  await snap('dark-chart')
  // A page starts below a fixed margin. Hiding the sidebar makes the
  // PDF wider and mustn't move a new note onto the preceding page.
  const input = page.locator('#page-input')
  const width = await sheet(2).evaluate((el) => el.width)
  await page.getByRole('button', { name: 'Hide side pane' }).click()
  await page.waitForFunction(
    (w) => document.querySelector('.mainview [data-page="2"] canvas[data-dark]')?.width > w,
    width,
  )
  await page.waitForFunction(() => document.querySelector('#page-input')?.value === '2')
  await page.keyboard.press('Control+n')
  assert.equal(await page.locator('.note-editor .note-source').innerText(), 'p. 2')
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.waitForFunction(
    (w) => document.querySelector('.mainview [data-page="2"] canvas[data-dark]')?.width === w,
    width,
  )
  assert.ok(Math.abs((await main.evaluate((el) => el.scrollTop)) - pos) <= 1)
  // Scrolling can update the counter between focus and the first key.
  // The new number should replace the selection, never append to it.
  await input.focus()
  await main.evaluate((el) => {
    el.scrollTop = 0
  })
  await main.locator('[data-page="1"] canvas[data-dark]').waitFor()
  await page.waitForFunction(() =>
    document.querySelector('.progresscount')?.textContent?.trim().startsWith('1 /'),
  )
  await input.press('4')
  assert.equal(await input.inputValue(), '4')
  await input.press('Escape')
  assert.equal(await input.inputValue(), '1')
  await nav(2)
  await dark(2, true)
  await toggle(false)
  await dark(2, false)
  assert.equal(await field(), 'dark')
  assert.deepEqual(await pixel(2, 32, 544), original)
  await page.reload()
  await nav(2)
  await dark(2, false)
  assert.equal(await field(), 'dark')
  await toggle(true)
  await dark(2, true)
  await page.emulateMedia({ colorScheme: 'light' })
  await dark(2, false)
  assert.deepEqual(await pixel(2, 32, 544), original)
  assert.deepEqual(await bars(), before)
  await open(await fixture())
  await page.waitForFunction(() => document.title.includes('Photograph test'))
  await dark(1, false)
  const photo = [await pixel(1, 109, 501), await pixel(1, 418, 691)]
  assert.deepEqual(photo, [
    [26, 131, 255, 255],
    [246, 114, 68, 255],
  ])
  await page.emulateMedia({ colorScheme: 'dark' })
  await dark(1, true)
  assert.deepEqual(await pixel(1, 45, 740), paper)
  assert.deepEqual(
    [await pixel(1, 109, 501), await pixel(1, 418, 691)],
    photo,
    'Image without caption stays intact',
  )
  await snap('dark-photo')
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Following system appearance, original-colour preference, vector charts, embedded images and reading position passed.',
  )
} catch (e) {
  await snap('dark-fail')
  throw e
} finally {
  await browser.close()
}
