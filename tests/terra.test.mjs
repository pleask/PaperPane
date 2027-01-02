import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { findPaper } from '../desktop/find-paper.cjs'
import { rank } from '../desktop/rank.cjs'
import { searchConcept } from '../desktop/web-source.cjs'
import { planResearch, answerResearch } from '../desktop/research.cjs'
import { publication } from '../desktop/publications.mjs'

const title = 'Relative representations enable zero-shot latent space communication'
const url = 'https://arxiv.org/abs/2209.15430'
const citation = { title, author: 'Moschella', year: '2023' }

// Run the real validation, temp directory and CLI argument handling without
// needing Codex installed, an account or any network access.
function mockCli(t, options = {}) {
  const calls = []
  const exists = fs.existsSync
  t.mock.method(fs, 'existsSync', (path) => path.endsWith('/codex') || exists(path))
  t.mock.method(childProcess, 'spawn', (cmd, args, opts) => {
    const proc = new EventEmitter()
    proc.stdin = new PassThrough()
    proc.stdout = new PassThrough()
    proc.stderr = new PassThrough()
    const call = { cmd, args, opts, input: '', files: fs.readdirSync(opts.cwd) }
    calls.push(call)
    proc.stdin.on('data', (d) => (call.input += d))
    proc.stdin.on('end', () => {
      if (args[0] === 'login') {
        proc.stderr.write(options.login ?? 'Logged in using ChatGPT\n')
      } else {
        call.schema = JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema') + 1]))
        if (options.abort) {
          opts.signal.addEventListener('abort', () => proc.emit('error', Error('aborted')))
          options.abort()
          return
        }
        for (const chunk of options.events ?? [
          '{"type":"item.completed","item":{"type":"web_search"}}\n',
        ])
          proc.stdout.write(chunk)
        const out = args[args.indexOf('--output-last-message') + 1]
        fs.writeFileSync(out, options.raw ?? JSON.stringify(options.reply ?? { title, url }))
      }
      proc.emit('close', 0, null)
    })
    return proc
  })
  return calls
}
test('citation searches use the selected model for both the command and progress updates', async (t) => {
  const calls = mockCli(t)
  for (const [id, name] of [
    ['gpt-6.3-astra', 'Astra'],
    ['gpt-6.2-sol', 'Sol'],
    ['gpt-6.1-terra', 'Terra'],
    ['gpt-6-luna', 'Luna'],
  ]) {
    const messages = []
    await findPaper(citation, undefined, (message) => messages.push(message), id)
    const { args } = calls.at(-1)
    assert.equal(args[args.indexOf('--model') + 1], id)
    assert.ok(messages.length >= 2 && messages.every((text) => text.includes(name)))
  }
  const before = calls.length
  await assert.rejects(findPaper(citation, undefined, undefined, 'unlisted'), /AI model/)
  assert.equal(calls.length, before)
})

