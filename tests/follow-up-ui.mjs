import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { launch } from './browser.mjs'

// The title matches a citation in the bundled guide. The PDF contents and
// model replies are synthetic, with different markers for evidence and prose.
const title = 'Attention Is All You Need'
const quote = 'Our cobalt protocol counts a rejected prediction as two errors.'
const first = 'How does the cited paper score rejected predictions?'
const second = 'How does that compare with Figure 1 here?'
const third = 'What does the last comparison imply for Table 1?'
const fourth = 'Which observations in Table 1 are separate?'
const doc = await PDFDocument.create()
doc.setTitle(title)
const cover = doc.addPage([612, 792])
cover.drawText(title, { x: 60, y: 703, size: 24 })
cover.drawText('Synthetic document for testing source retrieval.', { x: 60, y: 640, size: 12 })
const methods = doc.addPage([612, 792])
methods.drawText('1   Scoring protocol', { x: 60, y: 676, size: 19 })
methods.drawText(quote, { x: 60, y: 636, size: 12 })
const bytes = Array.from(await doc.save())

const { browser, page, go, ready, snap, errors, externalRequests } = await launch()
const composer = page.getByRole('form', { name: 'Ask about this paper' })
const follow = composer.getByRole('checkbox', { name: 'Follow citations' })
const field = composer.getByRole('textbox', { name: 'Question' })
const answer = (q) =>
  page.locator('.stack-item[data-kind="answer"]').filter({
    has: page.locator('.stack-toggle', { hasText: q }),
  })
const table = page.locator('.stack-item[data-kind="table"]')
const events = () => page.evaluate(() => window.fixture.events)

async function checkOrder(...expected) {
  const order = await page
    .locator('.rail .stack-item')
    .evaluateAll((cards) =>
      cards.map((card) =>
        card.dataset.kind === 'answer' ? card.querySelector('.stack-toggle').title : card.dataset.kind,
      ),
    )
  assert.deepEqual(order, expected)
}

async function ask(q, search) {
  await follow.setChecked(search)
  await field.fill(q)
  await field.press('Enter')
  await answer(q).and(page.locator('[data-status="complete"]')).waitFor()
  const payload = await page.evaluate(() => window.fixture.answers.at(-1))
  assert.equal(payload.question, q)
  assert.ok(
    payload.evidence.some((e) => e.source === 'main' && e.text.trim()),
    'Missing main paper evidence',
  )
  return payload
}

