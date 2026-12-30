'use strict'

const fs = require('node:fs')
const path = require('node:path')
const choices = require('./models.json')
const defaultModel = choices.find((choice) => choice.name === 'Terra').id

// Only pass listed model IDs to the helper. A bad request must never
// silently switch to another model after a question has been submitted.
function modelInfo(id) {
  const choice = choices.find((entry) => entry.id === id)
  if (!choice) throw Error('Choose a model from the AI model menu.')
  return choice
}

// Each app owns its preference. It stays on this computer, outside any shared library.
function modelPreference(home) {
  const file = path.join(home, 'assistant-model.json')
  let selected = defaultModel
  try {
    selected = modelInfo(JSON.parse(fs.readFileSync(file, 'utf8')).model).id
  } catch {
    // New installation, unreadable settings or a model retired in a newer build.
  }
  function set(id) {
    const { id: model } = modelInfo(id)
    if (model === selected) return selected
    try {
      fs.mkdirSync(home, { recursive: true, mode: 0o700 })
      fs.writeFileSync(file + '.tmp', JSON.stringify({ model }) + '\n', { mode: 0o600 })
      fs.renameSync(file + '.tmp', file)
    } catch {
      throw Error('Couldn’t save the model. Check that your computer has space and try again.')
    }
    selected = model
    return selected
  }
  return { get: () => selected, set }
}
module.exports = { defaultModel, modelInfo, modelPreference }
