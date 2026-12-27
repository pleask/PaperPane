import assert from 'node:assert/strict'
import { PDFDocument, PDFName } from 'pdf-lib'
import { launch } from './browser.mjs'

const pdf = await PDFDocument.create()
const sheet = pdf.addPage([600, 800])
const text = (text, x, y, size) => sheet.drawText(text, { x, y, size })
text('References on the same page', 62, 680, 17)
text('Compare the figures.', 62, 648, 12)
text('4', 178, 653, 7)
text('This column should not leak into the preview.', 62, 58, 10)
text('3', 320, 76, 6)
text('The preceding note.', 324, 73, 9)
text('4', 320, 65, 6)
text('This is the selected footnote.', 324, 62, 9)
text('Just these two lines should appear.', 307, 51, 9)
text('5', 320, 43, 6)
text('Another note.', 324, 40, 9)
const key = PDFName.of('Hfootnote.1')
const destinations = pdf.context.obj({})
destinations.set(key, pdf.context.obj([sheet.ref, PDFName.of('XYZ'), 324, 71, null]))
pdf.catalog.set(PDFName.of('Dests'), destinations)
sheet.node.addAnnot(
  pdf.context.register(
    pdf.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [177, 650, 184, 661],
      Border: [0, 0, 0],
      Dest: key,
    }),
  ),
)
const file = { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) }
const { browser, page, go, open, errors, externalRequests } = await launch()
try {
  await go()
  await open(file)
  const main = page.locator('.mainview')
  const source = main.getByRole('button', { name: 'Preview Footnote 4' })
  await source.hover()
  const peek = page.locator('.footnote-peek')
  await peek.locator('canvas').waitFor()
  assert.ok((await peek.boundingBox()).height < 125)
  const origin = await main.evaluate((el) => el.scrollTop)
  const shape = (el) => el.width / el.height
  const preview = await peek.locator('canvas').evaluate(shape)
  await source.click()
  const card = page.locator('.stack-item[data-kind="footnote"]')
  const canvas = card.locator('canvas')
  await canvas.waitFor()
  assert.equal(await card.locator('.sideview').count(), 0)
  assert.ok(Math.abs((await canvas.evaluate(shape)) - preview) < 0.15)
  assert.match(
    await card.getByRole('img').getAttribute('aria-label'),
    /^(?:4\s*)?This is the selected footnote\. Just these two lines should appear\.$/,
  )
  await card.getByRole('button', { name: 'Enlarge Footnote 4' }).click()
  await page.getByRole('dialog').getByRole('img').waitFor()
  await page.keyboard.press('Escape')
  await card.locator('.stack-toggle').click()
  await source.click()
  await canvas.waitFor()
  assert.equal(await card.count(), 1)
  assert.equal(await main.evaluate((el) => el.scrollTop), origin)
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log('Footnote hover, pin, enlargement, deduplication and reading position passed')
} finally {
  await browser.close()
}
