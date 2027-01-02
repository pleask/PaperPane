import assert from 'node:assert/strict'
import { PDFDocument, PDFName } from 'pdf-lib'
import { launch } from './browser.mjs'

// Everything in this test is local, including the paper and the search replies.
const title = 'An Invented Experiment on Matching Images and Text'
const other = 'Learning About Representations of More Images'
const main = await PDFDocument.create()
main.setTitle('A short note on image retrieval')
const first = main.addPage([612, 792])
first.drawText('A short note on image retrieval', { x: 60, y: 720, size: 22 })
first.drawText('We compared CLIP with our image search baseline. [1]', { x: 60, y: 660, size: 13 })
first.drawText('Other experiments used PICT and TARGET.', { x: 60, y: 635, size: 13 })
first.drawText('We also tested DELAY and MISSING.', { x: 60, y: 610, size: 13 })
first.drawText('[1] We set b1 = 0.9, b2 = 0.999, with a batch of 64.', { x: 60, y: 556, size: 13 })
first.drawText('References', { x: 60, y: 500, size: 16 })
first.drawText('[1] Smith, A. et al. ' + title + '.', { x: 60, y: 465, size: 10 })
first.drawText('Proceedings of a synthetic conference, 2021. arXiv:2103.00020.', {
  x: 60,
  y: 452,
  size: 10,
})
const key = PDFName.of('cite.synthetic')
const dest = main.context.obj({})
dest.set(key, main.context.obj([first.ref, PDFName.of('XYZ'), 60, 478, null]))
main.catalog.set(PDFName.of('Dests'), dest)
const link = main.context.obj({
  Type: 'Annot',
  Subtype: 'Link',
  Rect: [348, 658, 370, 674],
  Border: [0, 0, 0],
  Dest: key,
})
const inline = main.context.obj({
  Type: 'Annot',
  Subtype: 'Link',
  Rect: [60, 554, 75, 570],
  Border: [0, 0, 0],
  Dest: key,
})
first.node.set(
  PDFName.of('Annots'),
  main.context.obj([main.context.register(link), main.context.register(inline)]),
)
async function source(title, term) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.addPage([612, 792]).drawText(title, { x: 41, y: 715, size: 17 })
  const page = doc.addPage([612, 792])
  page.drawText('1   Method', { x: 68, y: 705, size: 18 })
  for (let i = 0; i < 31; i++) {
    page.drawText(
      i === 12
        ? term + ' learns how to match images with text.'
        : i === 15 && term === 'CLIP'
          ? 'The decay rates control moving averages.'
          : 'The protocol compares each photograph.',
      { x: 68, y: 680 - i * 14, size: 11 },
    )
    page.drawText('An unrelated column must stay outside.', { x: 322, y: 680 - i * 14, size: 11 })
  }
  return Array.from(await doc.save())
}

