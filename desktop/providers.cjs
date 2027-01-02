'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { modelPreference, modelInfo } = require('./models.cjs')
const { endpoint } = require('./provider-http.cjs')
const { providerRequest } = require('./provider-api.cjs')

const names = {
  anthropic: 'Claude',
  gemini: 'Gemini',
  openai: 'OpenAI',
  ollama: 'Ollama',
  compatible: 'Compatible',
}
const mandatory = new Set(['anthropic', 'gemini', 'openai'])
const idPattern = /^provider:[a-f0-9-]{36}$/
const lockedId = 'provider:unavailable'
const maxProfiles = 32
function describe(input) {
  const { kind } = input || {}
  if (typeof kind !== 'string' || !Object.hasOwn(names, kind))
    throw Error('Choose a supported provider.')
  const model = typeof input.model === 'string' ? input.model.trim() : ''
  if (
    !/^[\w][\w./:+@-]{0,159}$/.test(model) ||
    model.includes('..') ||
    (kind === 'gemini' && /[:/]/.test(model))
  )
    throw Error('Enter the model ID from your provider.')
  if (kind === 'ollama' && /(?:-|:)cloud(?:-|:|$)/i.test(model))
    throw Error('Choose a local Ollama model.')
  const label = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : names[kind]
  if (label.length > 32 || /[\p{Cc}\p{Cf}]/u.test(label)) throw Error('Use a name up to 32 characters.')
  const online = input.online === true
  const search = online && ['brave', 'searxng'].includes(input.search) ? input.search : 'none'
  const server =
    kind === 'compatible' || kind === 'ollama' ? endpoint(input.endpoint, kind === 'ollama') : ''
  const format =
    kind === 'compatible' && ['json', 'prompt'].includes(input.format) ? input.format : 'schema'
  return {
    kind,
    model,
    name: label,
    endpoint: server,
    format,
    vision: input.vision === true,
    online,
    search,
    searchEndpoint: search === 'searxng' ? endpoint(input.searchEndpoint) : '',
    needsKey: mandatory.has(kind) || (kind === 'compatible' && input.needsKey === true),
  }
}
function key(raw, label) {
  const value = typeof raw === 'string' && raw.trim()
  if (!value || !/^[!-~]{1,2048}$/.test(value)) throw Error('Enter a valid ' + label + '.')
  return value
}
function credentials(input, profile) {
  return {
    apiKey: profile.needsKey ? key(input?.apiKey, 'provider API key') : '',
    searchKey: profile.search === 'brave' ? key(input?.searchKey, 'Brave Search key') : '',
  }
}
const requiresSecret = (p) => p.needsKey || p.search === 'brave'
function draft(input) {
  const profile = describe({ ...input, needsKey: !!input?.apiKey?.trim?.() })
  return { profile, secrets: credentials(input, profile) }
}
function canRemember(storage) {
  try {
    return (
      !!storage?.isEncryptionAvailable() &&
      (process.platform !== 'linux' ||
        ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
          storage.getSelectedStorageBackend(),
        ))
    )
  } catch {
    return false
  }
}
function profileKey(p) {
  // A modified configuration must not send a saved credential to a new endpoint.
  return JSON.stringify([p.id, p.kind, p.model, p.endpoint, p.search, p.searchEndpoint])
}
function createProviders({ home, storage, request = providerRequest }) {
  const preference = modelPreference(home)
  const file = path.join(home, 'assistant-providers.json')
  const session = new Map()
  let profiles = []
  let active = ''
  let unreadable = false
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 512000) throw Error()
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (saved?.version !== 1 || !Array.isArray(saved.profiles) || saved.profiles.length > maxProfiles)
      throw Error()
    const issued = new Set()
    profiles = saved.profiles.map((entry) => {
      if (typeof entry?.id !== 'string' || !idPattern.test(entry.id) || issued.has(entry.id))
        throw Error()
      issued.add(entry.id)
      return {
        ...describe(entry),
        id: entry.id,
        ...(typeof entry.encrypted === 'string' && entry.encrypted && { encrypted: entry.encrypted }),
      }
    })
    if (saved.active !== '' && !issued.has(saved.active)) throw Error()
    active = saved.active
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // Fail closed rather than sending the next question to another service.
      unreadable = true
      active = lockedId
      profiles = []
    }
  }
  function persist(next, selected) {
    const temp = file + '.' + randomUUID() + '.tmp'
    try {
      fs.mkdirSync(home, { recursive: true, mode: 0o700 })
      fs.writeFileSync(temp, JSON.stringify({ version: 1, active: selected, profiles: next }) + '\n', {
        mode: 0o600,
        flag: 'wx',
      })
      if (unreadable) fs.renameSync(file, file + '.unreadable-' + randomUUID())
      fs.renameSync(temp, file)
    } catch {
      try {
        fs.unlinkSync(temp)
      } catch {}
      throw Error('Couldn’t save provider settings. Check the available space and folder permissions.')
    }
    active = selected
    profiles = next
    unreadable = false
  }
  const get = () => active || preference.get()
  const external = (id = get()) => typeof id === 'string' && id.startsWith('provider:')
  function find(id) {
    const p = profiles.find((p) => p.id === id)
    if (!p) throw Error('This provider is unavailable. Choose a model in AI providers.')
    return p
  }
  function info(id = get()) {
    if (!external(id)) return modelInfo(id)
    return find(id)
  }
  function unlock(p) {
    if (!requiresSecret(p)) return {}
    if (session.has(p.id)) return session.get(p.id)
    if (!p.encrypted || !canRemember(storage)) return
    try {
      const decoded = JSON.parse(storage.decryptString(Buffer.from(p.encrypted, 'base64')))
      if (decoded.profile !== profileKey(p)) return
      const secrets = credentials(decoded, p)
      session.set(p.id, secrets)
      return secrets
    } catch {
      return
    }
  }
  function bound(id = get()) {
    const profile = find(id)
    const secrets = unlock(profile)
    if (!secrets) throw Error('Unlock this model in AI providers before using it.')
    return (options) => {
      if (!profiles.includes(profile)) throw Error('This provider changed. Please try again.')
      return request(profile, secrets, options)
    }
  }
  function set(id) {
    if (external(id)) {
      find(id)
      if (id !== active) persist(profiles, id)
    } else {
      preference.set(id)
      if (active) persist(profiles, '')
    }
    return id
  }
  function list() {
    const entries = profiles.map((p) => {
      const { encrypted, ...safe } = p
      return { ...safe, version: p.model, locked: !unlock(p), remembered: !!encrypted }
    })
    if (unreadable)
      entries.push({
        id: lockedId,
        name: 'Unavailable',
        kind: 'invalid',
        model: '',
        version: 'Check settings',
        locked: true,
      })
    return { selected: get(), profiles: entries, canRemember: canRemember(storage) }
  }
  function remember(profile, secrets, save) {
    if (save && requiresSecret(profile)) {
      if (!canRemember(storage)) throw Error('Secure storage is unavailable. Use a session key instead.')
      try {
        const clear = JSON.stringify({ profile: profileKey(profile), ...secrets })
        return { ...profile, encrypted: storage.encryptString(clear).toString('base64') }
      } catch {
        throw Error('Couldn’t save the key in secure storage. Use a session key instead.')
      }
    }
    return profile
  }
  async function settings(action) {
    switch (action?.op) {
      case 'list':
        break
      case 'select':
        set(action.id)
        break
      case 'save': {
        if (profiles.length >= maxProfiles)
          throw Error('Remove an unused provider before adding another.')
        const { profile, secrets } = draft(action.profile)
        const entry = remember(
          { ...profile, id: 'provider:' + randomUUID() },
          secrets,
          action.profile.remember === true,
        )
        if (profiles.some((p) => p.name === entry.name && p.model === entry.model))
          throw Error('This name and model ID are in use. Give the profile a different name.')
        persist([...profiles, entry], entry.id)
        session.set(entry.id, secrets)
        break
      }
      case 'unlock': {
        const { encrypted, ...profile } = find(action.id)
        const secrets = credentials(action, profile)
        const updated = remember(profile, secrets, action.remember === true)
        persist(
          profiles.map((p) => (p.id === profile.id ? updated : p)),
          active,
        )
        session.set(profile.id, secrets)
        break
      }
      case 'remove': {
        find(action.id)
        persist(
          profiles.filter((p) => p.id !== action.id),
          active === action.id ? '' : active,
        )
        session.delete(action.id)
        break
      }
      case 'test': {
        const probe = {
          prompt: 'This is a connection test. Return exactly {"ready":true}.',
          schema: {
            type: 'object',
            properties: { ready: { type: 'boolean' } },
            required: ['ready'],
            additionalProperties: false,
          },
          signal: AbortSignal.timeout(30000),
          timeoutMs: 25000,
        }
        let reply
        if (action.id) reply = await bound(action.id)(probe)
        else {
          const { profile, secrets } = draft(action.profile)
          reply = await request(profile, secrets, probe)
        }
        if (reply?.ready !== true) throw Error('The model did not return the expected test response.')
        break
      }
      default:
        throw Error('Unknown provider settings action.')
    }
    return list()
  }
  return { get, set, external, info, bound, list, settings }
}
module.exports = { createProviders }
