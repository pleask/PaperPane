import { _electron as electron } from 'playwright'
import { resolve, join } from 'node:path'
import { mkdtemp, copyFile, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'

const root = await mkdtemp(resolve('work/companion-'))
const digest = (data) => createHash('sha256').update(data).digest('hex')
const pdf = join(root, 'paper.pdf')
const html = join(root, 'snapshot.html')
await copyFile('public/guide.pdf', pdf)
const server = createServer((_, res) => {
  leaks++
  res.end()
})
let leaks = 0
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const tracker = 'http://127.0.0.1:' + server.address().port + '/never'
const pageHTML =
  '<!doctype html><title>Offline example</title>' +
  '<style>body{display:none}</style><link rel=stylesheet href="' +
  tracker +
  '"><script>fetch("' +
  tracker +
  '")</script>' +
  '<main><h1>The offline article</h1><p id=target>Interesting words in this passage are visible offline, including <strong>important details.</strong></p>' +
  '<p><a href="#end">Jump to the final annotation</a></p>' +
  '<p id="long">' +
  'This paragraph wraps to fit the reader while its font stays the same size. '.repeat(8) +
  '</p><table><tr><th>Group</th><th>Count</th></tr><tr><td>Control</td><td>24</td></tr></table>' +
  '<table id="wide"><tr>' +
  Array.from({ length: 18 }, (_, i) => '<td>Measurement' + i + '</td>').join('') +
  '</tr></table>' +
  '<p><a href="javascript:alert(1)">Untrusted link</a></p>' +
  '<img src="' +
  tracker +
  '" onerror="fetch(this.src)"><iframe src="' +
  tracker +
  '"></iframe><form><input value="Private text"></form>' +
  '<p>Second paragraph with lots of discussion and a <a href="https://example.com/explain">reference link</a>.</p>'.repeat(
    60,
  ) +
  '<p id=end>Another annotation near the end.</p></main>'
await writeFile(html, pageHTML)
await writeFile(join(root, 'info.yaml'), 'title: A paper\nfiles: [paper.pdf, snapshot.html]\n')
const pdfHash = digest(await readFile(pdf))
const item = (parent, key, text, position, type = 2) => ({
  type: 'annotation',
  parent,
  key,
  createdBy: 'A colleague',
  annotation: {
    parentItemID: parent,
    type,
    position: JSON.stringify(position),
    comment: text,
    color: '#ff6666',
    text: type === 1 ? 'Highlighted text' : null,
  },
})
const archive = JSON.stringify({
  entry: 'RECORD01',
  attachments: [
    { key: 'PDF00001', file: 'paper.pdf', sha256: pdfHash },
    { key: 'HTML0001', file: 'snapshot.html', sha256: digest(pageHTML) },
  ],
  records: [
    { type: 'attachment', itemID: 1, parent: 3, key: 'PDF00001' },
    { type: 'attachment', itemID: 2, parent: 3, key: 'HTML0001' },
    { type: 'note', key: 'GENERAL1', parent: 3, createdBy: 'A colleague' },
    item(1, 'COMMENT1', 'Pinned to the page', { pageIndex: 0, rects: [[300, 500, 320, 520]] }),
    item(
      1,
      'COMMENT2',
      'Important passage',
      {
        pageIndex: 0,
        rects: [
          [20, 300, 170, 316],
          [20, 284, 159, 300],
        ],
      },
      1,
    ),
    item(2, 'COMMENT3', 'On a web paragraph', { type: 'CssSelector', value: '#target' }),
    item(2, 'COMMENT4', 'At the bottom of this page', { type: 'CssSelector', value: '#end' }),
  ],
})
await writeFile(join(root, '.zotero.json'), archive)
await writeFile(join(root, 'Zotero notes.md'), '# General notes\n\nMy item note')
const instance = await electron.launch({ args: ['.', '--hidden-test', pdf], timeout: 16000 })
try {
  const page = await instance.firstWindow()
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  page.setDefaultTimeout(12000)
  const open = async (file) =>
    instance.evaluate(({ app }, name) => app.emit('open-file', { preventDefault() {} }, name), file)
  const menu = async (action) =>
    instance.evaluate(
      ({ Menu }, label) =>
        Menu.getApplicationMenu()
          .items.flatMap((i) => i.submenu?.items || [])
          .find((i) => i.label === label)
          .click(),
      action,
    )
  const pins = page.locator('.mainview .note-pin')
  const privacy = page.getByRole('checkbox', { name: /Share new notes/ })
  const entry = page.getByRole('textbox', { name: 'Note text' })
  const doc = page.locator('.mainview')
  const shot = async (name) => page.screenshot({ scale: 'css', path: resolve('work/' + name + '.png') })
  try {
    await pins.first().waitFor()
    assert.equal(await pins.count(), 2)
    assert.equal(await doc.locator('.note-ink').count(), 2)
    assert.ok(parseFloat(await pins.first().evaluate((el) => el.style.left.split(',')[1])) > 25)
    const tip = page.getByRole('tooltip')
    await pins.first().hover()
    await tip.getByText('Pinned to the page', { exact: true }).waitFor()
    assert.match(await tip.innerText(), /A colleague/)
    assert.equal(await page.locator('.notebook').count(), 0)
    await shot('pin-preview')
    await page.keyboard.press('Escape')
    await tip.waitFor({ state: 'hidden' })
    await pins.nth(1).hover()
    await tip.getByText('Important passage', { exact: true }).waitFor()
    assert.match(await tip.innerText(), /Highlighted text/)
    await page.mouse.move(5, 8)
    await tip.waitFor({ state: 'hidden' })
    const ink = doc.locator('.note-ink').first()
    await ink.scrollIntoViewIfNeeded()
    const r = await ink.boundingBox()
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await tip.getByText('Important passage', { exact: true }).waitFor()
    await pins.first().hover()
    await tip.getByText('Pinned to the page', { exact: true }).waitFor()
    await pins.first().click()
    await tip.waitFor({ state: 'hidden' })
    await page.getByText('Pinned to the page', { exact: true }).waitFor()
    assert.match(await page.locator('.note-readonly').innerText(), /A colleague/)
    assert.equal(await entry.count(), 0)
    await page.locator('.note-back').click()
    await page.getByText('My item note', { exact: true }).waitFor()
    assert.equal(await page.locator('.note-result').count(), 3)
    await menu('New note')
    await entry.fill('Private draft')
    await page.locator('.note-done').click()
    await page
      .locator('.note-back')
      .click({ timeout: 300 })
      .catch(() => {})
    if (!(await privacy.count())) await menu('Notes')
    assert.equal((await readdir(root)).filter((s) => s.includes('paperpane-')).length, 0)
    await privacy.check()
    await menu('New note')
    await entry.fill('Folder comment')
    await entry.pressSequentially(' with rapidly typed text')
    await page.getByText('Saved beside file', { exact: true }).waitFor()
    const json = (await readdir(root)).find((s) => s.startsWith('paper.pdf.paperpane-'))
    assert.ok(json)
    const saved = await readFile(join(root, json), 'utf8')
    assert.ok(
      !saved.includes('Private draft') && !saved.includes('Pinned to the page') && !saved.includes(root),
    )
    assert.equal(JSON.parse(saved).notes[0].text, 'Folder comment with rapidly typed text')
    await page.locator('.note-done').click()
    await open(html)
    const web = page.locator('.mainview.web-view[data-ready=true]')
    const article = web.locator('.web-content')
    const paragraph = article.locator('[data-pp-anchor="long"]')
    const target = article.locator('[data-pp-anchor="target"]')
    const end = article.locator('[data-pp-anchor="end"]')
    await target.getByText('important details.', { exact: true }).waitFor()
    assert.match(await target.innerText(), /Interesting words/)
    await article.getByRole('cell', { name: '24' }).waitFor()
    assert.equal(await web.locator('.textLayer, .page, canvas').count(), 0)
    assert.equal(
      await article
        .locator(
          'iframe, script, form, input, link, style, [onerror], [onclick], img[src^="http"], a[href^="javascript:"], #target',
        )
        .count(),
      0,
    )
    assert.equal(await article.locator('a[href="https://example.com/explain"]').count(), 60)
    await pins.first().waitFor()
    assert.equal(await pins.count(), 2)
    // The same text wraps into more lines in a narrow window. Resizing a
    // printed PDF would shrink each glyph and keep the line breaks fixed.
    const layout = async () =>
      paragraph.evaluate((p) => ({
        height: p.getBoundingClientRect().height,
        font: getComputedStyle(p).fontSize,
      }))
    const resize = async (width) =>
      instance.evaluate(({ BrowserWindow }, width) => {
        const win = BrowserWindow.getAllWindows().find(
          (w) => !w.isDestroyed() && w.webContents.getURL().includes('index.html'),
        )
        if (!win || win.isVisible()) throw Error('Expected a hidden reader')
        win.setSize(width, 816)
      }, width)
    const wide = await layout()
    await resize(890)
    await page.waitForFunction(
      (height) =>
        document.querySelector('.web-content [data-pp-anchor="long"]')?.getBoundingClientRect().height >
        height,
      wide.height,
    )
    assert.equal((await layout()).font, wide.font)
    assert.ok(await web.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    for (const scheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForFunction((scheme) => {
        const text = document.querySelector('.mainview .web-content [data-pp-anchor="long"]')
        if (!text) return false
        const brightness = (colour) =>
          colour
            .match(/[0-9.]+/g)
            .slice(0, 3)
            .reduce((a, b) => a + Number(b), 0) / 3
        let parent = text
        while (parent && getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)')
          parent = parent.parentElement
        if (!parent) return false
        const contrast =
          brightness(getComputedStyle(text).color) - brightness(getComputedStyle(parent).backgroundColor)
        return scheme === 'dark' ? contrast > 100 : contrast < -100
      }, scheme)
      if (scheme === 'dark') {
        const colour = () => web.evaluate((el) => getComputedStyle(el).backgroundColor)
        const dark = await colour()
        const toggle = async () => {
          await page.locator('.titlebutton').click()
          await page.getByRole('menuitemcheckbox', { name: 'Keep original page colours' }).click()
        }
        await toggle()
        assert.equal(await colour(), 'rgb(255, 255, 255)')
        assert.equal(
          await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
          'dark',
        )
        await toggle()
        assert.equal(await colour(), dark)
      }
    }
    const beforeJump = page.url()
    await article.locator('a[href="https://example.com/explain"]').first().click()
    const confirm = page.getByRole('dialog', { name: 'Open external link?' })
    await confirm.getByText('https://example.com/explain', { exact: true }).waitFor()
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await article.locator('a[href="#end"]').click()
    await page.waitForFunction(() => {
      const view = document.querySelector('.mainview.web-view')
      const box = view?.querySelector('[data-pp-anchor="end"]')?.getBoundingClientRect()
      return (
        box &&
        view.scrollTop > view.clientHeight &&
        box.top >= view.getBoundingClientRect().top &&
        box.bottom <= view.getBoundingClientRect().bottom + 1
      )
    })
    assert.equal(page.url(), beforeJump)
    const tailPin = web.getByRole('button', { name: /At the bottom of this page/ })
    const targetPin = web.getByRole('button', { name: /On a web paragraph/ })
    const checkPin = async (pin, element) => {
      const r = await pin.boundingBox()
      const text = await element.boundingBox()
      assert.ok(
        r && text && r.y + r.height >= text.y - 8 && r.y <= text.y + text.height + 8,
        'The marker follows its source paragraph after reflow',
      )
    }
    await checkPin(tailPin, end)
    await resize(1440)
    await page.waitForFunction(
      (height) =>
        document.querySelector('.mainview .web-content [data-pp-anchor="long"]').getBoundingClientRect()
          .height <= height,
      wide.height,
    )
    await web.evaluate((el) => {
      el.scrollTop = 0
    })
    await checkPin(targetPin, target)
    await page.locator('.toolbar button[aria-label^="Find"]').first().click()
    // Find must reveal the matching cell as well as scrolling the article.
    await page.locator('.drawer input').fill('Measurement16')
    await page.locator('.drawer .navrow').filter({ hasText: 'Measurement16' }).first().waitFor()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => {
      const table = document.querySelector('.mainview [data-pp-anchor="wide"]')
      const mark = document.querySelector('.mainview .mark')?.getBoundingClientRect()
      const bounds = table?.getBoundingClientRect()
      return (
        table?.scrollLeft > 0 &&
        mark?.width > 0 &&
        mark.left >= bounds.left &&
        mark.right <= bounds.right
      )
    })
    await page.locator('.drawer input').fill('Another annotation')
    await page.locator('.drawer .navrow').filter({ hasText: 'Another annotation' }).first().waitFor()
    await page.keyboard.press('Enter')
    await web.locator('.mark').first().waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.drawer').waitFor({ state: 'hidden' })
    await target.scrollIntoViewIfNeeded()
    const { start, finish } = await target.evaluate((el) => {
      const selection = document.createRange()
      selection.selectNodeContents(el)
      const lines = Array.from(selection.getClientRects())
      const first = lines[0],
        last = lines.at(-1)
      return {
        start: [first.left + 1, first.top + first.height / 2],
        finish: [last.right, last.top + last.height / 2],
      }
    })
    await page.mouse.move(...start)
    await page.mouse.down()
    await page.mouse.move(...finish, { steps: 18 })
    await page.mouse.up()
    await page.locator('.selection').getByRole('button', { name: 'Add to sidebar' }).click()
    const kept = page.locator('.stack-item[data-kind="passage"]')
    const excerpt = kept.locator('.section-view .web-content')
    await excerpt.locator('strong').waitFor()
    assert.equal(await excerpt.innerText(), await target.innerText())
    assert.ok((await excerpt.boundingBox()).height > 10)
    await kept.locator('.stack-remove').click()
    await kept.waitFor({ state: 'detached' })
    const handle = await web.locator('.margin-handle[data-edge="right"]').boundingBox()
    const text = await target.boundingBox()
    await page.mouse.click(handle.x + handle.width / 2, text.y + 15)
    await page.locator('.selection').getByRole('button', { name: 'Add to sidebar' }).waitFor()
    assert.match(await page.evaluate(() => window.getSelection().toString()), /^Interesting words/)
    await page
      .locator('.selection')
      .getByRole('button', { name: /Close explanation|Cancel explanation/ })
      .click()
    await targetPin.hover()
    await tip.getByText('On a web paragraph').waitFor()
    await page.mouse.wheel(0, 45)
    await tip.waitFor({ state: 'hidden' })
    await targetPin.click()
    await page.getByText('On a web paragraph', { exact: true }).waitFor()
    await shot('snapshot-reader')
    await page.locator('.note-back').click()
    await page.getByText('At the bottom of this page', { exact: true }).waitFor()
    const tail = page.locator('.note-result').filter({ hasText: 'At the bottom of this page' })
    assert.doesNotMatch(await tail.innerText(), /p\. \d+\b/)
    await privacy.check()
    await menu('New note')
    await entry.fill('A comment on the saved website')
    await page.getByText('Saved beside file', { exact: true }).waitFor()
    assert.ok((await readdir(root)).some((n) => n.startsWith('snapshot.html.paperpane-')))
    await open(pdf)
    await page.locator('.mainview .note-ink').first().waitFor()
    assert.equal(await pins.count(), 4)
    const ownPin = pins.and(page.getByRole('button', { name: /Private draft/ }))
    await ownPin.hover()
    await tip.getByText('Private draft', { exact: true }).waitFor()
    const rect = await tip.boundingBox()
    assert.ok(
      rect.x >= 0 && rect.y >= 0 && rect.y + rect.height <= (await page.evaluate(() => innerHeight)),
    )
    await page.mouse.move(2, 2)
    await tip.waitFor({ state: 'hidden' })
    assert.equal(await readFile(join(root, '.zotero.json'), 'utf8'), archive)
    assert.equal(digest(await readFile(pdf)), pdfHash)
    assert.equal(await readFile(html, 'utf8'), pageHTML)
    assert.equal(
      await instance.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.isVisible()),
      ),
      false,
    )
    assert.equal(leaks, 0)
    assert.deepEqual(errors, [])
    console.log(
      'Verified PDF coordinates, native HTML reflow, fragment links, colour preferences, wide tables, margin selection, web anchors, unplaced notes, private notes, portable saves, network isolation and unchanged originals.',
    )
  } catch (error) {
    await shot('companions-fail')
    console.error((await page.locator('body').innerText()).slice(-700))
    throw error
  }
} finally {
  server.close()
  await instance.close()
  await rm(root, { recursive: true, force: true })
}
