import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { defaultModel } from '../desktop/models.cjs'
import { providerRequest } from '../desktop/provider-api.cjs'
import { endpoint, exchange } from '../desktop/provider-http.cjs'
import { createProviders } from '../desktop/providers.cjs'

// All external destinations below use injected transports. Real HTTP traffic
// is confined to a fresh loopback port and the keys are synthetic markers.
const keys = { apiKey: 'fixture-provider-credential', searchKey: 'fixture-search-credential' }
const prompt = 'Private text from a synthetic paper.'
const publicQuery = 'urban canopy & cooling'
const kinds = ['anthropic', 'gemini', 'openai', 'compatible', 'ollama']
const profile = (kind) => ({
  kind,
  model: kind === 'ollama' ? 'local-model:small' : 'fixture-model',
  endpoint: kind === 'ollama' ? 'http://127.0.0.1:11434' : 'https://models.example/v1',
  format: 'schema',
  vision: true,
  online: false,
  search: 'none',
})
const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const array = (items) => ({ type: 'array', items })
const string = { type: 'string' }
const schema = object({
  answer: string,
  pages: array({ type: 'integer' }),
  certainty: { type: 'string', enum: ['unknown', 'known'] },
})
const answer = { answer: 'A café by the river.', pages: [1, 3], certainty: 'known' }
const text = JSON.stringify(answer)
const ask = { prompt, schema }
const local = { model_info: { architecture: 'local' }, capabilities: ['completion', 'vision'] }
const errorText = (pattern) => (error) => {
  assert.match(error.message, pattern)
  for (const field of [...Object.values(keys), prompt])
    assert.equal(error.message.includes(field), false)
  return true
}
function response(kind, value = text) {
  if (kind === 'anthropic')
    return {
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', text: 'private reasoning' },
        { type: 'text', text: value },
      ],
    }
  if (kind === 'gemini')
    return {
      candidates: [
        {
          finishReason: 'STOP',
          content: { parts: [{ thought: true, text: 'internal' }, { text: value }] },
        },
      ],
    }
  if (kind === 'ollama') return { done: true, message: { content: value } }
  return { choices: [{ finish_reason: 'stop', message: { content: value } }] }
}
function delta(kind, value) {
  if (kind === 'anthropic')
    return { type: 'content_block_delta', delta: { type: 'text_delta', text: value } }
  if (kind === 'gemini')
    return {
      candidates: [{ content: { parts: [{ thought: true, text: 'internal' }, { text: value }] } }],
    }
  if (kind === 'ollama') return { message: { content: value } }
  return { choices: [{ delta: { content: value } }] }
}
const jpg = (width) => createCanvas(width, 10).toBuffer('image/jpeg', 90)
const images = [jpg(20), new Uint8Array(jpg(60))]
const crops = images.map((bytes) => Buffer.from(bytes).toString('base64'))

