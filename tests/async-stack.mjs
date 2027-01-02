import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { launch } from './browser.mjs'

// A tiny, deliberately synthetic source PDF. Its metadata and first-page heading
// both match the demo citation, so this exercise runs without a network or account.
const title = 'Attention Is All You Need'
const doc = await PDFDocument.create()
doc.setTitle(title)
doc.addPage().drawText(title, { x: 60, y: 765, size: 23 })
doc.addPage().drawText('Synthetic second page')
const sourceBytes = Array.from(await doc.save())

const { page, browser, go, errors, externalRequests, snap } = await launch()
const main = page.locator('.mainview')
const cite = main.locator('[data-target="cite.vaswani2017attention"]').first()
const paper = page.locator('.stack-item[data-kind="paper"]')
const loading = paper.locator('.citation-status.loading')
const remove = paper.locator('.stack-remove')
const firstPage = paper.locator('.sideview [data-page="1"][data-ready=true]')
const button = (name) => paper.getByRole('button', { name, exact: true })
const calls = () => page.evaluate(() => window.fixture.calls)
const saved = () =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('source:')).length)
async function forget() {
  await remove.click()
  await page.evaluate(() => {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('source:') || k.startsWith('verified-copy:') || k === 'titles')
      .forEach((k) => localStorage.removeItem(k))
  })
}
async function finish(stage, outcome) {
  await page.waitForFunction(() => window.fixture.pending.length)
  await page.evaluate(([stage, outcome]) => window.fixture.finish(stage, outcome), [stage, outcome])
}
async function stack(...kinds) {
  assert.deepEqual(
    await page.locator('.stack-item').evaluateAll((els) => els.map((e) => e.dataset.kind)),
    kinds,
  )
}
async function fallback() {
  await loading.waitFor()
  await finish('publisher', 'fail')
  // Only the publisher was released. The app must start the fallback without
  // waiting for another click, including when retrying a failed citation.
  await loading.filter({ hasText: 'Terra' }).waitFor()
  await page.waitForFunction(() => window.fixture.pending[0]?.stage === 'agent')
  assert.equal(await button('Find with Codex').count(), 0)
  assert.equal(await button('Choose a PDF…').count(), 0)
  const [query, token, site] = await page.evaluate(() => window.fixture.searched.at(-1))
  assert.equal(query, title)
  assert.match(token, /^[a-f0-9-]{36}$/)
  assert.equal(site, 'arXiv')
  return token
}
async function manualOptions() {
  await button('Choose a PDF…').waitFor()
  await button('Publisher').waitFor()
  await button('Retry').waitFor()
  assert.equal(await button('Find with Codex').count(), 0)
  assert.equal(await paper.locator('.sideview').count(), 0)
  assert.equal(await saved(), 0)
}

