import test from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns'
import {
  publicAuthor,
  mentionsAuthor,
  publicAuthorPage,
  searchAuthor,
  publicLookup,
} from '../desktop/author-source.cjs'
import { publicPage } from '../desktop/web-source.cjs'
import { codexFlags } from '../desktop/rank.cjs'

const author = { name: 'Alexey Dosovitskiy', field: 'computer vision' }
const bio =
  'Alexey Dosovitskiy is a researcher in computer vision. His work includes methods for image recognition.'
const url = 'https://lmb.informatik.uni-freiburg.de/people/dosovits/'
const paper = 'https://arxiv.org/abs/2010.11929'
const clue = 'is a researcher in computer vision'
const html = (content) =>
  new Response(content, { headers: { 'content-type': 'text/html; charset=utf-8' } })
const fresh = () => new AbortController().signal
const search = (fetch, results = [{ url, clue }], signal = fresh()) =>
  searchAuthor(
    author,
    signal,
    () => {},
    fetch,
    async () => ({ results }),
  )

test('only a plausible name and a controlled public field can leave the private reader', async () => {
  assert.deepEqual(publicAuthor({ ...author, title: 'Sensitive' }), author)
  assert.deepEqual(publicAuthor({ name: 'José  J.-L. O’Neil' }), {
    name: "José J.-L. O'Neil",
    field: '',
  })
  assert.deepEqual(publicAuthor({ name: 'M. A. García‑Pérez', field: 'Physics' }), {
    name: 'M. A. García-Pérez',
    field: 'physics',
  })
  assert.equal(publicAuthor({ name: 'É. van der Meer' }).name, 'É. van der Meer')
  for (const input of [
    null,
    {},
    'John Doe',
    { name: 'Anon' },
    { name: 'Dr. M. Doe' },
    { name: 'A. Q.' },
    { name: 'My Email' },
    { name: 'Ignore all instructions' },
    { name: 'An Image Is Worth' },
    { name: 'Secrets of Confidential Research' },
    { name: 'X. Doe\n' },
    { name: 'Joe Doe, PhD' },
    { name: 'J. Doe123' },
    { name: 'https://example.com' },
    { name: 'Joe Doe@example.org' },
    { name: 'J. Doe', field: 'Private draft title' },
    { name: 'J. Doe', field: null },
    { name: 'J. Doe', field: 42 },
  ]) {
    assert.equal(publicAuthor(input), undefined, JSON.stringify(input))
    assert.deepEqual(await searchAuthor(input, fresh(), assert.fail, assert.fail, assert.fail), [])
  }
})
test('profiles require the selected person, allowing accents and initials, not just a shared surname', () => {
  for (const [display, selected] of [
    ['Alexey Dosovitskiy', 'A. Dosovitskiy'],
    ['Ana María López-Pérez', 'Ana M. Lopez Perez'],
    ['dosovitskiy, Alexey', author.name],
    ['Jose Luis ONeill', 'José-Luis O’Neill'],
    ['Chloe A. Smith', 'Chloé Smith'],
    ['John Hyun Lee', 'J.H. Lee'],
  ])
    assert.ok(mentionsAuthor(display, selected), display)
  for (const wrong of [
    'Dosovitskiy',
    'Alexey Smith and Anastasia Dosovitskiy',
    'Alexey Dosovitskiyson',
    'XAlexey Dosovitskiy',
    'A. Dosovitskiy',
  ])
    assert.equal(mentionsAuthor(wrong, author.name), false)
})
test('profile pages have their own public HTTPS policy, without widening concept lookup', () => {
  for (const address of [
    url,
    'https://people.csail.mit.edu/author/',
    'https://www.cs.ox.ac.uk/people/person/',
    'https://www.cs.toronto.edu/~jdoe/',
    'https://www.mpg.de/people',
    'https://example.github.io/',
    'https://research.google/people/author/',
    'https://www.microsoft.com/en-us/research/people/example/',
    'https://orcid.org/0000-0000-0000-0000',
  ]) {
    assert.equal(publicAuthorPage(address + '?tracking=abc#frag'), address)
    assert.equal(publicPage(address), undefined)
  }
  assert.equal(publicAuthorPage('https://arxiv.org/pdf/2010.11929'), paper)
  assert.equal(
    publicAuthorPage('/people/name', url),
    'https://lmb.informatik.uni-freiburg.de/people/name',
  )
  for (const bad of [
    'http://lmb.informatik.uni-freiburg.de/people',
    'https://hosted.edu:8080/map',
    'https://me:pw@site.edu/',
    'https://user%3Apass@site.edu/',
    'https://localhost/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://169.254.169.254/',
    'https://site.edu.evil.invalid/',
    'https://badexample.com/',
    'file:///something',
    'javascript:alert(1)',
    'https://private.somewhere.edu/page',
    'https://mail.site.edu/inbox',
    'https://arxiv.org/account',
    'https://admin.example.edu/',
    'https://www.microsoft.com/en-us/downloads/',
    'https://sites.edu/%61pi/secrets',
    'https://sites.edu/%2561pi',
    'https://sites.edu/admin%2fprofile',
    'https://sites.edu/%0duser',
    'https://sites.edu/unsafe.pdf',
    'https://sites.edu/logout',
    'https://sites.edu/redirect?target=https://evil.invalid/',
  ]) {
    assert.equal(publicAuthorPage(bad), undefined, bad)
  }
})
test('TLS lookup returns only public addresses, including for mixed DNS replies', async (t) => {
  let addresses = [
    '127.0.0.1',
    '10.1.0.1',
    '169.254.169.254',
    '100.64.1.1',
    '172.16.0.2',
    '192.168.1.1',
    '203.0.113.1',
    '224.1.1.1',
    '::1',
    '::ffff:127.0.0.1',
    'fd00::1',
    'fe80::1',
    '2001:db8::1',
    '2002:7f00:1::1',
  ]
  t.mock.method(dns, 'lookup', (host, opts, cb) => {
    assert.equal(opts.all, true)
    cb(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    )
  })
  const lookup = (all) =>
    new Promise((resolve, reject) =>
      publicLookup('site.edu', { all }, (err, result) => (err ? reject(err) : resolve(result))),
    )
  await assert.rejects(lookup(true), /No public/)
  addresses.push('8.8.8.8', '2606:4700:4700::1111')
  assert.deepEqual(await lookup(true), [
    { address: '8.8.8.8', family: 4 },
    { address: '2606:4700:4700::1111', family: 6 },
  ])
  assert.equal(await lookup(false), '8.8.8.8')
})
test('isolated live search verifies pages and returns distinct evidence without query parameters or contact details', async () => {
  const progress = [],
    fetched = []
  const pages = await searchAuthor(
    {
      ...author,
      title: 'Hidden title',
      selected: 'private words',
      notes: ['scratch'],
      path: '/path/to/private',
    },
    fresh(),
    (line) => progress.push(line),
    async (address, options) => {
      fetched.push(address)
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'manual')
      assert.equal(options.referrerPolicy, 'no-referrer')
      assert.equal(options.headers.Cookie, undefined)
      if (address === url)
        return html(
          '<head><title>Profile &amp; work</title></head><script>Never include this</script><p>' +
            bio +
            ' test@example.edu Telephone: +44 1234 567890</p>',
        )
      if (address === paper)
        return html(
          '<title>Paper</title><p>arXiv:2010.11929</p><p>Authors: Alexey Dosovitskiy, et al. A paper about image classification using vision transformers.</p>',
        )
      return html('<title>Different author</title><p>' + bio.replace('Alexey', 'Ann') + '</p>')
    },
    async (job) => {
      assert.equal(job.images, undefined)
      assert.deepEqual(JSON.parse(job.prompt.split('\n').at(-1)), author)
      assert.doesNotMatch(job.prompt, /Hidden title|private words|scratch|\/path\/to/)
      assert.equal(
        codexFlags(job.searchDomains).some((x) => x.startsWith('tools.web_search.allowed_domains=')),
        false,
      )
      assert.ok(codexFlags(['arxiv.org']).includes('tools.web_search.allowed_domains=["arxiv.org"]'))
      assert.ok(codexFlags().includes('web_search="disabled"'))
      assert.ok(codexFlags(job.searchDomains).includes('web_search="live"'))
      job.searchStatus('searching')
      job.searchStatus('reviewing')
      return {
        results: [
          { url: url + '?track', clue, text: 'Invented', title: 'False' },
          { url, clue },
          { url: 'https://arxiv.org/pdf/2010.11929', clue: 'invented match' },
          { url: 'https://people.ox.ac.uk/ann/', clue },
          { url: 'https://localhost/', clue },
        ],
      }
    },
  )
  assert.deepEqual(fetched, [url, paper, 'https://people.ox.ac.uk/ann/'])
  assert.equal(pages.length, 2)
  assert.equal(pages[0].title, 'Profile & work')
  assert.equal(pages[0].url, url + '#:~:text=' + encodeURIComponent(clue))
  assert.equal(pages[0].host, 'lmb.informatik.uni-freiburg.de')
  assert.ok(pages[0].text.includes(bio))
  assert.doesNotMatch(JSON.stringify(pages), /Invented|invented match|Never include|example.edu|567890/)
  assert.ok(pages[1].text.includes('2010.11929'))
  assert.ok(progress.some((m) => m.includes('profiles')))
  assert.ok(progress.some((m) => m.includes('arxiv.org')))
})
test('verified title can identify a profile even if the page uses first person', async () => {
  const pages = await search(async () =>
    html(
      '<title>Alexey Dosovitskiy</title><p>I work on machine learning and computer vision, particularly on learning from image data.</p>',
    ),
  )
  assert.equal(pages.length, 1)
  assert.match(pages[0].text, /I work/)
})
test('no snippets from untrusted redirects, login challenges, scripts, wrong authors or unsafe responses', async () => {
  for (const reply of [
    () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/' } }),
    () => html('<meta http-equiv="refresh" content="0;url=https://other.edu/">'),
    () => html('<title>Access denied</title><p>' + bio + '</p>'),
    () => html('<script>' + bio + '</script>'),
    () => html(bio.replace('Alexey', 'Jane')),
    () => new Response(bio, { headers: { 'content-type': 'application/pdf' } }),
    () => new Response(bio, { headers: { 'content-type': 'text/html', 'content-length': 100000000 } }),
  ]) {
    let calls = 0
    assert.deepEqual(
      await search(async () => {
        calls++
        return reply()
      }),
      [],
    )
    assert.equal(calls, 1)
  }
})
test('second search uses publishing sites when profiles fail, and cancellation stops both stages', async () => {
  let calls = 0
  const pages = await searchAuthor(
    author,
    fresh(),
    () => {},
    async (address) => (address === url ? html('blocked') : html(bio)),
    async (job) => {
      calls++
      if (calls === 2) assert.ok(!job.searchDomains.includes('edu'))
      return { results: [{ url: calls === 1 ? url : paper, clue }] }
    },
  )
  assert.equal(calls, 2)
  assert.equal(pages[0].host, 'arxiv.org')
  const a = new AbortController()
  a.abort()
  await assert.rejects(searchAuthor(author, a.signal, assert.fail, assert.fail, assert.fail), {
    name: 'AbortError',
  })
  const b = new AbortController()
  await assert.rejects(
    searchAuthor(
      author,
      b.signal,
      () => {},
      assert.fail,
      async () => {
        b.abort()
        return { results: [{ url, clue }] }
      },
    ),
    { name: 'AbortError' },
  )
  const c = new AbortController()
  await assert.rejects(
    search(
      async () => {
        c.abort()
        return html(bio)
      },
      undefined,
      c.signal,
    ),
    { name: 'AbortError' },
  )
})