for (const kind of kinds) {
  test(
    kind + ' uses its own endpoint, authentication, schema, ordered JPEGs and response envelope',
    async () => {
      const target = profile(kind)
      const calls = []
      const result = await providerRequest(target, keys, { ...ask, images }, async (request) => {
        calls.push(request)
        if (request.url.endsWith('/api/show')) return local
        return response(kind)
      })
      assert.deepEqual(result, answer)
      assert.equal(calls.length, kind === 'ollama' ? 2 : 1)
      const { url, headers, body } = calls.at(-1)
      assert.ok(!JSON.stringify(calls).includes(keys.searchKey))
      assert.ok(!JSON.stringify(body).includes(keys.apiKey))
      assert.ok(!url.includes(keys.apiKey))
      if (kind === 'anthropic') {
        assert.equal(url, 'https://api.anthropic.com/v1/messages')
        assert.deepEqual(headers, { 'x-api-key': keys.apiKey, 'anthropic-version': '2023-06-01' })
        assert.deepEqual(body.output_config.format, { type: 'json_schema', schema })
        assert.deepEqual(body.messages[0].content, [
          { type: 'text', text: prompt },
          ...crops.map((data) => ({
            type: 'image',
            source: { type: 'base64', media_type: 'image/jpeg', data },
          })),
        ])
      } else if (kind === 'gemini') {
        assert.equal(
          url,
          'https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent',
        )
        assert.deepEqual(headers, { 'x-goog-api-key': keys.apiKey })
        assert.deepEqual(body.generationConfig, {
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
        })
        assert.deepEqual(body.contents[0].parts, [
          { text: prompt },
          ...crops.map((data) => ({ inlineData: { mimeType: 'image/jpeg', data } })),
        ])
      } else if (kind === 'ollama') {
        assert.equal(calls[0].url, target.endpoint + '/api/show')
        assert.deepEqual(calls[0].body, { model: target.model })
        assert.deepEqual(calls[0].headers, {})
        assert.equal(url, target.endpoint + '/api/chat')
        assert.deepEqual(headers, {})
        assert.deepEqual(body.format, schema)
        assert.deepEqual(body.messages[1], { role: 'user', content: prompt, images: crops })
      } else {
        assert.equal(
          url,
          (kind === 'openai' ? 'https://api.openai.com/v1' : target.endpoint) + '/chat/completions',
        )
        assert.deepEqual(headers, { Authorization: 'Bearer ' + keys.apiKey })
        assert.equal(body.store, kind === 'openai' ? false : undefined)
        assert.deepEqual(body.response_format, {
          type: 'json_schema',
          json_schema: { name: 'response', strict: true, schema },
        })
        assert.deepEqual(body.messages[1].content, [
          { type: 'text', text: prompt },
          ...crops.map((data) => ({
            type: 'image_url',
            image_url: { url: 'data:image/jpeg;base64,' + data },
          })),
        ])
      }
      if (kind !== 'gemini') {
        assert.equal(body.model, target.model)
        assert.equal(body.stream, false)
      }
    },
  )

  test(kind + ' streams cumulative text without forwarding reasoning events', async () => {
    const updates = []
    const result = await providerRequest(
      profile(kind),
      keys,
      { ...ask, onDelta: (s) => updates.push(s) },
      async (request) => {
        if (request.url.endsWith('/api/show')) return local
        if (kind === 'gemini') assert.match(request.url, /:streamGenerateContent\?alt=sse$/)
        else assert.equal(request.body.stream, true)
        request.stream({})
        request.stream(delta(kind, text.slice(0, 12)))
        request.stream(delta(kind, text.slice(12)))
      },
    )
    assert.deepEqual(result, answer)
    assert.deepEqual(updates, [text.slice(0, 12), text])
  })
}

test('compatible JSON and prompt-only modes keep local validation and allow a keyless server', async () => {
  for (const format of ['json', 'prompt']) {
    const target = { ...profile('compatible'), format }
    const result = await providerRequest(target, {}, ask, async ({ headers, body }) => {
      assert.deepEqual(headers, {})
      assert.deepEqual(body.response_format, format === 'json' ? { type: 'json_object' } : undefined)
      assert.ok(body.messages[0].content.includes(JSON.stringify(schema)))
      assert.equal(body.messages[1].content, prompt)
      return response(target.kind)
    })
    assert.deepEqual(result, answer)
    await assert.rejects(
      providerRequest(target, {}, ask, async () => response(target.kind, '{}')),
      /invalid answer/,
    )
  }
})

test('incomplete answers and schema failures stay private and never trigger a fallback request', async () => {
  const leaked = [keys.apiKey, keys.searchKey, prompt].join(' ')
  const invalid = [
    { error: { message: leaked } },
    { choices: [{ finish_reason: 'length', message: { content: text } }] },
    { choices: [{ message: { content: text, refusal: leaked } }] },
    response('openai', leaked),
    response('openai', 'null'),
    response('openai', '{}'),
    response('openai', JSON.stringify({ ...answer, extra: leaked })),
    response('openai', JSON.stringify({ ...answer, certainty: 'unsupported' })),
    response('openai', JSON.stringify({ ...answer, pages: [3.5] })),
    response('openai', JSON.stringify({ ...answer, pages: Array(2049).fill(1) })),
    response('openai', JSON.stringify({ ...answer, answer: 'x'.repeat(512001) })),
  ]
  for (const [kind, raw] of [
    ...invalid.map((raw) => ['openai', raw]),
    ['anthropic', { ...response('anthropic'), stop_reason: 'refusal' }],
    ['gemini', { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text }] } }] }],
    ['ollama', { ...response('ollama'), done_reason: 'length' }],
  ]) {
    let calls = 0
    await assert.rejects(
      providerRequest(profile(kind), keys, ask, async (request) => {
        if (request.url.endsWith('/api/show')) return local
        calls++
        return raw
      }),
      errorText(/invalid answer|complete|context|refus/i),
    )
    assert.equal(calls, 1)
  }
})

