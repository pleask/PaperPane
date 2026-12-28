import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { launch } from './browser.mjs'

const { page, browser, errors, externalRequests, go, ready, open, snap } = await launch(1300, 900)
const main = page.locator('.mainview')
const popup = page.locator('.selection-popover')
const action = (name) => popup.getByRole('button', { name, exact: true })
const toolbar = () =>
  popup
    .locator('.selection-toolbar button')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label') || button.innerText.trim()),
    )
const pieces = page.locator('.railcontent [data-kind="region"]')
const latest = pieces.first()
const photos = latest.locator('.clip-image canvas')
const scroll = () => main.evaluate((el) => el.scrollTop)
async function box(locator) {
  await locator.waitFor()
  const b = await locator.boundingBox()
  assert.ok(b && b.width > 0 && b.height > 0)
  return b
}
async function line(view = main, phrase = 'to compare the figure') {
  const b = await box(view.locator('.textLayer span').filter({ hasText: phrase }).first())
  return { x: b.x, y: b.y + b.height / 2 }
}
async function margin(view = main, index = 0, edge = 'left') {
  const b = await box(
    view.locator('.margin-handle[data-page-index="' + index + '"][data-edge="' + edge + '"]'),
  )
  return b.x + b.width / 2
}
async function begin(x, y, endY, endX = x) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(endX, endY, { steps: 6 })
  await page.locator('.margin-select.dragging .margin-band').first().waitFor()
}
async function expectSelection(count, view = main) {
  await action('Add to sidebar').waitFor()
  assert.equal(await pieces.count(), count, 'Releasing the margin should leave the sidebar alone')
  assert.equal(await page.locator('.margin-select.dragging').count(), 0)
  await view.locator('.margin-band').first().waitFor()
}
async function addSelection(count, view = main) {
  await expectSelection(count, view)
  await action('Add to sidebar').click()
  await popup.waitFor({ state: 'hidden' })
}
async function expectClips(count, pages = 1) {
  await pieces.nth(count - 1).waitFor()
  await photos.nth(pages - 1).waitFor()
  assert.equal(await photos.count(), pages)
  assert.equal(await pieces.count(), count)
  assert.equal(await latest.locator('blockquote,.sideview,.textLayer').count(), 0)
  assert.equal(await page.locator('.selection,.margin-select.dragging').count(), 0)
}
async function pixels(canvas) {
  return canvas.evaluate((c) => {
    const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let ink = 0,
      copper = 0,
      plum = 0
    for (let i = 0; i < rgba.length; i += 4) {
      if (!rgba[i + 3]) continue
      const red = rgba[i],
        green = rgba[i + 1],
        blue = rgba[i + 2]
      if (red < 215 && green < 215 && blue < 215) ink++
      if (Math.abs(red - 152) < 4 && Math.abs(green - 98) < 4 && Math.abs(blue - 57) < 4) copper++
      if (Math.abs(red - 80) < 4 && Math.abs(green - 66) < 4 && Math.abs(blue - 87) < 4) plum++
    }
    return { width: c.width, height: c.height, ink, copper, plum }
  })
}
async function goTo(n) {
  await page.locator('#page-input').fill(String(n))
  await page.keyboard.press('Enter')
  return box(main.locator('.page[data-page="' + n + '"][data-ready=true]'))
}
try {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    })
  })
  await go()
  await main.locator('.page[data-index="2"]').first().waitFor()
  await main.evaluate((el) => (el.scrollTop = 90))
  const { x, y } = await line()
  const left = await margin()
  const right = await margin(main, 0, 'right')
  const last = (await line(main, 'Alongside starts empty')).y
  const origin = await scroll()
  assert.ok(origin > 0)

  // Normal body selection and linked references must keep their own actions.
  await page.mouse.move(x + 10, y)
  await page.mouse.down()
  await page.mouse.move(x + 145, y, { steps: 10 })
  await page.mouse.up()
  await action('Add to sidebar').waitFor()
  const textActions = await toolbar()
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  await main.locator('[data-target="figure.1"]').first().click()
  await page.locator('[data-kind="figure"] .stack-remove').click()
  assert.equal(await pieces.count(), 0)

  await page.mouse.move(left, y)
  await main.locator('.margin-band').waitFor()
  await page.mouse.click(left, y)
  // A hover band alone would disappear when the pointer leaves the margin.
  await page.mouse.move(x + 80, y)
  await expectSelection(0)
  assert.deepEqual(await toolbar(), textActions)
  assert.equal(await page.locator('.railcontent .stack-item').count(), 0)
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  await main.locator('.margin-band').waitFor({ state: 'hidden' })
  assert.equal(await pieces.count(), 0)

  // Copy uses the actual selected lines, even for a reverse drag.
  await begin(right, last, y)
  await page.mouse.up()
  await expectSelection(0)
  await action('Copy selection').click()
  await popup.waitFor({ state: 'hidden' })
  const copied = await page.evaluate(() => window.copied)
  assert.match(copied, /to compare the figure[\s\S]*Alongside starts empty/)
  assert.doesNotMatch(copied, /Half as many mistakes|The old method gets/)

  await page.mouse.click(left, y)
  await addSelection(0)
  await expectClips(1)
  const single = await pixels(photos.first())
  assert.ok(single.ink > 40 && single.width > single.height * 20)
  assert.match(await latest.locator('.stack-toggle').innerText(), /^Line \d+/)

  // A drag can cross into the text layer. The reverse gesture on the other
  // margin should raise the same clip instead of adding a duplicate.
  await begin(left, y, last, x + 240)
  await page.mouse.up()
  await addSelection(1)
  await expectClips(2)
  assert.ok((await pixels(photos.first())).height > single.height * 2)
  await begin(right, last, y)
  await page.mouse.up()
  await addSelection(2)
  await expectClips(2)
  await begin(right, y, last + 60)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expectClips(2)
  assert.equal(await scroll(), origin)

  // The two filled bars on the second page are PDF graphics. A text copy or
  // blank canvas cannot pass these checks.
  const chart = await goTo(2)
  await begin(
    await margin(main, 1, 'right'),
    chart.y + chart.height * 0.2,
    chart.y + chart.height * 0.54,
  )
  await page.mouse.up()
  await addSelection(2)
  await expectClips(3)
  const painted = await pixels(photos.first())
  assert.ok(painted.copper > 1000 && painted.plum > 1000)
  assert.ok(painted.width > painted.height * 2 && painted.width < painted.height * 3)
  await photos.first().click()
  const enlarged = page.locator('dialog.clip-dialog[open] canvas')
  assert.ok((await box(enlarged)).width > (await box(photos.first())).width)
  await page.keyboard.press('Escape')
  await latest.locator('.stack-toggle').click()
  await page.reload()
  await ready()
  await latest.locator('.stack-toggle[aria-expanded=false]').waitFor()
  await latest.locator('.stack-toggle').click()
  await expectClips(3)
  assert.deepEqual(await pixels(photos.first()), painted, 'Reopening the reader changed the PDF crop')

  // Hold just inside the scroll port until page two is under the pointer.
  const first = await goTo(1)
  const port = await box(main)
  await begin(await margin(), (await line()).y, port.y + port.height - 3)
  await page.waitForFunction(
    (threshold) => document.querySelector('.mainview').scrollTop >= threshold,
    first.height * 1.25 + 45 - port.height,
  )
  await page.mouse.up()
  await addSelection(3)
  await expectClips(4, 2)
  assert.match(await latest.locator('.stack-toggle').innerText(), /Pages 1–2/)
  for (const canvas of await photos.all()) assert.ok((await pixels(canvas)).ink > 100)

  // A full paper opened alongside has its own margins, even with the default trim.
  const mainPosition = await scroll()
  await page.keyboard.press('Control+Shift+o')
  await open(resolve('public/guide.pdf'))
  const side = page.locator('[data-kind="paper"] .sideview').first()
  await side.locator('.page[data-ready=true]').first().waitFor()
  await begin(await margin(side), (await line(side)).y, (await line(side, 'Alongside starts empty')).y)
  await page.mouse.up()
  await addSelection(4, side)
  await expectClips(5)
  assert.equal(await scroll(), mainPosition)
  assert.equal(await page.locator('[data-kind="paper"]').count(), 1)
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Margin popovers, copy, forward/reverse drags, Escape, text and links, chart fidelity, persistence, multi-page and sidebar clips passed',
  )
} catch (error) {
  await snap('margin-ui-failed')
  throw error
} finally {
  await browser.close()
}
