import { useSyncExternalStore } from 'react'
import models from '../desktop/models.json' with { type: 'json' }
import { native } from './platform.ts'

const service = native?.model
const find = (id: string) => models.find((model) => model.id === id)
const fallback = models.find((model) => model.name === 'Terra')!
let saved = fallback
let selected = saved
let revision = 0

// All tabs, including detached workspaces, share a single preference. A request
// can capture the id once without subscribing to later changes.
export const currentModel = () => selected.id
export const modelName = (id = currentModel()) => (find(id) ?? fallback).name
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useModel = () => useSyncExternalStore(subscribe, () => selected)
function publish(model: typeof selected) {
  selected = model
  for (const listener of listeners) listener()
}

export const modelReady = (async () => {
  if (!service) return
  try {
    saved = find(await service.get()) ?? fallback
    if (!revision) publish(saved)
  } catch {
    // Keep the default available if the saved preference cannot be read.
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
    } catch {
      if (revision !== change) return
      publish(saved)
      tell('Couldn’t save your model choice. Using ' + saved.name + '.')
    }
  })
  return writes
}
