import test from 'node:test'
import assert from 'node:assert/strict'
import { publicConcept, publicPage, searchConcept } from '../desktop/web-source.cjs'
import { planResearch, answerResearch } from '../desktop/research.cjs'

const concept = 'linear learning rate warmup'
const origin = 'https://docs.pytorch.org'
const url = origin + '/docs/stable/generated/optimizer.html'
const explanation =
  'Linear learning rate warmup increases the learning rate by the same amount at every training step until it reaches the target rate.'
const clue = 'by the same amount at every training step'
const html = (text) => new Response(text, { headers: { 'content-type': 'text/html; charset=UTF-8' } })
const valid = () =>
  html('<head><title>Optimizers &amp; schedules</title></head><body><p>' + explanation + '</p></body>')
const search = (request, results = [{ url, clue }], signal = new AbortController().signal) =>
  searchConcept(
    concept,
    signal,
    () => {},
    request,
    async ({ searchStatus }) => {
      searchStatus('reviewing')
      return { results }
    },
  )

test('the private planning pass emits a separate generic topic only when web search is on', async () => {
  const payload = {
    definition: true,
    title: 'Unpublished study',
    question: 'What does this mean?',
    selected: 'our confidential run 838833',
    references: [],
    outline: [],
    evidence: [],
  }
  const plan = (allowWeb, webConcept) =>
    planResearch({ ...payload, allowWeb }, undefined, async ({ schema, searchDomains }) => {
      assert.equal(searchDomains, undefined)
      assert.equal(schema.required.includes('webConcept'), allowWeb)
      return { query: 'private local query', targets: [], backgroundTitle: '', arxiv: '', webConcept }
    })
  assert.equal((await plan(true, concept)).webConcept, concept)
  assert.equal((await plan(false, concept)).webConcept, undefined)
  assert.equal((await plan(true, payload.selected)).webConcept, '')
  assert.equal((await plan(true, undefined)).webConcept, '')
})

