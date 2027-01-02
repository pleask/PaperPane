import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { launch } from './browser.mjs'

const left = [
  'The first study scored the answered items only.',
  'We excluded all 50 unanswered questions.',
  'There were 180 correct responses and 20 errors.',
  'The first study therefore reported 90% accuracy.',
  'This measures how often an attempted answer',
  'was correct. There is no penalty for a blank.',
  'Both studies used the same answer key.',
]
const right = [
  'The second study scored every question.',
  'We counted all 50 unanswered items as errors.',
  'We kept 250 questions in the denominator.',
  'The second study therefore reported 72% accuracy.',
  'This measures the fraction of the full test',
  'answered correctly, including any omissions.',
  'Both studies used the same answer key.',
]

// Identical printed pages. Many PDF writers alternate columns in their
// text stream while others emit the left column and then the right.
async function paper(alternate) {
  const doc = await PDFDocument.create()
  doc.setTitle(alternate ? 'Scoring incomplete responses' : 'A comparison of two scoring rules')
  const serif = await doc.embedFont(StandardFonts.TimesRoman)
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold)
  const sans = await doc.embedFont(StandardFonts.HelveticaBold)
  const p = doc.addPage([600, 800])
  const plum = rgb(0.38, 0.26, 0.45),
    teal = rgb(0.03, 0.4, 0.37),
    ink = rgb(0.19, 0.15, 0.23)
  function write(text, x, y, font, size, color = ink) {
    p.drawText(text, { x, y: 800 - y, font, size, color })
  }
  write('METHODS      /      READING EXAMPLE', 48, 49, sans, 9, plum)
  write('Scoring incomplete responses', 48, 90, bold, 24)
  write(
    'Both studies found 180 correct answers. Why did the reported accuracy fall from 90% to 72%?',
    48,
    118,
    serif,
    12,
  )
  write('Answered questions', 48, 166, bold, 14, plum)
  write('All questions', 319, 166, bold, 14, teal)
  const runs = left.map((text, i) => [
    [text, 48, 190 + i * 16, serif, 10.6],
    [right[i], 319, 190 + i * 16, serif, 10.6],
  ])
  for (const run of alternate ? runs.flat() : [...runs.map((r) => r[0]), ...runs.map((r) => r[1])])
    write(...run)
  write('One set of answers, two scores', 48, 327, bold, 16, plum)
  for (const [i, n] of [90, 72].entries()) {
    const color = i ? teal : plum
    write(i ? 'All questions' : 'Answered only', 48, 364 + 37 * i, sans, 10)
    p.drawRectangle({ x: 160, y: 435 - 37 * i, width: n * 3.5, height: 13, color })
    write(n + '%', 504, 364 + 37 * i, sans, 13, color)
  }
  write(
    'Figure 1. The second score includes the 50 unanswered items. Both scores use the same answer key.',
    48,
    436,
    serif,
    11,
  )
  write('Fictional data', 48, 496, sans, 9, plum)
  return {
    name: alternate ? 'alternating.pdf' : 'by-column.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  }
}

const { page, browser, go, open, snap, errors, externalRequests } = await launch(1300, 875)
page.setDefaultTimeout(20000)
const main = page.locator('.mainview')
const popup = page.locator('.selection-popover')
const action = (name) => popup.getByRole('button', { name, exact: true })
async function box(el) {
  await el.waitFor()
  const b = await el.boundingBox()
  assert.ok(b)
  return b
}
async function line(text, view = main) {
  const b = await box(view.locator('.textLayer span').filter({ hasText: text }).first())
  return { ...b, y: b.y + b.height / 2 }
}
async function drag(x, y, u, v) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(u, v, { steps: 10 })
  await page.mouse.up()
  await popup.waitFor()
}
async function margin(side, from = 1, to = 3, view = main) {
  const rows = side === 'left' ? left : right
  const b = await box(view.locator('.margin-handle[data-edge="' + side + '"]').first())
  const x = b.x + b.width / 2
  await drag(x, (await line(rows[from], view)).y, x, (await line(rows[to], view)).y)
}
async function copy() {
  await action('Copy selection').click()
  await popup.waitFor({ state: 'hidden' })
  return page.evaluate(() => window.copied)
}
const selected = (rows) => rows.slice(1, 4).join(' ')
async function direct(rows, reverse = false, view = main) {
  const a = await line(rows[1], view),
    b = await line(rows[3], view)
  const points = [a.x + 0.6, a.y, b.x + b.width - 0.6, b.y]
  if (reverse) points.push(...points.splice(0, 2))
  await drag(...points)
  const native = await page.evaluate(() => window.getSelection().toString().trim().replace(/\s+/g, ' '))
  assert.equal(native, selected(rows))
}