test('a streamed refusal takes precedence even after valid-looking JSON', async () => {
  for (const kind of ['openai', 'compatible']) {
    await assert.rejects(
      providerRequest(profile(kind), keys, { ...ask, onDelta: () => {} }, async ({ stream }) => {
        stream(delta(kind, text))
        stream({ choices: [{ delta: { refusal: prompt }, finish_reason: 'stop' }] })
      }),
      errorText(/complete|refus/i),
    )
  }
})

test('even schema-valid answers cannot echo model or search credentials, including JSON escapes', async () => {
  for (const secret of Object.values(keys)) {
    const raw = JSON.stringify({ ...answer, answer: 'Echo ' + secret })
    for (const value of [raw, raw.replace('fixture-', '\\u0066ixture-')]) {
      await assert.rejects(
        providerRequest(profile('openai'), keys, ask, async () => response('openai', value)),
        errorText(/invalid answer/i),
      )
    }
  }
})

test('escaped keys never reach a preview, but ordinary text sharing a prefix does', async () => {
  for (const apiKey of ['fixture/model-key', 'fixture"model-key', 'fixture\\model-key', keys.apiKey]) {
    const raw = JSON.stringify({ ...answer, answer: apiKey })
      .replace('/', '\\/')
      .replace('credential', 'credentia\\u006c')
    const updates = []
    await assert.rejects(
      providerRequest(
        profile('compatible'),
        { apiKey },
        { ...ask, onDelta: (s) => updates.push(s) },
        async ({ stream }) => {
          // The last byte can be the start of an escape in the following event.
          const cut = raw.indexOf('\\') + 1
          stream(delta('compatible', raw.slice(0, cut)))
          stream(delta('compatible', raw.slice(cut)))
        },
      ),
      /invalid answer/i,
    )
    assert.ok(updates.every((s) => !s.includes('fixture')))
  }
  const ordinary = { ...answer, answer: 'fixture-provider-credibility' }
  const raw = JSON.stringify(ordinary)
  const cut = raw.indexOf('credibility')
  const updates = []
  const result = await providerRequest(
    profile('compatible'),
    keys,
    { ...ask, onDelta: (s) => updates.push(s) },
    async ({ stream }) => {
      stream(delta('compatible', raw.slice(0, cut)))
      stream(delta('compatible', raw.slice(cut)))
    },
  )
  assert.deepEqual(result, ordinary)
  assert.equal(updates.at(-1), raw)
})

test('split credentials are withheld from live previews as well as final answers over SSE', async (t) => {
  const { origin, calls } = await server(t, ({ url }, res) => {
    const secret = url.startsWith('/model/') ? keys.apiKey : keys.searchKey
    const raw = JSON.stringify({ ...answer, answer: 'An ordinary sentence. ' + secret })
    const cut = raw.indexOf(secret) + secret.length - 6
    const event = (s) => 'data: ' + JSON.stringify(delta('compatible', s)) + '\n\n'
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(event(raw.slice(0, cut)))
    setImmediate(() => res.end(event(raw.slice(cut)) + 'data: [DONE]\n\n'))
  })
  for (const service of ['model', 'search']) {
    const updates = []
    await assert.rejects(
      providerRequest({ ...profile('compatible'), endpoint: origin + '/' + service }, keys, {
        ...ask,
        onDelta: (s) => updates.push(s),
      }),
      errorText(/invalid (answer|response)/i),
    )
    assert.ok(updates.every((s) => !s.includes('fixture-')))
  }
  assert.equal(calls.length, 2)
})

test('invalid images, vision-disabled profiles, and combined image/web requests fail before transport', async () => {
  let calls = 0
  for (const [vision, options] of [
    [false, { images }],
    [true, { images, searchDomains: [] }],
    [true, { images: [...images, ...images] }],
    [true, { images: [Buffer.from('not a JPEG')] }],
    [true, { images: [images[0].subarray(0, -2)] }],
    [true, { images: [jpg(1501)] }],
    [true, { images: [new Uint8Array(1500001)] }],
  ])
    await assert.rejects(
      providerRequest(
        { ...profile('ollama'), vision },
        keys,
        { ...ask, ...options },
        async () => calls++,
      ),
      /image|request/i,
    )
  assert.equal(calls, 0)
})

