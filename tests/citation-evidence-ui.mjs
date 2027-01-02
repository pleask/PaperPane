import assert from 'node:assert/strict'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { launch } from './browser.mjs'

const claim = 'Tree cover reduced peak temperatures in all districts [1].'
const grouped = 'Cooling persisted after sunset [1, 2].'
const positive = 'Tree cover reduced peak temperatures near the river.'
const caveat = 'The cooling effect was limited to districts with mature tree cover.'
const negative = 'Cooling did not persist after sunset in any of the study sites.'
const duplicate = 'Cooling varied between years in the study districts.'
async function document(title, sheets) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  const serif = await doc.embedFont(StandardFonts.TimesRoman)
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold)
  const sans = await doc.embedFont(StandardFonts.Helvetica)
  for (const [n, rows] of sheets.entries()) {
    const page = doc.addPage([495, 655])
    const draw = (text, y, size, font, color = rgb(0.13, 0.12, 0.16)) =>
      page.drawText(text, { x: 47, y, size, font, color })
    draw(
      'URBAN CLIMATE    /    RESEARCH NOTE                                          ' + (n + 1),
      614,
      9,
      sans,
      rgb(0.32, 0.33, 0.4),
    )
    page.drawLine({
      start: { x: 47, y: 604 },
      end: { x: 448, y: 604 },
      thickness: 0.65,
      color: rgb(0.73, 0.72, 0.77),
    })
    draw(title, 554, 21, bold)
    for (const [y, text, heading] of rows) draw(text, y, heading ? 15 : 12.5, heading ? bold : serif)
  }
  return Array.from(await doc.save())
}

const main = await document('Urban shade and summer temperatures', [
  [
    [507, '1   Neighbourhood differences', true],
    [476, 'Street trees can change the thermal environment of a city. We compared'],
    [459, 'observations from riverside neighbourhoods and the urban fringe.'],
    [428, claim],
    [397, 'These findings have renewed interest in municipal planting programmes.'],
    [351, '2   Evening temperatures', true],
    [320, 'Several reports also describe the duration of this effect.'],
    [303, grouped],
    [272, 'The timing of the final measurement differed between sites.'],
    [215, 'References', true],
    [184, '[1] Lee, M. (2025). Canopy cooling across districts. Urban Climate.'],
    [161, '[2] Park, P. (2024). The seasons of shade. Urban Climate.'],
  ],
])
const source = await document('Canopy cooling across districts', [
  [
    [502, '1   Study design', true],
    [465, 'Sensors recorded temperatures every half hour from June to September.'],
    [448, 'The same sites were monitored over three consecutive summers.'],
    [408, duplicate],
    [360, duplicate],
  ],
  [
    [503, '2   Field observations', true],
    [465, positive],
    [448, caveat],
    [412, 'Newly planted sites on the urban fringe showed no measurable benefit.'],
    [395, 'The shaded streets along the river had much larger trees.'],
    [336, '3   Night-time measurements', true],
    [298, negative],
    [255, 'The largest differences were observed between noon and four o’clock.'],
  ],
])
const scan = await PDFDocument.create()
scan.addPage()
const blank = Array.from(await scan.save())
const { page, browser, go, errors, externalRequests, snap } = await launch(1440, 940)
page.setDefaultTimeout(30000)
const link = (n, index = 0) =>
  page.locator('.mainview [data-target="cite.inferred.' + n + '"]').nth(index)
const card = page.locator('.stack-item[data-kind=paper]').first()
const panel = card.locator('.citation-evidence')
const mark = card.locator('.sideview .mark')
const button = (name) => card.getByRole('button', { name, exact: true })
const opt = panel.getByRole('checkbox')
const requests = () => page.evaluate(() => window.fixture.requests)
const waitFor = (text) => panel.getByText(text, { exact: true }).first().waitFor()
const checkCount = (n) => page.waitForFunction((n) => window.fixture.requests.length === n, n)
const answer = (n, matches) =>
  page.evaluate(([n, matches]) => window.fixture.finish(n, matches), [n, matches])

