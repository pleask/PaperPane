import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { createCanvas } from '@napi-rs/canvas'
import { createReader } from '../desktop/terra-session.cjs'

const schema = {
  type: 'object',
  properties: { answer: { type: 'string' } },
  required: ['answer'],
  additionalProperties: false,
}
const request = (prompt, options = {}) => ({
  prompt,
  schema,
  images: [],
  purpose: 'answer the question',
  timeoutMs: 5000,
  ...options,
})
const model = 'gpt-6.1-terra'

async function eventually(condition, message) {
  const until = Date.now() + 1800
  while (!condition() && Date.now() < until) await delay(5)
  assert.ok(condition(), message)
}

// Exercise the actual JSON-lines transport. Only the two subprocesses and the
// one-shot fallback are mocked, so no login, network or model access is needed.
function fixture(t, options = {}) {
  const logins = [],
    servers = [],
    messages = [],
    turns = [],
    fallbacks = []
  const calls = (method) => messages.filter((m) => m.method === method)
  const exists = fs.existsSync
  t.mock.method(fs, 'existsSync', (path) => String(path).endsWith('/codex') || exists(path))
  t.mock.method(childProcess, 'spawn', (cmd, args, opts) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null,
      signalCode: null,
      killed: false,
    })
    const close = (code, signal = null) => {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.exitCode = code
      child.signalCode = signal
      child.stdout.end()
      child.stderr.end()
      child.emit('exit', code, signal)
      child.emit('close', code, signal)
    }
    child.kill = (signal = 'SIGTERM') => {
      child.killed = true
      queueMicrotask(() => close(null, signal))
      return true
    }
    if (args[0] === 'login') {
      logins.push({ cmd, args, opts })
      child.stdin.on('finish', () => {
        child.stderr.write(options.login ?? 'Logged in using ChatGPT\n')
        close(0)
      })
      return child
    }
    assert.ok(args.includes('app-server'), 'Unexpected process, ' + args[0])
    const server = { cmd, args, opts, child, close }
    servers.push(server)
    const send = (message) => {
      if (child.stdout.writableEnded) return
      const bytes = Buffer.from(JSON.stringify(message) + '\n')
      // A protocol frame can span reads, even in the middle of a character.
      const split = bytes.indexOf('é') + 1 || Math.floor(bytes.length / 2)
      child.stdout.write(bytes.subarray(0, split))
      child.stdout.write(bytes.subarray(split))
    }
    server.send = send
    const notify = (method, params) => send({ method, params })
    createInterface({ input: child.stdin }).on('line', (line) => {
      const message = JSON.parse(line)
      messages.push(message)
      const { id, method, params: p } = message
      const reply = (result) => send({ id, result })
      const error = () => send({ id, error: { code: -32601, message: 'Method not found' } })
      switch (method) {
        case 'initialize':
          return reply({ userAgent: 'fake/0.179.0', platformFamily: 'unix', platformOs: 'macos' })
        case 'initialized':
          return
        case 'account/read':
          return reply({ account: { type: options.account ?? 'chatgpt' }, requiresOpenaiAuth: true })
        case 'thread/start': {
          if (options.unsupported) return error()
          const uid = 'thread-' + calls('thread/start').length
          return reply({
            thread: {
              id: uid,
              ephemeral: true,
              turns: [],
              environments: [],
              path: null,
              ...options.thread,
            },
            isolatedDynamicTools: true,
            model: p.model,
            modelProvider: 'openai',
            approvalPolicy: 'never',
            sandbox: { type: 'readOnly', networkAccess: false },
            instructionSources: [],
            cwd: opts.cwd,
            reasoningEffort: 'low',
            ...options.handshake,
          })
        }
        case 'turn/start': {
          const turnId = 'turn-' + (turns.length + 1),
            threadId = p.threadId,
            itemId = 'item-' + turnId
          const turn = { id: turnId, status: 'inProgress', items: [], error: null }
          const event = (name, data = {}) => notify(name, { threadId, turnId, ...data })
          const stream = (delta) => event('item/agentMessage/delta', { itemId, delta })
          const finish = (text, status = 'completed') => {
            const item = { type: 'agentMessage', id: itemId, text, phase: 'final_answer' }
            event('item/completed', { item })
            event('turn/completed', { turn: { ...turn, status, items: [item] } })
          }
          turns.push({ turnId, threadId, params: p, stream, finish, server, event })
          if (options.turnError) return error()
          if (options.delayStart) {
            turns.at(-1).acknowledge = () => reply({ turn })
            return
          }
          reply({ turn })
          event('turn/started', { turn })
          event('item/started', { item: { id: itemId, type: 'agentMessage', text: '' } })
          if (!options.hold) setImmediate(() => finish(options.raw ?? '{"answer":"ok"}'))
          return
        }
        case 'turn/interrupt':
          return reply({})
        case 'thread/unsubscribe':
          return reply({ status: 'unsubscribed' })
        default:
          if (method && id !== undefined) error()
      }
    })
    child.stdin.on('finish', () => close(0))
    return child
  })
  const reader = createReader({
    idleMs: options.idleMs ?? 3000,
    fallback: async (opts) => {
      fallbacks.push(opts)
      return { answer: 'one-shot' }
    },
  })
  t.after(() => reader.close())
  return { reader, servers, logins, calls, turns, fallbacks, messages }
}