test('only citation fields reach a restricted, ephemeral Terra web search', async (t) => {
  const calls = mockCli(t, { reply: { title: title.replace('zero-shot', 'ZERO SHOT'), url } })
  const result = await findPaper({ ...citation, passages: ['Private draft.'], path: '/secret' })
  assert.deepEqual(result, { url: 'https://arxiv.org/pdf/2209.15430', title })
  const [login, exec] = calls
  assert.equal(calls.length, 2)
  assert.deepEqual(login.args, ['login', 'status'])
  assert.deepEqual(login.files, [])
  assert.deepEqual(exec.files, ['reply.json'])
  assert.equal(fs.existsSync(exec.opts.cwd), false)
  assert.deepEqual(JSON.parse(exec.input.split('\n').at(-1)), citation)
  assert.doesNotMatch(exec.input, /Private draft|secret/)
  assert.equal(exec.args.at(-1), '-')
  assert.ok(!exec.args.join(' ').includes(title))
  assert.equal(exec.opts.env.OPENAI_API_KEY, undefined)
  assert.equal(exec.opts.env.CODEX_API_KEY, undefined)
  assert.equal(exec.opts.shell, undefined)
  assert.equal(exec.args[exec.args.indexOf('--model') + 1], 'gpt-6.1-terra')
  for (const arg of [
    '--no-subagents',
    '--ignore-user-config',
    '--ephemeral',
    'read-only',
    'model_reasoning_effort="low"',
    'forced_login_method="chatgpt"',
    'web_search="live"',
  ])
    assert.ok(exec.args.includes(arg), arg)
  const domains = exec.args.find((arg) => arg.startsWith('tools.web_search.allowed_domains='))
  assert.equal(domains, undefined)
  for (const feature of [
    'shell_tool',
    'plugins',
    'apps',
    'memories',
    'computer_use',
    'hooks',
    'view_image',
    'browser_use',
    'multi_agent_v2',
  ])
    assert.equal(exec.args[exec.args.indexOf(feature) - 1], '--disable', feature)
  assert.deepEqual(exec.schema.required, ['results'])
  assert.equal(exec.schema.additionalProperties, false)
})
test('unsafe or ambiguous links and near matches cannot pass the lookup', async (t) => {
  const options = {}
  mockCli(t, options)
  for (const link of [
    'http://arxiv.org/pdf/2209.15430',
    'https://arxiv.org.invalid/pdf/2209.15430',
    'https://arxiv.org@localhost/abs/2209.15430',
    'https://user@arxiv.org/abs/2209.15430',
    'https://arxiv.org/fake/../abs/2209.15430',
    'file:///private/paper.pdf',
    'javascript:alert(1)',
    'https://openreview.net/pdf?id=paper123&id=paper234',
    'https://127.0.0.1/abs/2209.15430',
    'https://unknown.example/research?session=token',
    'https://localhost/document.pdf',
  ]) {
    options.reply = { title, url: link }
    await assert.rejects(findPaper(citation), /unsupported paper link/)
  }
  for (const badTitle of [title.replace('zero', 'one'), title + ' 2', title + '\u202e']) {
    options.reply = { title: badTitle, url }
    await assert.rejects(findPaper(citation), /does not match/)
  }
  options.reply = { title: '', url: '' }
  await assert.rejects(findPaper(citation), /no supported open copy/)
  options.reply = { title, url, extra: 1 }
  await assert.rejects(findPaper(citation), /invalid search result/)
  options.raw = 'malformed'
  await assert.rejects(findPaper(citation), /unreadable result/)
})
test('supported landing pages produce only the reconstructed HTTPS PDF', async (t) => {
  const options = {}
  mockCli(t, options)
  for (const link of [
    url + '?utm_source=chatgpt.com',
    'https://openreview.net/forum?id=abcdef&utm_source=elsewhere',
    'https://aclanthology.org/2023.acl-long.1/',
    'https://proceedings.mlr.press/v235/smith24a.html',
  ]) {
    options.reply = { title, url: link }
    const result = await findPaper({ title })
    assert.equal(result.url, publication(link).url)
    assert.equal(result.url, publication(result.url).url)
    assert.doesNotMatch(result.url, /utm_source|elsewhere/)
  }
})
test('bad citation fields and pre-cancelled requests never start Codex', async (t) => {
  const calls = mockCli(t)
  for (const input of [
    null,
    {},
    { title: 'short' },
    { title: 'X'.repeat(301) },
    { title, year: 'no date' },
    { title, author: {} },
    { title, year: '2024; shutdown' },
    { title, author: 'Private\naddress' },
    { title: 'https://arxiv.org/pdf/2209.15430' },
  ]) {
    await assert.rejects(findPaper(input), /full paper title/)
  }
  await assert.rejects(findPaper(citation, AbortSignal.abort()), /Cancelled/)
  assert.equal(calls.length, 0)
})
test('API key sessions stop after sign-in check', async (t) => {
  const calls = mockCli(t, { login: 'Logged in using an API key' })
  await assert.rejects(findPaper(citation), /ChatGPT sign-in/)
  assert.equal(calls.length, 1)
  assert.equal(fs.existsSync(calls[0].opts.cwd), false)
})
test('user cancellation and the 20 second total deadline stop a pending search', async (t) => {
  const deadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.equal(ms, 20000)
    return deadline.signal
  })
  const user = new AbortController()
  const options = { abort: () => user.abort() }
  const calls = mockCli(t, options)
  await assert.rejects(findPaper(citation, user.signal), /Cancelled/)
  options.abort = () => deadline.abort()
  await assert.rejects(findPaper(citation, new AbortController().signal), /20 seconds/)
  for (const { opts } of calls) {
    assert.ok(opts.signal.aborted)
    assert.equal(opts.killSignal, 'SIGKILL')
    assert.equal(fs.existsSync(opts.cwd), false)
  }
})
test('local passage reranking still disables search', async (t) => {
  const calls = mockCli(t, { reply: { matches: [1] } })
  const result = await rank({ mode: 'evidence', query: 'A', passages: ['B', 'C'] })
  assert.deepEqual(result, [1])
  assert.equal(calls[1].args[calls[1].args.indexOf('--model') + 1], 'gpt-6.1-terra')
  assert.ok(calls[1].args.includes('web_search="disabled"'))
  assert.ok(!calls[1].args.includes('web_search="live"'))
})
test('the previous source is skipped locally without leaking it to the search service', async (t) => {
  const options = { reply: { title, url } }
  const calls = mockCli(t, options)
  assert.equal((await findPaper({ title, skipSite: 'NeurIPS' })).url, 'https://arxiv.org/pdf/2209.15430')
  const domains = (call) => call.args.find((a) => a.startsWith('tools.web_search.allowed_domains='))
  assert.equal(domains(calls[1]), undefined)
  assert.doesNotMatch(calls[1].input, /NeurIPS/)
  await assert.rejects(findPaper({ title, skipSite: 'arXiv' }), /already failed/)
  assert.equal(domains(calls[3]), undefined)
  assert.doesNotMatch(calls[3].input, /Prefer arXiv/)
  await findPaper({ title, skipSite: 'example.com' })
  assert.doesNotMatch(JSON.stringify(calls[5]), /example\.com/)
})