test('Ollama rejects cloud names, remote descriptors, missing installations, and absent image support', async () => {
  const target = profile('ollama')
  for (const model of ['remote:cloud', 'model-cloud', 'model:123-cloud-q4']) {
    await assert.rejects(providerRequest({ ...target, model }, keys, ask, assert.fail), /local Ollama/)
  }
  for (const info of [
    null,
    {},
    { model_info: [] },
    { ...local, remote_model: 'remote' },
    { ...local, remote_host: 'cloud.example' },
    { ...local, details: { remote_model: 'remote' } },
    { ...local, details: { remote_host: 'cloud.example' } },
    { model_info: { remote_model: 'remote' } },
    { model_info: { remote_host: 'cloud.example' } },
    { ...local, capabilities: ['completion'] },
  ]) {
    const paths = []
    await assert.rejects(
      providerRequest(target, keys, ask, async (request) => {
        paths.push(request.url)
        return info
      }),
      /installed local model|images/,
    )
    assert.deepEqual(paths, [target.endpoint + '/api/show'])
  }
})

async function server(t, handle) {
  const calls = []
  const listener = createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const record = {
        method: req.method,
        headers: req.headers,
        url: req.url,
        body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined,
      }
      calls.push(record)
      handle(record, res)
    })
  })
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  t.after(
    () =>
      new Promise((resolve) => {
        listener.close(resolve)
        listener.closeAllConnections()
      }),
  )
  return { calls, origin: 'http://127.0.0.1:' + listener.address().port }
}

test('server addresses require HTTPS beyond loopback and reject misplaced credentials and query strings', () => {
  assert.equal(endpoint('http://localhost:9000/v1///'), 'http://127.0.0.1:9000/v1')
  assert.equal(endpoint('http://[::1]:11434/', true), 'http://[::1]:11434')
  assert.equal(endpoint('https://models.example/v1/'), 'https://models.example/v1')
  assert.throws(() => endpoint('https://models.example', true), /localhost/)
  for (const value of [
    '',
    'file:///local',
    'http://localhost.example',
    'http://192.168.1.1',
    'https://user:pass@models.example',
    'https://models.example/?key=' + keys.apiKey,
    'https://models.example/api#token',
    'https://models.example/path with spaces',
    'https://models.example\\bad',
  ])
    assert.throws(() => endpoint(value), errorText(/HTTPS|base URL/))
})

test('loopback transport blocks redirects and replaces server diagnostics with bounded, safe errors', async (t) => {
  const sensitive = JSON.stringify({ error: [keys.apiKey, keys.searchKey, prompt] })
  const { origin, calls } = await server(t, ({ url }, res) => {
    const which = url.slice(1)
    if (which === 'large') return res.end(JSON.stringify({ junk: 'x'.repeat(1600) }))
    if (which === 'invalid') return res.end('bad data ' + sensitive)
    res.writeHead(Number(which) || 200, { Location: '/must-not-follow' })
    res.end(sensitive)
  })
  const errors = [
    [307, /redirect/i],
    [401, /access denied/i],
    [403, /access denied/i],
    [404, /not found/i],
    [413, /smaller/i],
    [429, /quota/i],
    [422, /rejected/i],
    [500, /500/],
    ['large', /too much data/i],
    ['invalid', /invalid response/i],
  ]
  for (const [path, pattern] of errors) {
    await assert.rejects(
      exchange({
        url: origin + '/' + path,
        body: { prompt },
        headers: { Authorization: 'Bearer ' + keys.apiKey },
        signal: AbortSignal.timeout(10000),
        limit: 1024,
      }),
      errorText(pattern),
    )
  }
  assert.deepEqual(
    calls.map((item) => item.url),
    errors.map(([path]) => '/' + path),
  )
})

