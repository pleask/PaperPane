import test from 'node:test'
import assert from 'node:assert/strict'
import { checkCitation } from '../desktop/research.cjs'
import {
  citationCandidates,
  citationClaim,
  citationFindings,
  citationLocation,
} from '../src/claimEvidence.ts'
import { PassageIndex } from '../src/core.ts'
import { passageText } from '../src/passageMatch.ts'

const line = (text, y = 0.1, x = 0.11, w = 0.75) => ({ text, x, y, w, h: 0.012 })
function book(rows, links = []) {
  const sheets = [{ rows, links, indexed: true, width: 600, height: 800, label: '1' }]
  return { sheets, places: [], outline: [], ready: true, index: new PassageIndex(sheets) }
}
function click(row, marker = '[1]', label = 'Reference [1]', from = 0) {
  const index = row.text.indexOf(marker, from)
  const unit = row.w / row.text.length
  return {
    rect: { x: row.x + index * unit, y: row.y, w: marker.length * unit, h: row.h },
    to: { page: 1, kind: 'citation', label },
    excerpt: row.text,
  }
}

test('click position distinguishes nearby claims with the same destination and identical excerpt', () => {
  const first = 'Peak temperature decreased in cities [1].'
  const second = 'The effect disappeared overnight [1].'
  const row = line(first + ' ' + second)
  const links = [click(row), click(row, '[1]', undefined, first.length)]
  const paper = book([row], links)
  const a = citationClaim(paper, links[0], 'chosen')
  const b = citationClaim(paper, links[1], 'chosen')
  assert.equal(a.claim, first)
  assert.equal(b.claim, second)
  assert.notEqual(a.id, b.id)
  assert.equal(a.automatic, 'chosen')
  assert.equal(a.page, 0)
  assert.equal(links[0].excerpt, row.text)
})

test('groups retain the printed context, and unanchored links never enable automatic checking', () => {
  const row = line('Cooling persisted in only two districts [1, 2].')
  const l = click(row, '2', 'Reference [2]')
  const paper = book([row], [l])
  const occurrence = citationClaim(paper, l, 'chosen')
  assert.equal(occurrence.claim, row.text)
  assert.equal(occurrence.grouped, true)
  assert.equal(occurrence.automatic, 'chosen')
  assert.equal(citationClaim(paper, { ...l, rect: { ...l.rect } }, 'chosen').automatic, undefined)
  const lone = line('[1]')
  const marker = click(lone)
  assert.equal(citationClaim(book([lone], [marker]), marker, 'chosen').automatic, undefined)
  const named = line('The intervention improved accuracy (Lee et al., 2023).')
  const author = click(named, '2023', 'Lee et al. (2023)')
  assert.equal(citationClaim(book([named], [author]), author, 'chosen').automatic, 'chosen')
})

test('local retrieval preserves symbols and negation and cannot assert support', () => {
  const quote = 'Cooling did not exceed 2 °C across 4 km² of urban land.'
  const input = book([line('The original hypothesis was wrong. ' + quote)])
  const candidates = citationCandidates(input, 'Cooling exceeded 2 °C in urban areas [1].')
  assert.equal(candidates.length, 1)
  const [local] = citationFindings(candidates, [])
  assert.equal(local.quote, quote)
  assert.equal(local.relation, undefined)
  const place = citationLocation(input, local)
  assert.equal(place.kind, 'passage')
  assert.equal(place.evidenceQuote, quote)
  assert.ok(place.x > input.sheets[0].rows[0].x)
  assert.equal(place.boxes.length, 1)
  const [result] = citationFindings(candidates, [
    { passage: 1, sentence: 2, relation: 'conflicts', quote: 'fabrication', page: 98 },
  ])
  assert.deepEqual(result, { page: 0, quote, relation: 'conflicts' })
  assert.throws(() => citationFindings(candidates, [{ passage: 1, sentence: 3, relation: 'supports' }]))
})

test('no text, missing terms, duplicate quotes and changed mathematical notation are safe', () => {
  assert.deepEqual(citationCandidates(book([]), 'Cooling lasted for an hour.'), [])
  const quote = 'Cooling was observed across 2 km².'
  const duplicate = book([line(quote + ' ' + quote)])
  assert.deepEqual(citationCandidates(duplicate, 'Rural drainage [99].'), [])
  assert.equal(citationLocation(duplicate, { page: 0, quote }).kind, 'page')
  assert.equal(
    citationLocation(book([line(quote)]), { page: 0, quote: quote.replace('²', '2') }).kind,
    'page',
  )
  assert.equal(
    citationLocation(book([line(quote)]), { page: 0, quote: quote.toLowerCase() }).kind,
    'page',
  )
  assert.equal(passageText('ofﬁce inter-\nvention'), 'office intervention')
  const short = book([line('The trials failed.')])
  assert.equal(citationCandidates(short, 'Trials failed [1].').length, 1)
})

