'use strict'
const { accountChannel } = require('./terra-session.cjs')

// Only the main process sees the one-time URL. Codex owns the callback,
// PKCE exchange and credential storage. Never forward a token to the page.
function browserURL(value) {
  const url = new URL(value)
  const arg = (name) => {
    const values = url.searchParams.getAll(name)
    return values.length === 1 ? values[0] : null
  }
  const callback = new URL(arg('redirect_uri'))
  if (
    url.origin !== 'https://auth.openai.com' ||
    url.pathname !== '/oauth/authorize' ||
    url.username ||
    url.password ||
    url.hash ||
    arg('response_type') !== 'code' ||
    !arg('state') ||
    !arg('code_challenge') ||
    arg('code_challenge_method') !== 'S256' ||
    callback.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(callback.hostname) ||
    !callback.port ||
    callback.pathname !== '/auth/callback' ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash
  )
    throw Error('Unexpected sign-in address.')
  return url.href
}

const signInError = 'Couldn’t connect to ChatGPT. Check your connection and try again.'
const signOutError = 'Couldn’t confirm sign-out. Reopen PaperPane and check your account.'
const readError = 'Couldn’t check your ChatGPT sign-in. You can keep reading and try again.'
const expired = 'Sign-in timed out. Please try again.'

// A new server is created for each account action. Closing or cancelling a
// browser attempt invalidates its callbacks, including any late success.
function createAccount({
  open,
  publish,
  stop,
  hasProfile = () => true,
  prepareProfile = () => {},
  channel = accountChannel,
  timeout = 180000,
}) {
  let state = { status: 'checking' }
  let active
  let disposed = false
  const update = (status, error) => {
    state = error ? { status, error } : { status }
    if (!disposed) publish(state)
    return state
  }
  const end = (task) => {
    if (active !== task) return
    active = undefined
    clearTimeout(task.timer)
    task.client?.close()
  }
  function finish(task, status, error) {
    if (active !== task) return state
    end(task)
    return update(status, error)
  }
  async function read(task) {
    const { account } = await task.client.request('account/read', { refreshToken: false })
    return account?.type === 'chatgpt'
  }
  async function completed(task, event) {
    if (active !== task || !task.loginId || event?.loginId !== task.loginId || task.finishing) return
    task.finishing = true
    try {
      if (event.success === true && (await read(task))) return finish(task, 'signedIn')
    } catch {}
    return finish(task, 'signedOut', signInError)
  }
  async function cancel(error) {
    const task = active
    if (task?.action !== 'login') return state
    active = undefined
    clearTimeout(task.timer)
    if (task.loginId) {
      try {
        await task.client.request('account/login/cancel', { loginId: task.loginId })
      } catch {}
    }
    task.client?.close()
    if (disposed || active) return state
    return update('signedOut', error)
  }
  async function perform(action) {
    if (disposed || active) return state
    if (action === 'login' && state.status === 'signedIn') return state
    if (action === 'logout' && state.status !== 'signedIn') return state
    const task = (active = { action })
    const failure = action === 'login' ? signInError : action === 'logout' ? signOutError : readError
    try {
      // Don't even start Codex on a new device until a reader opts in.
      if (action === 'status' && !hasProfile()) return finish(task, 'signedOut')
      if (action === 'login') prepareProfile()
      if (action === 'logout') stop()
      update(action === 'login' ? 'pending' : action === 'logout' ? 'signingOut' : 'checking')
      task.client = channel({
        completed: (event) => void completed(task, event),
        closed: () => finish(task, 'signedOut', failure),
      })
      if (action === 'login') {
        task.timer = setTimeout(() => {
          if (active === task) void cancel(expired)
        }, timeout)
        task.timer.unref()
        const result = await task.client.request('account/login/start', { type: 'chatgpt' })
        if (active !== task) return state
        if (result?.type !== 'chatgpt' || typeof result.loginId !== 'string' || !result.loginId)
          throw Error('Missing sign-in request.')
        task.loginId = result.loginId
        await open(browserURL(result.authUrl))
        return state
      }
      if (action === 'logout') await task.client.request('account/logout')
      const ready = await read(task)
      if (action === 'logout' && ready) return finish(task, 'signedIn', signOutError)
      return finish(task, ready ? 'signedIn' : 'signedOut')
    } catch {
      if (action === 'login' && active === task) return cancel(failure)
      return finish(task, 'signedOut', failure)
    }
  }
  return {
    get state() {
      return state
    },
    check: () => perform('status'),
    login: () => perform('login'),
    logout: () => perform('logout'),
    cancel: () => cancel(),
    close() {
      disposed = true
      if (active) end(active)
    },
  }
}
module.exports = { browserURL, createAccount }
