import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { launch } from './browser.mjs'

const { page, browser, errors, externalRequests, snap, btn, open, go, ready } = await launch(1300, 860)
const main = page.locator('.mainview')
const rail = page.locator('.railcontent')
const items = rail.locator('.stack-item')
const item = (kind) => rail.locator('.stack-item[data-kind="' + kind + '"]').first()
const toggle = (kind) => item(kind).locator('.stack-heading button.stack-toggle')
const link = (id) => main.locator('[data-target="' + id + '"]').first()
const scroll = (view = main) => view.evaluate((el) => el.scrollTop)
const indexed = () => main.locator('.page[data-index="2"]').first().waitFor()
const atPage = (n) =>
  page.waitForFunction((n) => document.getElementById('page-input').value === String(n), n)
const shot = (name) => snap('stack-test-' + name)

async function stack(...expected) {
  assert.deepEqual(await items.evaluateAll((els) => els.map((el) => el.dataset.kind)), expected)
  const sidebar = page.locator('.rail')
  assert.equal(await sidebar.locator('.nearby, .tabs, [role=tab], .suggestion, .pinned').count(), 0)
  assert.equal(
    await sidebar
      .getByRole('button', {
        name: /^(?:un)?pin\b|^(?:next|previous) reference|nearby|suggest with chatgpt|find (?:related )?passages|in another PDF|rank with chatgpt/i,
        includeHidden: true,
      })
      .count(),
    0,
  )
  if (!expected.length) assert.equal((await rail.innerText()).trim(), '')
}

async function follow(target, result) {
  // Reveal off-screen links before measuring the reader's position.
  await target.scrollIntoViewIfNeeded()
  const origin = await scroll()
  await target.click()
  await result.waitFor()
  assert.equal(await scroll(), origin, 'Following a link moved the main paper')
  return origin
}

async function add(id, kind, label) {
  const origin = await follow(link(id), toggle(kind).and(page.locator('[aria-expanded=true]')))
  assert.equal(await items.first().getAttribute('data-kind'), kind)
  assert.match(await toggle(kind).innerText(), label)
  return origin
}

async function fold(kind, collapsed) {
  await toggle(kind).click()
  assert.equal(await toggle(kind).getAttribute('aria-expanded'), String(!collapsed))
}

async function remove(kind) {
  await item(kind).locator('.stack-heading button.stack-remove').click()
}

async function checkClip(kind) {
  const card = item(kind)
  const canvas = card.locator('.clip-image canvas')
  await canvas.waitFor()
  assert.equal(await card.locator('.sideview, .textLayer').count(), 0)
  // Each guide object is landscape. A blank canvas or full portrait page should fail.
  const painted = await canvas.evaluate((c) => {
    if (c.width <= c.height) return false
    const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i] < 220 && rgba[i + 3]) return true
    return false
  })
  assert.ok(painted, 'Missing or uncropped ' + kind)
  const width = (await canvas.boundingBox()).width
  await canvas.click()
  const dialog = page.locator('dialog.clip-dialog[open]')
  await dialog.waitFor()
  const enlarged = dialog.locator('canvas')
  await enlarged.waitFor()
  assert.ok((await enlarged.boundingBox()).width > width, 'The dialog should enlarge the clip')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}

async function clickPrinted(locator) {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  const at = await scroll()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  assert.equal(await scroll(), at)
}

async function checkScroll(kind) {
  const view = item(kind).locator('.sideview')
  const before = await scroll(view)
  await view.evaluate((el) => el.scrollBy(0, el.scrollTop > 100 ? -100 : 100))
  const at = await scroll(view)
  assert.ok(Math.abs(at - before) > 50, 'The embedded PDF should scroll independently')
  await fold(kind, true)
  await view.waitFor({ state: 'hidden' })
  await fold(kind, false)
  await view.locator('.page[data-ready=true]').first().waitFor()
  assert.ok(Math.abs((await scroll(view)) - at) < 2, 'Folding the PDF lost its scroll position')
}

// Trackpad movement over a section must pass through to the stack. Moving
// within just this section is an explicit action on its own scrollbar.
async function checkSectionScrolling() {
  const origin = await scroll()
  const section = item('section')
  const view = section.locator('.section-view')
  const bar = section.getByRole('scrollbar')
  await bar.waitFor()
  const before = await scroll(view)
  const box = await view.boundingBox()
  assert.ok((await section.boundingBox()).height <= page.viewportSize().height / 2)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 85)
  await page.waitForFunction(() => document.querySelector('.railcontent').scrollTop > 25)
  assert.equal(await scroll(view), before)
  await rail.evaluate((el) => el.scrollTo(0, 0))
  await bar.press('Home')
  assert.equal(await scroll(view), 0)
  const thumb = await bar.locator('.section-thumb').boundingBox()
  const x = thumb.x + thumb.width / 2
  const y = thumb.y + thumb.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 55, { steps: 5 })
  await page.mouse.up()
  assert.ok((await scroll(view)) > 35)
  assert.equal(await scroll(rail), 0)
  assert.equal(await scroll(), origin)
  await bar.press('End')
  assert.ok(await view.evaluate((el) => Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 2))
  await bar.press('Home')
  assert.equal(await scroll(view), 0)
}