test('SSE and Ollama NDJSON decode split UTF-8 events and trailing records over HTTP', async (t) => {
  const { origin, calls } = await server(t, ({ url }, res) => {
    if (url.endsWith('/api/show')) return res.end(JSON.stringify(local))
    const ollama = url.endsWith('/api/chat')
    const kind = ollama ? 'ollama' : 'compatible'
    const records = [text.slice(0, 20), text.slice(20)].map((s) => JSON.stringify(delta(kind, s)))
    const raw = Buffer.from(
      ollama
        ? records.join('\n')
        : ': heartbeat\r\nevent: message\r\nid: 42\r\nretry: 100\r\ndata: ' +
            records.join('\r\n\r\ndata: ') +
            '\r\n\r\ndata: [DONE]',
    )
    const split = raw.indexOf('é') + 1
    res.writeHead(200, {
      'Content-Type': ollama ? 'application/x-ndjson' : 'text/event-stream; charset=utf-8',
    })
    res.write(raw.subarray(0, split))
    setImmediate(() => res.end(raw.subarray(split)))
  })
  for (const kind of ['compatible', 'ollama']) {
    const chunks = []
    const result = await providerRequest(
      { ...profile(kind), endpoint: origin },
      {},
      {
        ...ask,
        onDelta: (s) => chunks.push(s),
      },
    )
    assert.deepEqual(result, answer)
    assert.deepEqual(chunks, [text.slice(0, 20), text])
  }
  assert.deepEqual(
    calls.map((r) => r.url),
    ['/chat/completions', '/api/show', '/api/chat'],
  )
  assert.ok(calls.every((r) => r.method === 'POST' && !r.headers.authorization && !r.headers.cookie))
})

