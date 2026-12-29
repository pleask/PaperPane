import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultModel, modelInfo, modelPreference } from '../desktop/models.cjs'

function profile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'model-choice-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a model choice belongs to the app profile and survives a restart', (t) => {
  const dir = profile(t)
  const store = modelPreference(dir)
  assert.equal(defaultModel, 'gpt-6.1-terra')
  assert.equal(store.get(), defaultModel)
  for (const id of ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']) {
    assert.equal(store.set(id), id)
    assert.equal(modelPreference(dir).get(), id)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'assistant-model.json'))), { model: id })
  }
  assert.equal(modelPreference(profile(t)).get(), defaultModel)
  for (const id of [null, {}, ['gpt-6.3-astra'], '', 'unknown', '--help']) {
    assert.throws(() => modelInfo(id), /AI model/)
    assert.throws(() => store.set(id), /AI model/)
  }
  assert.equal(modelPreference(dir).get(), 'gpt-6-luna')
})

test('a corrupt preference recovers and a failed save leaves the previous model active', (t) => {
  const dir = profile(t)
  const file = join(dir, 'assistant-model.json')
  for (const invalid of ['{', '{"model":"retired"}', 'null']) {
    writeFileSync(file, invalid)
    assert.equal(modelPreference(dir).get(), defaultModel)
  }
  const store = modelPreference(dir)
  store.set('gpt-6.2-sol')
  mkdirSync(file + '.tmp')
  assert.throws(() => store.set('gpt-6.3-astra'), /save the model/)
  assert.equal(store.get(), 'gpt-6.2-sol')
  assert.equal(modelPreference(dir).get(), 'gpt-6.2-sol')
})