async function selectLine(root = main, text = 'to compare the figure') {
  const line = root.locator('.textLayer span').filter({ hasText: text }).first()
  await line.scrollIntoViewIfNeeded()
  const quote = await line.evaluate(async (element) => {
    // The viewer clears the selection on scroll. Allow that event to run first.
    await new Promise(requestAnimationFrame)
    const range = document.createRange()
    range.selectNodeContents(element)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    return range.toString().trim().replace(/\s+/g, ' ')
  })
  const toolbar = page.locator('.selection')
  await toolbar.waitFor()
  await toolbar.getByRole('button', { name: 'Add to sidebar' }).waitFor()
  await toolbar.getByRole('button', { name: /Copy/ }).waitFor()
  assert.equal(
    await toolbar
      .getByRole('button', { name: /find passages|in another PDF/i, includeHidden: true })
      .count(),
    0,
  )
  return quote
}

// The subsection shares its printed page with its parent, its sibling, and a
// bibliography entry. Check all three boundaries in both reading modes.
async function checkSubsection() {
  const origin = await scroll()
  await btn('Contents').click()
  const outline = page.locator('.drawer')
  await outline.getByRole('button', { name: /^Open Section A\.1 alongside$/i }).click()
  const card = item('section')
  const view = card.locator('.section-view')
  const line = view
    .locator('.textLayer span')
    .filter({ hasText: /Suppose the new method/ })
    .first()
  const outside = /Counting errors|Checking the original claim|Attention Is All You Need/i
  await line.waitFor()
  const slice = view.locator('.section-slice')
  assert.equal(await slice.count(), 1)
  assert.equal(await slice.locator('.page').getAttribute('data-page'), '4')
  assert.equal(await slice.locator('[data-target="equation.1"]').count(), 0)
  const cropped = await slice.evaluate((el) => el.offsetHeight / el.querySelector('.page').offsetHeight)
  assert.ok(cropped > 0.06 && cropped < 0.3, 'A.1 must show only part of its printed page')
  for (const y of [-1e6, 1e6]) {
    await view.evaluate((el, y) => el.scrollTo(0, y), y)
    assert.doesNotMatch(await view.textContent(), outside)
  }
  const quote = await selectLine(view, /Suppose the new method/)
  await btn('Add to sidebar').click()
  await stack('passage', 'section', 'appendix', 'figure', 'table')
  assert.equal(await item('passage').locator('blockquote.clip-passage').innerText(), quote)
  await remove('passage')
  await card.getByRole('button', { name: 'Read extracted text' }).click()
  const transcript = card.locator('.section-view.transcript')
  await transcript.waitFor()
  assert.match(await transcript.innerText(), /Suppose the new method/)
  assert.doesNotMatch(await transcript.innerText(), outside)
  assert.equal(await card.locator('.read-nav').count(), 0)
  await transcript.locator('.inline-link').first().click()
  await line.waitFor()
  assert.equal(await scroll(), origin)
  await remove('section')
}

async function citation(id, author, source) {
  const cite = link(id)
  await cite.scrollIntoViewIfNeeded()
  await cite.hover()
  await page.locator('.peek').filter({ hasText: author }).waitFor()
  const choose = page.locator('.citation-status .primary')
  const origin = await follow(cite, choose)
  assert.equal(await items.first().getAttribute('data-kind'), 'paper')
  assert.match(await item('paper').innerText(), author)
  assert.equal(await item('paper').locator('.sideview').count(), 0)
  if (!source) {
    await remove('paper')
    return
  }
  await choose.click()
  await page.locator('input.citationFile').setInputFiles(source)
  const firstPage = item('paper').locator('.sideview [data-page="1"][data-ready=true]')
  await firstPage.waitFor()
  assert.equal(await scroll(), origin)
  assert.equal(await page.locator('.matchpanel, .citation-status').count(), 0)
  await checkScroll('paper')
  await remove('paper')
  await follow(cite, firstPage)
  await item('paper').getByRole('button', { name: 'Read extracted text' }).click()
  await item('paper').locator('.transcript .inline-link').first().click()
  await firstPage.waitFor()
  assert.equal(await items.first().getAttribute('data-kind'), 'paper')
  assert.equal(await item('paper').locator('.section-view').count(), 0)
  assert.equal(await page.locator('.matchpanel').count(), 0)
  assert.equal(await scroll(), origin)
  await shot('citation')
}