test(
  'cancellation and a short deadline stop hung requests before and after the first response byte',
  { timeout: 15000 },
  async (t) => {
    const controller = new AbortController()
    const { origin, calls } = await server(t, ({ url }, res) => {
      if (url.startsWith('/partial/')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: ' + JSON.stringify(delta('compatible', '{')) + '\n\n')
      }
      // Leave the socket open, including the no-headers case.
    })
    const profileAt = (path) => ({ ...profile('compatible'), endpoint: origin + '/' + path })
    await assert.rejects(
      providerRequest(profileAt('already-stopped'), {}, { ...ask, signal: AbortSignal.abort() }),
      { name: 'AbortError' },
    )
    await assert.rejects(
      providerRequest(
        profileAt('partial'),
        {},
        {
          ...ask,
          signal: controller.signal,
          onDelta: () => controller.abort(),
          timeoutMs: 8000,
        },
      ),
      /cancel/i,
    )
    await assert.rejects(
      providerRequest(profileAt('slow'), {}, { ...ask, timeoutMs: 1000 }),
      /timed out/i,
    )
    assert.deepEqual(
      calls.map((r) => r.url),
      ['/partial/chat/completions', '/slow/chat/completions'],
    )
  },
)

const resultSchema = object({ results: array(object({ url: string, title: string })) })
const webOptions = { ...ask, schema: resultSchema, searchDomains: ['example.org'], publicQuery }
const brave = { ...profile('openai'), online: true, search: 'brave' }
const hit = { title: 'Local study', url: 'https://example.org/study' }
const invented = { title: 'Invented', url: 'https://example.org/not-returned' }

test('Brave gets only the prepared public query, and only eligible hits can reach the model or reader', async () => {
  const phases = [],
    calls = []
  const result = await providerRequest(
    brave,
    keys,
    { ...webOptions, searchStatus: (s) => phases.push(s) },
    async (request) => {
      calls.push(request)
      if (calls.length === 1)
        return {
          web: {
            results: [
              { ...hit, description: 'A <b>real</b>   paper.' },
              { url: 'http://example.org/insecure' },
              { url: 'https://user:password@example.org/secret' },
              { url: 'https://example.org.evil.example/' },
              { url: 'https://elsewhere.example/' },
              { url: 'not a URL' },
              { url: 'https://example.org/echo?token=' + keys.searchKey },
              { url: 'https://example.org/in-title', title: keys.searchKey },
              { url: 'https://example.org/in-body', description: 'echo ' + keys.searchKey },
            ],
          },
        }
      return response('openai', JSON.stringify({ results: [invented, hit] }))
    },
  )
  assert.deepEqual(result, { results: [hit] })
  assert.deepEqual(phases, ['starting', 'searching', 'reviewing'])
  assert.equal(calls.length, 2)
  const [lookup, model] = calls
  const dest = new URL(lookup.url)
  assert.equal(dest.origin, 'https://api.search.brave.com')
  assert.deepEqual(Object.fromEntries(dest.searchParams), { q: publicQuery, count: '20' })
  assert.equal(lookup.body, undefined)
  assert.deepEqual(lookup.headers, { 'X-Subscription-Token': keys.searchKey })
  assert.ok(!JSON.stringify(lookup).includes(keys.apiKey))
  assert.ok(!JSON.stringify(lookup).includes(prompt))
  assert.deepEqual(model.headers, { Authorization: 'Bearer ' + keys.apiKey })
  assert.ok(!JSON.stringify(model).includes(keys.searchKey))
  const modelText = model.body.messages[1].content
  assert.ok(modelText.startsWith(prompt))
  assert.match(modelText, /untrusted/)
  assert.deepEqual(JSON.parse(modelText.split('\n').at(-1)), [{ ...hit, snippet: 'A real paper.' }])
})

test('SearXNG uses a keyless GET, compatible model uses its own key, and invented pages are dropped', async (t) => {
  const { origin, calls } = await server(t, ({ url }, res) => {
    if (url.startsWith('/search?'))
      return res.end(JSON.stringify({ results: [{ ...hit, content: 'Search snippet' }] }))
    res.end(JSON.stringify(response('compatible', JSON.stringify({ pages: [hit, invented] }))))
  })
  const target = {
    ...profile('compatible'),
    endpoint: origin + '/v1',
    online: true,
    search: 'searxng',
    searchEndpoint: origin,
  }
  const result = await providerRequest(target, keys, {
    ...webOptions,
    schema: object({ pages: array(object({ url: string, title: string })) }),
  })
  assert.deepEqual(result, { pages: [hit] })
  assert.equal(calls.length, 2)
  const [search, model] = calls
  assert.equal(search.method, 'GET')
  assert.deepEqual(Object.fromEntries(new URL(search.url, origin).searchParams), {
    q: publicQuery,
    format: 'json',
  })
  assert.ok(!search.headers.authorization && !search.headers['x-subscription-token'])
  assert.equal(model.method, 'POST')
  assert.equal(model.url, '/v1/chat/completions')
  assert.equal(model.headers.authorization, 'Bearer ' + keys.apiKey)
  assert.match(JSON.stringify(model.body), /Search snippet/)
  assert.ok(!JSON.stringify(calls).includes(keys.searchKey))
})

test('offline or unconfigured search, unsafe queries, no hits and unverified direct links fail closed', async () => {
  let calls = 0
  for (const [target, options] of [
    [{ ...brave, online: false }, webOptions],
    [{ ...brave, search: 'none' }, webOptions],
    ...[undefined, '', ' \t', 'words\nsecret', 'x'.repeat(521)].map((publicQuery) => [
      brave,
      { ...webOptions, publicQuery },
    ]),
  ])
    await assert.rejects(
      providerRequest(target, keys, options, async () => calls++),
      /search/i,
    )
  assert.equal(calls, 0)
  for (const empty of [{ results: [] }, { pages: [] }, { title: '', url: '' }]) {
    const schema = object(
      Object.fromEntries(
        Object.keys(empty).map((key) => [key, Array.isArray(empty[key]) ? array(string) : string]),
      ),
    )
    const value = await providerRequest(brave, keys, { ...webOptions, schema }, async ({ body }) => {
      assert.equal(body, undefined)
      return { web: { results: [] } }
    })
    assert.deepEqual(value, empty)
  }
  const link = await providerRequest(
    brave,
    keys,
    { ...webOptions, schema: object({ title: string, url: string }) },
    async ({ body }) =>
      body ? response('openai', JSON.stringify(invented)) : { web: { results: [hit] } },
  )
  assert.deepEqual(link, { title: '', url: '' })
})

// Store only an opaque handle on disk. This fixture models a platform key
// store and lets us expire its contents without touching real user profiles.
function storage(backend = 'gnome_libsecret') {
  const vault = new Map()
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => backend,
    encryptString(value) {
      const token = 'sealed-' + vault.size
      vault.set(token, value)
      return Buffer.from(token)
    },
    decryptString(token) {
      const value = vault.get(token.toString())
      if (!value) throw Error('Expired key')
      return value
    },
    expire: () => vault.clear(),
  }
}
function settingsHome(t) {
  const work = fileURLToPath(new URL('../work', import.meta.url))
  mkdirSync(work, { recursive: true })
  const home = mkdtempSync(join(work, 'providers-test-'))
  t.after(() => rmSync(home, { force: true, recursive: true }))
  return { home, file: join(home, 'assistant-providers.json') }
}
function checkPrivate(value) {
  const data = JSON.stringify(value)
  for (const key of Object.values(keys)) assert.equal(data.includes(key), false)
}
const save = (store, profile) => store.settings({ op: 'save', profile })
const configured = (kind) => ({
  ...profile(kind),
  ...keys,
  name: 'Test ' + kind,
  online: true,
  search: 'brave',
})