test('each concurrent request uses its own model on one warm connection', async (t) => {
  const { reader, servers, calls, turns, fallbacks } = fixture(t)
  const ids = ['gpt-6.3-astra', 'gpt-6.2-sol', model, 'gpt-6-luna']
  await Promise.all(ids.map((id) => reader.request(request('Read with ' + id, { model: id }))))
  assert.equal(servers.length, 1)
  assert.deepEqual(
    calls('thread/start')
      .map((m) => m.params.model)
      .sort(),
    [...ids].sort(),
  )
  assert.equal(turns.length, ids.length)
  assert.equal(fallbacks.length, 0)
  await assert.rejects(reader.request(request('invalid', { model: 'unlisted' })), /AI model/)
  assert.equal(calls('thread/start').length, ids.length)
})

test('a helper that ignores a model switch receives no prompt and the retry keeps the requested model', async (t) => {
  const { reader, turns, fallbacks, messages } = fixture(t, { handshake: { model } })
  const input = request('Private passage', { model: 'gpt-6-luna' })
  assert.deepEqual(await reader.request(input), { answer: 'one-shot' })
  assert.ok(!JSON.stringify(messages).includes(input.prompt))
  assert.equal(turns.length, 0)
  assert.equal(fallbacks[0].model, input.model)
  await reader.request(request('Next passage', { model: 'gpt-6.2-sol' }))
  assert.equal(fallbacks[1].model, 'gpt-6.2-sol')
})

test('the app server stays warm while each selection gets an isolated thread and inline crops', async (t) => {
  const { reader, servers, logins, calls, turns, fallbacks, messages } = fixture(t)
  const crops = [20, 29].map((size) => new Uint8Array(createCanvas(size, 18).toBuffer('image/jpeg', 90)))
  const first = request('Private first selection', { images: crops })
  const next = request('An unrelated selection')
  assert.deepEqual(await reader.request(first), { answer: 'ok' })
  assert.deepEqual(await reader.request(next), { answer: 'ok' })
  assert.equal(logins.length, 1)
  assert.deepEqual(logins[0].args, ['login', 'status'])
  assert.equal(servers.length, 1)
  const [{ args, opts }] = servers
  for (const arg of ['--no-daemon', '--stdio', 'forced_login_method="chatgpt"', 'web_search="disabled"'])
    assert.ok(args.includes(arg), arg)
  assert.ok(!args.join(' ').includes(first.prompt))
  assert.equal(args[args.indexOf('--log-dir') + 1], opts.cwd)
  assert.ok(args.includes('history.persistence="none"'))
  assert.equal(opts.env.OPENAI_API_KEY, undefined)
  assert.equal(opts.env.CODEX_API_KEY, undefined)
  assert.ok(!opts.shell)
  assert.equal(calls('initialize').length, 1)
  assert.equal(calls('initialize')[0].params.capabilities.experimentalApi, true)
  assert.equal(calls('initialized').length, 1)
  assert.equal(calls('account/read').length, 2)
  assert.equal(calls('thread/start').length, 2)
  for (const { params: p } of calls('thread/start')) {
    assert.equal(p.model, model)
    assert.equal(p.modelProvider, 'openai')
    assert.equal(p.approvalPolicy, 'never')
    assert.equal(p.sandbox, 'read-only')
    assert.equal(p.ephemeral, true)
    assert.equal(p.isolatedDynamicTools, true)
    assert.deepEqual(p.dynamicTools, [])
    assert.deepEqual(p.environments, [])
    assert.ok(p.baseInstructions && p.developerInstructions)
  }
  assert.equal(turns.length, 2)
  assert.notEqual(turns[0].threadId, turns[1].threadId)
  for (const { params: p } of turns) {
    assert.equal(p.effort, 'low')
    assert.deepEqual(p.outputSchema, schema)
  }
  const input = turns[0].params.input
  assert.equal(input.find((item) => item.type === 'text').text, first.prompt)
  assert.deepEqual(
    input.filter((item) => item.type === 'image').map((item) => item.url),
    crops.map((img) => 'data:image/jpeg;base64,' + Buffer.from(img).toString('base64')),
  )
  assert.equal(input.length, 3)
  assert.equal(turns[1].params.input.length, 1)
  assert.equal(turns[1].params.input[0].text, next.prompt)
  assert.ok(!JSON.stringify(messages.filter((m) => m.method !== 'turn/start')).includes(first.prompt))
  await eventually(() => calls('thread/unsubscribe').length === 2, 'both threads must be discarded')
  assert.deepEqual(
    calls('thread/unsubscribe').map((m) => m.params.threadId),
    turns.map((r) => r.threadId),
  )
  assert.equal(fallbacks.length, 0)
})

