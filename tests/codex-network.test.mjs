import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { codexEnv, useBundledRuntime } from '../desktop/rank.cjs'
import { accountChannel } from '../desktop/terra-session.cjs'

test('ChatGPT sign-in and requests use system proxies without inheriting keys or provider settings', async (t) => {
  const prior = process.env
  t.after(() => (process.env = prior))
  const proxies = {
    HTTP_PROXY: 'http://proxy.test:8080',
    HTTPS_PROXY: 'http://proxy.test:8081',
    ALL_PROXY: 'socks5://proxy.test:8082',
    NO_PROXY: 'localhost,127.0.0.1',
    http_proxy: 'http://other.test:8080',
    https_proxy: 'http://other.test:8081',
    all_proxy: 'socks5://other.test:8082',
    no_proxy: 'localhost',
  }
  process.env = {
    ...proxies,
    OPENAI_API_KEY: 'unwanted',
    CODEX_API_KEY: 'unwanted',
    OPENAI_BASE_URL: 'https://other.test',
    SSL_CERT_FILE: '/other.pem',
    CODEX_HOME: '/shared',
  }
  const home = '/isolated'
  useBundledRuntime(process.execPath, home)
  const env = codexEnv(process.execPath)
  for (const [key, value] of Object.entries(proxies)) assert.equal(env[key], value)
  assert.equal(env.HOME, home)
  assert.equal(env.CODEX_HOME, home)
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'SSL_CERT_FILE'])
    assert.equal(env[key], undefined)

  // Inspect the app-server launch, stopping before opening a login session.
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    throw Error('Captured spawn')
  })
  const channel = accountChannel({ closed() {} })
  try {
    await assert.rejects(channel.request('account/login/start', { type: 'chatgpt' }), /Captured spawn/)
    const [, args, options] = spawn.mock.calls[0].arguments
    assert.ok(args.includes('app-server'))
    assert.ok(args.includes('model_provider="openai"'))
    assert.ok(args.includes('forced_login_method="chatgpt"'))
    assert.deepEqual(options.env, env)
  } finally {
    channel.close()
  }
})