try {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    }),
  )
  await go()
  for (const alternate of [true, false]) {
    await open(await paper(alternate))
    await page.waitForFunction(
      (name) => document.title.includes(name),
      alternate ? 'Scoring incomplete responses' : 'A comparison of two scoring rules',
    )
    await main.locator('.page[data-index="2"]').first().waitFor()
    await direct(left)
    assert.equal(await copy(), selected(left))
    await direct(right, true)
    if (alternate) await snap('columns-native')
    assert.equal(await copy(), selected(right))

    const last = await line(left.at(-1)),
      first = await line(right[0])
    await drag(last.x + 0.6, last.y, first.x + first.width - 0.6, first.y)
    assert.equal(await copy(), left.at(-1) + ' All questions ' + right[0])

    const sheet = await box(main.locator('.page').first())
    const marginBox = await box(main.locator('.margin-handle[data-edge=left]'))
    await page.mouse.move(marginBox.x + marginBox.width / 2, (await line(left[1])).y)
    const preview = await box(main.locator('.margin-band'))
    assert.ok(preview.width < sheet.width * 0.55)
    await margin('left')
    assert.equal(await action('Left column').getAttribute('aria-pressed'), 'true')
    let band = await box(main.locator('.margin-band'))
    assert.ok(band.x + band.width < sheet.x + sheet.width * 0.55)
    if (alternate) await snap('columns-left')
    assert.equal(await copy(), selected(left))
    await margin('right', 3, 1)
    assert.equal(await action('Right column').getAttribute('aria-pressed'), 'true')
    band = await box(main.locator('.margin-band'))
    assert.ok(band.x > sheet.x + sheet.width * 0.45)
    assert.equal(await copy(), selected(right))

    await margin('left')
    await action('Full width').click()
    band = await box(main.locator('.margin-band'))
    assert.ok(Math.abs(band.width - sheet.width) < 1)
    if (alternate) await snap('columns-full')
    await action('Left column').click()
    assert.equal(await copy(), selected(left))
    await page.keyboard.down('Shift')
    await margin('right')
    await page.keyboard.up('Shift')
    assert.equal(await action('Full width').getAttribute('aria-pressed'), 'true')
    assert.equal(await copy(), selected(left) + ' ' + selected(right))
  }
  const clips = page.locator('.railcontent [data-kind=region]')
  const pin = async (side, count) => {
    await margin(side)
    await action('Add to sidebar').click()
    await clips.nth(count - 1).waitFor()
    await clips.first().locator('.clip-image canvas').waitFor()
    assert.equal(await clips.count(), count)
  }
  await pin('left', 1)
  await pin('right', 2)
  await pin('left', 2)
  await clips.first().locator('.stack-open').click()
  const mark = await box(main.locator('.mark').first())
  const target = await box(main.locator('.page').first())
  assert.ok(mark.width < target.width * 0.55)
  await page.getByRole('button', { name: 'Return to p. 1' }).first().click()
  await page.locator('.toolbar').getByRole('button', { name: 'Zoom out' }).click()
  await page.waitForFunction(
    (before) => document.querySelector('.mainview .page')?.offsetWidth < before,
    target.width - 5,
  )
  await pin('right', 2)

  await margin('left')
  await action('Note').click()
  const editor = page.locator('.note-editor')
  assert.equal(await editor.locator('.note-quote').innerText(), selected(left))
  await editor
    .getByRole('textbox', { name: 'Note text' })
    .fill('Only answered questions count toward this score.')
  await editor.getByRole('button', { name: 'Done', exact: true }).click()
  const waitForNotes = (count) =>
    page.waitForFunction((n) => document.querySelectorAll('.mainview .note-pin').length === n, count)
  await waitForNotes(1)
  const bounds = await box(main.locator('.page').first())
  const ink = await box(main.locator('.note-ink').first())
  assert.ok(ink.x + ink.width < bounds.x + bounds.width * 0.55)
  await direct(right, true)
  await action('Highlight in Notes').click()
  await waitForNotes(2)
  const marks = await Promise.all((await main.locator('.note-ink').all()).map(box))
  assert.equal(marks.filter((rect) => rect.x < bounds.x + bounds.width * 0.45).length, 1)
  assert.ok(marks.some((rect) => rect.x > bounds.x + bounds.width * 0.45))
  const pins = await Promise.all((await main.locator('.note-pin').all()).map(box))
  assert.ok(pins.some((rect) => rect.x > bounds.x + bounds.width * 0.9))
  assert.ok(pins.some((rect) => rect.x < bounds.x + bounds.width * 0.1))
  await snap('columns-clips')
  // Identical text aligned in both columns should produce separate highlights.
  for (const [side, count] of [
    ['left', 1],
    ['right', 2],
  ]) {
    const handle = await box(main.locator('.margin-handle[data-edge=' + side + ']'))
    const last = await line(left.at(-1))
    await page.mouse.click(handle.x + handle.width / 2, last.y)
    await action('Highlight in Notes').click()
    await waitForNotes(count + 2)
  }
  // A directly selected quote can also be saved from both sides at once.
  const twins = main.locator('.textLayer span').filter({ hasText: left.at(-1) })
  const passages = page.locator('.stack-item[data-kind=passage]')
  for (const i of [0, 1]) {
    const b = await box(twins.nth(i))
    const y = b.y + b.height / 2
    await drag(b.x + 0.6, y, b.x + b.width - 0.6, y)
    assert.equal(await page.evaluate(() => window.getSelection().toString().trim()), left.at(-1))
    await action('Add to sidebar').click()
    await passages.nth(i).waitFor()
  }
  await page.keyboard.press('Control+Shift+o')
  await open(await paper(true))
  const side = page.locator('[data-kind=paper] .sideview').first()
  await side.locator('.page[data-index="2"]').first().waitFor()
  await direct(left, false, side)
  assert.equal(await copy(), selected(left))
  await margin('right', 1, 3, side)
  assert.equal(await copy(), selected(right))

  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log('Two-column reading order, native selections, both margins and full width passed')
} catch (error) {
  console.log(
    await page.title(),
    await main.locator('.textLayer span').evaluateAll((all) => all.map((a) => a.textContent)),
  )
  await snap('columns-ui-failed')
  throw error
} finally {
  await browser.close()
}
