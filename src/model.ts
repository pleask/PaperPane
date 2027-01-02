import { useSyncExternalStore } from 'react'
import models from '../desktop/models.json' with { type: 'json' }
import { native } from './platform.ts'
import type { ProviderAction, ProviderState } from './ProviderSettings.tsx'

const service = native?.model
const fallback = models.find((model) => model.name === 'Terra')!
let providers: ProviderState = { selected: fallback.id, profiles: [], canRemember: false }
let ready = !native?.providers
let saved = fallback
let selected = saved
let lastCodex = fallback.id
let revision = 0

// Each request captures one model. Provider ids also partition follow-up
// history, including after closing and reopening a document.
export const currentModel = () => selected.id
export const codexModel = () => lastCodex
export const providerFor = (id = currentModel()) => providers.profiles.find((p) => p.id === id)
export const allModels = () => [...models, ...providers.profiles]
const find = (id: string) => allModels().find((model) => model.id === id)
export const modelName = (id = currentModel()) => find(id)?.name ?? 'Unavailable model'
export const sameProvider = (owner?: string, id = currentModel()) =>
  owner === (id.startsWith('provider:') ? id : undefined)
export const readyForRequests = () => ready

const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useModel = () => useSyncExternalStore(subscribe, () => selected)
export const useProviders = () => useSyncExternalStore(subscribe, () => providers)
function publish(model: typeof selected) {
  selected = model
  if (models.some((m) => m.id === model.id)) lastCodex = model.id
  providers = { ...providers, selected: model.id }
  for (const listener of listeners) listener()
}

export const modelReady = (async () => {
  if (!service) return
  try {
    if (native?.providers) {
      // Read profiles and selection atomically, before automatic explanations.
      providers = await native.providers({ op: 'list' })
      const choice = find(providers.selected)
      if (!choice) throw Error('Choose a model.')
      saved = choice
    } else saved = find(await service.get()) ?? fallback
    ready = true
    publish(revision ? selected : saved)
  } catch {
    // An unreadable provider preference must never silently select ChatGPT.
    if (native?.providers) {
      ready = false
      publish({ id: 'provider:unavailable', name: 'Unavailable', version: 'Check settings' })
    }
  }
})()

// Update both controls immediately, but save in order. An earlier failed write
// must never undo a more recent choice.
let writes = modelReady
export function chooseModel(id: string, tell: (message: string) => void) {
  const next = find(id)
  if (!service || !next || next === selected) return
  const change = ++revision
  publish(next)
  writes = writes.then(async () => {
    try {
      if ((await service.set(id)) !== id) throw Error('Model unavailable.')
      saved = next
      if (!ready) {
        ready = true
        if (revision === change) publish(next)
      }
    } catch {
      if (revision !== change) return
      publish(saved)
      tell('Couldn’t save your model choice. Using ' + saved.name + '.')
    }
  })
  return writes
}
export async function manageProviders(action: ProviderAction) {
  const manage = native?.providers
  if (!manage) throw Error('AI providers are available in the desktop app.')
  if (action.op === 'test') return manage(action)
  const change = ++revision
  const task = writes.then(async () => {
    const next = await manage(action)
    providers = next
    const choice = find(next.selected)
    if (!choice) throw Error('This provider is unavailable. Choose a model.')
    saved = choice
    ready = true
    publish(revision === change ? saved : selected)
    return next
  })
  writes = task.then(
    () => {},
    () => {},
  )
  return task
}