try {
  // Keep both publisher and model promises alive after cancellation to exercise
  // out-of-order responses. Never invoke an actual Codex process or publication.
  await page.addInitScript((bytes) => {
    const pending = []
    const calls = { publications: 0, cancellations: 0, searches: 0 }
    const listeners = new Set()
    const searched = [],
      cancelled = []
    function deferred(stage) {
      const task = Promise.withResolvers()
      pending.push({ stage, ...task })
      return task.promise
    }
    window.paperPane = {
      initial: async () => 'guide',
      open: async () => ({ id: 'chosen', name: 'Local.pdf', data: new Uint8Array(bytes) }),
      recent: async () => [],
      onOpen: () => {},
      changed: () => {},
      command: () => {},
      watch: async () => {},
      onLookupProgress: (fn) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      publication: () => {
        calls.publications++
        return deferred('publisher')
      },
      cancelLookup: async (token) => {
        calls.cancellations++
        cancelled.push(token)
      },
      acceptPaper: async (ticket, id, hash) => {
        window.fixture.accepted = { ticket, id, hash }
      },
      identifyReference: async ({ entry }) => {
        window.fixture.reference = entry
        return {
          title: 'Attention Is All You Need',
          year: '2017',
          author: 'Vaswani',
          venue: '',
          uncertain: true,
        }
      },
      cancelResearch: async () => {},
      findPaper: (...args) => {
        calls.searches++
        searched.push(args)
        return deferred('agent')
      },
    }
    window.fixture = {
      update: (event) => listeners.forEach((fn) => fn(event)),
      listeners,
      calls,
      pending,
      searched,
      cancelled,
      async finish(stage, outcome) {
        const task = pending.shift()
        if (task.stage !== stage) throw Error('Expected ' + stage + ' request, got ' + task.stage)
        if (outcome === 'fail') task.reject(Error(stage + ' unavailable'))
        else if (outcome === 'wrong') {
          const response = await fetch('./guide.pdf')
          task.resolve({
            id: 'unrelated',
            name: 'Other.pdf',
            data: new Uint8Array(await response.arrayBuffer()),
          })
        } else if (outcome === 'version')
          task.resolve({
            id: 'preview',
            name: 'Manuscript.pdf',
            contentId: 'a'.repeat(64),
            approval: 'ticket',
            data: new Uint8Array(bytes),
            publicCopy: {
              url: 'https://repository.example/artifact',
              version: 'accepted',
              verify: true,
              title: 'Attention Is All You Need',
            },
          })
        else task.resolve({ id: 'match', name: 'Source.pdf', data: new Uint8Array(bytes) })
        await new Promise(requestAnimationFrame)
      },
    }
  }, sourceBytes)
  await go()
  await main.locator('.page[data-index="2"]').first().waitFor()
  await cite.scrollIntoViewIfNeeded()
  await cite.hover()
  await page.locator('.peek').filter({ hasText: 'Vaswani' }).waitFor()
  await stack()
  assert.deepEqual(await calls(), { publications: 0, cancellations: 0, searches: 0 })

  await cite.click()
  await loading.waitFor()
  await cite.click()
  await stack('paper')
  assert.equal((await calls()).publications, 1)
  await remove.click()
  await finish('publisher', 'fail')
  await stack()
  assert.equal((await calls()).searches, 0, 'Closing a citation must suppress the automatic search')

  await cite.click()
  await button('Cancel').click()
  await paper.getByText('Search stopped.').waitFor()
  await finish('publisher', 'success')
  await paper.getByText('Search stopped.').waitFor()
  assert.equal(await saved(), 0)

  await button('Retry').click()
  const token = await fallback()
  await page.evaluate((token) => {
    window.fixture.update({ token, message: 'Terra is reviewing the search results…' })
    window.fixture.update({ token: 'another-token', message: 'Wrong paper' })
  }, token)
  await loading.filter({ hasText: 'reviewing the search results' }).waitFor()
  await page.evaluate(
    (token) =>
      window.fixture.update({
        token,
        message: 'Downloading from OpenReview…',
        received: 1500000,
        total: 4100000,
      }),
    token,
  )
  await loading.filter({ hasText: '1.5 MB of 4.1 MB' }).waitFor()
  assert.equal(await loading.locator('progress').getAttribute('value'), '1500000')
  await cite.click()
  await stack('paper')
  assert.equal((await calls()).searches, 1, 'A repeated click during fallback started a second lookup')
  await button('Cancel').click()
  await paper.getByText('Search stopped.').waitFor()
  assert.equal(await page.evaluate(() => window.fixture.cancelled.at(-1)), token)
  await page.evaluate((token) => window.fixture.update({ token, message: 'Late update' }), token)
  await finish('agent', 'success')
  await paper.getByText('Search stopped.').waitFor()
  await page.waitForFunction(() => window.fixture.listeners.size === 0)
  assert.equal(await saved(), 0)

  await button('Retry').click()
  assert.notEqual(await fallback(), token, 'Retry reused the cancelled token')
  await finish('agent', 'fail')
  await manualOptions()
  await button('Publisher').click()
  const confirm = page.getByRole('dialog', { name: 'Open external link?' })
  await confirm.waitFor()
  assert.match(await confirm.innerText(), /arxiv\.org\/.*1706\.03762/)
  await confirm.getByRole('button', { name: 'Cancel' }).click()

  await button('Retry').click()
  await fallback()
  await finish('agent', 'wrong')
  await manualOptions()
  await paper.getByText('The PDF title could not be verified.').waitFor()

  // A slow fallback must leave a newer figure at the top and keep the reading
  // position intact. The verified paper must then reopen from the local cache.
  await button('Retry').click()
  await fallback()
  await main.locator('[data-target="figure.1"]').first().click()
  const figure = page.locator('[data-kind="figure"] .clip-image canvas')
  await figure.waitFor()
  await stack('figure', 'paper')
  const origin = await main.evaluate((el) => el.scrollTop)
  await finish('agent', 'success')
  await firstPage.waitFor()
  await stack('figure', 'paper')
  assert.ok(await figure.isVisible())
  assert.equal(await main.evaluate((el) => el.scrollTop), origin)
  assert.equal(await saved(), 1)
  assert.match(await paper.locator('.stack-heading').innerText(), /Attention Is All You Need/i)

  await remove.click()
  await stack('figure')
  const completed = await calls()
  assert.equal(completed.publications, 6)
  assert.equal(completed.searches, 4)
  await cite.click()
  await firstPage.waitFor()
  await stack('paper', 'figure')
  assert.deepEqual(await calls(), completed)
  // A working direct link never consumes a model request. A manually selected
  // PDF should also bypass the search, even immediately after a failed lookup.
  await forget()
  await cite.click()
  await finish('publisher', 'success')
  await firstPage.waitFor()
  assert.equal((await calls()).searches, completed.searches)
  await forget()
  await cite.click()
  await fallback()
  await finish('agent', 'fail')
  await manualOptions()
  const beforeAttach = await calls()
  await button('Choose a PDF…').click()
  await firstPage.waitFor()
  assert.deepEqual(await calls(), beforeAttach)
  assert.equal(await saved(), 1)
  await forget()
  await cite.click()
  await fallback()
  await finish('agent', 'version')
  await button('Use this version').waitFor()
  assert.equal(await saved(), 0)
  assert.equal(await page.evaluate(() => window.fixture.accepted), undefined)
  await button('repository.example').waitFor()
  await snap('version-review')
  await button('Skip this copy').click()
  await manualOptions()
  assert.equal(await page.evaluate(() => window.fixture.accepted), undefined)
  await paper.getByText('Review the title for a public search').click()
  await button('Identify with Terra').click()
  await paper.getByText(/Uncertain match/).waitFor()
  assert.match(await page.evaluate(() => window.fixture.reference), /Vaswani/)
  assert.equal(await page.evaluate(() => window.fixture.pending.length), 0)
  await button('Search for this title').click()
  await fallback()
  await finish('agent', 'version')
  await button('Use this version').click()
  await firstPage.waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.accepted), {
    ticket: 'ticket',
    id: 'preview',
    hash: 'a'.repeat(64),
  })
  assert.equal(await saved(), 1)
  assert.deepEqual(externalRequests, [])
  assert.deepEqual(errors, [])
  console.log(
    'Automatic citation fallback, cancellation, retry, title checks, independent figure and cached reopening passed',
  )
} catch (error) {
  await snap('async-failed')
  throw error
} finally {
  await browser.close()
}