test('concurrent replies and their incremental text stay attached to the correct selection', async (t) => {
  const { reader, servers, turns } = fixture(t, { hold: true })
  const chunks = [[], []]
  const results = Promise.all(
    ['first', 'second'].map((q, i) => reader.request(request(q, { onDelta: (s) => chunks[i].push(s) }))),
  )
  await eventually(() => turns.length === 2, 'expected both questions on the same active server')
  assert.equal(servers.length, 1)
  const get = (q) => turns.find((w) => w.params.input.some((i) => i.text === q))
  const a = get('first'),
    b = get('second')
  assert.notEqual(a.threadId, b.threadId)
  a.stream('{"answer":"caf')
  b.stream('{"answer":"tea')
  b.stream('"}')
  b.finish('{"answer":"tea"}')
  a.stream('é"}')
  a.finish('{"answer":"café"}')
  assert.deepEqual(await results, [{ answer: 'café' }, { answer: 'tea' }])
  assert.deepEqual(chunks, [
    ['{"answer":"caf', '{"answer":"café"}'],
    ['{"answer":"tea', '{"answer":"tea"}'],
  ])
})

test('idle expiry releases the server and a subsequent request signs in afresh', async (t) => {
  const { reader, servers, logins } = fixture(t, { idleMs: 70 })
  await reader.request(request('before idle'))
  await eventually(
    () => servers[0].child.killed || servers[0].child.stdin.writableEnded,
    'server not released when idle',
  )
  await eventually(() => !fs.existsSync(servers[0].opts.cwd), 'private server logs left behind')
  assert.deepEqual(await reader.request(request('after idle')), { answer: 'ok' })
  assert.equal(logins.length, 2)
  assert.equal(servers.length, 2)
  await reader.close()
  await eventually(
    () => servers[1].child.killed || servers[1].child.stdin.writableEnded,
    'close() left an active server',
  )
})

test('API-key sign-in never launches the app server or the one-shot fallback', async (t) => {
  const { reader, servers, logins, fallbacks } = fixture(t, { login: 'Logged in using an API key\n' })
  await assert.rejects(reader.request(request('private selection')), /ChatGPT|API key/i)
  assert.equal(logins.length, 1)
  assert.equal(servers.length, 0)
  assert.equal(fallbacks.length, 0)
})
test('the active account is checked again before sending a new selection to a warm server', async (t) => {
  const options = {}
  const { reader, messages, turns, fallbacks } = fixture(t, options)
  await reader.request(request('first selection'))
  options.account = 'apiKey'
  await assert.rejects(reader.request(request('second private selection')), /ChatGPT|API key/i)
  assert.equal(turns.length, 1)
  assert.ok(!JSON.stringify(messages).includes('second private selection'))
  assert.equal(fallbacks.length, 0)
})