test('one quote can span a hyphenated word, with boxes on both lines and no unrelated prefix', () => {
  const rows = [line('A warm day. The inter-'), line('vention reduced temperatures.', 0.115)]
  const result = citationLocation(book(rows), {
    page: 0,
    quote: 'The intervention reduced temperatures.',
  })
  assert.equal(result.boxes.length, 2)
  assert.ok(result.boxes[0].w < rows[0].w)
  assert.equal(result.boxes[1].w, rows[1].w)
})

const request = {
  claim: 'Canopy lowered the temperature [1, 2].',
  reference: 'Reference [2]',
  passages: [
    ['Canopy lowered the temperature only near rivers.', 'Counts did not change overnight.'],
    ['The other sites were warmer.'],
  ],
  hidden: 'hidden metadata',
}

test('model sees only bounded, untrusted text, returns only supplied IDs, and can abstain', async () => {
  const signal = new AbortController().signal
  const allowed = { passage: 1, sentence: 1, relation: 'qualifies' }
  const result = await checkCitation(request, signal, async (options) => {
    assert.equal(options.signal, signal)
    assert.match(options.prompt, /untrusted/)
    assert.match(options.prompt, /negation/)
    assert.match(options.prompt, /Shared words/)
    assert.doesNotMatch(options.prompt, /hidden metadata/)
    const data = JSON.parse(options.prompt.split('\n').at(-1))
    assert.deepEqual(data.passages[0].sentences[0], { sentence: 1, text: request.passages[0][0] })
    assert.equal(data.reference, request.reference)
    assert.deepEqual(Object.keys(options.schema.properties.matches.items.properties), [
      'passage',
      'sentence',
      'relation',
    ])
    return { matches: [{ ...allowed, text: 'fabrication', page: 42 }] }
  })
  assert.deepEqual(result, [allowed])
  assert.deepEqual(await checkCitation(request, signal, async () => ({ matches: [] })), [])
})

test('malformed, duplicated or unknown answers and oversized inputs cannot create evidence', async () => {
  const hit = { passage: 1, sentence: 2, relation: 'supports' }
  for (const matches of [
    [hit, hit],
    [{ ...hit, passage: 0 }],
    [{ ...hit, passage: 3 }],
    [{ ...hit, passage: '1' }],
    [{ ...hit, sentence: 3 }],
    [{ ...hit, sentence: -1 }],
    [{ ...hit, relation: 'verdict' }],
    [null],
    Array(5).fill(hit),
  ])
    await assert.rejects(checkCitation(request, undefined, async () => ({ matches })))
  for (const invalid of [
    { claim: '' },
    { claim: 'a'.repeat(1201) },
    { reference: 'a'.repeat(101) },
    { passages: [] },
    { passages: Array(13).fill(['test']) },
    { passages: [['a'.repeat(999), 'test']] },
    { passages: [[]] },
    { passages: [Array(33).fill('test')] },
  ])
    await assert.rejects(
      checkCitation({ ...request, ...invalid }, undefined, async () => ({ matches: [] })),
    )
})

test('abbreviations and markers after a full stop stay with the correct claim, away from headers', () => {
  const row = line('Cooling was transient (Lee et al. 2023). The trend reversed in June.', 0.13)
  const date = click(row, '2023', 'Lee et al. (2023)')
  const source = book([line('1 Results'), row], [date])
  assert.equal(citationClaim(source, date, 'selected').claim, 'Cooling was transient (Lee et al. 2023).')
  const after = line('Cooling was transient. [1] The trend reversed in June.')
  const bracket = click(after)
  assert.equal(citationClaim(book([after], [bracket]), bracket).claim, 'Cooling was transient. [1]')
})

test('interleaved lines cannot join opposite columns into a single cited finding', () => {
  const rows = [
    line('We observed lower temperatures', 0.15, 0.12, 0.32),
    line('Controls were monitored at night.', 0.15, 0.54, 0.33),
    line('along the river in June.', 0.165, 0.12, 0.32),
    line('The experiment lasted 16 days.', 0.165, 0.54, 0.33),
  ]
  const source = book(rows)
  const quote = 'We observed lower temperatures along the river in June.'
  assert.equal(citationLocation(source, { page: 0, quote }).boxes.length, 2)
  assert.equal(
    citationLocation(source, {
      page: 0,
      quote: 'We observed lower temperatures Controls were monitored at night.',
    }).kind,
    'page',
  )
})
