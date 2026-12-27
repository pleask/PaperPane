import assert from 'node:assert/strict'
import test from 'node:test'
import { publication } from '../desktop/publications.mjs'
import { readPlan, readAnswer, answerResearch, planResearch } from '../desktop/research.cjs'
import { confirmsTitle, firstPageHeading } from '../src/identity.ts'

test('library titles without metadata use the visible heading, including wrapped words', () => {
  const line = (text, y, h = 0.02) => ({ text, x: 0.12, y, w: 0.75, h })
  const rows = [
    line('Under review', 0.05, 0.011),
    line('An Experiment in Inter-', 0.1),
    line('pretation', 0.126),
    line('Anonymous authors', 0.165, 0.011),
  ]
  const title = firstPageHeading(rows)
  assert.equal(title, 'An Experiment in Interpretation')
  assert.equal(confirmsTitle(title, '', rows), true)
  assert.equal(firstPageHeading([line('123', 0.1)]), undefined)
  assert.equal(firstPageHeading([line('Example in the body of the article', 0.42)]), undefined)
})

test('allows only the known university paper directories and canonicalises the CMU alias', () => {
  const cmu = 'https://stat.cmu.edu/technometrics/70-79/VOL-12-01/v1201055.pdf'
  const uic = 'https://homepages.math.uic.edu/~author/papers/ridge.pdf'
  for (const url of [uic, cmu, 'https://stat.cmu.edu/technometrics/90-00/vol-42-01/v4201080.pdf']) {
    assert.equal(publication(url)?.url, url)
    assert.equal(publication(url + '?q=ignored#page=10')?.url, url)
  }
  assert.equal(publication(cmu.replace('stat.', 'www.stat.'))?.url, cmu)
  for (const url of [
    uic.replace('papers', 'views'),
    uic.replace('/papers/', '/papers/a/'),
    uic.replace('ridge.pdf', 'ridge.php'),
    uic.replace('edu/', 'edu.example/'),
    cmu.replace('technometrics', 'anything'),
    cmu.replace('https:', 'file:'),
    cmu.replace('stat', 'credentials@stat'),
    cmu.replace('edu/', 'edu:8888/'),
    cmu.replace('v1201055.pdf', 'a%2fb.pdf'),
  ])
    assert.equal(publication(url), undefined, url)
})

test('source plans can use only unique, supplied references and have a hard cap', () => {
  const ref = (id) => ({ id, topic: 'Reconstruction', query: 'matching paired representations' })
  const valid = Array.from({ length: 22 }, (_, i) => ref('r' + i))
  const plan = readPlan(
    { query: 'Reconstruction', targets: [ref('r75'), valid[1], valid[1], ...valid] },
    valid,
  )
  assert.equal(plan.targets.length, 16)
  assert.equal(plan.targets[0].id, 'r1')
  assert.equal(new Set(plan.targets.map((t) => t.id)).size, 16)
  assert.ok(!plan.targets.some((t) => t.id === 'r75'))
})

test('a fabricated source drops the claim and unverified summary, retaining supported findings', () => {
  const available = [{ id: 'e1' }, { id: 'e2' }]
  const finding = {
    heading: 'Ridge',
    answer: 'The original penalty is squared.',
    evidence: ['e2', 'e2', 'e1'],
  }
  const madeUp = { ...finding, answer: 'Unsupported', evidence: ['e1', 'e5'] }
  const result = readAnswer(
    { findings: [madeUp, finding], summary: 'Includes an unsupported statement.', limitation: '' },
    available,
  )
  assert.equal(result.summary, '')
  assert.deepEqual(result.findings, [{ ...finding, evidence: ['e2', 'e1'] }])
  assert.match(result.limitation, /omitted/)
  for (const evidence of [[], ['e4']]) {
    const empty = readAnswer(
      { findings: [{ ...finding, evidence }], summary: 'Unverified', limitation: '' },
      available,
    )
    assert.deepEqual(empty.findings, [])
    assert.equal(empty.summary, '')
    assert.match(empty.limitation, /verify/)
  }
})

