import * as React from 'react'
import { Check, ChevronLeft, KeyRound, Plus, Server, Trash2 } from 'lucide-react'

const choices = {
  anthropic: ['Anthropic · Claude', 'claude-sonnet-4-6'],
  gemini: ['Google · Gemini', 'gemini-2.5-flash'],
  openai: ['OpenAI API', 'gpt-4.1-mini'],
  ollama: ['Ollama · On this computer', 'gemma3:4b'],
  compatible: ['OpenAI-compatible server', 'local-model'],
}
type Kind = keyof typeof choices
type Fields = {
  kind: Kind
  name: string
  model: string
  endpoint: string
  online: boolean
  vision: boolean
  search: string
  format: string
  searchEndpoint: string
}
type Keys = { apiKey: string; searchKey: string; remember: boolean }
export type Profile = Omit<Fields, 'kind'> & {
  id: string
  kind: Kind | 'invalid'
  version: string
  needsKey: boolean
  locked: boolean
  remembered: boolean
}
export type ProviderState = { selected: string; profiles: Profile[]; canRemember: boolean }
export type ProviderAction =
  | { op: 'list' }
  | { op: 'select' | 'remove' | 'test'; id: string }
  | { op: 'save' | 'test'; profile: Fields & Keys }
  | ({ op: 'unlock'; id: string } & Keys)

const blank = (kind: Kind): Fields => ({
  kind,
  name: '',
  model: '',
  online: false,
  vision: false,
  format: kind === 'compatible' ? 'json' : 'schema',
  endpoint:
    kind === 'ollama'
      ? 'http://127.0.0.1:11434'
      : kind === 'compatible'
        ? 'http://127.0.0.1:1234/v1'
        : '',
  search: 'none',
  searchEndpoint: '',
})
const empty: Keys = { apiKey: '', searchKey: '', remember: false }