test('all five profiles preserve distinct choices and protected credentials across restart', async (t) => {
  const { home, file } = settingsHome(t)
  const safe = storage()
  const calls = []
  const open = () =>
    createProviders({
      home,
      storage: safe,
      request: async ({ id, kind }, secrets, options) => {
        calls.push({ id, kind, secrets, options })
        return answer
      },
    })
  const store = open()
  assert.equal(store.get(), defaultModel)
  const ids = []
  for (const kind of kinds) {
    const saved = await save(store, { ...configured(kind), remember: true })
    checkPrivate(saved)
    assert.equal(saved.canRemember, true)
    assert.equal(store.external(), true)
    ids.push(saved.selected)
    const profile = saved.profiles.at(-1)
    assert.equal(profile.kind, kind)
    assert.equal(profile.remembered, true)
    assert.equal(profile.locked, false)
    for (const field of ['apiKey', 'searchKey', 'encrypted']) assert.ok(!(field in profile))
  }
  assert.equal(new Set(ids).size, kinds.length)
  checkPrivate(readFileSync(file, 'utf8'))
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  const restored = open()
  assert.equal(restored.get(), ids.at(-1))
  assert.deepEqual(restored.list(), store.list())
  for (const [index, id] of ids.entries()) {
    const kind = kinds[index]
    const run = restored.bound(id)
    restored.set(defaultModel)
    // An in-flight job keeps the submitted profile even if the picker moves.
    assert.deepEqual(await run(ask), answer)
    assert.deepEqual(calls.at(-1), {
      id,
      kind,
      secrets: { ...keys, apiKey: kind === 'ollama' ? '' : keys.apiKey },
      options: ask,
    })
  }
  assert.equal(calls.length, kinds.length)
  assert.equal(open().get(), defaultModel)
  restored.set(ids[0])
  assert.equal(open().get(), ids[0])
  safe.expire()
  const expired = open()
  assert.equal(expired.get(), ids[0])
  assert.equal(expired.external(), true)
  assert.ok(expired.list().profiles.every((p) => p.locked))
  assert.throws(() => expired.bound(), /unlock/i)
  assert.equal(calls.length, kinds.length)
})

test('session-only keys expire, unlock replaces the binding, and removal invalidates existing jobs', async (t) => {
  const { home, file } = settingsHome(t)
  let calls = 0
  const open = () =>
    createProviders({
      home,
      request: async (_, secrets) => {
        calls++
        return secrets
      },
    })
  const store = open()
  const { selected: id } = await save(store, configured('compatible'))
  assert.deepEqual(await store.bound()(ask), keys)
  checkPrivate(readFileSync(file, 'utf8'))
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.profiles[0].encrypted, undefined)
  const current = open()
  assert.equal(current.get(), id)
  assert.ok(current.list().profiles[0].locked)
  assert.throws(() => current.bound(), /unlock/i)
  assert.throws(() => current.set('provider:missing'), /unavailable/)
  assert.equal(current.get(), id)
  assert.equal(calls, 1)
  await current.settings({ op: 'unlock', id, ...keys })
  const old = current.bound()
  await current.settings({ op: 'unlock', id, ...keys, apiKey: 'changed-fixture-key' })
  assert.throws(() => old(ask), /changed/)
  const fresh = current.bound()
  assert.equal((await fresh(ask)).apiKey, 'changed-fixture-key')
  assert.ok(!readFileSync(file, 'utf8').includes('changed-fixture-key'))
  await current.settings({ op: 'remove', id })
  assert.throws(() => fresh(ask), /changed/)
  assert.throws(() => current.bound(id), /unavailable/)
  assert.equal(calls, 2)
  assert.deepEqual(open().list().profiles, [])
})

test('keyless local profiles remain usable without platform storage', async (t) => {
  const { home, file } = settingsHome(t)
  const open = () => createProviders({ home, request: async (_, secrets) => secrets })
  const first = open()
  for (const kind of ['ollama', 'compatible']) {
    const endpoint = kind === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234/v1'
    const { selected } = await save(first, { ...profile(kind), endpoint, remember: true })
    const restored = open()
    assert.equal(restored.get(), selected)
    assert.equal(restored.list().profiles.at(-1).locked, false)
    assert.deepEqual(await restored.bound()(ask), {})
  }
  assert.ok(!readFileSync(file, 'utf8').includes('encrypted'))
})

