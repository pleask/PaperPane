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

test('untrusted PDF links have no special status on university websites', () => {
  const cmu = 'https://stat.cmu.edu/technometrics/70-79/VOL-12-01/v1201055.pdf'
  const uic = 'https://homepages.math.uic.edu/~author/papers/ridge.pdf'
  for (const url of [uic, cmu, 'https://stat.cmu.edu/technometrics/90-00/vol-42-01/v4201080.pdf']) {
    assert.equal(publication(url), undefined)
    assert.equal(publication(url + '?q=ignored#page=10'), undefined)
  }
  assert.equal(publication(cmu.replace('stat.', 'www.stat.')), undefined)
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
    assert.deepEqual(schema.required, ['evidence', 'answer', 'limitation', 'needsSource', 'localQuery'])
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
  assert.equal('arxiv' in reply, false)
})

test('a reported gap for a setting requests its nearby source, even if the model cites a local mention', async () => {
  const selected = 'β₁ = 0.9, β₂ = 0.999'
  const payload = {
    explain: true,
    selected,
    question: 'What do these settings mean?',
    title: 'Example optimisation study',
    evidence: [
      {
        id: 'e1',
        source: 'main',
        page: 5,
        label: 'Selection',
        section: 'Training',
        text: 'We train with the optimiser [1], using ' + selected + '.',
        refs: ['r1'],
      },
    ],
    sources: [],
    visuals: [],
    nearby: [
      { id: 'r1', name: 'Reference 1', title: 'A study of momentum and decay' },
      { id: 'r2', name: 'Reference 2', title: 'A different study' },
    ],
  }
  const partial = {
    answer: 'The paper reports two parameter settings.',
    evidence: ['e1'],
    limitation: 'What do these decay rates control?',
    needsSource: true,
    lookup: { id: 'r1', query: 'momentum exponential averages decay', arxiv: '2202.11111' },
  }
  const first = await answerResearch(payload, undefined, async ({ prompt, schema }) => {
    assert.match(prompt, /definitions, qualifications, units/)
    assert.ok(schema.required.includes('lookup'))
    assert.doesNotMatch(prompt, /A different study/)
    return partial
  })
  assert.deepEqual(first.findings, [])
  assert.deepEqual(first.lookup, { id: 'r1', query: partial.lookup.query })
  const empty = await answerResearch(payload, undefined, async () => ({
    ...partial,
    needsSource: false,
    answer: '',
    lookup: { ...partial.lookup, id: 'r2' },
  }))
  assert.deepEqual(empty.findings, [])
  assert.equal(empty.lookup, undefined)
  const unsafe = await answerResearch(payload, undefined, async () => ({
    ...partial,
    lookup: { ...partial.lookup, arxiv: 'https://example.org/file' },
  }))
  assert.equal('arxiv' in unsafe.lookup, false)
  const local = await answerResearch(payload, undefined, async () => ({
    ...partial,
    needsSource: false,
    limitation: '',
  }))
  assert.equal(local.lookup, undefined)
  assert.equal(local.findings.length, 1)
  const off = await answerResearch({ ...payload, nearby: undefined }, undefined, async ({ schema }) => {
    assert.ok(!schema.required.includes('lookup'))
    return partial
  })
  assert.equal(off.lookup, undefined)
})

