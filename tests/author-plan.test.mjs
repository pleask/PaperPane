import test from 'node:test'
import assert from 'node:assert/strict'
import { answerResearch } from '../desktop/research.cjs'

const author = { name: 'Zoë Tan', field: 'computer vision' }
const anchor = {
  id: 'e1',
  source: 'main',
  label: 'Selection',
  page: 1,
  section: '',
  text: 'Following Moving Objects. Zoë Tan¹ and Sam Reader². We study image tracking.',
  refs: [],
}
const lookup = {
  question: 'What does this selection mean?',
  title: 'Following Moving Objects',
  selected: author.name,
  explain: true,
  allowAuthor: true,
  evidence: [anchor],
  sources: [],
  visuals: [],
}
const byline = {
  author,
  answer: 'Zoë Tan is one of the authors of this paper.',
  evidence: ['e1'],
  needsSource: false,
  limitation: '',
}
const web = {
  id: 'e2',
  source: 'd1',
  label: 'Web',
  section: '',
  text: 'Zoe Tan studies computer vision. In Following Moving Objects, Tan and Reader tracked objects in video.',
  page: 0,
  refs: [],
}
const synthesis = {
  ...lookup,
  allowAuthor: undefined,
  author,
  documents: [{ id: 'd1', name: 'Web', title: 'Tracking lab', web: true, searchable: false }],
  evidence: [anchor, web],
}
const profile = {
  identity: 'confirmed',
  evidence: ['e2', 'e1'],
  answer: 'Zoë Tan studies how to track moving objects in video [e2].',
}
const answer = (input, response) => answerResearch(input, undefined, async () => response)

test('an author is a search lead even when the paper already lists their name', async () => {
  const preview = []
  const result = await answerResearch(
    lookup,
    undefined,
    async ({ prompt, schema, onDelta, searchDomains }) => {
      assert.equal(searchDomains, undefined)
      assert.match(prompt, /public profile/)
      assert.ok(schema.required.includes('author'))
      assert.ok(schema.properties.author.properties.field.enum.includes(author.field))
      assert.ok(!schema.properties.author.properties.field.enum.includes(lookup.title))
      onDelta?.(JSON.stringify({ evidence: ['e1'], answer: byline.answer }))
      return { ...byline, author: { ...author, email: 'test@example.com', title: lookup.title } }
    },
    (text) => preview.push(text),
  )
  assert.deepEqual(preview, [])
  assert.deepEqual(result.findings, [])
  assert.deepEqual(result.author, author)
  assert.equal(result.lookup, undefined)
})

test('only the selected identity can cross into a public author lookup', async () => {
  for (const selected of ['Zoë Tan¹', 'Tan', 'Zoë Tan*']) {
    assert.deepEqual((await answer({ ...lookup, selected }, byline)).author, author)
  }
  const other = { ...anchor, text: 'Other researcher. Sam Reader and John Tan.' }
  for (const change of [
    { selected: 'Adam' },
    { selected: 'computer vision' },
    { selected: 'Tan', evidence: [other, { ...anchor, id: 'e3' }] },
    { selected: 'Tan', evidence: [{ ...anchor, text: 'Zoë Tan and Tim Tan' }] },
    { selected: 'Tan', evidence: [{ ...anchor, page: 8, section: 'Training' }] },
    { selected: 'Zoë Tan and Sam Reader' },
    { selected: 'Zoë Tan <contact@example.com>' },
    {
      selected: 'Tan',
      selectedFrom: 'd1',
      documents: [{ id: 'd1', name: 'Other', title: 'Other', searchable: true }],
    },
  ]) {
    const result = await answer({ ...lookup, ...change }, byline)
    assert.equal(result.author, null)
    assert.deepEqual(result.findings, [])
  }
  const unresolved = await answer(
    { ...lookup, selected: 'Tan' },
    { ...byline, author: { name: 'Tan', field: '' }, answer: '', needsSource: true },
  )
  assert.equal(unresolved.author, null)
  assert.equal(unresolved.lookup, undefined)
  for (const bad of [
    { ...author, name: 'Sam Reader' },
    { ...author, field: lookup.title },
    { ...author, field: 'University of Example' },
    { ...author, name: 'Zoë Tan\nsecret' },
  ])
    assert.ok(!(await answer(lookup, { ...byline, author: bad })).author)
})

test('a sidebar byline is the authority for expanding a shortened name, even with an adjacent email', async () => {
  const sidebar = {
    id: 'd2',
    name: 'Sidebar',
    title: lookup.title,
    searchable: true,
  }
  const paper = {
    ...anchor,
    source: 'd2',
    text: anchor.text + ' Contact zoe.tan@example.com.',
  }
  const r = await answer(
    {
      ...lookup,
      title: 'Unrelated main paper',
      selected: 'Tan',
      selectedFrom: 'd2',
      documents: [sidebar],
      evidence: [paper],
    },
    byline,
  )
  assert.deepEqual(r.author, author)
  const result = await answerResearch(
    {
      ...synthesis,
      title: 'Unrelated main paper',
      selected: 'Tan',
      selectedFrom: 'd2',
      documents: [sidebar, ...synthesis.documents],
      evidence: [paper, web],
    },
    undefined,
    async ({ prompt }) => {
      assert.equal(JSON.parse(prompt.split('\n').at(-1)).title, lookup.title)
      return profile
    },
  )
  assert.deepEqual(result.findings[0].evidence, ['e2', 'e1'])
})

