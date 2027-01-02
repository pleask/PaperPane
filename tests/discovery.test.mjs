import test from 'node:test'
import assert from 'node:assert/strict'
import { discoverySource } from '../src/discovery.ts'
import { digest } from '../desktop/reading-files.cjs'

const title = 'The sensitivity of sample estimates'
const doi = '10.1234/abc.27'
test('a direct citation uses its source page only when the sentence and destination uniquely agree', () => {
  const to = { landing: 'https://doi.org/' + doi, page: 48, label: '[4]', key: 'url:test' }
  const excerpt = 'The results confirm those of [4].'
  const link = { url: to.landing, excerpt }
  const book = {
    id: 'source',
    contentId: digest('file'),
    title,
    sheets: [{ links: [] }, { links: [link] }],
  }
  const request = { book, to, excerpt }
  assert.equal(discoverySource(request).page, 1)
  book.sheets[0].links.push(link)
  assert.equal(discoverySource(request).page, undefined)
  assert.equal(discoverySource({ ...request, excerpt: 'Noise' }).page, undefined)
})