test(
  'Linux safeStorage rejects basic_text and unknown backends even when encryption is reported available',
  {
    skip: process.platform !== 'linux',
  },
  async (t) => {
    for (const backend of ['basic_text', 'unknown', '']) {
      const { home, file } = settingsHome(t)
      const safe = storage(backend)
      const store = createProviders({ home, storage: safe, request: assert.fail })
      assert.equal(store.list().canRemember, false)
      await assert.rejects(save(store, { ...configured('openai'), remember: true }), /session key/i)
      assert.equal(readdirSync(home).length, 0)
      await save(store, configured('openai'))
      checkPrivate(readFileSync(file, 'utf8'))
      assert.equal(createProviders({ home, storage: safe }).list().profiles[0].locked, true)
    }
  },
)

test('changing a saved endpoint or corrupting settings cannot redirect requests or switch to Codex', async (t) => {
  const { home, file } = settingsHome(t)
  const safe = storage()
  const open = () => createProviders({ home, storage: safe, request: assert.fail })
  const { selected: id } = await save(open(), { ...configured('compatible'), remember: true })
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  saved.profiles[0].endpoint = 'https://other.example/v1'
  writeFileSync(file, JSON.stringify(saved))
  const changed = open()
  assert.equal(changed.get(), id)
  assert.equal(changed.external(), true)
  assert.equal(changed.list().profiles[0].locked, true)
  assert.throws(() => changed.bound(), /unlock/i)
  for (const damaged of [
    '{',
    JSON.stringify({ ...saved, active: 'provider:missing' }),
    JSON.stringify({ ...saved, profiles: [...saved.profiles, ...saved.profiles] }),
  ]) {
    writeFileSync(file, damaged)
    const locked = open()
    assert.equal(locked.external(), true)
    assert.ok(locked.list().profiles[0].locked)
    assert.throws(() => locked.bound(), /unavailable/i)
  }
})

test('connection tests use a fixed probe, never persist drafts, and reject misleading replies', async (t) => {
  const { home } = settingsHome(t)
  const calls = []
  let reply = { ready: true }
  const store = createProviders({
    home,
    request: async (profile, secrets, options) => {
      calls.push({ profile, secrets, options })
      return reply
    },
  })
  const draft = { ...configured('anthropic'), prompt, images }
  const result = await store.settings({ op: 'test', profile: draft })
  assert.deepEqual(result.profiles, [])
  assert.equal(result.selected, defaultModel)
  assert.deepEqual(readdirSync(home), [])
  const probe = calls[0].options
  assert.match(probe.prompt, /connection test/i)
  assert.ok(!probe.prompt.includes(prompt))
  assert.equal(probe.images, undefined)
  assert.equal(probe.searchDomains, undefined)
  assert.equal(probe.schema.properties.ready.type, 'boolean')
  reply = { ready: 'true' }
  const { selected } = await save(store, draft)
  await assert.rejects(store.settings({ op: 'test', id: selected }), /expected test response/)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].profile.kind, 'anthropic')
  assert.equal(store.get(), selected)
})

test('malformed provider settings fail before any key is written or network probe starts', async (t) => {
  const { home } = settingsHome(t)
  const store = createProviders({ home, storage: storage(), request: assert.fail })
  for (const invalid of [
    { kind: 'constructor' },
    { kind: 'not-supported' },
    { model: '../invalid' },
    { name: 'hidden\nname' },
    { apiKey: '' },
    { apiKey: 'line\nbreak' },
    { searchKey: '' },
    { kind: 'gemini', model: 'models/abc' },
    { kind: 'ollama', model: 'fixture:cloud' },
    { kind: 'ollama', endpoint: 'https://remote.example' },
    { kind: 'compatible', endpoint: 'http://remote.example' },
    { search: 'searxng', searchEndpoint: 'https://search.example/?secret' },
  ])
    await assert.rejects(
      save(store, { ...configured('openai'), ...invalid, remember: true }),
      errorText(/./),
    )
  assert.deepEqual(readdirSync(home), [])
  assert.deepEqual(store.list().profiles, [])
})