async function goTo(n) {
  await page.locator('#page-input').fill(String(n))
  await page.keyboard.press('Enter')
  await atPage(n)
  await main.locator('.page[data-page="' + n + '"][data-ready=true]').waitFor()
}

async function draft(path, source) {
  await page.keyboard.press('Control+o')
  await open(path)
  await page.waitForFunction(() => !document.title.startsWith('Reading a paper out of order'))
  await ready()
  await indexed()
  await stack()
  await citation('cite.hua2025steering', /Hua/, source)
  if (source) {
    // A link inside the attached two-column PDF addresses the lower left
    // column. The upper left and the entire right column are out of bounds.
    const pdf = item('paper').locator('.sideview')
    await pdf.evaluate((el) => el.scrollTo(0, 4.1 * el.querySelector('.page').offsetHeight))
    const nested = pdf.locator('[data-page="5"] [data-target="subsection.3.3"]')
    const section = item('section').locator('.section-view')
    await follow(nested.first(), section.locator('.textLayer span').first())
    assert.match(await section.textContent(), /The reversal experiment/)
    assert.doesNotMatch(
      await section.textContent(),
      /obtain the steering direction|answers count as failures/,
    )
    await stack('section', 'paper')
    await remove('section')
  }
  await goTo(5)
  await add('appendix.A', 'appendix', /Appendix A/)
  await ready('[data-kind="appendix"] .section-view')
  await shot('draft-appendix')

  // TeX paragraph anchors on this comparison table can point to the foot
  // of the previous page. Each link should still show one complete entry.
  await goTo(6)
  const methods = main.locator('[data-page="6"] .pdf-link[data-target^="section*."]')
  assert.equal(await methods.count(), 6)
  for (let n = 1; n <= 6; n++) {
    const slice = item('section').locator('.section-view')
    await follow(methods.nth(n - 1), slice.locator('.textLayer span').first())
    assert.match(await toggle('section').innerText(), new RegExp('^M' + n + '\\b'))
    const words = (await slice.locator('.textLayer span').allTextContents()).join(' ')
    assert.match(words, new RegExp('^M' + n + '\\.'))
    assert.equal(
      [...words.matchAll(/\bM[1-6]\.\s+[A-Z]/g)].length,
      1,
      'Adjacent paragraphs must stay outside the clip',
    )
    if (n === 3) await shot('draft-method')
    await remove('section')
  }
  await btn('Contents').click()
  await btn('Figures & tables').click()
  await page
    .locator('.drawer')
    .getByRole('button', { name: /^Open Figure 1 alongside$/ })
    .click()
  await item('figure').locator('.clip-image canvas').waitFor()
  await stack('figure', 'appendix', ...(source ? ['paper'] : []))
  await page.setViewportSize({ width: 960, height: 670 })
  await shot('draft-compact')
  console.log('Draft citation, appendix, all six method links and figure directory passed')
}