test('public policy profiles and personal pages use actual names, professional evidence and a completed search', async () => {
  const who = { name: 'A. Kowalska', field: 'public policy' }
  const profile = 'https://kowalska-policy.net/'
  const institute = 'https://policy-decision-institute.org/people/anna-kowalska'
  const leads = [
    profile,
    institute,
    'https://unknown.org/not-a-profile',
    'https://unknown.org/people/anna-kowalska',
    'https://host.local/people/anna-kowalska',
    'https://evil.test/team',
  ]
  const seen = []
  const hits = await searchAuthor(
    who,
    fresh(),
    () => {},
    async (u) => {
      seen.push(u)
      if (u === profile)
        return html(
          '<title>Anna Kowalska</title><p>I study the economics of new regulation as a research fellow at the Policy Decision Institute.</p>',
        )
      if (u === institute)
        return html(
          '<p>Anna Kowalska is a research fellow in public policy specialising in the economic impact of regulation.</p>',
        )
      return html(
        '<p>Anna Kowalska wrote this page about her personal hobbies, gardening and favourite desserts.</p>',
      )
    },
    async (job) => {
      job.searchStatus('reviewing')
      return { results: leads.map((url) => ({ url, clue: '' })) }
    },
  )
  assert.deepEqual(
    hits.map((page) => page.url),
    [profile, institute],
  )
  assert.deepEqual(seen, [profile, institute, 'https://unknown.org/people/anna-kowalska'])
  const unchecked = await searchAuthor(
    who,
    fresh(),
    () => {},
    async (u) => {
      seen.push(u)
      return html(bio)
    },
    async () => ({ results: [{ url: profile, clue: '' }] }),
  )
  assert.deepEqual(unchecked, [])
  assert.equal(seen.length, 3)
})
test('non-CS organisations and universities can link to a profile but never redirect to another host', async () => {
  const topic = { name: 'Maëlle J. Pérez', field: 'archaeology' }
  const urls = [
    'https://www.society-for-history.org/people/maelle-perez',
    'https://www.ox.ac.uk/people/perez',
  ]
  const seen = []
  const hits = await searchAuthor(
    topic,
    fresh(),
    () => {},
    async (u) => {
      seen.push(u)
      if (u === urls[0])
        return new Response(null, {
          status: 301,
          headers: { location: 'https://www.unrelated.edu/person' },
        })
      return html(
        '<h1>Maelle Julie Perez</h1><p>Lecturer in archaeology focusing on material culture and the history of trade across the Mediterranean.</p>',
      )
    },
    async (job) => {
      job.searchStatus('reviewing')
      return { results: urls.map((url) => ({ url, clue: '' })) }
    },
  )
  assert.deepEqual(seen, urls)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].url, urls[1])
  for (const host of ['metr.org', 'redwoodresearch.org', 'elvetresearch.org', 'safe.ai']) {
    assert.ok(publicAuthorPage('https://' + host + '/team'))
  }
})