test('an unsupported app server may fall back once before transmitting the question', async (t) => {
  const { reader, messages, turns, fallbacks } = fixture(t, { unsupported: true })
  const input = request('unseen prompt')
  assert.deepEqual(await reader.request(input), { answer: 'one-shot' })
  assert.equal(fallbacks.length, 1)
  assert.equal(fallbacks[0].prompt, input.prompt)
  assert.equal(turns.length, 0)
  assert.ok(!JSON.stringify(messages).includes(input.prompt))
})
test('an unsafe or incomplete thread handshake cannot receive the PDF content', async (t) => {
  for (const [name, bad] of Object.entries({
    'unconfirmed isolation': { handshake: { isolatedDynamicTools: undefined } },
    'empty thread id': { thread: { id: '' } },
    'persistent thread': { thread: { ephemeral: false } },
    'prior history': { thread: { turns: [{ id: 'old' }] } },
    'wrong provider': { handshake: { modelProvider: 'other' } },
    'wrong model': { handshake: { model: 'other' } },
    'unknown instruction sources': { handshake: { instructionSources: undefined } },
    'inherited instructions': { handshake: { instructionSources: ['/tmp/other.md'] } },
    'approval policy': { handshake: { approvalPolicy: 'on-request' } },
    'write access': { handshake: { sandbox: { type: 'workspaceWrite', networkAccess: false } } },
    'network access': { handshake: { sandbox: { type: 'readOnly', networkAccess: true } } },
  }))
    await t.test(name, async (t) => {
      const { reader, messages, turns, fallbacks, calls } = fixture(t, bad)
      const input = request('private phrase')
      const result = await reader.request(input).catch(() => null)
      if (result !== null) assert.deepEqual(result, { answer: 'one-shot' })
      assert.equal(calls('thread/start').length, 1)
      assert.equal(turns.length, 0)
      assert.ok(!JSON.stringify(messages).includes(input.prompt))
      assert.ok(fallbacks.length <= 1)
    })
})

test('cancelling an active request interrupts just its turn and ignores late text', async (t) => {
  const { reader, turns, calls, fallbacks } = fixture(t, { hold: true })
  const stop = new AbortController()
  const late = []
  const cancelled = assert.rejects(
    reader.request(request('cancel me', { signal: stop.signal, onDelta: (s) => late.push(s) })),
    /cancel|abort/i,
  )
  await eventually(() => turns.length === 1, 'selection did not start')
  const continuing = reader.request(request('keep me'))
  await eventually(() => turns.length === 2, 'second selection did not start')
  const [old, other] = turns
  stop.abort()
  await eventually(() => calls('turn/interrupt').length === 1, 'missing interrupt')
  assert.deepEqual(calls('turn/interrupt')[0].params, { threadId: old.threadId, turnId: old.turnId })
  old.stream('{"answer":"too late"}')
  old.finish('{"answer":"too late"}', 'interrupted')
  other.finish('{"answer":"kept"}')
  await cancelled
  assert.deepEqual(await continuing, { answer: 'kept' })
  assert.deepEqual(late, [])
  assert.equal(fallbacks.length, 0)
  await eventually(
    () => calls('thread/unsubscribe').some((m) => m.params.threadId === old.threadId),
    'the interrupted thread was not released',
  )
})

test('a pre-cancelled request never starts the CLI', async (t) => {
  const { reader, logins, servers, fallbacks } = fixture(t)
  await assert.rejects(
    reader.request(request('cancelled before send', { signal: AbortSignal.abort() })),
    /cancel|abort/i,
  )
  assert.equal(logins.length + servers.length + fallbacks.length, 0)
})

test('a request already sent to the model is never retried on a different transport', async (t) => {
  for (const [name, opts] of Object.entries({
    'invalid JSON': { raw: '{invalid' },
    'unsupported turn': { turnError: true },
    'server died after turn/start': { hold: true },
  }))
    await t.test(name, async (t) => {
      const { reader, turns, fallbacks, servers } = fixture(t, opts)
      const failed = assert.rejects(reader.request(request('no duplicate')))
      if (opts.hold) {
        await eventually(() => turns.length === 1, 'turn did not start')
        servers[0].close(1)
      }
      await failed
      assert.equal(servers.length, 1)
      assert.equal(turns.length, 1)
      assert.equal(fallbacks.length, 0)
    })
})