try {
  await page.addInitScript(
    ({ bytes, title, first, second }) => {
      const source = () => ({ id: 'fixture-source', name: 'paper.pdf', data: new Uint8Array(bytes) })
      const events = [],
        plans = [],
        answers = []
      window.fixture = { events, plans, answers }
      window.paperPane = {
        initial: async () => 'guide',
        recent: async () => [],
        watch: async () => {},
        command: () => {},
        changed: () => {},
        onOpen: () => {},
        cancelResearch: async () => {},
        read: async (id) => {
          if (id !== 'fixture-source') throw Error('Unexpected saved source')
          events.push('read')
          return source()
        },
        publication: async () => {
          events.push('publication')
          return source()
        },
        findPaper: async () => {
          events.push('web')
          throw Error('Unexpected web lookup')
        },
        planResearch: async ({ question, references }) => {
          events.push('plan')
          const ref = references.find((r) => r.title === title)
          plans.push({ question, ref })
          return {
            query: 'Table 1',
            targets:
              question === first && ref
                ? [
                    {
                      id: ref.id,
                      topic: 'Scoring protocol',
                      query: 'cobalt protocol rejected prediction',
                    },
                  ]
                : [],
          }
        },
        answerResearch: async ({ question, sidebar, evidence, visuals }) => {
          events.push('answer')
          answers.push({ question, sidebar, evidence, visuals: visuals.map((v) => v.id) })
          // The second reply deliberately cites only the main paper. The first
          // answer's wording must not be retained through this later answer.
          const item =
            question === first
              ? evidence.find((e) => e.source !== 'main' && e.text.includes('cobalt protocol'))
              : evidence.find(
                  (e) =>
                    e.source === 'main' && e.label === (question === second ? 'Figure 1' : 'Table 1'),
                )
          const prose =
            question === first
              ? 'This gives a rejection double weight.'
              : question === second
                ? 'The diagram groups the observations differently.'
                : 'The table lists observations separately.'
          return {
            summary: '',
            findings: [{ heading: 'Scoring', answer: prose, evidence: item ? [item.id] : [] }],
            limitation: '',
          }
        },
      }
    },
    { bytes, title, first, second },
  )

  await go()
  const initial = await ask(first, true)
  assert.deepEqual(await events(), ['plan', 'publication', 'answer'])
  assert.equal(initial.sidebar?.length ?? 0, 0)
  const source = initial.evidence.find((e) => e.source !== 'main' && e.text.includes(quote))
  assert.equal(source?.page, 2)
  assert.equal(source.source, await page.evaluate(() => window.fixture.plans[0].ref.id))
  await answer(first).locator('.passage-frame .textLayer', { hasText: quote }).waitFor()
  await answer(first).locator('.stack-toggle').click()
  await page.locator('.mainview [data-target="table.1"]').first().click()
  await table.locator('.clip-image canvas').waitFor()
  await checkOrder('table', first)

  // A folded answer and its cited PDF must survive restoration. The table
  // remains open during the follow-up, even though we ask about a figure.
  await page.reload()
  await ready()
  await answer(first).locator('.stack-toggle[aria-expanded=false]').waitFor()
  await table.locator('.clip-image canvas').waitFor()
  assert.deepEqual(await events(), ['read'])
  const next = await ask(second, false)
  await checkOrder('table', first, second)
  assert.deepEqual(await events(), ['read', 'answer'], 'Citation search must stay off for follow-ups')
  const prior = next.sidebar?.find((item) => item.question === first)
  assert.match(prior?.answer ?? '', /rejection double weight/i)
  const original = next.evidence.find(
    (e) => e.source !== 'main' && e.page === 2 && e.text.includes(quote),
  )
  assert.ok(
    original && prior.evidence.includes(original.id),
    'Missing original passage for the earlier answer',
  )
  assert.ok(
    !JSON.stringify(next.evidence).includes('double weight'),
    'Generated prose is not PDF evidence',
  )
  const figure = next.evidence.find((e) => e.source === 'main' && e.label === 'Figure 1')
  assert.ok(figure && next.visuals.includes(figure.id))
  const clip = next.sidebar.find((item) => item.kind === 'table')
  assert.ok(
    next.evidence.some(
      (e) =>
        clip?.evidence.includes(e.id) && e.source === 'main' && e.page === 3 && e.text.includes('180'),
    ),
    'The open table must link to its PDF evidence',
  )

  // The reader sees the conversation in chronological order. The model sees
  // the most recent answers first, so that long conversations favour them.
  const both = await ask(third, false)
  await checkOrder('table', first, second, third)
  assert.deepEqual(
    both.sidebar.filter((item) => item.question).map((item) => item.question),
    [second, first],
  )

  await answer(first).locator('.stack-remove').click()
  await answer(first).waitFor({ state: 'detached' })
  await answer(second).locator('.stack-toggle').click()
  const last = await ask(fourth, true)
  await checkOrder('table', second, third, fourth)
  assert.deepEqual(await events(), ['read', 'answer', 'answer', 'plan', 'answer'])
  const plan = await page.evaluate(() => window.fixture.plans.at(-1))
  assert.equal(plan.question, fourth)
  assert.equal(plan.ref?.title, title, 'The planner still uses the main bibliography')
  assert.equal(plan.ref.from, 'main')
  const previous = last.sidebar?.find((item) => item.question === second)
  assert.match(previous?.answer ?? '', /groups the observations differently/i)
  assert.doesNotMatch(
    JSON.stringify(last),
    /rejection double weight|score rejected predictions|cobalt protocol/i,
  )
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log(
    'Chronological follow-ups, reload, folded cards, retained evidence and closed-answer isolation passed',
  )
} catch (error) {
  await snap('follow-up-failed')
  console.error(await events())
  throw error
} finally {
  await browser.close()
}
