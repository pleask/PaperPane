import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { browserURL, createAccount } from '../desktop/account.cjs'
import { executable, codexEnv, useBundledRuntime } from '../desktop/rank.cjs'

const auth =
  'https://auth.openai.com/oauth/authorize?response_type=code&state=example&code_challenge=test&code_challenge_method=S256&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback'
test('only a single OpenAI browser grant with a local callback is allowed', () => {
  assert.equal(browserURL(auth), auth)
  assert.equal(
    browserURL(auth.replace('127.0.0.1', 'localhost')),
    auth.replace('127.0.0.1', 'localhost'),
  )
  for (const bad of [
    'file:///tmp/doc',
    'https://auth.openai.com.evil.example/oauth/authorize',
    auth.replace('auth.openai.com', 'auth.openai.com@evil.example'),
    auth.replace('https:', 'http:'),
    auth.replace('127.0.0.1', 'example.com'),
    auth.replace('127.0.0.1', '127.0.0.2'),
    auth.replace('authorize', 'logout'),
    auth.replace('S256', 'plain'),
    auth.replace('code&', 'token&'),
    auth + '&redirect_uri=http://localhost:8000/auth/callback',
    auth + '&state=twice',
    auth + '#elsewhere',
    auth.replace('callback', 'other'),
  ])
    assert.throws(() => browserURL(bad))
})
function app(opts = {}) {
  const opens = [],
    calls = [],
    reports = [],
    clients = []
  let signed = opts.signed
  let stopped = 0
  const account = createAccount({
    timeout: opts.timeout,
    stop: () => stopped++,
    publish: (value) => reports.push(value),
    open: (url) => {
      opens.push(url)
      if (opts.failBrowser) throw Error('Private detail')
    },
    channel(events) {
      const client = {
        events,
        closed: false,
        close() {
          this.closed = true
          events.closed()
        },
        async request(method, params = {}) {
          calls.push({ method, params })
          if (opts.fail) throw Error('Private detail')
          if (method === 'account/read')
            return {
              account: signed
                ? { type: signed, email: 'private@example.com', accessToken: 'secret' }
                : null,
            }
          if (method === 'account/login/start')
            return opts.blocked ?? { type: 'chatgpt', loginId: 'foo', authUrl: opts.url || auth }
          if (method === 'account/login/cancel') return { status: 'canceled' }
          if (method === 'account/logout') {
            if (!opts.retain) signed = null
            return {}
          }
          throw Error('Unexpected request')
        },
      }
      clients.push(client)
      return client
    },
  })
  async function finish(type = 'chatgpt', loginId = 'foo', success = true) {
    signed = type
    clients.at(-1).events.completed({ loginId, success })
    await wait(0)
  }
  return { opens, calls, reports, clients, account, finish, stops: () => stopped }
}
test('reading account status does not open a browser, access a document or return account details', async () => {
  for (const signed of [null, 'apiKey', 'chatgpt']) {
    const ctx = app({ signed })
    assert.deepEqual(await ctx.account.check(), {
      status: signed === 'chatgpt' ? 'signedIn' : 'signedOut',
    })
    assert.deepEqual(ctx.calls, [{ method: 'account/read', params: { refreshToken: false } }])
    assert.deepEqual(ctx.opens, [])
    assert.ok(ctx.clients[0].closed)
    assert.doesNotMatch(JSON.stringify(ctx.reports), /private|@|secret/)
  }
})
test('explicit login opens once and succeeds only with a matching event and a confirmed ChatGPT account', async () => {
  const ctx = app()
  await ctx.account.check()
  await Promise.all([ctx.account.login(), ctx.account.login()])
  assert.deepEqual(ctx.opens, [auth])
  assert.deepEqual(ctx.account.state, { status: 'pending' })
  await ctx.finish('chatgpt', 'unrelated')
  assert.deepEqual(ctx.account.state, { status: 'pending' })
  await ctx.finish()
  assert.deepEqual(ctx.account.state, { status: 'signedIn' })
  await ctx.account.logout()
  assert.deepEqual(ctx.account.state, { status: 'signedOut' })
  assert.equal(ctx.stops(), 1)
  assert.ok(ctx.clients.every((c) => c.closed))
  assert.doesNotMatch(JSON.stringify(ctx.reports), /private|@|secret|foo|https:/)
  assert.deepEqual(
    ctx.calls.map((c) => c.method),
    ['account/read', 'account/login/start', 'account/read', 'account/logout', 'account/read'],
  )
})
test('cancelling ignores late notifications, including successful callbacks', async () => {
  const ctx = app()
  await ctx.account.login()
  await ctx.account.cancel()
  assert.deepEqual(ctx.calls.at(-1), { method: 'account/login/cancel', params: { loginId: 'foo' } })
  await ctx.finish()
  assert.deepEqual(ctx.account.state, { status: 'signedOut' })
  assert.ok(ctx.clients[0].closed)
})
test('cancelling while starting never opens the browser afterwards', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const ctx = app({ blocked: promise })
  const opening = ctx.account.login()
  await ctx.account.cancel()
  resolve({ type: 'chatgpt', loginId: 'foo', authUrl: auth })
  await opening
  assert.deepEqual(ctx.opens, [])
  assert.deepEqual(ctx.account.state, { status: 'signedOut' })
})
test('a failed or abandoned login can be retried and cannot leak private error text', async () => {
  for (const options of [
    { failBrowser: true },
    { url: 'https://example.org/login' },
    { fail: true },
    { timeout: 15 },
  ]) {
    const ctx = app(options)
    await ctx.account.login()
    if (options.timeout) await wait(35)
    assert.equal(ctx.account.state.status, 'signedOut')
    assert.ok(ctx.account.state.error)
    assert.ok(ctx.clients[0].closed)
    assert.doesNotMatch(JSON.stringify(ctx.reports), /Private detail|example.org/)
  }
})
test('login rejects API billing and a lost or refused browser grant', async () => {
  for (const failure of ['apiKey', 'refused', 'disconnected']) {
    const ctx = app()
    await ctx.account.login()
    if (failure === 'disconnected') ctx.clients.at(-1).events.closed()
    else await ctx.finish(failure, 'foo', failure !== 'refused')
    assert.equal(ctx.account.state.status, 'signedOut')
    assert.ok(ctx.account.state.error)
  }
})
test('sign-out cannot report success if credentials are still present', async () => {
  const ctx = app({ signed: 'chatgpt', retain: true })
  await ctx.account.check()
  await ctx.account.logout()
  assert.equal(ctx.account.state.status, 'signedIn')
  assert.ok(ctx.account.state.error)
})
test('the release cannot fall through to a system CLI, shared home or API key', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'paperpane-account-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const binary = join(home, 'codex')
  useBundledRuntime(binary, home)
  assert.equal(executable(), undefined)
  writeFileSync(binary, 'fixture')
  assert.equal(executable(), binary)
  const env = codexEnv(binary)
  assert.equal(env.CODEX_HOME, home)
  assert.equal(env.HOME, home)
  assert.ok(!env.PATH.includes('/opt/homebrew'))
  assert.equal(env.OPENAI_API_KEY, undefined)
  assert.equal(env.CODEX_API_KEY, undefined)
})

test('an empty profile opens the reader without starting an AI process', async () => {
  let created = false
  let started = false
  const account = createAccount({
    hasProfile: () => false,
    prepareProfile: () => {
      created = true
    },
    channel() {
      started = true
      throw Error('unavailable')
    },
    stop() {},
    open() {},
    publish() {},
  })
  assert.deepEqual(await account.check(), { status: 'signedOut' })
  assert.equal(created, false)
  assert.equal(started, false)
  assert.equal((await account.login()).status, 'signedOut')
  assert.ok(created && started)
  assert.ok(account.state.error)
})