test('the reader declines RPCs from the server and ignores a stale turn on the same connection', async (t) => {
  const { reader, turns, messages } = fixture(t, { hold: true })
  const preview = []
  const result = reader.request(request('Definitions', { onDelta: (s) => preview.push(s) }))
  await eventually(() => turns.length === 1, 'selection did not start')
  const [turn] = turns
  turn.server.send({
    method: 'item/commandExecution/requestApproval',
    id: 'approval-1',
    params: { threadId: turn.threadId },
  })
  await eventually(() => messages.some((m) => m.id === 'approval-1'), 'server request went unanswered')
  const denied = messages.find((m) => m.id === 'approval-1')
  assert.equal(denied.error?.code, -32601)
  assert.ok(!denied.result)
  turn.event('item/agentMessage/delta', {
    turnId: 'unrelated',
    itemId: 'unrelated',
    delta: 'wrong output',
  })
  turn.event('turn/completed', { turnId: 'unrelated', turn: { id: 'unrelated', status: 'failed' } })
  turn.stream('{"answer":"right"}')
  turn.finish('{"answer":"right"}')
  assert.deepEqual(await result, { answer: 'right' })
  assert.deepEqual(preview, ['{"answer":"right"}'])
})

test('only a completed answer can succeed, even after plausible text has arrived', async (t) => {
  const { reader, turns, fallbacks } = fixture(t, { hold: true })
  const result = assert.rejects(reader.request(request('Incomplete reply')))
  await eventually(() => turns.length === 1, 'selection did not start')
  turns[0].finish('{"answer":"do not use this"}', 'failed')
  await result
  assert.equal(fallbacks.length, 0)
})

test('malformed crops, path strings and web-enabled tasks cannot start this reader', async (t) => {
  const { reader, logins, servers, fallbacks } = fixture(t)
  for (const input of [
    { images: ['/tmp/not-a-crop.jpg'] },
    { images: [new Uint8Array(50)] },
    { searchDomains: ['example.org'] },
  ])
    await assert.rejects(reader.request(request('Invalid selection', input)))
  assert.equal(logins.length + servers.length + fallbacks.length, 0)
})

test('cancellation before the turn ID arrives interrupts that turn once acknowledged', async (t) => {
  const { reader, turns, calls, fallbacks } = fixture(t, { delayStart: true })
  const stop = new AbortController()
  const cancelled = assert.rejects(
    reader.request(request('Still starting', { signal: stop.signal })),
    /cancel|abort/i,
  )
  await eventually(() => turns.length === 1, 'selection did not reach turn/start')
  stop.abort()
  const [pending] = turns
  pending.acknowledge()
  await cancelled
  await eventually(() => calls('turn/interrupt').length === 1, 'missing interrupt for delayed turn')
  assert.deepEqual(calls('turn/interrupt')[0].params, {
    threadId: pending.threadId,
    turnId: pending.turnId,
  })
  assert.equal(fallbacks.length, 0)
})

test('opening a PDF prepares at most one idle process and sends no content or model turns', async (t) => {
  const { reader, servers, calls, logins, turns, messages } = fixture(t)
  await Promise.all([reader.prepare(), reader.prepare(), reader.prepare()])
  assert.equal(logins.length, 1)
  assert.equal(servers.length, 1)
  assert.equal(turns.length, 0)
  assert.deepEqual(
    messages.map((m) => m.method),
    ['initialize', 'initialized'],
  )
  assert.deepEqual(await reader.request(request('First term')), { answer: 'ok' })
  assert.equal(calls('thread/start').length, 1)
  assert.equal(servers.length, 1)
})
test('a deadline interrupts a running request without a second submission', async (t) => {
  const { reader, turns, fallbacks, calls } = fixture(t, { hold: true })
  // A pending mock transport, unlike a real CLI process, cannot hold the node loop open.
  const tick = setTimeout(() => {}, 1200)
  try {
    await assert.rejects(reader.request(request('Slow explanation', { timeoutMs: 80 })), /within/)
    await eventually(() => calls('turn/interrupt').length === 1, 'no abort on deadline')
    assert.equal(turns.length, 1)
    assert.equal(fallbacks.length, 0)
  } finally {
    clearTimeout(tick)
  }
})