test('selection explanations verify author identities with a dedicated lookup', async (t) => {
  const previous = globalThis.window
  const bridge = { mac: true }
  globalThis.window = { paperPane: bridge }
  t.after(() => {
    if (previous) globalThis.window = previous
    else delete globalThis.window
  })
  const { investigate } = await import('../src/research.ts')
  const author = { name: 'Ada J. García', field: '' }
  const profile = {
    title: 'Ada García | Example University',
    host: 'example.edu',
    url: 'https://example.edu/people/ada',
    text: 'Ada J. García studies graph learning at Example University.',
  }
  const byline = 'Ada J. García¹ and Alex Brown · Example University'
  const box = { x: 0.1, y: 0.17, w: 0.26, h: 0.014 }
  const book = {
    id: 'paper',
    title: 'Studying Graphs',
    name: 'example.pdf',
    places: [],
    outline: [],
    ready: true,
    sheets: [
      {
        rows: [{ ...box, text: byline }],
        links: [],
        indexed: true,
        width: 600,
        height: 800,
        label: '1',
      },
    ],
  }
  const base = {
    question: 'What does this mean?',
    mainId: book.id,
    selected: author.name,
    anchor: { kind: 'passage', label: 'Selected text', page: 0, y: box.y, boxes: [box] },
    explain: true,
    follow: true,
    web: true,
    status: 'working',
    findings: [],
    evidence: [],
    sources: [],
  }
  const cited = (answer, id) => ({
    summary: '',
    findings: [{ heading: '', answer, evidence: [id] }],
    limitation: '',
  })
  const gap = { summary: '', findings: [], limitation: 'Need more information.' }
  const run = async (options = {}, overrides = {}, selected = author, sourceBook = book) => {
    const calls = [],
      lookups = [],
      reports = [],
      concepts = [],
      cancelled = []
    const controller = new AbortController()
    let progress, preview
    Object.assign(bridge, {
      answerResearch: async (input, token) => {
        calls.push(input)
        preview?.({ token, text: 'Unverified profile' })
        const hit = input.evidence.find((e) => e.page === 0)
        if (hit) return cited(profile.text, hit.id)
        return {
          ...cited('Listed on the paper.', input.evidence[0].id),
          ...(selected === false ? {} : { author: selected }),
        }
      },
      onExplanationText: (fn) => {
        preview = fn
        return () => {
          preview = undefined
        }
      },
      onLookupProgress: (fn) => {
        progress = fn
        return () => {
          progress = undefined
        }
      },
      searchAuthor: async (value, token) => {
        lookups.push(value)
        progress({ token: 'old', message: 'Old search' })
        progress({ token, message: 'Checking the profile…' })
        return [profile]
      },
      searchConcept: async (concept) => {
        concepts.push(concept)
        return [profile]
      },
      planResearch: async () => ({ query: '', targets: [], webConcept: 'graph learning' }),
      cancelLookup: async (id) => {
        cancelled.push(id)
      },
      ...overrides,
    })
    const done = investigate(
      sourceBook,
      { ...base, ...options },
      {
        books: new Map([[sourceBook.id, sourceBook]]),
        indexed: async () => {},
        reviewPublic: overrides.reviewPublic ?? (async (kind, suggestion) => suggestion),
        report: (r) => reports.push(r),
        signal: controller.signal,
      },
    )
    if (overrides.abort) {
      await overrides.abort(controller)
      await assert.rejects(done, { name: 'AbortError' })
    } else await done
    assert.equal(progress, undefined)
    assert.equal(preview, undefined)
    return { calls, lookups, reports, concepts, cancelled, result: reports.at(-1) }
  }
  await t.test(
    'a plausible byline does not suppress a search and only the cited synthesis is shown',
    async () => {
      const { calls, lookups, reports, concepts, result } = await run({ selected: 'García¹' })
      assert.deepEqual(lookups, [author])
      assert.deepEqual(concepts, [])
      assert.equal(calls.length, 2)
      assert.equal(calls[0].allowAuthor, true)
      assert.equal(calls[0].author, undefined)
      assert.equal(calls[1].allowAuthor, undefined)
      assert.deepEqual(calls[1].author, author)
      assert.equal(calls[1].evidence[0].text, byline)
      assert.equal(calls[1].title, book.title)
      assert.equal(calls[1].selectedFrom, 'main')
      assert.equal(calls[1].documents.find((d) => d.web).id, calls[1].evidence[1].source)
      assert.ok(reports.some((r) => r.progress === 'Checking the profile…'))
      assert.ok(reports.every((r) => !r.preview && r.progress !== 'Old search'))
      assert.equal(result.status, 'complete')
      assert.equal(result.findings[0].answer, profile.text)
      assert.deepEqual(
        result.evidence.map((e) => e.web),
        [profile.url],
      )
    },
  )
  await t.test('a linked author reaches the desktop classifier before citation retrieval', async () => {
    const ref = { kind: 'citation', key: 'cite.garcia', label: 'García (2025)', page: 0, y: 0.8 }
    book.places.push(ref)
    book.sheets[0].links.push({ to: ref, rect: box, excerpt: byline })
    try {
      const { reports, lookups, result } = await run(
        { selected: 'Ada J. García⁎' },
        {
          answerResearch: async (input) =>
            answerResearch(input, undefined, async ({ schema }) => {
              if (schema.required.includes('author'))
                return {
                  author,
                  answer: 'An author of this paper.',
                  evidence: [input.evidence[0].id],
                  needsSource: false,
                  limitation: '',
                }
              assert.ok(schema.required.includes('identity'))
              const [local, web] = input.evidence
              return { identity: 'confirmed', answer: profile.text, evidence: [web.id, local.id] }
            }),
        },
      )
      assert.deepEqual(lookups, [author])
      assert.ok(reports.every((r) => !r.sources.length))
      assert.equal(result.findings[0].answer, profile.text)
      assert.equal(result.evidence[0].text, byline)
      assert.equal(result.evidence[1].web, profile.url)
    } finally {
      book.places.pop()
      book.sheets[0].links.pop()
    }
  })
  await t.test(
    'only selected likely names with web and reference access permit classification',
    async () => {
      for (const options of [
        { web: false },
        { follow: false },
        { explain: false },
        { selected: '80%' },
        { selected: 'Figure 1' },
        { selected: 'Ada '.repeat(30) },
      ]) {
        const { calls, lookups } = await run(options)
        assert.equal(calls[0].allowAuthor, undefined)
        assert.deepEqual(lookups, [])
      }
      for (const selected of [
        'learning rate warmup',
        '李娜',
        'bell hooks',
        'Linear learning rate warmup',
      ]) {
        const { calls, lookups } = await run({ selected }, {}, false)
        assert.equal(calls[0].allowAuthor, true)
        assert.deepEqual(lookups, [])
      }
      const unavailable = await run({}, { searchAuthor: undefined })
      assert.equal(unavailable.calls[0].allowAuthor, undefined)
      const nonAuthor = await run({}, {}, false)
      assert.equal(nonAuthor.result.findings[0].answer, 'Listed on the paper.')
      assert.deepEqual(nonAuthor.lookups, [])
      const unresolved = await run({}, {}, null)
      assert.deepEqual(unresolved.lookups, [])
      assert.deepEqual(unresolved.result.findings, [])
      assert.match(unresolved.result.limitation, /author/)
      const mismatch = await run({}, {}, { ...author, name: 'Alex Brown' })
      assert.deepEqual(mismatch.lookups, [])
      assert.deepEqual(mismatch.result.findings, [])
    },
  )
  await t.test('private suggestions are editable and only the approved text is searched', async () => {
    for (const choice of ['', 'tide tables']) {
      const { concepts, lookups } = await run(
        {},
        {
          answerResearch: async () => gap,
          reviewPublic: async (kind, draft) => {
            assert.equal(kind, 'term')
            assert.equal(draft, 'graph learning')
            return choice
          },
        },
      )
      assert.deepEqual(concepts, choice ? [choice] : [])
      assert.deepEqual(lookups, [])
    }
    const { lookups } = await run({}, { reviewPublic: async () => '' })
    assert.deepEqual(lookups, [])
  })
  await t.test(
    'a private local query can recover missing evidence in the language of the document',
    async () => {
      const source = 'Les trajets ont diminué de moitié.'
      const extra = { ...book.sheets[0], rows: [{ ...box, text: source }] }
      const bilingual = { ...book, sheets: [...book.sheets, extra] }
      const turns = []
      const { result, lookups, concepts } = await run(
        { follow: false, web: false, selected: 'Journey times' },
        {
          answerResearch: async (input) => {
            turns.push(input)
            const passage = input.evidence.find((e) => e.text.includes('trajets'))
            return passage
              ? cited('Journey times halved.', passage.id)
              : { ...gap, localQuery: 'trajets moitié' }
          },
        },
        false,
        bilingual,
      )
      assert.equal(turns.length, 2)
      assert.equal(result.evidence[0].text, source)
      assert.equal(result.evidence[0].to.page, 1)
      assert.deepEqual(lookups, [])
      assert.deepEqual(concepts, [])
    },
  )
  await t.test('generic retries never inherit author classification or synthesis flags', async () => {
    const inputs = []
    const { concepts, lookups } = await run(
      {},
      {
        answerResearch: async (input) => {
          inputs.push(input)
          const hit = input.evidence.find((e) => e.page === 0)
          return hit ? cited('A method for graph learning.', hit.id) : { ...gap, retryAuthor: true }
        },
      },
    )
    assert.deepEqual(concepts, ['graph learning'])
    assert.deepEqual(lookups, [])
    assert.equal(inputs.length, 2)
    assert.equal(inputs[0].allowAuthor, true)
    assert.equal(inputs[1].allowAuthor, undefined)
    assert.equal(inputs[1].author, undefined)
  })
  await t.test(
    'no public sources, network failure or ambiguity cannot fall back to a byline',
    async () => {
      for (const overrides of [
        { searchAuthor: async () => [] },
        {
          searchAuthor: async () => {
            throw Error('offline')
          },
        },
        {
          answerResearch: async (input) => ({
            ...cited('Named on the byline.', input.evidence[0].id),
            author,
          }),
        },
        {
          answerResearch: async (input) =>
            input.author ? { ...gap, limitation: 'Two authors match this name.' } : { ...gap, author },
        },
      ]) {
        const { result, concepts, reports } = await run({}, overrides)
        assert.equal(result.status, 'complete')
        assert.deepEqual(result.evidence, [])
        assert.deepEqual(result.findings, [])
        assert.match(result.limitation, /author/)
        assert.deepEqual(concepts, [])
        assert.ok(reports.every((r) => !r.preview))
      }
    },
  )
  const unverified = {
    ...gap,
    retryAuthor: true,
    limitation: 'I couldn’t verify a profile for this author.',
  }
  const publication = {
    ...profile,
    title: 'Publication list',
    url: 'https://example.edu/pubs',
    text: 'Ada J. García and Alex Brown published Studying Graphs and Counting Subgraphs.',
  }
  await t.test(
    'a second search checks new publications first while retaining the byline and original profile',
    async () => {
      const searches = [],
        checks = []
      const { result, reports, concepts } = await run(
        {},
        {
          searchAuthor: async (...args) => {
            searches.push(args)
            if (searches.length === 1) return [profile]
            return [
              { ...profile, url: profile.url + '#bio', text: 'A different fragment of the same page.' },
              publication,
              { ...publication, url: 'https://mirror.example.edu/pubs' },
            ]
          },
          answerResearch: async (input) => {
            if (!input.author) return { ...gap, author }
            checks.push(input)
            return answerResearch(input, undefined, async () =>
              checks.length === 1
                ? { identity: 'unverified', answer: '', evidence: [] }
                : { identity: 'confirmed', answer: publication.text, evidence: [input.evidence[1].id] },
            )
          },
        },
      )
      assert.equal(searches.length, 2)
      assert.notEqual(searches[0][1], searches[1][1])
      assert.deepEqual(searches[0], [author, searches[0][1], undefined, 'gpt-6.1-terra'])
      assert.deepEqual(searches[1], [author, searches[1][1], true, 'gpt-6.1-terra'])
      assert.equal(checks.length, 2)
      assert.deepEqual(checks[1].author, author)
      assert.equal(checks[1].allowAuthor, undefined)
      assert.deepEqual(
        checks[1].evidence.map((e) => e.text),
        [byline, publication.text, profile.text],
      )
      assert.equal(checks[1].evidence[2].id, checks[0].evidence[1].id)
      assert.ok(reports.some((r) => r.progress?.includes('publications')))
      assert.ok(reports.every((r) => !r.preview))
      assert.deepEqual(concepts, [])
      assert.equal(result.findings[0].answer, publication.text)
      assert.deepEqual(
        result.evidence.map((e) => e.web),
        [publication.url],
      )
    },
  )
  await t.test(
    'publication retries are bounded and cannot replace a limitation with a byline',
    async () => {
      for (const [first, second, lookupCount, checkCount] of [
        [{ ...unverified, retryAuthor: false, limitation: 'Two authors match.' }, [publication], 1, 1],
        [unverified, [], 2, 1],
        [unverified, [{ ...profile, url: profile.url + '#intro', text: 'Duplicate.' }], 2, 1],
        [unverified, new Error('Offline'), 2, 1],
        [unverified, [publication], 2, 2],
      ]) {
        let searches = 0,
          checks = 0
        const { result, concepts } = await run(
          {},
          {
            searchAuthor: async () => {
              if (++searches === 1) return [profile]
              if (second instanceof Error) throw second
              return second
            },
            answerResearch: async (input) => {
              if (!input.author) return { ...gap, author }
              checks++
              return first
            },
          },
        )
        assert.equal(searches, lookupCount)
        assert.equal(checks, checkCount)
        assert.equal(result.limitation, first.limitation)
        assert.deepEqual(result.findings, [])
        assert.deepEqual(result.evidence, [])
        assert.deepEqual(concepts, [])
      }
    },
  )
  await t.test(
    'replacing a selection cancels the publications lookup and ignores a late result',
    async () => {
      const started = Promise.withResolvers()
      const response = Promise.withResolvers()
      let checks = 0
      const { reports, cancelled } = await run(
        {},
        {
          answerResearch: async (input) => {
            if (!input.author) return { ...gap, author }
            checks++
            return unverified
          },
          searchAuthor: async (_, token, publications) => {
            if (!publications) return [profile]
            started.resolve(token)
            return response.promise
          },
          abort: async (controller) => {
            await started.promise
            controller.abort()
            response.resolve([publication])
          },
        },
      )
      assert.deepEqual(cancelled, [await started.promise])
      assert.equal(checks, 1)
      assert.ok(reports.every((r) => r.status === 'working'))
    },
  )
  await t.test('aborting cancels the active lookup and skips synthesis', async () => {
    const { promise, resolve } = Promise.withResolvers()
    const { reports, calls, cancelled } = await run(
      {},
      {
        searchAuthor: async (_, token) => {
          resolve(token)
          return new Promise((done) => {
            bridge.stop = done
          })
        },
        abort: async (controller) => {
          await promise
          controller.abort()
          bridge.stop([profile])
        },
      },
    )
    assert.deepEqual(cancelled, [await promise])
    assert.equal(calls.length, 1)
    assert.ok(reports.every((r) => r.status === 'working'))
  })
})