test('a follow-up uses the same scoped context during planning and answering without leaking file handles', async (t) => {
  const input = {
    title: 'Reader example',
    question: 'Can you compare those two?',
    selected: 'Example excerpt',
    selectedFrom: 'd1',
    documents: [
      { id: 'd1', name: 'Original', title: 'Citation study', searchable: true, file: '/secret.pdf' },
    ],
    sidebar: [
      {
        kind: 'answer',
        question: 'How was it measured?',
        label: 'Previous answer',
        answer: 'The measure is precision.',
        evidence: ['e2'],
        cache: 'file:///secret',
      },
    ],
    evidence: [
      {
        id: 'e1',
        source: 'main',
        label: 'Table 1',
        page: 4,
        section: 'Methods',
        text: 'A table of precision.',
        refs: [],
      },
      {
        id: 'e2',
        source: 'd1',
        label: 'Measure',
        page: 8,
        section: 'Data',
        text: 'Precision is our measure.',
        refs: ['r1'],
        path: '/secret.pdf',
      },
    ],
    references: [{ id: 'r1', from: 'd1', name: 'Ref A', title: 'Another reference', context: '' }],
    outline: [],
    sources: [],
    visuals: [],
  }
  const options = { reply: { query: 'precision', targets: [] } }
  const calls = mockCli(t, options)
  assert.deepEqual(await planResearch(input), options.reply)
  options.reply = {
    summary: '',
    findings: [{ heading: '', answer: 'Both report precision.', evidence: ['e1', 'e2'] }],
    limitation: '',
  }
  const answer = await answerResearch(input)
  assert.deepEqual(answer.findings, options.reply.findings)
  const exec = calls.filter((c) => c.args[0] !== 'login')
  assert.equal(exec.length, 2)
  for (const call of exec) {
    const data = JSON.parse(call.input.split('\n').at(-1))
    assert.doesNotMatch(call.input, /secret/)
    assert.equal(data.sidebar[0].answer, 'The measure is precision.')
    assert.deepEqual(data.sidebar[0].evidence, ['e2'])
    assert.equal(data.selectedFrom, 'd1')
    assert.equal(data.documents[0].searchable, true)
    assert.equal(data.evidence[0].source, 'main')
    assert.equal(data.evidence[1].source, 'd1')
  }
  assert.equal(JSON.parse(exec[0].input.split('\n').at(-1)).references[0].from, 'd1')
  const n = calls.length
  for (const [invalid, error] of [
    [{ documents: [] }, /Unknown document/],
    [{ documents: [...input.documents, ...input.documents] }, /Duplicate document/],
    [{ sidebar: [{ ...input.sidebar[0], evidence: ['e3'] }] }, /Unknown sidebar excerpt/],
    [{ sidebar: Array(49).fill(input.sidebar[0]) }, /Unexpected number/],
    [{ sidebar: [{ ...input.sidebar[0], answer: 'x'.repeat(6001) }] }, /oversized/],
    [
      { sidebar: Array(8).fill({ ...input.sidebar[0], answer: 'x'.repeat(6000) }) },
      /Too much conversation/,
    ],
  ])
    await assert.rejects(answerResearch({ ...input, ...invalid }), error)
  await assert.rejects(
    planResearch({ ...input, references: [{ ...input.references[0], from: 'd2' }] }),
    /Unknown bibliography owner/,
  )
  assert.equal(calls.length, n)
})

test('citation status uses only search events, even across fragmented CLI output', async (t) => {
  const calls = mockCli(t, {
    events: [
      'diagnostic\n{"type":"turn.started"}\n{"type":"item.st',
      'arted","item":{"type":"web_search","query":"private"}}\n',
      '{"type":"item.completed","item":{"type":"agent_message","text":"sensitive"}}\n',
      '{"type":"item.completed","item":{"type":"web_search","id":"secret"}}\n',
    ],
  })
  const updates = []
  await findPaper(citation, undefined, (message) => updates.push(message))
  assert.ok(calls[1].args.includes('--json'))
  assert.deepEqual(updates, [
    'Starting a search with Terra…',
    'Terra is searching for the cited version…',
    'Terra is searching for the cited version…',
    'Terra is checking the results…',
  ])
})

test('a web definition has its own deadline and cancellation message', async (t) => {
  const deadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.equal(ms, 28000)
    return deadline.signal
  })
  const calls = mockCli(t, { abort: () => deadline.abort() })
  await assert.rejects(
    searchConcept('gradient clipping', new AbortController().signal),
    /complete the search within 28 seconds/,
  )
  assert.ok(calls.length)
  for (const { opts } of calls) assert.ok(opts.signal.aborted)
})