export function ProviderSettings({
  state,
  manage,
  app,
  codexId,
}: {
  state: ProviderState
  manage: (action: ProviderAction) => Promise<ProviderState>
  app: 'PaperPane' | 'PaperLedge'
  codexId: string
}) {
  const [form, setForm] = React.useState(blank('anthropic'))
  const [editing, edit] = React.useState(state.profiles.length ? '' : 'new')
  const [keys, setKeys] = React.useState(empty)
  const [busy, wait] = React.useState('')
  const [message, tell] = React.useState('')
  const [error, warn] = React.useState('')
  const [removing, remove] = React.useState('')
  const active = state.profiles.find((p) => p.id === state.selected)
  const current = state.profiles.find((p) => p.id === editing)
  const newProfile = editing === 'new'
  const server = form.kind === 'ollama' || form.kind === 'compatible'
  const key = current ? current.needsKey : form.kind !== 'ollama'
  const searchKey = (current ?? form).search === 'brave'
  function reset(next: string) {
    setKeys(empty)
    setForm(blank(form.kind))
    edit(next)
    remove('')
    warn('')
    tell('')
  }
  async function submit(action: ProviderAction) {
    if (busy) return
    wait(action.op)
    warn('')
    tell('')
    try {
      const result = await manage(action)
      if (action.op === 'test') {
        tell('Connected. The model returned valid JSON.')
      } else {
        const selected = result.profiles.find((p) => p.id === result.selected)
        reset('')
        if (action.op === 'remove') tell('Provider removed from this app.')
        else if (action.op === 'unlock') tell('Key updated.')
        else
          tell(
            (selected ? selected.name + ' · ' + selected.model : 'ChatGPT') +
              ' selected for new requests.',
          )
      }
    } catch (e) {
      warn(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : 'Couldn’t update providers.',
      )
    } finally {
      wait('')
    }
  }
  function changeKind(kind: Kind) {
    setForm(blank(kind))
    setKeys(empty)
    tell('')
    warn('')
  }
  const fields = { ...form, ...keys }
  return (
    <section className="providers" aria-label="Provider settings">
      {!editing ? (
        <>
          <p>
            Choose a model for new requests in {app}. Each app keeps its own models and keys on this
            computer.
          </p>
          <div className="provider-list">
            <div className="provider-row">
              <div>
                <strong>ChatGPT · Codex</strong>
                <small>Uses your ChatGPT account</small>
              </div>
              {!active ? (
                <span className="provider-current">
                  <Check /> Selected
                </span>
              ) : (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => submit({ op: 'select', id: codexId })}
                >
                  Use ChatGPT
                </button>
              )}
            </div>
            {state.profiles.map((profile) => (
              <div className="provider-row" key={profile.id}>
                {profile.kind === 'invalid' ? (
                  <p role="alert">
                    Couldn’t read your saved profiles. Choose ChatGPT or add a new provider to continue.
                    The old settings file will be kept for recovery.
                  </p>
                ) : (
                  <>
                    <div>
                      <strong>
                        {profile.name} · {profile.model}
                      </strong>
                      <small>{profile.endpoint || choices[profile.kind][0]}</small>
                      <small>
                        {profile.vision ? 'Text and images' : 'Text only'}
                        {profile.search !== 'none'
                          ? ' · Web search'
                          : profile.online
                            ? ' · Public lookups'
                            : ''}
                        {profile.locked
                          ? ' · Key required'
                          : profile.remembered
                            ? ' · Key saved'
                            : profile.needsKey || profile.search === 'brave'
                              ? ' · Session key'
                              : ''}
                      </small>
                    </div>
                    <div className="provider-tools">
                      {profile.id === state.selected ? (
                        <span className="provider-current">
                          <Check /> Selected
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => submit({ op: 'select', id: profile.id })}
                        >
                          Use
                        </button>
                      )}
                      {!profile.locked && (
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => submit({ op: 'test', id: profile.id })}
                        >
                          Test
                        </button>
                      )}
                      {(profile.needsKey || profile.search === 'brave') && (
                        <button type="button" disabled={!!busy} onClick={() => reset(profile.id)}>
                          <KeyRound />
                          {profile.locked ? 'Unlock' : 'Update key'}
                        </button>
                      )}
                      <button
                        type="button"
                        title="Remove provider"
                        aria-label={'Remove ' + profile.name + ' ' + profile.model}
                        disabled={!!busy}
                        onClick={() => remove(profile.id)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                    {removing === profile.id && (
                      <div className="provider-confirm">
                        <p>
                          Remove this model and its keys from {app}?
                          {active === profile ? ' Your AI model will switch back to ChatGPT.' : ''}
                        </p>
                        <button type="button" disabled={!!busy} onClick={() => remove('')}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => submit({ op: 'remove', id: profile.id })}
                        >
                          Remove model
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            className="provider-primary"
            disabled={!!busy}
            onClick={() => reset('new')}
          >
            <Plus /> Add provider
          </button>
          <p>
            Test sends a short sample prompt to the selected server. No papers, library records or keys
            for other services are included. API usage may incur charges.
          </p>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit(
              newProfile ? { op: 'save', profile: fields } : { op: 'unlock', id: editing, ...keys },
            )
          }}
        >
          <fieldset disabled={!!busy}>
            <button type="button" className="provider-back" onClick={() => reset('')}>
              <ChevronLeft /> All providers
            </button>
            {newProfile ? (
              <>
                <div className="provider-grid">
                  <label>
                    Provider
                    <select value={form.kind} onChange={(e) => changeKind(e.target.value as Kind)}>
                      {Object.entries(choices).map(([id, [label]]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Model ID
                    <input
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={form.model}
                      maxLength={160}
                      placeholder={'e.g. ' + choices[form.kind][1]}
                      onChange={(e) => {
                        setForm({ ...form, model: e.target.value })
                        tell('')
                      }}
                    />
                  </label>
                </div>
                {server && (
                  <label>
                    Server URL{form.kind === 'compatible' ? ' · Include the API base path' : ''}
                    <input
                      type="url"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={form.endpoint}
                      maxLength={512}
                      onChange={(e) => {
                        setForm({ ...form, endpoint: e.target.value })
                        setKeys({ ...keys, apiKey: '' })
                        tell('')
                      }}
                    />
                  </label>
                )}
                <p className="provider-notice">
                  <Server />
                  {form.kind === 'ollama'
                    ? 'Choose an installed model. Only a loopback address is accepted. Cloud models are blocked.'
                    : (form.kind === 'compatible'
                        ? 'Use a server you trust. It receives your API key and request data.'
                        : 'Use your own API key. Billing and data retention are managed by the provider.') +
                      (app === 'PaperPane'
                        ? ' Requests can include questions, relevant paper and sidebar excerpts and earlier answers from this model.'
                        : ' Requests can include prompts, reference details and excerpts. Shared notes require your permission.')}
                </p>
              </>
            ) : (
              current && (
                <p>
                  <strong>
                    {current.name} · {current.model}
                  </strong>
                  <br />
                  {current.endpoint || 'Update the credentials for this provider.'}
                </p>
              )
            )}
            {key && (
              <label>
                API key{newProfile && form.kind === 'compatible' ? ' · Optional' : ''}
                <input
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  required={current ? current.needsKey : form.kind !== 'compatible'}
                  value={keys.apiKey}
                  maxLength={2048}
                  onChange={(e) => {
                    setKeys({ ...keys, apiKey: e.target.value })
                    tell('')
                  }}
                />
              </label>
            )}
            {newProfile && (
              <>
                <label>
                  Display name · Optional
                  <input
                    value={form.name}
                    autoComplete="off"
                    maxLength={32}
                    placeholder="Shown in the AI model menu"
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                {form.kind === 'compatible' && (
                  <label>
                    Structured output
                    <select
                      value={form.format}
                      onChange={(e) => {
                        setForm({ ...form, format: e.target.value })
                        tell('')
                      }}
                    >
                      <option value="json">JSON object</option>
                      <option value="schema">Strict JSON schema</option>
                      <option value="prompt">JSON instructions only</option>
                    </select>
                  </label>
                )}
                {app === 'PaperPane' && (
                  <label className="provider-toggle">
                    <input
                      type="checkbox"
                      checked={form.vision}
                      onChange={(e) => {
                        setForm({ ...form, vision: e.target.checked })
                        tell('')
                      }}
                    />
                    Allow cropped PDF images for a vision model
                  </label>
                )}
                <label className="provider-toggle">
                  <input
                    type="checkbox"
                    checked={form.online}
                    onChange={(e) => {
                      setForm({ ...form, online: e.target.checked, search: 'none', searchEndpoint: '' })
                      setKeys({ ...keys, searchKey: '' })
                    }}
                  />
                  {app === 'PaperPane'
                    ? 'Allow public citation lookups and downloads'
                    : 'Allow online lookups during assistant requests'}
                </label>
                {form.online && (
                  <>
                    <label>
                      Web search
                      <select
                        value={form.search}
                        onChange={(e) => {
                          setForm({ ...form, search: e.target.value })
                          setKeys({ ...keys, searchKey: '' })
                        }}
                      >
                        <option value="none">Off · Public catalogues only</option>
                        <option value="brave">Brave Search API</option>
                        <option value="searxng">SearXNG</option>
                      </select>
                    </label>
                    {form.search === 'searxng' && (
                      <label>
                        SearXNG server URL
                        <input
                          type="url"
                          required
                          spellCheck={false}
                          placeholder="http://127.0.0.1:8080"
                          value={form.searchEndpoint}
                          onChange={(e) => setForm({ ...form, searchEndpoint: e.target.value })}
                        />
                      </label>
                    )}
                    <p>
                      Public lookups can send titles and identifiers to catalogues and publishers.
                      {form.search !== 'none'
                        ? ' The search service receives only the public query. Results can be sent to this model.'
                        : ''}
                    </p>
                  </>
                )}
              </>
            )}
            {searchKey && (
              <label>
                Brave Search API key
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  maxLength={2048}
                  value={keys.searchKey}
                  onChange={(e) => setKeys({ ...keys, searchKey: e.target.value })}
                />
              </label>
            )}
            {(key || searchKey) &&
              (state.canRemember ? (
                <label className="provider-toggle">
                  <input
                    type="checkbox"
                    checked={keys.remember}
                    onChange={(e) => setKeys({ ...keys, remember: e.target.checked })}
                  />
                  Remember keys using the system keychain
                </label>
              ) : (
                <p>Secure key storage is unavailable. Re-enter keys after restarting {app}.</p>
              ))}
            <div className="provider-actions">
              {newProfile && (
                <button type="button" onClick={() => submit({ op: 'test', profile: fields })}>
                  Test connection
                </button>
              )}
              <button type="submit" className="provider-primary">
                {current ? 'Update key' : 'Save and use'}
              </button>
            </div>
            {newProfile && (
              <p>Testing sends a sample prompt only. It does not check web search or image support.</p>
            )}
          </fieldset>
        </form>
      )}
      {error && (
        <p className="provider-error" role="alert">
          {error}
        </p>
      )}
      {(busy || message) && (
        <p role="status">
          {busy ? (busy === 'test' ? 'Testing the model…' : 'Updating settings…') : message}
        </p>
      )}
    </section>
  )
}