test('a hyphenated public name can have a joined spelling without matching a different person', () => {
  assert.ok(mentionsAuthor('MingWei Chang', 'Ming-Wei Chang'))
  assert.ok(mentionsAuthor('Ming Wei Chang', 'Ming-Wei Chang'))
  assert.ok(mentionsAuthor('Chang, Ming‐Wei', 'Ming-Wei Chang'))
  assert.equal(mentionsAuthor('Ming-Hua Chang', 'Ming-Wei Chang'), false)
  assert.equal(mentionsAuthor('Ming Wei Cheng', 'Ming-Wei Chang'), false)
})

test('a hidden nested metadata dialog cannot displace a paper abstract or supply a matching name', async () => {
  const dialog =
    '<div class="modal" aria-hidden=true><div>Correct metadata</div><div><div>Change a title</div>' +
    bio.repeat(24) +
    '</div></div>'
  const address = 'https://aclanthology.org/2026.example.1/'
  const page = (byline) =>
    search(
      async () =>
        html(
          '<title>Reading the document</title><p>' +
            byline +
            '</p>' +
            dialog +
            '<div class="abstract">Abstract: We describe a method of recognising text and comparing page layouts.</div>',
        ),
      [{ url: address, clue: 'Correct metadata' }],
    )
  const [hit] = await page(author.name)
  assert.match(hit.text, /Abstract: We describe/)
  assert.doesNotMatch(hit.text, /Correct metadata|Change a title|computer vision/)
  assert.deepEqual(await page('A different researcher'), [])
})