try {
  await page.addInitScript(
    ({ main, source, blank }) => {
      const data = { main, source, blank }
      const read = async (id) => ({ id, name: id + '.pdf', data: new Uint8Array(data[id]) })
      localStorage.setItem('source:main:cite.inferred.1', JSON.stringify('source'))
      localStorage.setItem('source:main:cite.inferred.2', JSON.stringify('blank'))
      const requests = [],
        pending = [],
        cancelled = []
      let account
      window.paperPane = {
        initial: async () => 'main',
        recent: async () => [],
        onOpen: () => {},
        changed: () => {},
        command: () => {},
        watch: async () => {},
        read,
        open: async () => read('blank'),
        cancelLookup: async () => {},
        account: {
          state: async () => ({ status: 'signedIn' }),
          onChange: (listener) => {
            account = listener
            return () => {}
          },
        },
        model: { get: async () => 'gpt-6.2-sol', set: async (id) => id },
        checkCitation: (input, token, model) => {
          requests.push({ input, token, model })
          const deferred = Promise.withResolvers()
          pending.push(deferred)
          return deferred.promise
        },
        cancelResearch: async (token) => {
          cancelled.push(token)
        },
      }
      window.fixture = {
        requests,
        cancelled,
        signOut: () => account({ status: 'signedOut' }),
        signIn: () => account({ status: 'signedIn' }),
        finish(n, matches) {
          if (!matches) return pending[n].reject(Error('Offline'))
          const { passages } = requests[n].input
          pending[n].resolve(
            matches.map(([quote, relation]) => {
              const index = passages.findIndex((parts) => parts.includes(quote))
              if (index < 0)
                throw Error('Missing fixture sentence ' + quote + ' in ' + JSON.stringify(passages))
              return { passage: index + 1, sentence: passages[index].indexOf(quote) + 1, relation }
            }),
          )
        },
      }
    },
    { main, source, blank },
  )
  await go()
  await link(1).click()
  await button('Find evidence').waitFor()
  await card.locator('.sideview [data-page="1"][data-ready=true]').waitFor()
  assert.equal(await mark.count(), 0)
  await button('Find evidence').click()
  await waitFor(claim)
  await waitFor('Local text match')
  await mark.first().waitFor()
  assert.equal(await opt.isChecked(), false)
  assert.deepEqual(await requests(), [])
  await snap('citation-local')
  await button('Check with Sol').click()
  await checkCount(1)
  const [request] = await requests()
  assert.deepEqual(Object.keys(request.input).sort(), ['claim', 'passages', 'reference'])
  assert.equal(request.input.claim, claim)
  assert.equal(request.model, 'gpt-6.2-sol')
  await answer(0, [
    [caveat, 'qualifies'],
    [positive, 'supports'],
  ])
  await waitFor('Qualification')
  await waitFor(caveat)
  await card.locator('.sideview [data-page="2"][data-ready=true] .mark').first().waitFor()
  await panel.getByText(/Evidence is mixed/).waitFor()
  await page.waitForFunction((caveat) => {
    const sheet = document.querySelector('.sideview [data-page="2"]')
    const line = Array.from(sheet.querySelectorAll('.textLayer span')).find(
      (s) => s.textContent === caveat,
    )
    const mark = sheet.querySelector('.mark')?.getBoundingClientRect()
    if (!line || !mark) return false
    const range = document.createRange()
    range.selectNodeContents(line)
    const text = range.getBoundingClientRect()
    return (
      Math.abs(mark.left - text.left) < 2 &&
      Math.abs(mark.right - text.right) < 2 &&
      Math.abs(mark.top - text.top) < 2
    )
  }, caveat)
  await snap('citation-evidence')
  await button('Next passage').click()
  await waitFor('Possible support')
  await waitFor(positive)
  await opt.check()
  assert.equal((await requests()).length, 1)
  await button('Close evidence').click()
  assert.equal(await mark.count(), 0)

  // A new occurrence of the same reference must replace a pending check.
  await link(1).click()
  await checkCount(2)
  await link(1, 1).click()
  await checkCount(3)
  await waitFor(grouped)
  assert.match(await panel.innerText(), /Grouped citation/)
  assert.equal((await requests())[2].input.claim, grouped)
  assert.equal(await page.locator('.stack-item[data-kind=paper]').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.fixture.cancelled), [(await requests())[1].token])
  await answer(2, [[negative, 'conflicts']])
  await waitFor('Possible conflict')
  await answer(1, [[positive, 'supports']])
  await waitFor(negative)
  await snap('citation-conflict')
  assert.equal(await panel.getByText('Possible support').count(), 0)

  await link(1, 1).click()
  await checkCount(4)
  await answer(3, [])
  await panel.getByText(/Inconclusive/).waitFor()
  await waitFor('Local text match')
  await link(1, 1).click()
  await checkCount(5)
  await answer(4, [[duplicate, 'inconclusive']])
  await waitFor('Inconclusive')
  await waitFor(duplicate)
  await panel.getByText(/No unique highlight/).waitFor()
  assert.equal(await mark.count(), 0)
  await link(1).click()
  await checkCount(6)
  await button('Cancel check').click()
  await answer(5, [[positive, 'supports']])
  await waitFor('Check stopped.')
  await waitFor('Local text match')
  await button('Check with Sol').click()
  await checkCount(7)
  await answer(6, null)
  await panel.getByText(/Local matches remain available/).waitFor()
  // Editing stays on-device, even when automatic checking is enabled.
  await button('Edit claim').click()
  await panel.getByLabel('Claim to check').fill('Irrigation in alpine meadows')
  await button('Search locally').click()
  await panel.getByText(/No matching passages/).waitFor()
  assert.equal((await requests()).length, 7)

  await link(1).click()
  await checkCount(8)
  await page
    .locator('.ask-form')
    .getByRole('combobox', { name: 'AI model' })
    .selectOption('gpt-6.1-terra')
  await waitFor('Check stopped.')
  await answer(7, [[positive, 'supports']])
  assert.equal(await opt.isChecked(), false)
  await button('Check with Terra').click()
  await checkCount(9)
  assert.equal((await requests())[8].model, 'gpt-6.1-terra')
  await page.evaluate(() => window.fixture.signOut())
  await waitFor('Check stopped.')
  await answer(8, [[positive, 'supports']])
  await waitFor('Local text match')
  assert.equal(await button('Check with Terra').count(), 0)
  assert.deepEqual(
    (await page.evaluate(() => window.fixture.cancelled)).slice(-2),
    (await requests()).slice(-2).map((r) => r.token),
  )
  await page.evaluate(() => window.fixture.signIn())
  await opt.check()
  await link(1).click()
  await checkCount(10)
  await page.locator('.titlebutton').click()
  await page.getByRole('button', { name: 'Turn off automatic citation checks' }).click()
  await waitFor('Check stopped.')
  await answer(9, [[positive, 'supports']])
  assert.equal(await opt.isChecked(), false)

  // A new local attachment cannot inherit the old file’s check or highlights.
  await opt.check()
  await link(1).click()
  await checkCount(11)
  await button('Choose a different PDF for this citation').click()
  await card.locator('.cardmeta small').filter({ hasText: 'blank' }).waitFor()
  await answer(10, [[positive, 'supports']])
  await button('Find evidence').click()
  await panel.getByText(/no searchable text/).waitFor()
  assert.equal(await mark.count(), 0)
  assert.deepEqual(
    (await page.evaluate(() => window.fixture.cancelled)).slice(-2),
    (await requests()).slice(-2).map((r) => r.token),
  )
  await opt.uncheck()
  await button('Close evidence').click()
  await link(2).click()
  await button('Find evidence').click()
  await panel.getByText(/no searchable text/).waitFor()
  assert.equal(await mark.count(), 0)
  assert.equal((await requests()).length, 11)
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  console.log(
    'Local citation matches, selected model, exact highlights, grouped links, cancellation, failures and scans passed',
  )
} catch (error) {
  await snap('citation-test-error')
  console.error(await card.innerText({ timeout: 500 }).catch(() => 'No citation card'))
  throw error
} finally {
  await browser.close()
}