test('the bridge rejects unavailable papers and unpaired pictures before invoking the CLI', async () => {
  const row = {
    id: 'e1',
    source: 'r1',
    page: 1,
    label: 'Introduction',
    section: '',
    text: 'Useful evidence',
    refs: [],
  }
  const input = {
    question: 'What did they find?',
    title: 'Test paper',
    evidence: [row],
    sources: [{ id: 'r1', name: 'Source', title: 'Title', topic: 'Method', available: false }],
    visuals: [],
  }
  await assert.rejects(answerResearch(input), /Missing source/)
  await assert.rejects(
    answerResearch({
      ...input,
      evidence: [{ ...row, source: 'main' }],
      visuals: [{ id: 'e99', data: new Uint8Array(1) }],
    }),
    /does not match/,
  )
  await assert.rejects(answerResearch({ ...input, evidence: [row, row] }), /Invalid excerpt/)
  await assert.rejects(answerResearch({ ...input, question: 'x'.repeat(1600) }), /oversized/)
})

test('inline definition previews display answer text only after valid source IDs arrive', async () => {
  const payload = {
    title: 'Synthetic example',
    question: 'What is this?',
    explain: true,
    selected: 'accuracy',
    sources: [],
    visuals: [],
    evidence: [
      {
        id: 'e1',
        source: 'main',
        label: 'Page 1',
        page: 1,
        section: 'Intro',
        text: 'The proportion answered correctly.',
        refs: [],
      },
    ],
  }
  const displayed = []
  const request = async ({ onDelta, schema }) => {
    assert.deepEqual(schema.required, ['evidence', 'answer', 'limitation'])
    for (const invalid of [
      'a private message',
      '{"question":"injected"',
      '{"answer":"No IDs yet"',
      '{"evidence":[],"answer":"Nothing cited"',
      '{"evidence":["e1","e9"],"answer":"Invalid excerpt"',
      '{"evidence":["e1"],"answer":"short'.slice(0, -4),
    ])
      onDelta(invalid)
    assert.deepEqual(displayed, [])
    const result = {
      evidence: ['e1'],
      answer: 'The proportion labelled “correct” for "A" or "B".',
      limitation: '',
    }
    const body = JSON.stringify(result)
    for (let j = 1; j <= body.length; j++) onDelta(body.slice(0, j))
    assert.ok(displayed.length > 8)
    assert.equal(displayed.at(-1), result.answer)
    assert.ok(
      displayed.every(
        (part, i) => result.answer.startsWith(part) && (!i || part.length > displayed[i - 1].length),
      ),
    )
    return result
  }
  const r = await answerResearch(payload, undefined, request, (text) => displayed.push(text))
  assert.deepEqual(r.findings, [{ heading: '', answer: displayed.at(-1), evidence: ['e1'] }])
  const fake = await answerResearch(payload, undefined, async () => ({
    evidence: ['e99'],
    answer: 'Unsupported',
    limitation: '',
  }))
  assert.equal(fake.findings.length, 0)
  assert.match(fake.limitation, /verify/)
})

test('missing definitions can follow two supplied references and name one background paper', async () => {
  const lead = 'Learning Transferable Visual Models From Natural Language Supervision'
  const p = {
    title: 'Sample',
    question: 'What does CLIP mean?',
    selected: 'CLIP',
    definition: true,
    outline: [],
    evidence: [],
    references: ['r1', 'r2', 'r3'].map((id) => ({ id, title: 'Original ' + id, name: id, context: '' })),
  }
  const request = async ({ prompt, searchDomains }) => {
    assert.match(prompt, /source lookup/)
    assert.equal(searchDomains, undefined)
    return {
      query: 'image text pairs',
      targets: ['r3', 'r3', 'r123', 'r1', 'r2'].map((id) => ({ id, topic: 'CLIP', query: 'input' })),
      backgroundTitle: lead,
      arxiv: 'https://example.org/invalid',
    }
  }
  const reply = await planResearch(p, undefined, request)
  assert.deepEqual(
    reply.targets.map((t) => t.id),
    ['r3', 'r1'],
  )
  assert.equal(reply.backgroundTitle, lead)
  assert.equal(reply.arxiv, '')
})