try {
  await go()
  await indexed()
  // Returning to the start of the page must not pass a reading-position check.
  await main.evaluate((el) => (el.scrollTop = 96))
  await stack()
  await link('figure.1').hover()
  await page.locator('.peek').waitFor()
  await stack()

  const before = await add('figure.1', 'figure', /Figure 1/)
  assert.ok(before > 0)
  await stack('figure')
  await checkClip('figure')
  await link('table.1').hover()
  const aspect = (canvas) => canvas.evaluate((el) => el.width / el.height)
  const preview = page.locator('.table-peek canvas')
  await preview.waitFor()
  await page.waitForFunction(() => document.querySelector('.table-peek canvas')?.width > 300)
  const previewRatio = await aspect(preview)
  await stack('figure')
  await add('table.1', 'table', /Table 1/)
  await stack('table', 'figure')
  await checkClip('table')
  const tableRatio = await aspect(item('table').locator('.clip-image canvas').first())
  assert.ok(Math.abs(previewRatio / tableRatio - 1) < 0.02)
  await shot('clips')
  await add('equation.1', 'equation', /Equation \(?1/)
  await checkClip('equation')
  await stack('equation', 'table', 'figure')
  await fold('figure', true)
  await item('figure').locator('.clip-image').waitFor({ state: 'hidden' })
  await add('figure.1', 'figure', /Figure 1/)
  await stack('figure', 'equation', 'table')
  await remove('equation')
  await stack('figure', 'table')
  assert.equal(await scroll(), before)
  await item('figure').locator('.stack-heading .stack-open').click()
  await atPage(2)
  await btn('Return to p. 1').click()
  await atPage(1)
  assert.equal(await scroll(), before)
  await link('table.1').click({ modifiers: ['ControlOrMeta'] })
  await atPage(3)
  await stack('figure', 'table')
  await btn('Return to p. 1').click()
  await atPage(1)
  assert.equal(await scroll(), before)

  await fold('table', true)
  await page.reload()
  await ready()
  await stack('figure', 'table')
  assert.equal(await toggle('table').getAttribute('aria-expanded'), 'false')
  await item('figure').locator('canvas').waitFor()
  await fold('table', false)
  await item('table').locator('canvas').waitFor()
  console.log('Isolated clips, enlargement, stack order, main return and reload passed')

  const start = await add('appendix.A', 'appendix', /Appendix A/)
  const appendix = item('appendix').locator('.section-view')
  await appendix.locator('[data-page="4"][data-ready=true]').first().waitFor()
  await appendix
    .locator('.textLayer span')
    .filter({ hasText: 'Checking the original claim' })
    .first()
    .waitFor()
  assert.doesNotMatch(await appendix.textContent(), /Attention Is All You Need/)
  await fold('appendix', true)
  await fold('appendix', false)
  await appendix.locator('[data-page="4"][data-ready=true]').first().waitFor()
  assert.equal(await scroll(), start)
  await stack('appendix', 'figure', 'table')
  await shot('appendix')
  const nested = item('appendix').locator('.sideview [data-page="4"] [data-target="equation.1"]')
  await follow(nested.first(), item('equation').locator('.clip-image canvas'))
  await stack('equation', 'appendix', 'figure', 'table')
  await remove('equation')

  await page.keyboard.press('Control+f')
  await page.getByLabel('Find in paper', { exact: true }).fill('Choosing a view')
  await page.locator('.drawer .navrow').first().waitFor()
  await page.keyboard.press('Enter')
  await main.locator('.mark').first().waitFor()
  await atPage(3)
  await page.keyboard.press('Escape')
  await add('section.1', 'section', /Section 1|Half as many mistakes/i)
  const section = item('section').locator('.section-view')
  await section.locator('[data-page="1"][data-ready=true]').first().waitFor()
  await stack('section', 'appendix', 'figure', 'table')
  await checkSectionScrolling()
  await checkScroll('section')
  await section.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await section.locator('[data-page="2"] .textLayer span').first().waitFor()
  assert.doesNotMatch(await section.textContent(), /Keeping a sentence beside the chart|Choosing a view/)
  await item('section').getByRole('button', { name: 'Read extracted text' }).click()
  const text = item('section').locator('.section-view.transcript')
  await text.waitFor()
  assert.match(await text.innerText(), /Half as many mistakes/)
  assert.doesNotMatch(await text.innerText(), /Keeping a sentence beside the chart|Choosing a view/)
  await remove('section')
  await checkSubsection()
  console.log('Section, subsection and appendix bounds passed in PDF and text views')
  await remove('appendix')
  await goTo(1)

  // The printed formula itself is clickable, even in PDFs with a selectable text layer.
  await clickPrinted(main.locator('.object-target[aria-label*="Equation 1"]').first())
  await item('equation').locator('.clip-image canvas').waitFor()
  await stack('equation', 'figure', 'table')
  await remove('equation')

  const quote = await selectLine()
  await btn('Add to sidebar').click()
  assert.equal(await item('passage').locator('blockquote.clip-passage').innerText(), quote)
  await stack('passage', 'figure', 'table')
  assert.equal(await rail.locator('.matchpanel, .sideview').count(), 0)
  await fold('passage', true)
  await clickPrinted(main.locator('.saved-highlight').first())
  await item('passage').locator('blockquote.clip-passage').waitFor()
  await stack('passage', 'figure', 'table')
  await shot('passages')
  console.log('Independent PDF views, ordinary search and exact selections passed')

  // A local copy of the guide stands in for a cited paper. No native bridge or downloads.
  await citation('cite.vaswani2017attention', /Vaswani/, resolve('public/guide.pdf'))
  await stack('paper', 'passage', 'figure', 'table')
  console.log('Offline citation attachment, reopening and full-paper viewing passed')
  if (process.argv[2]) await draft(process.argv[2], process.argv[3])
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(e)
  await shot('failed')
  process.exitCode = 1
} finally {
  await browser.close()
}