test('disabled lookup and incidental names preserve ordinary selection behaviour', async () => {
  const explanation = 'The authors use Adam to adapt the step size for each parameter.'
  const result = { evidence: ['e1'], answer: explanation, limitation: '', needsSource: false }
  const input = { ...lookup, selected: 'Adam', evidence: [{ ...anchor, text: 'Zoë Tan uses Adam.' }] }
  for (const allowAuthor of [false, true]) {
    const r = await answerResearch({ ...input, allowAuthor }, undefined, async ({ schema, prompt }) => {
      assert.equal(schema.required.includes('author'), allowAuthor)
      assert.match(prompt, /dataset/)
      assert.match(prompt, /institution/)
      assert.match(prompt, /hyperparameter/)
      return { ...result, author }
    })
    assert.equal(r.author, undefined)
    assert.equal(r.findings[0].answer, explanation)
  }
  const gap = await answer(input, { ...result, needsSource: true, limitation: 'What does it control?' })
  assert.equal(gap.author, undefined)
  assert.deepEqual(gap.findings, [])
  assert.equal(gap.limitation, 'What does it control?')
})

test('a public profile keeps its verified web and paper citations without streaming unverified text', async () => {
  const r = await answerResearch(
    synthesis,
    undefined,
    async ({ schema, prompt, onDelta, searchDomains }) => {
      assert.equal(onDelta, undefined)
      assert.equal(searchDomains, undefined)
      assert.ok(schema.required.includes('identity'))
      assert.match(prompt, /matching name or broad field alone is insufficient/i)
      const input = JSON.parse(prompt.split('\n').at(-1))
      assert.deepEqual(input.author, author)
      assert.equal(input.evidence[1].text, web.text)
      return profile
    },
    () => assert.fail('Unverified profile preview'),
  )
  assert.equal(r.findings.length, 1)
  assert.equal(r.findings[0].answer, 'Zoë Tan studies how to track moving objects in video.')
  assert.deepEqual(r.findings[0].evidence, ['e2', 'e1'])
  assert.equal(r.limitation, '')
})

test('a cited description of other work is retained, even when phrased as coauthorship', async () => {
  const other = {
    ...web,
    text: 'Zoe Tan lists Following Moving Objects and a second project, BirdTrails, on tracking migratory birds.',
  }
  const prose = 'Zoë Tan coauthored BirdTrails, a study of migratory birds.'
  const r = await answerResearch(
    { ...synthesis, evidence: [anchor, other] },
    undefined,
    async ({ prompt }) => {
      assert.match(prompt, /do not summarise this paper/i)
      assert.match(prompt, /other project or publication/)
      assert.match(prompt, /one sentence describing the field/)
      assert.match(prompt, /never infer a current role/i)
      assert.match(prompt, /professional context first/)
      return { ...profile, answer: prose, evidence: ['e2'] }
    },
  )
  assert.equal(r.findings[0].answer, prose)
  assert.deepEqual(r.findings[0].evidence, ['e2'])
})

test('profiles fail closed for namesakes, unchecked citations and byline-only answers', async () => {
  for (const change of [
    { identity: 'ambiguous' },
    { identity: 'unverified' },
    { evidence: ['e1'] },
    { evidence: ['e2', 'e42'] },
    { answer: byline.answer },
    { answer: 'Zoë Tan is a researcher and co-author of this paper.' },
    { answer: 'Zoë Tan coauthored this paper. The paper introduces a new method for tracking.' },
    { answer: 'Zoë Tan is a professor listed as the corresponding author.' },
  ]) {
    const r = await answer(synthesis, { ...profile, ...change })
    assert.deepEqual(r.findings, [])
    assert.ok(r.limitation)
    if (change.identity === 'ambiguous') {
      assert.match(r.limitation, /distinguish/)
      assert.equal(r.retryAuthor, undefined)
    }
    if (change.identity === 'unverified' || change.answer) assert.equal(r.retryAuthor, true)
  }
  for (const change of [
    { evidence: [anchor] },
    { author: { name: 'Sam Reader' } },
    { evidence: [anchor, { ...web, text: 'Sam Reader studies vision.' }] },
  ]) {
    const r = await answerResearch({ ...synthesis, ...change }, undefined, () =>
      assert.fail('No matching web evidence'),
    )
    assert.deepEqual(r.findings, [])
    assert.match(r.limitation, /verify/)
  }
})
