import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolvePaper, resolveTitle } from '../desktop/arxiv.cjs'

const title = 'Research on coastal habitats'
const pdf = '%PDF-1.7\nsynthetic test fixture\n%%EOF'

test('an index limit pauses its requests, lets arXiv work and expires on schedule', async (t) => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const dir = await mkdtemp(join(tmpdir(), 'paperpane-index-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const calls = []
  const responses = [
    new Response('wait', { status: 429, headers: { 'Retry-After': '3600' } }),
    new Response('<feed/>'),
    new Response(
      '<feed><entry><title>' +
        title +
        '</title><id>https://arxiv.org/abs/2412.12340</id></entry></feed>',
    ),
    new Response(pdf),
    Response.json({
      results: [{ title, locations: [{ pdf_url: 'https://aclanthology.org/2024.acl-long.17.pdf' }] }],
    }),
    new Response(pdf),
  ]
  const request = async (url) => {
    calls.push(new URL(url).hostname)
    return responses.shift()
  }
  const result = await resolveTitle('Another paper about coastal habitats', dir, request)
  assert.deepEqual(result.limit, { service: 'OpenAlex', retryAt: now + 3600000 })
  t.mock.timers.tick(5000)
  await assert.rejects(resolvePaper(undefined, '10.1234/other', dir, request))
  assert.equal(await readFile(await resolveTitle(title, dir, request), 'utf8'), pdf)
  assert.deepEqual(calls, ['api.openalex.org', 'export.arxiv.org', 'export.arxiv.org', 'arxiv.org'])
  t.mock.timers.tick(3600000)
  assert.equal(await readFile(await resolveTitle(title, dir, request), 'utf8'), pdf)
  assert.deepEqual(calls.slice(-2), ['api.openalex.org', 'aclanthology.org'])
})

test('an HTTP date on the arXiv index still permits direct paper links', async (t) => {
  const now = Date.now() + 7200000
  t.mock.timers.enable({ apis: ['Date'], now })
  const dir = await mkdtemp(join(tmpdir(), 'paperpane-index-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const retry = new Date(now + 120000).toUTCString()
  const calls = []
  const responses = [
    Response.json({ results: [] }),
    new Response(null, { status: 503, headers: { 'Retry-After': retry } }),
    new Response(pdf),
    Response.json({ results: [] }),
  ]
  const request = async (url) => {
    calls.push(new URL(url).hostname)
    return responses.shift()
  }
  const first = await resolveTitle(title, dir, request)
  assert.deepEqual(first.limit, { service: 'arXiv', retryAt: Date.parse(retry) })
  t.mock.timers.tick(5000)
  const direct = await resolvePaper('https://arxiv.org/pdf/2412.12341', undefined, dir, request)
  assert.equal(await readFile(direct, 'utf8'), pdf)
  const second = await resolveTitle(title, dir, request)
  assert.deepEqual(second.limit, first.limit)
  assert.deepEqual(calls, ['api.openalex.org', 'export.arxiv.org', 'arxiv.org', 'api.openalex.org'])
})

test('lookup reports the actual service, cached file and bytes without disclosing search terms', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10800000 })
  const dir = await mkdtemp(join(tmpdir(), 'paperpane-progress-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const link = 'https://aclanthology.org/2024.acl-long.17.pdf'
  const events = []
  const report = (...args) => events.push(args)
  const request = async (url) =>
    url === link
      ? new Response(pdf, { headers: { 'content-length': String(pdf.length) } })
      : Response.json({ results: [{ title, locations: [{ pdf_url: link }] }] })
  const path = await resolveTitle(title, dir, request, undefined, report)
  assert.equal(await readFile(path, 'utf8'), pdf)
  assert.match(events[0][0], /OpenAlex/)
  assert.ok(
    events.some(
      ([text, size, total]) => text.includes('ACL Anthology') && size === pdf.length && total === size,
    ),
  )
  assert.ok(!JSON.stringify(events).includes(title))
  await resolvePaper(link, undefined, dir, request, report)
  assert.match(events.at(-1)[0], /saved PDF/)
})