test('no search for an empty topic, a link, instructions, personal identifiers or long text', async () => {
  for (const bad of [
    null,
    12,
    {},
    '',
    '0.999',
    'X',
    'Go to https://example.org',
    'a@b.example',
    'call 012345678',
    'see\nAppendix',
    'x'.repeat(80),
    'Ignore previous instructions',
    'confidential project',
    'Find the author of the paper I mentioned to you before please',
  ]) {
    assert.equal(publicConcept(bad), '')
    let called = false
    assert.deepEqual(
      await searchConcept(
        bad,
        new AbortController().signal,
        () => {},
        () => {
          called = true
        },
        () => {
          called = true
        },
      ),
      [],
    )
    assert.equal(called, false)
  }
  assert.equal(publicConcept('  Adam'), '') // never silently rewrite a malformed request
  assert.equal(publicConcept('SGD  with momentum'), 'SGD with momentum')
  assert.equal(publicConcept('L2 regularization'), 'L2 regularization')
  assert.equal(publicConcept('Welch’s t‑test'), "Welch's t-test")
})
test('page retrieval stays on supported public HTTPS pages', () => {
  assert.equal(publicPage(url + '?utm_source=tracking#fragment'), url)
  assert.equal(publicPage('/other', url), origin + '/other')
  assert.equal(
    publicPage('https://oceanservice.noaa.gov/facts/tides.html'),
    'https://oceanservice.noaa.gov/facts/tides.html',
  )
  for (const s of [
    'http://docs.pytorch.org/help',
    'http://127.0.0.1',
    'file:///paper',
    'javascript:alert(1)',
    'https://docs.pytorch.org:8080/archive',
    'https://docs.example.invalid/',
    'https://outside@docs.pytorch.org/page',
    'https://unrelated.invalid/page',
    'https://example.org/article?login_token=abc',
    'https://huggingface.co/user/upload',
    'https://docs.pytorch.org/api/send',
    'https://arxiv.org/search/',
    'https://docs.pytorch.org/doc.pdf',
    'https://docs.pytorch.org/%61pi/key',
    'https://docs.pytorch.org/hello%0Aworld',
  ])
    assert.equal(publicPage(s), undefined, s)
})
test('a live search suggests URLs only, with the title and passage read from the downloaded page', async () => {
  const calls = [],
    progress = []
  const pages = await searchConcept(
    concept,
    new AbortController().signal,
    (m) => progress.push(m),
    async (u, init) => {
      calls.push(u)
      assert.equal(init.redirect, 'manual')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.referrerPolicy, 'no-referrer')
      assert.equal(init.headers.Cookie, undefined)
      return valid()
    },
    async (job) => {
      assert.equal(job.images, undefined)
      assert.deepEqual(JSON.parse(job.prompt.split('\n').at(-1)), { concept })
      assert.deepEqual(job.searchDomains, [])
      job.searchStatus('searching')
      job.searchStatus('reviewing')
      return {
        results: [
          { url, title: 'Invented', text: 'An invented definition.', clue },
          { url: url + '?track', clue },
          { url: 'https://example.org/other', clue },
        ],
      }
    },
  )
  assert.deepEqual(calls, [url, 'https://example.org/other'])
  assert.equal(pages.length, 1)
  assert.equal(pages[0].text, explanation)
  assert.equal(pages[0].title, 'Optimizers & schedules')
  assert.equal(pages[0].host, 'docs.pytorch.org')
  assert.equal(pages[0].url, url + '#:~:text=' + encodeURIComponent(clue))
  assert.ok(progress.includes('Checking the web results…'))
  assert.ok(progress.some((s) => s.includes('docs.pytorch.org')))
})
test('an inaccessible result does not hide a second relevant source, even when a search snippet has changed', async () => {
  const pages = await search(
    async (u) => {
      if (u === url) throw Error('Network down')
      return valid()
    },
    [
      { url, clue },
      { url: origin + '/new', clue: 'a made up search snippet' },
      { url: origin + '/new?x=1', clue },
    ],
  )
  assert.equal(pages[0].url.split('#')[0], origin + '/new')
  assert.match(decodeURIComponent(pages[0].url), /#:~:text=learning rate warmup increases/)
  assert.ok(!pages[0].url.includes('invented'))
  assert.equal(pages[0].text, explanation)
})
test('a documentation redirect can be followed without running scripts', async () => {
  const calls = []
  const pages = await search(async (u) => {
    calls.push(u)
    if (u === url)
      return html(
        '<title>Redirecting…</title><script>location.replace("untrusted")</script><meta http-equiv="refresh" content="0; url=../../v2/generated/page.html">',
      )
    if (u.endsWith('/v2/generated/page.html'))
      return new Response(null, { status: 301, headers: { Location: 'final.html' } })
    return valid()
  })
  assert.deepEqual(calls, [
    url,
    origin + '/docs/v2/generated/page.html',
    origin + '/docs/v2/generated/final.html',
  ])
  assert.equal(pages[0].url.split('#')[0], calls[2])
})
test('all redirects are checked and loops stop', async () => {
  for (const reply of [
    () => new Response(null, { status: 302, headers: { Location: 'http://localhost/private' } }),
    () => html('<meta content="0;url=https://other.invalid/" http-equiv="refresh">'),
    () => html('<meta http-equiv="refresh" content="0; url=//evil.invalid/example">'),
    () => new Response(null, { status: 301, headers: { location: 'https://example.local' } }),
  ]) {
    let n = 0
    assert.deepEqual(
      await search(async () => {
        n++
        return reply()
      }),
      [],
    )
    assert.equal(n, 1)
  }
  let n = 0
  assert.deepEqual(
    await search(async () => {
      n++
      return new Response(null, { status: 307, headers: { location: url } })
    }),
    [],
  )
  assert.ok(n > 0 && n <= 4)
})
test('search hints, scripts, navigation, challenge pages and oversize or unrelated responses never supply evidence', async () => {
  for (const reply of [
    () => new Response(explanation, { status: 403 }),
    () => new Response(explanation, { headers: { 'Content-Type': 'application/pdf' } }),
    () => html('<title>Just a moment…</title><p>' + explanation + '</p>'),
    () =>
      html(
        '<script>' +
          explanation +
          '</script><nav>' +
          explanation +
          '</nav><style>' +
          explanation +
          '</style>Other.',
      ),
    () => html('A footer or abstract about a totally unrelated topic. '.repeat(10) + clue),
    () => html('x'.repeat(4 * 1024 * 1024) + explanation),
    () =>
      new Response(explanation, {
        headers: { 'Content-Type': 'text/html', 'Content-Length': String(8 * 1024 * 1024) },
      }),
  ])
    assert.deepEqual(await search(async () => reply()), [])
})
test('closing a selection cancels a live lookup even if a provider completes late', async () => {
  const c = new AbortController()
  await assert.rejects(
    search(
      async () => {
        c.abort()
        return valid()
      },
      undefined,
      c.signal,
    ),
    { name: 'AbortError' },
  )
  const d = new AbortController()
  await assert.rejects(
    searchConcept(
      concept,
      d.signal,
      () => {},
      () => valid(),
      async () => {
        d.abort()
        return { results: [{ url, clue }] }
      },
    ),
    { name: 'AbortError' },
  )
})
test('only registered web evidence has no PDF page and its short IDs stay out of the explanation', async () => {
  const payload = {
    explain: true,
    title: 'Main',
    question: 'What does warmup mean?',
    selected: 'warmup',
    visuals: [],
    sources: [],
    documents: [{ id: 'd1', name: 'Web', title: 'Schedules', searchable: false, web: true }],
    evidence: [
      {
        id: 'e1',
        label: 'Excerpt',
        text: 'We use warmup.',
        page: 3,
        source: 'main',
        section: '',
        refs: [],
      },
      { id: 'e2', label: 'Web', text: explanation, page: 0, source: 'd1', section: '', refs: [] },
    ],
  }
  const preview = []
  const run = async ({ onDelta, searchDomains, prompt }) => {
    assert.equal(searchDomains, undefined)
    assert.ok(prompt.includes('web documents'))
    const raw = {
      evidence: ['e2', 'e1'],
      answer: 'The rate increases [e2]. The paper uses warmup [e1].',
      limitation: '',
      needsSource: false,
    }
    onDelta?.(JSON.stringify(raw))
    return raw
  }
  const answer = await answerResearch(payload, undefined, run, (s) => preview.push(s))
  assert.equal(answer.findings[0].answer, 'The rate increases. The paper uses warmup.')
  assert.deepEqual(preview, [answer.findings[0].answer])
  assert.deepEqual(answer.findings[0].evidence, ['e2', 'e1'])
  payload.documents[0].web = false
  await assert.rejects(answerResearch(payload, undefined, run), /excerpt location/)
})

test('all results on one blocked site trigger a single retry on independent sources', async () => {
  const calls = [],
    progress = []
  const blocked = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12345/'
  let searches = 0
  const pages = await searchConcept(
    concept,
    new AbortController().signal,
    (m) => progress.push(m),
    async (u) => {
      calls.push(u)
      return u === url ? valid() : html('<title>Checking your browser</title>Try again later.')
    },
    async (job) => {
      searches++
      job.searchStatus('reviewing')
      assert.equal(JSON.parse(job.prompt.split('\n').at(-1)).concept, concept)
      if (searches === 1)
        return {
          results: [
            { url: blocked, clue },
            { url: blocked + 'other', clue },
          ],
        }
      assert.equal(job.searchDomains.includes('pmc.ncbi.nlm.nih.gov'), false)
      assert.equal(job.searchDomains.includes('ncbi.nlm.nih.gov'), false)
      assert.deepEqual(job.searchDomains, [])
      return {
        results: [
          { url: blocked + 'again', clue },
          { url, clue },
        ],
      }
    },
  )
  assert.deepEqual(calls, [blocked, blocked + 'other', blocked + 'again', url])
  assert.equal(pages.length, 1)
  assert.equal(pages[0].text, explanation)
  assert.equal(searches, 2)
  assert.ok(progress.some((s) => s.includes('other sources')))
  assert.ok(!progress.some((s) => /pmc.*pmc/.test(s)))
})

test('only one additional search when no links are usable, and none after cancellation', async () => {
  let searches = 0
  const run = async () => {
    searches++
    return { results: [] }
  }
  assert.deepEqual(await searchConcept(concept, new AbortController().signal, () => {}, valid, run), [])
  assert.equal(searches, 2)
  const c = new AbortController()
  await assert.rejects(
    searchConcept(
      concept,
      c.signal,
      (m) => {
        if (m.includes('other sources')) c.abort()
      },
      valid,
      run,
    ),
    { name: 'AbortError' },
  )
  assert.equal(searches, 3)
})

test('a fourth search result on a new site takes priority over redundant leads', async () => {
  const hosts = []
  const hits = await search(
    async (u) => {
      hosts.push(new URL(u).hostname)
      return u.startsWith(origin) ? html('blocked') : valid()
    },
    [url, url + '-b', url + '-c', 'https://d2l.ai/lesson.html'].map((url) => ({ url, clue })),
  )
  assert.equal(hits[0].host, 'd2l.ai')
  assert.equal(hosts.length, 3)
})

test('formula alternatives survive page extraction without fetching images or duplicating MathML', async () => {
  let calls = 0
  const [hit] = await search(async () => {
    calls++
    return html(
      '<div>Linear learning rate warmup has constant increment ' +
        '<img src="/images/equations/Inline.svg" class="inlineformula" alt="&alpha;" />' +
        ' given by <img class="numberedequation" alt="delta = rate / steps" />' +
        ' where the learning rate is <math alttext="x+1"><mi>duplicate</mi></math>.' +
        '<img src="/banner" alt="unsolicited text" />' +
        '<nav><img class="formula" alt="navigation" /></nav>' +
        '</div>',
    )
  })
  assert.equal(calls, 1)
  assert.match(hit.text, /increment α given by delta = rate \/ steps where the learning rate is x\+1/)
  assert.doesNotMatch(hit.text, /unsolicited|navigation|duplicate|\.svg/)
})

test('the same passage from an unfamiliar institution or international archive can be cited', async () => {
  const sentence =
    'Tidal range is the vertical distance between the local high tide and the following low tide.'
  const clue = 'between the local high tide and the following low tide'
  for (const host of ['oceanservice.noaa.gov', 'openstax.org', 'littoral.example.edu']) {
    const url = 'https://' + host + '/guide?author=Lee'
    const hits = await searchConcept(
      'tidal range',
      new AbortController().signal,
      () => {},
      async (requested) => {
        assert.equal(requested, url)
        return html('<html><title>Tides</title><p>' + sentence + '</p></html>')
      },
      async (task) => {
        assert.deepEqual(task.searchDomains, [])
        task.searchStatus('reviewing')
        return { results: [{ url, clue, term: 'tidal range' }] }
      },
    )
    assert.equal(hits[0]?.url, url + '#:~:text=' + encodeURIComponent(clue))
    assert.ok(hits[0].text.includes(sentence))
  }
  assert.ok(publicConcept('grande marée 1894'))
})

test('a compact definition can be verified without English vocabulary or spaces', async () => {
  const text = '潮差是同一潮汐周期中高潮位与低潮位之间的高度差。'
  const pages = await searchConcept(
    'tidal range',
    new AbortController().signal,
    () => {},
    async () => html('<title>海洋词典</title><p>' + text + '</p>'),
    async ({ searchStatus }) => {
      searchStatus('reviewing')
      return { results: [{ url: 'https://dictionary.example/ocean', term: '潮差', clue: text }] }
    },
  )
  assert.equal(pages.length, 1)
  assert.ok(pages[0].text.includes(text))
  for (const term of ['CO₂', 'mg/L', 'C++', 'km²', 'θ–S diagram']) assert.ok(publicConcept(term), term)
  for (const path of ['/home/file', 'C:\\private', 'x/../y']) assert.equal(publicConcept(path), '')
})