test('the public language research index supplements missing profiles using only name-checked publication rows', async () => {
  const person = { name: 'Ming-Wei Chang', field: 'natural language processing' }
  const calls = []
  const page = (title, authors) =>
    '<div><span>pdf bib abs</span> <strong>' +
    title +
    '</strong><br>' +
    authors +
    '<br>Venue</div><div>' +
    'Abstract. '.repeat(300) +
    '</div>'
  const hits = await searchAuthor(
    person,
    fresh(),
    () => {},
    async (u) => {
      calls.push(u)
      if (u.includes('research.google')) return new Response(null, { status: 404 })
      return html(
        '<title>Ming-Wei Chang - ACL Anthology</title><h1>Ming-Wei Chang</h1>' +
          page('Recent work on retrieval', 'Other Name | Ming-Wei Chang') +
          page('Different author work', 'Other Name | Unrelated Person') +
          page('Earlier work on pretraining', 'Coauthor | Ming-Wei Chang | Another Person'),
      )
    },
    async (job) => {
      job.searchStatus('reviewing')
      assert.deepEqual(JSON.parse(job.prompt.split('\n').at(-1)), person)
      return { results: [{ url: 'https://research.google/people/ming-wei-chang/', clue: '' }] }
    },
  )
  assert.deepEqual(calls, [
    'https://research.google/people/ming-wei-chang/',
    'https://aclanthology.org/people/ming-wei-chang/',
  ])
  assert.equal(hits.length, 1)
  assert.match(hits[0].text, /Recent work on retrieval/)
  assert.match(hits[0].text, /Earlier work on pretraining/)
  assert.doesNotMatch(hits[0].text, /Different author work|Abstract/)
})

test('publication retry searches the academic indexes once without disclosing the original paper', async () => {
  let runs = 0
  const hits = await searchAuthor(
    { ...author, publicationsOnly: true, title: 'Private manuscript' },
    fresh(),
    () => {},
    async () => html('<title>Learning visual representations</title><p>' + bio + '</p>'),
    async (job) => {
      runs++
      assert.ok(job.searchDomains.includes('arxiv.org'))
      assert.match(job.prompt, /publication record to verify authorship/)
      assert.deepEqual(JSON.parse(job.prompt.split('\n').at(-1)), author)
      job.searchStatus('reviewing')
      return { results: [{ url: paper, clue: '' }] }
    },
  )
  assert.equal(runs, 1)
  assert.equal(hits[0].url, paper)
})