const { page, browser, go, snap, errors, externalRequests } = await launch(1290, 790)
const popup = page.locator('.selection')
const pdf = page.locator('.mainview')
const pinned = page.locator('.answer-view')
const calls = () => page.evaluate(() => window.demo.events)
async function highlight(text) {
  const el = pdf.locator('.textLayer span').filter({ hasText: text }).first()
  await el.evaluate((span, text) => {
    const start = span.textContent.indexOf(text)
    const range = document.createRange()
    range.setStart(span.firstChild, start)
    range.setEnd(span.firstChild, start + text.length)
    const s = window.getSelection()
    s.removeAllRanges()
    s.addRange(range)
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, text)
  await popup.waitFor()
}
const done = () => page.locator('.selection[data-status="complete"]').waitFor()
try {
  await page.addInitScript(
    ({ root, cited, extra, title, other }) => {
      const events = []
      const packets = { root, cited, extra }
      const file = (id) => ({ id, name: id + '.pdf', data: new Uint8Array(packets[id]) })
      const gap = { summary: '', findings: [], limitation: 'No further information.' }
      window.demo = { events }
      window.paperPane = {
        initial: async () => 'root',
        recent: async () => [],
        read: async (id) => file(id),
        watch: async () => {},
        command: () => {},
        changed: () => {},
        onOpen: () => {},
        planResearch: async ({ definition, references, selected, evidence, gap: missing }, token) => {
          events.push(['plan', selected, definition])
          if (selected === '0.9') throw Error('Planner timeout')
          if (/^b[12] =/.test(selected)) {
            const ref = references.find((r) => r.title === title)
            if (!missing?.includes('control') || !evidence[0].refs.includes(ref.id))
              throw Error('Missing source lead')
            return {
              query: 'settings',
              targets: [{ id: ref.id, query: 'decay rates moving averages', topic: 'rates' }],
              backgroundTitle: title,
            }
          }
          if (selected === 'DELAY') {
            window.demo.token = token
            return new Promise((resolve) => {
              window.demo.resume = () => resolve({ query: '', targets: [], backgroundTitle: other })
            })
          }
          if (selected === 'CLIP') {
            const ref = references.find((r) => r.title === title)
            if (!evidence[0].refs.includes(ref.id)) throw Error('Missing neighbouring reference')
            return {
              query: 'CLIP',
              targets: [{ id: ref.id, query: 'CLIP', topic: 'CLIP' }],
              backgroundTitle: title,
            }
          }
          return { query: selected, targets: [], backgroundTitle: selected === 'PICT' ? other : '' }
        },
        cancelResearch: async (token) => events.push(['cancel', token === window.demo.token]),
        publication: async (url) => {
          events.push(['link', url])
          return file('cited')
        },
        findPaper: async (title) => {
          events.push(['search', title])
          return file('extra')
        },
        answerResearch: async ({ selected, evidence, nearby }) => {
          if (/^b[12] =/.test(selected) || ['0.999', '0.9'].includes(selected)) {
            const source = evidence.find((e) => e.source !== 'main' && e.text.includes('decay rates'))
            events.push(['settings', selected, !!source])
            if (source)
              return {
                summary: '',
                findings: [
                  {
                    heading: '',
                    answer: 'These decay rates control the moving averages.',
                    evidence: selected === '0.999' ? [evidence[0].id, source.id] : [source.id],
                  },
                ],
                limitation: selected.includes('batch') ? 'This source does not explain batch size.' : '',
              }
            if (selected === 'b2 = 0.999') {
              const ref = nearby?.find((r) => r.title === title)
              if (!ref) throw Error('Missing linked PDF')
              return {
                ...gap,
                limitation: 'What do the settings control?',
                lookup: { id: ref.id, query: 'unmatchedkeyword', arxiv: '' },
              }
            }
            if (selected === '0.999') {
              const ref = nearby?.find((r) => r.title === title)
              if (!ref) return gap
              return { ...gap, lookup: { id: ref.id, query: 'decay rates moving averages', arxiv: '' } }
            }
            if (selected === '0.9') return { ...gap, limitation: 'What do the decay rates control?' }
            return {
              needsSource: true,
              summary: '',
              findings: [
                {
                  heading: '',
                  answer: 'The excerpts give the parameter values but do not explain what they control.',
                  evidence: [evidence[0].id],
                },
              ],
              limitation: '',
            }
          }
          const original = evidence.find((e) => e.source !== 'main' && e.text.includes(selected))
          events.push(['answer', selected, !!original])
          if (!original && selected === 'CLIP')
            return {
              needsSource: true,
              summary: '',
              findings: [
                {
                  heading: '',
                  answer: 'There is no further information about CLIP.',
                  evidence: [evidence[0].id],
                },
              ],
              limitation: '',
            }
          if (!original) return gap
          return {
            summary: '',
            findings: [
              { heading: '', answer: selected + ' pairs images with text.', evidence: [original.id] },
            ],
            limitation: '',
          }
        },
      }
    },
    {
      root: Array.from(await main.save()),
      cited: await source(title, 'CLIP'),
      extra: await source(other, 'PICT'),
      title,
      other,
    },
  )
  await go()
  const origin = await pdf.evaluate((el) => el.scrollTop)
  await highlight('CLIP')
  await done()
  assert.match(await popup.innerText(), /CLIP pairs images/)
  assert.deepEqual(await calls(), [
    ['answer', 'CLIP', false],
    ['plan', 'CLIP', true],
    ['link', 'https://arxiv.org/pdf/2103.00020'],
    ['answer', 'CLIP', true],
  ])
  await popup.getByRole('button', { name: 'Pin explanation' }).click()
  const view = pinned.locator('.section-view')
  await view.locator('.page[data-page="2"][data-ready=true] canvas').waitFor()
  const line = view.locator('.textLayer span').filter({ hasText: 'CLIP' }).first()
  await line.waitFor()
  assert.doesNotMatch(await view.textContent(), /unrelated column/)
  const metrics = await line.evaluate((el) => {
    const clip = el.closest('.section-view'),
      b = clip.getBoundingClientRect(),
      r = el.getBoundingClientRect()
    return [
      b.height <= window.innerHeight * 0.34,
      r.top >= b.top && r.bottom <= b.bottom,
      clip.scrollHeight > clip.clientHeight,
    ]
  })
  assert.deepEqual(metrics, [true, true, true])
  const scrollbar = pinned.getByRole('scrollbar')
  await scrollbar.press('End')
  await page.waitForFunction(
    () =>
      document.querySelector('.answer-view [role=scrollbar]').getAttribute('aria-valuenow') === '100',
  )
  await scrollbar.press('Home')
  await page.waitForFunction(
    () => document.querySelector('.answer-view [role=scrollbar]').getAttribute('aria-valuenow') === '0',
  )
  await snap('definition-cited')
  await highlight('PICT')
  const draft = popup.getByRole('textbox', { name: 'Public search' })
  await draft.waitFor()
  assert.equal(await draft.inputValue(), other)
  await popup.getByRole('button', { name: 'Search publicly' }).click()
  await done()
  assert.match(await popup.innerText(), /PICT pairs images/)
  assert.deepEqual((await calls()).slice(-4), [
    ['answer', 'PICT', false],
    ['plan', 'PICT', true],
    ['search', other],
    ['answer', 'PICT', true],
  ])
  assert.match(await popup.locator('.selection-source').innerText(), /Background/)
  await popup.locator('.selection-source').click()
  const kept = page.locator('[data-kind=passage] .passage-frame')
  await kept.locator('canvas').waitFor()
  assert.equal(await pdf.evaluate((el) => el.scrollTop), origin)
  await highlight('DELAY')
  await page.waitForFunction(() => window.demo.token)
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.demo.resume())
  await highlight('MISSING')
  await done()
  assert.match(await popup.innerText(), /couldn’t verify/)
  assert.ok((await calls()).some((e) => e[0] === 'cancel' && e[1]))
  assert.equal((await calls()).filter((e) => e[0] === 'search').length, 1)
  await page.keyboard.press('Escape')
  // Include a missed first search inside the PDF, a direct nearby
  // source, a planner timeout and a selection with partial support.
  for (const text of [
    'b1 = 0.9, b2 = 0.999,',
    'b2 = 0.999',
    '0.999',
    '0.9',
    'b1 = 0.9, b2 = 0.999, with a batch of 64.',
  ]) {
    const before = (await calls()).length
    await highlight(text)
    await done()
    assert.match(await popup.innerText(), /decay rates control the moving averages/)
    if (text.includes('batch')) assert.match(await popup.innerText(), /does not explain batch size/)
    const sources = popup.locator('.selection-source')
    assert.match(await sources.first().innerText(), /p\. 2/)
    assert.equal(await sources.count(), text === '0.999' ? 2 : 1)
    if (text === '0.999') assert.match(await sources.last().innerText(), /This paper/)
    assert.deepEqual((await calls()).slice(before), [
      ['settings', text, false],
      ...(text === '0.999' ? [] : [['plan', text, true]]),
      ['settings', text, true],
    ])
    await page.keyboard.press('Escape')
    await popup.waitFor({ state: 'hidden' })
  }
  await page.locator('.titlebutton').click()
  await page.getByRole('menuitemcheckbox', { name: 'Look up terms in other papers' }).click()
  const count = (await calls()).length
  await highlight('TARGET')
  await done()
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  await highlight('0.999')
  await done()
  assert.deepEqual((await calls()).slice(count), [
    ['answer', 'TARGET', false],
    ['settings', '0.999', false],
  ])
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log(
    'Definitions checked in cited and independent PDFs, focused line, sidebar, cancellation and opt-out passed',
  )
} catch (e) {
  await snap('definition-fail')
  console.error((await calls())?.slice(-7))
  throw e
} finally {
  await browser.close()
}
