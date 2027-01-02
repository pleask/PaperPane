import test from 'node:test'
import assert from 'node:assert/strict'
import { bookmark, resume, makeRows, find, PassageIndex, citationLabel } from '../src/core.ts'
import { checkResult, validate } from '../desktop/rank.cjs'

const line = (text, y, x = 0.1, w = 0.6) => ({ text, y, x, w, h: 0.019 })
const sheet = (rows, links = []) => ({ width: 600, height: 800, indexed: true, rows, links })
const first = sheet([
  line('A longitudinal comparison of several similar inter-', 0.1),
  line('ventions in a prolonged drought.', 0.126),
])
const second = sheet([
  line('Rainfall patterns before the intervention.', 0.22),
  line('The maize harvest failed during the drought.', 0.25),
])
test('matches span hyphenated lines and preserve only their rectangles', () => {
  const [hit] = find([first, second], 'interventions in')
  assert.equal(hit.page, 0)
  assert.equal(hit.boxes.length, 2)
  assert.equal(hit.boxes[0].y, 0.1)
  assert.equal('text' in hit.boxes[0], false)
  assert.equal(find([first], 'zzzz').length, 0)
})
test('separates columns but joins words on the same line', () => {
  const rows = makeRows([
    line('Left', 0.1, 0.1, 0.08),
    line('column', 0.1, 0.19, 0.2),
    line('Right', 0.1, 0.6, 0.1),
  ])
  assert.deepEqual(
    rows.map((r) => r.text),
    ['Left column', 'Right'],
  )
})
test('provides local, bounded source passages and can exclude the current page', () => {
  const index = new PassageIndex([first, second])
  const hits = index.rank('Did the maize harvest fail during drought?', 4)
  assert.equal(hits[0].page, 1)
  assert.match(hits[0].snippet, /maize harvest/)
  assert.equal(index.rank('maize harvest', 4, 1).length, 0)
  assert.deepEqual(index.rank('absolutelyunrelated'), [])
})
test('a reflow can move the reading position to the next page', () => {
  const pos = { page: 1, y: 0.02 }
  const bm = bookmark([first, second], pos)
  const after = resume([first, first, second], pos, bm)
  assert.equal(after.page, 2)
  assert.ok(Math.abs(after.y - 0.02) < 0.0001)
  assert.equal(resume([first], pos, bm).page, 0)
})
test('uses the actual year of the citation, never the year in its destination key', () => {
  assert.equal(
    citationLabel('cite.smith2024example', '(Smith et al., 2026). Other text.'),
    'Smith et al. (2026)',
  )
  assert.equal(citationLabel('cite.smith2024example', 'A different reference.'), undefined)
  assert.equal(citationLabel('cite.curie1894', 'Curie (1894) described…'), 'Curie (1894)')
})
test('the AI may select only supplied passage numbers, including none', () => {
  assert.deepEqual(checkResult({ matches: [1, 1, 0] }, 2), [1, 0])
  assert.deepEqual(checkResult({ matches: [] }, 3), [])
  for (const matches of [[1.5], [-1], ['1'], [10], [{ text: 'invented text' }]])
    assert.throws(() => checkResult({ matches }, 3))
  assert.throws(() => validate({ query: 'text', mode: 'evidence', passages: ['z'.repeat(951)] }))
  assert.throws(() => validate({ query: 'text', mode: 'other', passages: ['passage'] }))
})

import { claim, arxivId } from '../src/core.ts'
import { fetchPaper, valid } from '../desktop/arxiv.cjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a lookup uses the cited sentence and drops unrelated neighbouring prose', () => {
  const line =
    'The results for the smaller studies include a second sample collected across three separate seasons (Smith et al., 2026).'
  assert.equal(
    claim('An unrelated sentence. ' + line + ' Here is a very different idea.', 'Smith et al. (2026)'),
    line,
  )
  assert.equal(
    claim('A short sentence. For example (Lee, 2010). New study.', 'Lee (2010)'),
    'A short sentence. For example (Lee, 2010).',
  )
})
test('arXiv lookup restricts destinations, validates identifiers and reuses the local copy', async () => {
  const id = '2410.12345v2'
  assert.equal(arxivId('https://arxiv.org/abs/' + id), id)
  assert.equal(arxivId('Preprint. arXiv:2410.12345v2.'), id)
  assert.equal(arxivId('https://unrelated.invalid/abs/' + id), undefined)
  for (const value of [
    id + '?foo=1',
    '../' + id,
    'http://other.invalid',
    '2415.1002',
    '2401.1',
    '123',
    '2410.12345/',
  ])
    assert.equal(valid(value), false)
  const temp = await mkdtemp(join(tmpdir(), 'paperpane-source-'))
  let count = 0
  const fake = async (url, opts) => {
    assert.equal(url, 'https://arxiv.org/pdf/' + id)
    assert.equal(opts.redirect, 'error')
    count++
    return new Response('%PDF-1.4 fake response for testing %%EOF')
  }
  try {
    const file = await fetchPaper(id, temp, fake)
    assert.equal(await fetchPaper(id, temp, fake), file)
    assert.equal(count, 1)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
